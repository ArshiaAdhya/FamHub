import { Router, Response } from 'express';
import { query } from '../db';
import { authMiddleware, requireParent, AuthRequest } from '../middleware/auth';
import { toNullIfEmpty } from '../lib/normalize';
import { isGuardianOf, getGuardianIds } from '../lib/guardianship';
import { isUuid } from '../lib/rewards';
import { allowanceFor, computeGroupSummary, computePersonalSummary, currentMonthStart } from '../lib/budgetSummary';
import * as groups from '../lib/budgetGroups';
import * as proposals from '../lib/budgetProposals';

const router = Router();
router.use(authMiddleware);

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function monthStart(raw: unknown): string | null {
    const month = typeof raw === 'string' ? raw : new Date().toISOString().slice(0, 7);
    return MONTH_RE.test(month) ? `${month}-01` : null;
}

/** Whose budget may this request read: the caller's own, or a child they guard. Writes are always own-only. */
async function readableOwner(req: AuthRequest, requested: unknown): Promise<string | null> {
    if (requested === undefined || requested === null || requested === '') return req.actualUserId!;
    if (!isUuid(requested)) return null;
    if (requested === req.actualUserId) return requested;
    return (await isGuardianOf(req.actualUserId!, requested)) ? requested : null;
}

const handle =
    (fn: (req: AuthRequest, res: Response) => Promise<unknown>) => async (req: AuthRequest, res: Response) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof groups.BudgetError) {
                return res.status(400).json({ success: false, error: error.message });
            }
            console.error('Budget error:', error);
            res.status(500).json({ success: false, error: 'Internal server error' });
        }
    };

const round2 = (n: number) => Math.round(n * 100) / 100;

// List transactions for a month (any family member can read)
router.get('/transactions', handle(async (req, res) => {
    const start = monthStart(req.query.month);
    if (!start) return res.status(400).json({ success: false, error: 'Invalid month (use YYYY-MM)' });
    const ownerId = await readableOwner(req, req.query.owner_id);
    if (!ownerId) return res.status(403).json({ success: false, error: 'Not authorized to view this budget' });

    const result = await query(
        `SELECT id, owner_id, type, amount, category, description, date, created_at
         FROM budget_transactions
         WHERE owner_id = $1 AND date >= $2::date AND date < ($2::date + INTERVAL '1 month')
         ORDER BY date DESC, created_at DESC`,
        [ownerId, start]
    );
    res.json({ success: true, data: result.rows });
}));

// Add a transaction (parents only)
router.post('/transactions', handle(async (req, res) => {
    const { type, amount, category, description, date } = req.body ?? {};

    if (type !== 'expense' && type !== 'income') {
        return res.status(400).json({ success: false, error: 'Type must be expense or income' });
    }
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0 || value > 9999999999) {
        return res.status(400).json({ success: false, error: 'Amount must be a positive number' });
    }
    const cleanedCategory = typeof category === 'string' && category.trim() ? category.trim().slice(0, 50) : 'Other';
    const cleanedDate = toNullIfEmpty(date);
    if (cleanedDate !== null && cleanedDate !== undefined && !DATE_RE.test(String(cleanedDate))) {
        return res.status(400).json({ success: false, error: 'Date must be YYYY-MM-DD' });
    }

    const result = await query(
        `INSERT INTO budget_transactions (owner_id, created_by, type, amount, category, description, date)
         VALUES ($1, $1, $2, $3, $4, $5, COALESCE($6::date, CURRENT_DATE))
         RETURNING id, owner_id, type, amount, category, description, date, created_at`,
        [req.actualUserId, type, value, cleanedCategory, toNullIfEmpty(description), cleanedDate ?? null]
    );
    res.json({ success: true, data: result.rows[0] });
}));

// Delete a transaction (parents only)
router.delete('/transactions/:id', handle(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ success: false, error: 'Transaction not found' });
    const result = await query('DELETE FROM budget_transactions WHERE id = $1 AND owner_id = $2 RETURNING id', [
        req.params.id,
        req.actualUserId,
    ]);
    if (result.rows.length === 0) return res.status(404).json({ success: false, error: 'Transaction not found' });
    res.json({ success: true, message: 'Transaction deleted' });
}));

// Monthly summary: totals plus spending vs limit per category
router.get('/summary', handle(async (req, res) => {
    const start = monthStart(req.query.month);
    if (!start) return res.status(400).json({ success: false, error: 'Invalid month (use YYYY-MM)' });
    const ownerId = await readableOwner(req, req.query.owner_id);
    if (!ownerId) return res.status(403).json({ success: false, error: 'Not authorized to view this budget' });

    const summary = await computePersonalSummary(ownerId, start);

    // A child's own view shows their allowance separately from income.
    let allowance: number | null = null;
    if (ownerId === req.actualUserId && (await getGuardianIds(ownerId)).length > 0) {
        allowance = await allowanceFor([ownerId], start);
    }
    res.json({ success: true, data: { ...summary, allowance } });
}));

// Set or update a monthly limit for a category (parents only)
router.put('/limits', handle(async (req, res) => {
    const { category, monthly_limit } = req.body ?? {};
    const cleanedCategory = typeof category === 'string' ? category.trim().slice(0, 50) : '';
    const value = Number(monthly_limit);
    if (!cleanedCategory) return res.status(400).json({ success: false, error: 'Category is required' });
    if (!Number.isFinite(value) || value <= 0 || value > 9999999999) {
        return res.status(400).json({ success: false, error: 'Limit must be a positive number' });
    }
    const result = await query(
        `INSERT INTO budget_limits (owner_id, category, monthly_limit) VALUES ($1, $2, $3)
         ON CONFLICT (owner_id, category) DO UPDATE SET monthly_limit = EXCLUDED.monthly_limit
         RETURNING category, monthly_limit`,
        [req.actualUserId, cleanedCategory, value]
    );
    res.json({ success: true, data: result.rows[0] });
}));

// Remove a category limit (parents only)
router.delete('/limits/:category', handle(async (req, res) => {
    await query('DELETE FROM budget_limits WHERE owner_id = $1 AND category = $2', [req.actualUserId, req.params.category]);
    res.json({ success: true, message: 'Limit removed' });
}));

// ── Allowance (guardians only; a child never reaches these) ──────────────────

router.get('/allowance/:childId', handle(async (req, res) => {
    const { childId } = req.params;
    if (!isUuid(childId) || !(await isGuardianOf(req.actualUserId!, childId))) {
        return res.status(403).json({ success: false, error: 'Not a guardian of this child' });
    }
    const [amount, proposal, guardians] = await Promise.all([
        allowanceFor([childId], currentMonthStart()),
        proposals.pendingAllowance(childId),
        getGuardianIds(childId),
    ]);
    res.json({ success: true, data: { amount, proposal, guardian_count: guardians.length } });
}));

router.post('/allowance/:childId', handle(async (req, res) => {
    const { childId } = req.params;
    if (!isUuid(childId) || !(await isGuardianOf(req.actualUserId!, childId))) {
        return res.status(403).json({ success: false, error: 'Not a guardian of this child' });
    }
    const amount = proposals.validAmount(req.body?.amount);
    if (amount === null) return res.status(400).json({ success: false, error: 'Enter a valid, non-negative amount' });

    const requested = Number(req.body?.expires_in_hours);
    const hours = Number.isFinite(requested) && requested > 0 && requested <= 24 * 30 ? requested : 72;

    res.json({ success: true, data: await proposals.proposeAllowance(childId, amount, req.actualUserId!, hours) });
}));

// ── Proposals (allowance changes and group joins) ────────────────────────────

router.post('/proposals/:id/approve', handle(async (req, res) => {
    if (!isUuid(req.params.id)) return res.status(404).json({ success: false, error: 'Proposal not found' });
    const result = await proposals.approve(req.params.id, req.actualUserId!);
    if (!result) return res.status(404).json({ success: false, error: 'Proposal not found' });
    res.json({ success: true, data: result });
}));

for (const [action, fn] of [['veto', proposals.veto], ['withdraw', proposals.withdraw]] as const) {
    router.post(`/proposals/:id/${action}`, handle(async (req, res) => {
        if (!isUuid(req.params.id) || !(await fn(req.params.id, req.actualUserId!))) {
            return res.status(404).json({ success: false, error: 'Proposal not found' });
        }
        res.json({ success: true });
    }));
}

// ── Budget group ─────────────────────────────────────────────────────────────

router.get('/group', handle(async (req, res) => {
    const membership = await groups.getMembership(req.actualUserId!);
    if (!membership) return res.json({ success: true, data: null });

    const [group, members, pending] = await Promise.all([
        query('SELECT id, name FROM budget_groups WHERE id = $1', [membership.group_id]),
        groups.getMembers(membership.group_id),
        proposals.pendingJoins(membership.group_id),
    ]);
    res.json({
        success: true,
        data: {
            group: group.rows[0],
            membership: { share_entries: membership.share_entries, leaves_at: membership.leaves_at },
            members,
            pending,
        },
    });
}));

router.post('/group', handle(async (req, res) => {
    const group = await groups.createGroup(req.actualUserId!, toNullIfEmpty(req.body?.name));
    res.json({ success: true, data: group });
}));

router.post('/group/invite', handle(async (req, res) => {
    const candidateId = req.body?.candidate_id;
    if (!isUuid(candidateId)) return res.status(400).json({ success: false, error: 'candidate_id is required' });

    const candidate = await query("SELECT id FROM users WHERE id = $1 AND family_id = $2 AND role <> 'child'", [
        candidateId,
        req.familyId,
    ]);
    if (!candidate.rows[0]) return res.status(400).json({ success: false, error: 'Choose an adult in your family' });

    const membership = await groups.getMembership(req.actualUserId!);
    if (!membership) return res.status(400).json({ success: false, error: 'Start a budget group first' });

    res.json({ success: true, data: await proposals.proposeJoin(membership.group_id, candidateId, req.actualUserId!) });
}));

router.post('/group/leave', handle(async (req, res) => {
    res.json({ success: true, data: await groups.scheduleLeave(req.actualUserId!) });
}));

router.post('/group/leave/cancel', handle(async (req, res) => {
    if (!(await groups.cancelLeave(req.actualUserId!))) {
        return res.status(400).json({ success: false, error: 'No pending departure to cancel' });
    }
    res.json({ success: true });
}));

router.put('/group/share', handle(async (req, res) => {
    await groups.setShare(req.actualUserId!, Boolean(req.body?.share_entries));
    res.json({ success: true });
}));

router.get('/group/summary', handle(async (req, res) => {
    const start = monthStart(req.query.month);
    if (!start) return res.status(400).json({ success: false, error: 'Invalid month (use YYYY-MM)' });

    const membership = await groups.getMembership(req.actualUserId!);
    if (!membership) return res.status(404).json({ success: false, error: 'Not in a budget group' });

    const members = await groups.getMembers(membership.group_id);
    const totals = await computeGroupSummary(members.map((m) => m.user_id as string), start);

    // Lines are visible only on mutual opt-in: you share, and they share.
    let sharedEntries: unknown[] | null = null;
    if (membership.share_entries) {
        const sharingIds = members
            .filter((m) => m.share_entries && m.user_id !== req.actualUserId)
            .map((m) => m.user_id as string);
        sharedEntries =
            sharingIds.length === 0
                ? []
                : (
                      await query(
                          `SELECT t.id, t.owner_id, u.name AS owner_name, t.type, t.amount, t.category,
                                  t.description, t.date, t.created_at
                           FROM budget_transactions t JOIN users u ON u.id = t.owner_id
                           WHERE t.owner_id = ANY($1::uuid[])
                             AND t.date >= $2::date AND t.date < ($2::date + INTERVAL '1 month')
                           ORDER BY t.date DESC, t.created_at DESC`,
                          [sharingIds, start]
                      )
                  ).rows;
    }

    res.json({ success: true, data: { ...totals, shared_entries: sharedEntries } });
}));

export default router;
