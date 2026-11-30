import { query, withTransaction } from '../db';

/** A message that is safe to show the user (routes answer 400 instead of 500). */
export class BudgetError extends Error {}

/** Lazy cleanup: drop members whose notice period has passed, then empty groups. */
export const purgeLeavers = async () => {
    await query('DELETE FROM budget_group_members WHERE leaves_at IS NOT NULL AND leaves_at <= NOW()');
    await query(
        'DELETE FROM budget_groups g WHERE NOT EXISTS (SELECT 1 FROM budget_group_members m WHERE m.group_id = g.id)'
    );
};

export const getMembership = async (userId: string) => {
    await purgeLeavers();
    const result = await query(
        'SELECT group_id, share_entries, joined_at, leaves_at FROM budget_group_members WHERE user_id = $1',
        [userId]
    );
    return result.rows[0] ?? null;
};

export const getMembers = async (groupId: string) => {
    await purgeLeavers();
    const result = await query(
        `SELECT m.user_id, u.name, m.share_entries, m.leaves_at
         FROM budget_group_members m JOIN users u ON u.id = m.user_id
         WHERE m.group_id = $1 ORDER BY m.joined_at ASC`,
        [groupId]
    );
    return result.rows;
};

export const createGroup = async (userId: string, name: string | null) => {
    if (await getMembership(userId)) throw new BudgetError('You are already in a budget group');
    return withTransaction(async (q) => {
        const group = await q('INSERT INTO budget_groups (name) VALUES ($1) RETURNING id, name', [name]);
        await q('INSERT INTO budget_group_members (group_id, user_id) VALUES ($1, $2)', [group.rows[0].id, userId]);
        return group.rows[0];
    });
};

/** Leaving needs a week's notice, unless you are the only member. */
export const scheduleLeave = async (userId: string) => {
    const membership = await getMembership(userId);
    if (!membership) throw new BudgetError('You are not in a budget group');

    const members = await getMembers(membership.group_id);
    if (members.length === 1) {
        await query('DELETE FROM budget_group_members WHERE user_id = $1', [userId]);
        await purgeLeavers();
        return { left: true, leaves_at: null as string | null };
    }
    const result = await query(
        `UPDATE budget_group_members SET leaves_at = COALESCE(leaves_at, NOW() + INTERVAL '7 days')
         WHERE user_id = $1 RETURNING leaves_at`,
        [userId]
    );
    return { left: false, leaves_at: result.rows[0].leaves_at as string };
};

export const cancelLeave = async (userId: string): Promise<boolean> => {
    const result = await query(
        'UPDATE budget_group_members SET leaves_at = NULL WHERE user_id = $1 AND leaves_at IS NOT NULL RETURNING group_id',
        [userId]
    );
    return result.rows.length > 0;
};

export const setShare = async (userId: string, share: boolean) => {
    await query('UPDATE budget_group_members SET share_entries = $2 WHERE user_id = $1', [userId, share]);
};