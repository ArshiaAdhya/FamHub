import { query } from '../db';
import { getGuardianIds } from './guardianship';
import { BudgetError, getMembers, getMembership } from './budgetGroups';
import { currentMonthStart } from './budgetSummary';

const MAX_ALLOWANCE = 999999;
const JOIN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const validAmount = (value: unknown): number | null => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > MAX_ALLOWANCE) return null;
    return Math.round(n * 100) / 100;
};

const expireStale = () =>
    query("UPDATE budget_proposals SET status = 'expired', decided_at = NOW() WHERE status = 'pending' AND expires_at <= NOW()");

/** Who has to agree: a child's guardians, or the current members of the group. */
const electorate = async (proposal: any): Promise<string[]> => {
    if (proposal.kind === 'allowance') return getGuardianIds(proposal.subject_id);
    return (await getMembers(proposal.group_id)).map((m) => m.user_id as string);
};

const applyAllowance = (childId: string, amount: number) =>
    query(
        `INSERT INTO child_allowances (child_id, effective_from, monthly_amount) VALUES ($1, $2::date, $3)
         ON CONFLICT (child_id, effective_from) DO UPDATE SET monthly_amount = EXCLUDED.monthly_amount`,
        [childId, currentMonthStart(), amount]
    );

const finish = async (proposal: any): Promise<boolean> => {
    if (proposal.kind === 'allowance') {
        await applyAllowance(proposal.subject_id, Number(proposal.amount));
    } else {
        if (await getMembership(proposal.subject_id)) {
            await query("UPDATE budget_proposals SET status = 'withdrawn', decided_at = NOW() WHERE id = $1", [proposal.id]);
            return false;
        }
        await query('INSERT INTO budget_group_members (group_id, user_id) VALUES ($1, $2)', [
            proposal.group_id,
            proposal.subject_id,
        ]);
    }
    await query("UPDATE budget_proposals SET status = 'approved', decided_at = NOW() WHERE id = $1", [proposal.id]);
    return true;
};

const insertProposal = async (
    kind: 'allowance' | 'join',
    groupId: string | null,
    subjectId: string,
    amount: number | null,
    proposerId: string,
    expiresAt: Date,
    duplicateMessage: string
) => {
    await expireStale();
    try {
        const inserted = await query(
            `INSERT INTO budget_proposals (kind, group_id, subject_id, amount, proposed_by, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [kind, groupId, subjectId, amount, proposerId, expiresAt.toISOString()]
        );
        // The proposer agrees with their own proposal.
        await query('INSERT INTO budget_proposal_votes (proposal_id, user_id) VALUES ($1, $2)', [
            inserted.rows[0].id,
            proposerId,
        ]);
        return inserted.rows[0];
    } catch (error: any) {
        if (error?.code === '23505') throw new BudgetError(duplicateMessage);
        throw error;
    }
};

/** A sole guardian's change applies at once; otherwise it needs every guardian. */
export const proposeAllowance = async (childId: string, amount: number, proposerId: string, hours: number) => {
    const guardians = await getGuardianIds(childId);
    if (guardians.length <= 1) {
        await applyAllowance(childId, amount);
        return { applied: true };
    }
    await insertProposal(
        'allowance', null, childId, amount, proposerId,
        new Date(Date.now() + hours * 60 * 60 * 1000),
        'A change is already pending for this child'
    );
    return { applied: false };
};

export const proposeJoin = async (groupId: string, candidateId: string, proposerId: string) => {
    if (await getMembership(candidateId)) throw new BudgetError('That person already belongs to a budget group');
    const members = await getMembers(groupId);
    if (!members.some((m) => m.user_id === proposerId)) throw new BudgetError('Only a member can invite someone');

    const proposal = await insertProposal(
        'join', groupId, candidateId, null, proposerId,
        new Date(Date.now() + JOIN_TTL_MS),
        'An invitation is already pending for that person'
    );
    // A one-person group needs nobody else's agreement.
    if (members.length === 1) return { applied: await finish(proposal) };
    return { applied: false };
};

const loadForVoter = async (proposalId: string, userId: string) => {
    await expireStale();
    const result = await query("SELECT * FROM budget_proposals WHERE id = $1 AND status = 'pending'", [proposalId]);
    const proposal = result.rows[0];
    if (!proposal) return null;
    const voters = await electorate(proposal);
    return voters.includes(userId) ? { proposal, voters } : null;
};

export const approve = async (proposalId: string, userId: string) => {
    const loaded = await loadForVoter(proposalId, userId);
    if (!loaded) return null;

    await query('INSERT INTO budget_proposal_votes (proposal_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        proposalId,
        userId,
    ]);
    const votes = await query('SELECT user_id FROM budget_proposal_votes WHERE proposal_id = $1', [proposalId]);
    const agreed = new Set(votes.rows.map((r) => r.user_id as string));
    if (!loaded.voters.every((id) => agreed.has(id))) return { applied: false };
    return { applied: await finish(loaded.proposal) };
};

/** Any one veto cancels the change; the previous state stays. */
export const veto = async (proposalId: string, userId: string): Promise<boolean> => {
    const loaded = await loadForVoter(proposalId, userId);
    if (!loaded) return false;
    await query("UPDATE budget_proposals SET status = 'vetoed', decided_at = NOW() WHERE id = $1", [proposalId]);
    return true;
};

export const withdraw = async (proposalId: string, userId: string): Promise<boolean> => {
    const result = await query(
        `UPDATE budget_proposals SET status = 'withdrawn', decided_at = NOW()
         WHERE id = $1 AND status = 'pending' AND proposed_by = $2 RETURNING id`,
        [proposalId, userId]
    );
    return result.rows.length > 0;
};

const pendingQuery = (condition: string) => `
    SELECT p.id, p.kind, p.subject_id, s.name AS subject_name, p.amount,
           p.proposed_by, pb.name AS proposed_by_name, p.expires_at,
           COALESCE(ARRAY_AGG(v.user_id) FILTER (WHERE v.user_id IS NOT NULL), '{}') AS approved_by
    FROM budget_proposals p
    JOIN users s ON s.id = p.subject_id
    LEFT JOIN users pb ON pb.id = p.proposed_by
    LEFT JOIN budget_proposal_votes v ON v.proposal_id = p.id
    WHERE p.status = 'pending' AND p.expires_at > NOW() AND ${condition}
    GROUP BY p.id, s.name, pb.name
    ORDER BY p.created_at DESC`;

export const pendingAllowance = async (childId: string) => {
    await expireStale();
    const result = await query(pendingQuery("p.kind = 'allowance' AND p.subject_id = $1"), [childId]);
    return result.rows[0] ?? null;
};

export const pendingJoins = async (groupId: string) => {
    await expireStale();
    const result = await query(pendingQuery("p.kind = 'join' AND p.group_id = $1"), [groupId]);
    return result.rows;
};