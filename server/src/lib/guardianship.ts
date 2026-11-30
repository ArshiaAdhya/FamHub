import { query } from '../db';

export const isGuardianOf = async (guardianId: string, childId: string): Promise<boolean> => {
    const result = await query(
        'SELECT 1 FROM guardianships WHERE guardian_id = $1 AND child_id = $2',
        [guardianId, childId]
    );
    return result.rows.length > 0;
};

export const getGuardianIds = async (childId: string): Promise<string[]> => {
    const result = await query('SELECT guardian_id FROM guardianships WHERE child_id = $1', [childId]);
    return result.rows.map((r) => r.guardian_id as string);
};

export const guardianCount = async (childId: string): Promise<number> => {
    const result = await query('SELECT COUNT(*)::int AS n FROM guardianships WHERE child_id = $1', [childId]);
    return result.rows[0]?.n ?? 0;
};

export const getWardIds = async (guardianId: string): Promise<string[]> => {
    const result = await query('SELECT child_id FROM guardianships WHERE guardian_id = $1', [guardianId]);
    return result.rows.map((r) => r.child_id as string);
};