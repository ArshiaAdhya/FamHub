import { query } from '../db';
import { getWardIds } from './guardianship';

export const round2 = (n: number) => Math.round(n * 100) / 100;

export const currentMonthStart = () => `${new Date().toISOString().slice(0, 7)}-01`;

/** Total monthly allowance of these children as of a month (latest change on or before it). */
export const allowanceFor = async (childIds: string[], monthStart: string): Promise<number> => {
    if (childIds.length === 0) return 0;
    const result = await query(
        `SELECT COALESCE(SUM(a.monthly_amount), 0) AS total
         FROM unnest($1::uuid[]) AS c(child_id)
         CROSS JOIN LATERAL (
             SELECT monthly_amount FROM child_allowances
             WHERE child_id = c.child_id AND effective_from <= $2::date
             ORDER BY effective_from DESC LIMIT 1
         ) a`,
        [childIds, monthStart]
    );
    return Number(result.rows[0].total) || 0;
};

const totalsFor = async (ownerIds: string[], monthStart: string) => {
    const result = await query(
        `SELECT type, category, SUM(amount) AS total
         FROM budget_transactions
         WHERE owner_id = ANY($1::uuid[]) AND date >= $2::date AND date < ($2::date + INTERVAL '1 month')
         GROUP BY type, category`,
        [ownerIds, monthStart]
    );
    let income = 0;
    let expenses = 0;
    const spent = new Map<string, number>();
    for (const row of result.rows) {
        const total = Number(row.total) || 0;
        if (row.type === 'income') {
            income += total;
        } else {
            expenses += total;
            spent.set(row.category, (spent.get(row.category) ?? 0) + total);
        }
    }
    return { income, expenses, spent };
};

/**
 * One account's own budget for a month. A guardian's budget also carries the
 * allowance they hand out as an "Allowance" expense; a child's own summary
 * never does (it is the guardian's spending, not the child's income).
 */
export const computePersonalSummary = async (ownerId: string, monthStart: string) => {
    const totals = await totalsFor([ownerId], monthStart);
    let expenses = totals.expenses;

    const allowance = await allowanceFor(await getWardIds(ownerId), monthStart);
    if (allowance > 0) {
        expenses += allowance;
        totals.spent.set('Allowance', (totals.spent.get('Allowance') ?? 0) + allowance);
    }

    const limits = await query('SELECT category, monthly_limit FROM budget_limits WHERE owner_id = $1', [ownerId]);
    const limitByCategory = new Map<string, number>();
    for (const row of limits.rows) limitByCategory.set(row.category, Number(row.monthly_limit));

    const categories = new Set([...totals.spent.keys(), ...limitByCategory.keys()]);
    const byCategory = [...categories]
        .map((category) => ({
            category,
            spent: round2(totals.spent.get(category) ?? 0),
            limit: limitByCategory.get(category) ?? null,
        }))
        .sort((a, b) => b.spent - a.spent);

    return {
        month: monthStart.slice(0, 7),
        income: round2(totals.income),
        expenses: round2(expenses),
        balance: round2(totals.income - expenses),
        byCategory,
    };
};

/** Combined total of a group. Each child's allowance is counted once, even with two guardians inside. */
export const computeGroupSummary = async (memberIds: string[], monthStart: string) => {
    const totals = await totalsFor(memberIds, monthStart);
    const wards = await query('SELECT DISTINCT child_id FROM guardianships WHERE guardian_id = ANY($1::uuid[])', [
        memberIds,
    ]);
    const allowance = await allowanceFor(wards.rows.map((r) => r.child_id as string), monthStart);
    const expenses = totals.expenses + allowance;
    return {
        month: monthStart.slice(0, 7),
        income: round2(totals.income),
        expenses: round2(expenses),
        balance: round2(totals.income - expenses),
    };
};