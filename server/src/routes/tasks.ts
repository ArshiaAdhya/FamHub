import { Router } from 'express';
import { query } from '../db';
import { authMiddleware, isParentAccount, AuthRequest } from '../middleware/auth';
import { toNullIfEmpty } from '../lib/normalize';
import { awardTaskPoints, checkRewardFields, parsePoints, revokeTaskPoints } from '../lib/rewards';
import { visibilitySql, sanitizeHiddenFrom } from '../lib/visibility';

const router = Router();
router.use(authMiddleware);

router.get('/', async (req: AuthRequest, res) => {
    try {
        const result = await query(
            `SELECT * FROM tasks WHERE ${visibilitySql('tasks', 1, 2)} ORDER BY due_date ASC NULLS LAST, created_at DESC`,
            [req.familyId, req.actualUserId]
        );
        res.json({ success: true, data: result.rows });
    } catch (error) {
        console.error('Get tasks error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

router.post('/', async (req: AuthRequest, res) => {
    try {
        const { title, description, due_date, frequency, priority, points, assigned_to } = req.body;

        const cleanedTitle = typeof title === 'string' ? title.trim() : '';
        if (!cleanedTitle) {
            return res.status(400).json({ success: false, error: 'Title is required' });
        }

        const taskPoints = parsePoints(points);
        if (taskPoints === null) {
            return res.status(400).json({ success: false, error: 'Points must be a whole number from 0 to 1000' });
        }
        const assignee = toNullIfEmpty(assigned_to) as string | null;
        const rewardError = await checkRewardFields(req.userId, taskPoints, assignee);
        if (rewardError) {
            return res.status(400).json({ success: false, error: rewardError });
        }
        const cleanedHiddenFrom = Array.isArray(req.body.hidden_from)
          ? await sanitizeHiddenFrom(query, req.actualUserId!, req.body.hidden_from)
          : [];

        const result = await query(
            `INSERT INTO tasks (user_id, family_id, created_by, hidden_from, title, description, due_date, frequency, priority, points, assigned_to)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
            [
                req.actualUserId,
                req.familyId,
                req.actualUserId,
                cleanedHiddenFrom,
                cleanedTitle,
                toNullIfEmpty(description),
                toNullIfEmpty(due_date),
                toNullIfEmpty(frequency),
                toNullIfEmpty(priority),
                taskPoints,
                assignee,
            ]
        );

        res.json({ success: true, data: result.rows[0] });
    } catch (error) {
        console.error('Create task error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

router.put('/:id', async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        const { title, description, is_completed, due_date, frequency, priority, points, assigned_to } = req.body;

        const existingResult = await query(
            `SELECT * FROM tasks WHERE id = $1 AND ${visibilitySql('tasks', 2, 3)}`,
            [id, req.familyId, req.actualUserId]
        );
        if (existingResult.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Task not found' });
        }
        const existing = existingResult.rows[0];

        const isCreator = existing.created_by === req.actualUserId;
        const isGuardian =
            !isCreator &&
            existing.created_by != null &&
            (
                await query(
                    'SELECT 1 FROM guardianships WHERE guardian_id = $1 AND child_id = $2',
                    [req.actualUserId, existing.created_by]
                )
            ).rows.length > 0;
        const canManage = isCreator || isGuardian;

        const isCompletionOnly =
                    is_completed !== undefined &&
                    title === undefined &&
                    description === undefined &&
                    due_date === undefined &&
                    frequency === undefined &&
                    priority === undefined &&
                    points === undefined &&
                    assigned_to === undefined &&
          req.body.hidden_from === undefined;

        const isChildCompletingTask = isCompletionOnly && !(await isParentAccount(req.actualUserId));
        const actorProfile = await query('SELECT id FROM family_members WHERE linked_user_id = $1', [req.actualUserId]);
        const isAssignee = existing.assigned_to != null && actorProfile.rows[0]?.id === existing.assigned_to;
        
        if (!canManage && !isChildCompletingTask && !(isCompletionOnly && isAssignee)) {
            return res.status(403).json({ success: false, error: 'Only the creator or their guardian can edit this task' });
        }

        const updates: string[] = [];
        const values: any[] = [];
        const pushUpdate = (field: string, value: any) => {
            values.push(value);
            updates.push(`${field} = $${values.length}`);
        };

        if (title !== undefined) {
            const cleanedTitle = typeof title === 'string' ? title.trim() : '';
            if (!cleanedTitle) {
                return res.status(400).json({ success: false, error: 'Title cannot be empty' });
            }
            pushUpdate('title', cleanedTitle);
        }
        if (description !== undefined) pushUpdate('description', toNullIfEmpty(description));
        if (due_date !== undefined) pushUpdate('due_date', toNullIfEmpty(due_date));
        if (frequency !== undefined) pushUpdate('frequency', toNullIfEmpty(frequency));
        if (priority !== undefined) pushUpdate('priority', toNullIfEmpty(priority));

        if (points !== undefined || assigned_to !== undefined) {
            const newPoints = points !== undefined ? parsePoints(points) : Number(existing.points);
            if (newPoints === null) {
                return res.status(400).json({ success: false, error: 'Points must be a whole number from 0 to 1000' });
            }
            const newAssignee = (assigned_to !== undefined ? toNullIfEmpty(assigned_to) : existing.assigned_to) as string | null;
            const rewardError = await checkRewardFields(req.userId, newPoints, newAssignee);
            if (rewardError) {
                return res.status(400).json({ success: false, error: rewardError });
            }
            pushUpdate('points', newPoints);
            pushUpdate('assigned_to', newAssignee);
        }

        if (req.body.hidden_from !== undefined) {
            if (!isCreator) {
                return res.status(403).json({ success: false, error: 'Only the creator can change who sees this' });
            }
            pushUpdate('hidden_from', await sanitizeHiddenFrom(query, existing.created_by, req.body.hidden_from));
        }

        let justCompleted = false;
        let justReopened = false;
        if (is_completed !== undefined) {
            const isCompleted = Boolean(is_completed);
            const wasCompleted = Boolean(existing.is_completed);
            const hasReward = Number(existing.points) > 0 && Boolean(existing.assigned_to);
            const parent = await isParentAccount(req.actualUserId);

            if (isCompleted && !wasCompleted && hasReward && !parent) {
                // A child finished a task that pays points: a parent has to approve it first.
                pushUpdate('pending_approval', true);
            } else if (!isCompleted && wasCompleted && hasReward && !parent) {
                return res.status(403).json({ success: false, error: 'Only a parent can reopen a task with points' });
            } else {
                pushUpdate('is_completed', isCompleted);
                pushUpdate('pending_approval', false);
                if (isCompleted !== wasCompleted) {
                    updates.push(`completed_at = ${isCompleted ? 'NOW()' : 'NULL'}`);
                    justCompleted = isCompleted;
                    justReopened = !isCompleted;
                }
            }
        }

        if (updates.length === 0) {
            return res.status(400).json({ success: false, error: 'No fields to update' });
        }

        const result = await query(
            `UPDATE tasks SET ${updates.join(', ')} WHERE id = $${values.length + 1} AND family_id = $${values.length + 2} RETURNING *`,
            [...values, id, req.familyId]
        );

        const updated = result.rows[0];
        if (justCompleted) await awardTaskPoints(updated);
        if (justReopened) await revokeTaskPoints(updated.id);

        res.json({ success: true, data: updated });
    } catch (error) {
        console.error('Update task error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

router.delete('/:id', async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        const result = await query(
                    `DELETE FROM tasks
                     WHERE id = $1
                       AND family_id = $2
                       AND (
                           created_by = $3
                           OR created_by IN (SELECT child_id FROM guardianships WHERE guardian_id = $3)
                       )
                     RETURNING id`,
                    [id, req.familyId, req.actualUserId]
                    );
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Task not found' });
        }

        res.json({ success: true, message: 'Task deleted' });
    } catch (error) {
        console.error('Delete task error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

router.get('/statistics', async (req: AuthRequest, res) => {
    try {
        const result = await query(
            `SELECT
         COUNT(*) as total,
         COUNT(*) FILTER (WHERE is_completed = true) as completed,
         COUNT(*) FILTER (WHERE is_completed = false) as pending,
         COUNT(*) FILTER (WHERE priority = 'High') as high_priority,
         COUNT(*) FILTER (WHERE priority = 'Medium') as medium_priority,
         COUNT(*) FILTER (WHERE priority = 'Low') as low_priority
       FROM tasks WHERE ${visibilitySql('tasks', 1, 2)}`,
            [req.familyId, req.actualUserId]
        );

        const stats = result.rows[0];
        const total = parseInt(stats.total, 10) || 0;
        const completed = parseInt(stats.completed, 10) || 0;
        const completionRate = total > 0 ? (completed / total) * 100 : 0;

        res.json({
            success: true,
            data: {
                total,
                completed,
                pending: parseInt(stats.pending, 10) || 0,
                completionRate: Math.round(completionRate),
                byPriority: {
                    High: parseInt(stats.high_priority, 10) || 0,
                    Medium: parseInt(stats.medium_priority, 10) || 0,
                    Low: parseInt(stats.low_priority, 10) || 0,
                },
            },
        });
    } catch (error) {
        console.error('Get task statistics error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

export default router;
