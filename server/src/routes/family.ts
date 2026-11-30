import crypto from 'node:crypto';
import { Router } from 'express';
import { query, withTransaction } from '../db';
import { authMiddleware, requireParent, AuthRequest } from '../middleware/auth';
import { parseStringArray, serializeStringArray, toNullIfEmpty, normalizeEmail } from '../lib/normalize';
import { getGuardianIds } from '../lib/guardianship';
import { resolveAppBaseUrl } from '../lib/appUrl';

const router = Router();
router.use(authMiddleware);

const DEFAULT_ROLE = 'Other';
const DEFAULT_COLOR = '#3B82F6';

const isValidHexColor = (value: string) => /^#[0-9a-fA-F]{6}$/.test(value);
const isValidDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const isUuid = (value: string) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const mapMember = (row: any) => ({
    id: row.id,
    name: row.name,
    role: row.role || DEFAULT_ROLE,
    color: row.color || DEFAULT_COLOR,
    birthdate: row.birth_date || null,
    allergies: parseStringArray(row.allergies),
    medications: parseStringArray(row.medications),
    emergency_contact_name: row.emergency_contact_name ?? null,
    emergency_contact_phone: row.emergency_contact_phone ?? null,
    notes: row.notes ?? null,
	avatar_url: row.avatar_url ?? null,
	linked_user_id: row.linked_user_id ?? null,
    has_login: Boolean(row.linked_user_id),
    created_at: row.created_at,
    updated_at: row.updated_at,
});

// List all members of the family
router.get('/', async (req: AuthRequest, res) => {
    try {
        const result = await query(
        'SELECT * FROM family_members WHERE family_id = $1 ORDER BY name ASC',
        [req.familyId]
        );
        res.json({ success: true, data: result.rows.map(mapMember) });
    } catch (error) {
        console.error('Get family members error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

// Get one member
router.get('/:id', async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        if (!isUuid(id)) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }

        const result = await query(
        'SELECT * FROM family_members WHERE id = $1 AND family_id = $2',
        [id, req.familyId]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }

        res.json({ success: true, data: mapMember(result.rows[0]) });
    } catch (error) {
        console.error('Get family member error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

// Create a member (parents only: members can hold medical details)
router.post('/', requireParent, async (req: AuthRequest, res) => {
    try {
        const body = req.body ?? {};

        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name || name.length > 255) {
            return res.status(400).json({ success: false, error: 'Name is required' });
        }

        const color = typeof body.color === 'string' && body.color.trim() ? body.color.trim() : DEFAULT_COLOR;
        if (!isValidHexColor(color)) {
            return res.status(400).json({ success: false, error: 'Invalid color format' });
        }

        const role = typeof body.role === 'string' && body.role.trim() ? body.role.trim().slice(0, 50) : DEFAULT_ROLE;

        const birthdate = toNullIfEmpty(body.birthdate);
        if (birthdate !== null && (typeof birthdate !== 'string' || !isValidDate(birthdate))) {
            return res.status(400).json({ success: false, error: 'Invalid birthdate (use YYYY-MM-DD)' });
        }

        const result = await query(
            `INSERT INTO family_members
                (user_id, family_id, name, role, birth_date, color, allergies, medications,
                 emergency_contact_name, emergency_contact_phone, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
            [
				req.actualUserId,
                req.familyId,
                name,
                role,
                birthdate,
                color,
                serializeStringArray(body.allergies),
                serializeStringArray(body.medications),
                toNullIfEmpty(body.emergency_contact_name),
                toNullIfEmpty(body.emergency_contact_phone),
                toNullIfEmpty(body.notes),
            ]
        );

        res.json({ success: true, data: mapMember(result.rows[0]) });
    } catch (error) {
        console.error('Create family member error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

// Update a member (parents only)
router.put('/:id', requireParent, async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        if (!isUuid(id)) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }
        const body = req.body ?? {};

        const updates: string[] = [];
        const values: any[] = [];
        const set = (column: string, value: any) => {
            values.push(value);
            updates.push(`${column} = $${values.length}`);
        };

        if (body.name !== undefined) {
            const name = typeof body.name === 'string' ? body.name.trim() : '';
            if (!name || name.length > 255) {
                return res.status(400).json({ success: false, error: 'Name cannot be empty' });
            }
            set('name', name);
        }
        if (body.role !== undefined) {
            set('role', typeof body.role === 'string' && body.role.trim() ? body.role.trim().slice(0, 50) : DEFAULT_ROLE);
        }
        if (body.color !== undefined) {
            const color = typeof body.color === 'string' ? body.color.trim() : '';
            if (!isValidHexColor(color)) {
                return res.status(400).json({ success: false, error: 'Invalid color format' });
            }
            set('color', color);
        }
        if (body.birthdate !== undefined) {
            const birthdate = toNullIfEmpty(body.birthdate);
            if (birthdate !== null && (typeof birthdate !== 'string' || !isValidDate(birthdate))) {
                return res.status(400).json({ success: false, error: 'Invalid birthdate (use YYYY-MM-DD)' });
            }
            set('birth_date', birthdate);
        }
        if (body.allergies !== undefined) set('allergies', serializeStringArray(body.allergies));
        if (body.medications !== undefined) set('medications', serializeStringArray(body.medications));
        if (body.emergency_contact_name !== undefined) set('emergency_contact_name', toNullIfEmpty(body.emergency_contact_name));
        if (body.emergency_contact_phone !== undefined) set('emergency_contact_phone', toNullIfEmpty(body.emergency_contact_phone));
        if (body.notes !== undefined) set('notes', toNullIfEmpty(body.notes));

        if (updates.length === 0) {
            return res.status(400).json({ success: false, error: 'No fields to update' });
        }
        updates.push('updated_at = NOW()');

        const result = await query(
            `UPDATE family_members SET ${updates.join(', ')}
             WHERE id = $${values.length + 1} AND family_id = $${values.length + 2} RETURNING *`,
            [...values, id, req.familyId]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }

        res.json({ success: true, data: mapMember(result.rows[0]) });
    } catch (error) {
        console.error('Update family member error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

// Delete a member (parents only)
router.delete('/:id', requireParent, async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        if (!isUuid(id)) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }

        const result = await query(
            'DELETE FROM family_members WHERE id = $1 AND family_id = $2 AND linked_user_id IS NULL RETURNING id',
            [id, req.familyId]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }

        res.json({ success: true, message: 'Family member deleted' });
    } catch (error) {
        console.error('Delete family member error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

class LinkError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }
}

const issueInvite = async (
    req: AuthRequest,
    accountType: unknown,
    memberId: string | null,
    email: unknown
): Promise<{ error: string } | { link: string; expires_at: string }> => {
    if (accountType !== 'adult' && accountType !== 'child') {
        return { error: 'account_type must be "adult" or "child"' };
    }
    const inviteeEmail = typeof email === 'string' && email.trim() ? normalizeEmail(email) : null;
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    if (memberId) {
        await query("UPDATE family_invites SET status = 'revoked' WHERE member_id = $1 AND status = 'pending'", [memberId]);
    }
    await query(
        `INSERT INTO family_invites (owner_id, token, invitee_email, expires_at, role, member_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [req.actualUserId, token, inviteeEmail, expiresAt.toISOString(), accountType === 'child' ? 'child' : 'parent', memberId]
    );
    return { link: `${resolveAppBaseUrl(req)}/login?invite=${token}`, expires_at: expiresAt.toISOString() };
};

// Invite someone who has no profile yet; registration creates their profile.
router.post('/invite', requireParent, async (req: AuthRequest, res) => {
    try {
        const result = await issueInvite(req, req.body?.account_type, null, req.body?.email);
        if ('error' in result) return res.status(400).json({ success: false, error: result.error });
        res.json({ success: true, data: result });
    } catch (error) {
        console.error('Create invite error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

// Invite the person behind an existing, login-less profile.
router.post('/:id/invite', requireParent, async (req: AuthRequest, res) => {
    try {
        if (!isUuid(req.params.id)) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }
        const member = await query(
            'SELECT id, linked_user_id FROM family_members WHERE id = $1 AND family_id = $2',
            [req.params.id, req.familyId]
        );
        const row = member.rows[0];
        if (!row) return res.status(404).json({ success: false, error: 'Family member not found' });
        if (row.linked_user_id) return res.status(400).json({ success: false, error: 'This member already has a login' });

        const result = await issueInvite(req, req.body?.account_type, row.id, req.body?.email);
        if ('error' in result) return res.status(400).json({ success: false, error: result.error });
        res.json({ success: true, data: result });
    } catch (error) {
        console.error('Create member invite error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

// Attach an existing account to a login-less profile. The account's own
// auto-created profile is merged into the target so nothing is duplicated.
router.post('/:id/link-account', requireParent, async (req: AuthRequest, res) => {
    try {
        const profileId = req.params.id;
        const userId = req.body?.user_id;
        if (!isUuid(profileId)) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }
        if (!isUuid(userId)) {
            return res.status(400).json({ success: false, error: 'user_id is required' });
        }

        await withTransaction(async (q) => {
            const target = await q(
                'SELECT linked_user_id FROM family_members WHERE id = $1 AND family_id = $2',
                [profileId, req.familyId]
            );
            if (!target.rows[0]) throw new LinkError(404, 'Family member not found');
            if (target.rows[0].linked_user_id) throw new LinkError(400, 'This member already has a login');

            const account = await q('SELECT id FROM users WHERE id = $1 AND family_id = $2', [userId, req.familyId]);
            if (!account.rows[0]) throw new LinkError(400, 'That account is not in this family');

            const own = await q('SELECT id FROM family_members WHERE linked_user_id = $1', [userId]);
            const ownId: string | undefined = own.rows[0]?.id;

            if (ownId) {
                await q('UPDATE tasks SET assigned_to = $1 WHERE assigned_to = $2', [profileId, ownId]);
                await q('UPDATE reward_transactions SET member_id = $1 WHERE member_id = $2', [profileId, ownId]);
                await q('UPDATE appointments SET member_id = $1 WHERE member_id = $2', [profileId, ownId]);
                await q('UPDATE family_members SET linked_user_id = NULL WHERE id = $1', [ownId]);
            }
            await q('UPDATE family_members SET linked_user_id = $1, updated_at = NOW() WHERE id = $2', [userId, profileId]);
            if (ownId) await q('DELETE FROM family_members WHERE id = $1', [ownId]);
        });

        res.json({ success: true, message: 'Account linked' });
    } catch (error) {
        if (error instanceof LinkError) {
            return res.status(error.status).json({ success: false, error: error.message });
        }
        console.error('Link account error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

// Add another guardian to a child account. Only a current guardian can do this
// (or any adult if the child has none, so nobody is locked out).
router.post('/:id/guardians', requireParent, async (req: AuthRequest, res) => {
    try {
        if (!isUuid(req.params.id)) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }

        const child = await query(
            `SELECT fm.linked_user_id, u.role AS account_role
             FROM family_members fm
             LEFT JOIN users u ON u.id = fm.linked_user_id
             WHERE fm.id = $1 AND fm.family_id = $2`,
            [req.params.id, req.familyId]
        );
        const row = child.rows[0];
        if (!row) {
            return res.status(404).json({ success: false, error: 'Family member not found' });
        }
        if (!row.linked_user_id) {
            return res.status(400).json({ success: false, error: 'This member needs a login before it can have guardians' });
        }
        if (row.account_role !== 'child') {
            return res.status(400).json({ success: false, error: 'Guardians can only be added to child accounts' });
        }

        const existing = await getGuardianIds(row.linked_user_id);
        if (existing.length > 0 && !existing.includes(req.actualUserId!)) {
            return res.status(403).json({ success: false, error: 'Only a current guardian can add another guardian' });
        }

        const guardianId = req.body?.user_id;
        if (!isUuid(guardianId)) {
            return res.status(400).json({ success: false, error: 'user_id is required' });
        }
        if (existing.includes(guardianId)) {
            return res.status(400).json({ success: false, error: 'Already a guardian of this child' });
        }

        const guardian = await query(
            "SELECT id FROM users WHERE id = $1 AND family_id = $2 AND role <> 'child'",
            [guardianId, req.familyId]
        );
        if (!guardian.rows[0]) {
            return res.status(400).json({ success: false, error: 'A guardian must be an adult in this family' });
        }

        await query(
            'INSERT INTO guardianships (guardian_id, child_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
            [guardianId, row.linked_user_id]
        );
        res.json({ success: true, message: 'Guardian added' });
    } catch (error) {
        console.error('Add guardian error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

export default router;