import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config/loadEnv';
import { query } from '../db';

export interface AuthRequest extends Request {
    /** Effective family-owner user ID — used by all data queries */
    userId?: string;
    /** Actual logged-in user's ID (may differ from userId when the user is a family member) */
    actualUserId?: string;
    /** True when the logged-in user IS the family owner (or a standalone user) */
    isOwner?: boolean;
    /** Same value as userId, used explicitly for access control */
    familyId?: string;
}

export const authMiddleware = (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
        const authHeader = req.headers.authorization;
        const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

        if (!token) {
            return res.status(401).json({ success: false, error: 'No token provided' });
        }

        const decoded = jwt.verify(token, getJwtSecret()) as { userId: string; familyId?: string };
        req.actualUserId = decoded.userId;
        req.userId = decoded.familyId ?? decoded.userId;
        req.familyId = decoded.familyId;
        req.isOwner = !decoded.familyId || decoded.familyId === decoded.userId;
        next();
    } catch (error) {
        return res.status(401).json({ success: false, error: 'Invalid token' });
    }
};

export const generateToken = (userId: string, familyId?: string): string => {
    return jwt.sign({ userId, familyId: familyId ?? userId }, getJwtSecret(), { expiresIn: '7d' });
};

/**
 * Authoritative (DB-backed) check: is the logged-in account a parent?
 * Used by routes that change behaviour for child accounts
 * without rejecting the request outright (e.g. task completion → approval).
 */
export const isParentAccount = async (actualUserId: string | undefined): Promise<boolean> => {
    const result = await query('SELECT role FROM users WHERE id = $1', [actualUserId]);
    const row = result.rows[0] as { role?: string } | undefined;
    return !!row && row.role !== 'child';
};

/**
 * Restrict a route to "parent" accounts. Accounts with the "child"
 * role get read-only access and are rejected on write operations guarded by this.
 * Must run after authMiddleware.
 */
export const requireParent = async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
    	if (await isParentAccount(req.actualUserId)) return next();
        return res.status(403).json({ success: false, error: 'This action is restricted to adults.' });
    } catch {
        return res.status(500).json({ success: false, error: 'Internal server error' });
    }
};