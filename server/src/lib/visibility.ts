/**
 * The "can the acting member see this row" fragment, reused by every
 * hideable, family-scoped table (tasks, shopping_items, appointments,
 * meal_plans). $<fam> = family id, $<actor> = req.actualUserId.
 */
export const visibilitySql = (
    table: string,
    famParam: number,
    actorParam: number,
    creatorColumn: string = 'created_by'
) => `
    ${table}.family_id = $${famParam}
    AND (
        ${table}.${creatorColumn} = $${actorParam}
        OR NOT ($${actorParam} = ANY(${table}.hidden_from))
        OR ${table}.${creatorColumn} IN (SELECT child_id FROM guardianships WHERE guardian_id = $${actorParam})
    )
`;

/**
 * Enforce "a child can never hide an item from their own guardians" at the
 * data layer, regardless of what the client sends.
 */
export const sanitizeHiddenFrom = async (
    query: (text: string, params?: any[]) => Promise<{ rows: any[] }>,
    creatorId: string,
    requested: string[]
): Promise<string[]> => {
    const guardians = await query('SELECT guardian_id FROM guardianships WHERE child_id = $1', [creatorId]);
    const guardianIds = new Set(guardians.rows.map((r) => r.guardian_id as string));
    return [...new Set(requested)].filter((id) => id !== creatorId && !guardianIds.has(id));
};