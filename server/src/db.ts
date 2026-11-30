import { Pool, types } from 'pg';
import { loadEnv } from './config/loadEnv';


loadEnv();

// Return DATE columns as plain 'YYYY-MM-DD' strings instead of JS Date objects.
types.setTypeParser(1082, (val: string) => val);
types.setTypeParser(1700, (value) => parseFloat(value));

if (!process.env.POSTGRES_PASSWORD) {
    if (process.env.NODE_ENV === 'production') {
        console.error('POSTGRES_PASSWORD is not set. Refusing to start in production with the default password.');
        process.exit(1);
    }
    console.warn('POSTGRES_PASSWORD is not set — falling back to default (development only).');
}

const pool = new Pool({
    host: process.env.POSTGRES_HOST || 'localhost',
    port: parseInt(process.env.POSTGRES_PORT || '5432'),
    database: process.env.POSTGRES_DB || 'famhub',
    user: process.env.POSTGRES_USER || 'famhub',
    password: process.env.POSTGRES_PASSWORD || 'changeme',
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
});

pool.on('error', (err) => {
    console.error('Unexpected error on idle client', err);
    process.exit(-1);
});

export const query = async (text: string, params?: any[]) => {
    try {
        return await pool.query(text, params);
    } catch (error) {
        console.error('DB query error:', error);
        throw error;
    }
};

// Several rows must succeed or fail together
export const withTransaction = async <T>(
    fn: (q: (text: string, params?: any[]) => Promise<any>) => Promise<T>
): Promise<T> => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await fn((text, params) => client.query(text, params));
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
};

export const runMigrations = async () => {
    const migrations = [
        'CREATE EXTENSION IF NOT EXISTS "uuid-ossp"',
        // Base users table
        `CREATE TABLE IF NOT EXISTS users (
            id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            email VARCHAR(255) UNIQUE NOT NULL,
            password_hash VARCHAR(255) NOT NULL,
            name VARCHAR(255) NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        // Migration 002: family account sharing — needed because register/login
        // below compute an ownerId and read family_owner_id.
        'ALTER TABLE users ADD COLUMN IF NOT EXISTS family_owner_id UUID REFERENCES users(id) ON DELETE SET NULL',
        `CREATE TABLE IF NOT EXISTS family_invites (
            id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            owner_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token VARCHAR(64) UNIQUE NOT NULL,
            invitee_email TEXT,
            status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
            expires_at TIMESTAMP NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        'CREATE INDEX IF NOT EXISTS idx_family_invites_token ON family_invites(token)',
        'CREATE INDEX IF NOT EXISTS idx_family_invites_owner ON family_invites(owner_id)',
        "ALTER TABLE family_invites ADD COLUMN IF NOT EXISTS role VARCHAR(20) NOT NULL DEFAULT 'parent'",
        // Migration 003: parent / child role.
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(20) DEFAULT 'parent'",
        // Migration 004: configurable currency.
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS currency VARCHAR(3) DEFAULT 'INR'",
        // Migration 006: profile photo as a data URL.
        'ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT',
        // Migration 009: per-user interface language.
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS language VARCHAR(8) NOT NULL DEFAULT 'en'",
        // From the regional-preferences migration.
        'ALTER TABLE users ADD COLUMN IF NOT EXISTS week_start_day SMALLINT CHECK (week_start_day BETWEEN 1 AND 7)',
        // Migration: family-wide optional-module toggles.
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_modules TEXT NOT NULL DEFAULT '[]'",
        // Migration 019: password reset by email link.
        `CREATE TABLE IF NOT EXISTS password_resets (
            id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_hash VARCHAR(64) NOT NULL,
            expires_at TIMESTAMPTZ NOT NULL,
            used_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ DEFAULT now()
        )`,
        'CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id)',
        'CREATE UNIQUE INDEX IF NOT EXISTS idx_password_resets_token_hash ON password_resets(token_hash)',
        `CREATE TABLE IF NOT EXISTS tasks (
            id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            title VARCHAR(255) NOT NULL,
            description TEXT,
            is_completed BOOLEAN DEFAULT FALSE,
            due_date TIMESTAMP,
            frequency VARCHAR(50),
            priority VARCHAR(50),
            completed_at TIMESTAMP,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        'CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON tasks(user_id)',
        'CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date)',
        `CREATE TABLE IF NOT EXISTS family_members (
            id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name VARCHAR(255) NOT NULL,
            role VARCHAR(50) NOT NULL DEFAULT 'Other',
            birth_date DATE,
            color VARCHAR(7) NOT NULL DEFAULT '#3B82F6',
            allergies TEXT,
            medications TEXT,
            emergency_contact_name TEXT,
            emergency_contact_phone TEXT,
            notes TEXT,
            avatar_url TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )`,
        'CREATE INDEX IF NOT EXISTS idx_family_members_user_id ON family_members(user_id)',
        `CREATE TABLE IF NOT EXISTS shopping_items (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            quantity NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
            unit TEXT,
            price NUMERIC(10, 2) CHECK (price IS NULL OR price >= 0),
            category TEXT NOT NULL DEFAULT 'Other',
            notes TEXT,
            checked BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );`,
        'CREATE INDEX IF NOT EXISTS idx_shopping_items_user ON shopping_items(user_id);',
        `CREATE TABLE IF NOT EXISTS appointments (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            member_id UUID REFERENCES family_members(id) ON DELETE SET NULL,
            title TEXT NOT NULL,
            description TEXT,
            location TEXT,
            start_time TIMESTAMPTZ NOT NULL,
            end_time TIMESTAMPTZ NOT NULL,
            color TEXT NOT NULL DEFAULT '#3b82f6',
            reminder_minutes INTEGER,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CHECK (end_time > start_time)
        );`,
        `CREATE TABLE IF NOT EXISTS meal_plans (
            id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            date DATE NOT NULL,
            meal_type VARCHAR(50) NOT NULL,
            custom_meal TEXT,
            notes TEXT,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(user_id, date, meal_type)
        )`,
        'CREATE INDEX IF NOT EXISTS idx_meal_plans_user_id ON meal_plans(user_id)',
        'CREATE INDEX IF NOT EXISTS idx_meal_plans_date ON meal_plans(date)',

        `CREATE TABLE IF NOT EXISTS budget_transactions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_by UUID REFERENCES users(id) ON DELETE SET NULL,
            type VARCHAR(10) NOT NULL CHECK (type IN ('expense', 'income')),
            amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
            category TEXT NOT NULL DEFAULT 'Other',
            description TEXT,
            date DATE NOT NULL DEFAULT CURRENT_DATE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        'CREATE INDEX IF NOT EXISTS idx_budget_transactions_user_date ON budget_transactions(user_id, date)',
        `CREATE TABLE IF NOT EXISTS budget_limits (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            category TEXT NOT NULL,
            monthly_limit NUMERIC(12, 2) NOT NULL CHECK (monthly_limit > 0),
            UNIQUE (user_id, category)
        )`,
        
        `CREATE TABLE IF NOT EXISTS notes (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            is_private BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        'CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id)',

        // Rewards: points for tasks, approved by a parent.
        'ALTER TABLE tasks ADD COLUMN IF NOT EXISTS points INTEGER NOT NULL DEFAULT 0',
        'ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES family_members(id) ON DELETE SET NULL',
        'ALTER TABLE tasks ADD COLUMN IF NOT EXISTS pending_approval BOOLEAN NOT NULL DEFAULT FALSE',
        `CREATE TABLE IF NOT EXISTS reward_transactions (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            member_id UUID NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
            task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
            points INTEGER NOT NULL CHECK (points <> 0),
            type VARCHAR(10) NOT NULL CHECK (type IN ('earned', 'redeemed', 'adjusted')),
            note TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        'CREATE INDEX IF NOT EXISTS idx_reward_tx_user_member ON reward_transactions(user_id, member_id)',
        "CREATE UNIQUE INDEX IF NOT EXISTS idx_reward_tx_task_earned ON reward_transactions(task_id) WHERE type = 'earned'",
        // Migration: families table. Today a "family" is implicitly "an owner's id
        // plus anyone whose family_owner_id points at it" — that only supports one
        // head of household. This table makes the family itself a first-class row
        // so several adults can be equal HoHs of the same family.
        `CREATE TABLE IF NOT EXISTS families (
            id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            name VARCHAR(255),
            created_at TIMESTAMPTZ DEFAULT NOW()
        )`,
        'ALTER TABLE users ADD COLUMN IF NOT EXISTS family_id UUID REFERENCES families(id) ON DELETE RESTRICT',
        
        // Backfill: one families row per existing owner-group. Idempotent — only
        // touches users whose family_id is still NULL.
        `DO $$
        DECLARE
            owner RECORD;
            new_family_id UUID;
        BEGIN
            FOR owner IN SELECT id FROM users WHERE family_owner_id IS NULL AND family_id IS NULL LOOP
                INSERT INTO families (id) VALUES (uuid_generate_v4()) RETURNING id INTO new_family_id;
                UPDATE users SET family_id = new_family_id WHERE id = owner.id;
                UPDATE users SET family_id = new_family_id WHERE family_owner_id = owner.id;
            END LOOP;
        END $$`,
        
        // Migration: guardianships (many-to-many).
        `CREATE TABLE IF NOT EXISTS guardianships (
            id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
            guardian_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            child_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ DEFAULT NOW(),
            UNIQUE (guardian_id, child_id)
        )`,
        'CREATE INDEX IF NOT EXISTS idx_guardianships_guardian ON guardianships(guardian_id)',
        'CREATE INDEX IF NOT EXISTS idx_guardianships_child ON guardianships(child_id)',
        
        `INSERT INTO guardianships (guardian_id, child_id)
         SELECT u.family_owner_id, u.id FROM users u
         WHERE u.role = 'child' AND u.family_owner_id IS NOT NULL
         ON CONFLICT (guardian_id, child_id) DO NOTHING`,
         'ALTER TABLE tasks ADD COLUMN IF NOT EXISTS family_id UUID REFERENCES families(id)',
         'ALTER TABLE tasks ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id)',
         'ALTER TABLE tasks ADD COLUMN IF NOT EXISTS hidden_from UUID[] NOT NULL DEFAULT \'{}\'',
         // Backfill: old user_id already meant "family scope" — map it through the
         // new family_id. created_by is unknowable for pre-existing rows, so
         // attribute them to the family's original owner (harmless: hidden_from
         // starts empty, so nothing becomes invisible because of this default).
         `UPDATE tasks t SET family_id = u.family_id, created_by = COALESCE(t.created_by, u.id)
          FROM users u WHERE u.id = t.user_id AND t.family_id IS NULL`,

         // Migrations for shopping table
         'ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS family_id UUID REFERENCES families(id)',
         'ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id)',
         'ALTER TABLE shopping_items ADD COLUMN IF NOT EXISTS hidden_from UUID[] NOT NULL DEFAULT \'{}\'',
         `UPDATE shopping_items t SET family_id = u.family_id, created_by = COALESCE(t.created_by, u.id)
          FROM users u WHERE u.id = t.user_id AND t.family_id IS NULL`,

         'ALTER TABLE appointments ADD COLUMN IF NOT EXISTS family_id UUID REFERENCES families(id)',
         'ALTER TABLE appointments ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id)',
         'ALTER TABLE appointments ADD COLUMN IF NOT EXISTS hidden_from UUID[] NOT NULL DEFAULT \'{}\'',
         `UPDATE appointments t SET family_id = u.family_id, created_by = COALESCE(t.created_by, u.id)
          FROM users u WHERE u.id = t.user_id AND t.family_id IS NULL`,

          'ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS family_id UUID REFERENCES families(id)',
          'ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES users(id)',
          'ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS hidden_from UUID[] NOT NULL DEFAULT \'{}\'',
          `UPDATE meal_plans t SET family_id = u.family_id, created_by = COALESCE(t.created_by, u.id)
            FROM users u WHERE u.id = t.user_id AND t.family_id IS NULL`,
          // The weekly plan has one entry per family per slot, not one per member.
          'ALTER TABLE meal_plans DROP CONSTRAINT IF EXISTS meal_plans_user_id_date_meal_type_key',
          `DO $$ BEGIN
              IF NOT EXISTS (
                  SELECT 1 FROM pg_constraint WHERE conname = 'meal_plans_family_date_meal_type_key'
              ) THEN
                  ALTER TABLE meal_plans ADD CONSTRAINT meal_plans_family_date_meal_type_key UNIQUE (family_id, date, meal_type);
              END IF;
          END $$`,

          'ALTER TABLE notes ADD COLUMN IF NOT EXISTS family_id UUID REFERENCES families(id)',
          'ALTER TABLE notes ADD COLUMN IF NOT EXISTS hidden_from UUID[] NOT NULL DEFAULT \'{}\'',
          `UPDATE notes t SET family_id = u.family_id FROM users u WHERE u.id = t.user_id AND t.family_id IS NULL`,

		// A profile is a person in the house; linked_user_id is their optional login.
        'ALTER TABLE family_members ADD COLUMN IF NOT EXISTS family_id UUID REFERENCES families(id)',
        `UPDATE family_members fm SET family_id = u.family_id
         FROM users u WHERE u.id = fm.user_id AND fm.family_id IS NULL`,
        'ALTER TABLE family_members ADD COLUMN IF NOT EXISTS linked_user_id UUID UNIQUE REFERENCES users(id) ON DELETE SET NULL',
        'CREATE INDEX IF NOT EXISTS idx_family_members_family ON family_members(family_id)',
        // Every existing account gets a linked profile.
        `INSERT INTO family_members (user_id, family_id, linked_user_id, name, role)
         SELECT u.id, u.family_id, u.id, u.name, CASE WHEN u.role = 'child' THEN 'Child' ELSE 'Parent' END
         FROM users u
         WHERE u.family_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM family_members fm WHERE fm.linked_user_id = u.id)`,
        // An invite can target an existing profile.
        'ALTER TABLE family_invites ADD COLUMN IF NOT EXISTS member_id UUID REFERENCES family_members(id) ON DELETE SET NULL',
        // Module toggles belong to the family, not to whoever registered first.
        "ALTER TABLE families ADD COLUMN IF NOT EXISTS disabled_modules TEXT NOT NULL DEFAULT '[]'",
        `UPDATE families f SET disabled_modules = u.disabled_modules
         FROM users u
         WHERE u.family_id = f.id AND u.family_owner_id IS NULL AND f.disabled_modules = '[]'`,

         // Rewards are family-scoped.
         'ALTER TABLE reward_transactions ADD COLUMN IF NOT EXISTS family_id UUID REFERENCES families(id)',
         `UPDATE reward_transactions rt SET family_id = m.family_id
          FROM family_members m WHERE m.id = rt.member_id AND rt.family_id IS NULL`,
         'CREATE INDEX IF NOT EXISTS idx_reward_tx_family ON reward_transactions(family_id)',
 
         // Who completed a task.
		'ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_by UUID REFERENCES users(id) ON DELETE SET NULL',

  // Budgets are owned by one account. Personal by default.
        'ALTER TABLE budget_transactions ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES users(id) ON DELETE CASCADE',
        'UPDATE budget_transactions SET owner_id = COALESCE(created_by, user_id) WHERE owner_id IS NULL',
        'ALTER TABLE budget_transactions ALTER COLUMN owner_id SET NOT NULL',
        'ALTER TABLE budget_transactions ALTER COLUMN user_id DROP NOT NULL',
        'CREATE INDEX IF NOT EXISTS idx_budget_transactions_owner_date ON budget_transactions(owner_id, date)',

        'ALTER TABLE budget_limits ADD COLUMN IF NOT EXISTS owner_id UUID REFERENCES users(id) ON DELETE CASCADE',
        'UPDATE budget_limits SET owner_id = user_id WHERE owner_id IS NULL',
        'ALTER TABLE budget_limits ALTER COLUMN owner_id SET NOT NULL',
        'ALTER TABLE budget_limits ALTER COLUMN user_id DROP NOT NULL',
        'ALTER TABLE budget_limits DROP CONSTRAINT IF EXISTS budget_limits_user_id_category_key',
        `DO $$ BEGIN
            IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'budget_limits_owner_category_key') THEN
                ALTER TABLE budget_limits ADD CONSTRAINT budget_limits_owner_category_key UNIQUE (owner_id, category);
            END IF;
        END $$`,

        // Allowance history: the latest row on or before a month applies to it.
        `CREATE TABLE IF NOT EXISTS child_allowances (
            child_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            effective_from DATE NOT NULL,
            monthly_amount NUMERIC(12,2) NOT NULL CHECK (monthly_amount >= 0),
            PRIMARY KEY (child_id, effective_from)
        )`,

        // Budget groups. UNIQUE(user_id) enforces "at most one group per adult".
        `CREATE TABLE IF NOT EXISTS budget_groups (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            name TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`,
        `CREATE TABLE IF NOT EXISTS budget_group_members (
            group_id UUID NOT NULL REFERENCES budget_groups(id) ON DELETE CASCADE,
            user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
            share_entries BOOLEAN NOT NULL DEFAULT FALSE,
            joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            leaves_at TIMESTAMPTZ,
            PRIMARY KEY (group_id, user_id)
        )`,

        // One proposal mechanism for allowance changes and group joins.
        `CREATE TABLE IF NOT EXISTS budget_proposals (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            kind VARCHAR(10) NOT NULL CHECK (kind IN ('allowance', 'join')),
            group_id UUID REFERENCES budget_groups(id) ON DELETE CASCADE,
            subject_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            amount NUMERIC(12,2) CHECK (amount IS NULL OR amount >= 0),
            proposed_by UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            status VARCHAR(10) NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'approved', 'vetoed', 'withdrawn', 'expired')),
            expires_at TIMESTAMPTZ NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            decided_at TIMESTAMPTZ
        )`,
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_budget_proposals_pending
         ON budget_proposals(kind, subject_id) WHERE status = 'pending'`,
        `CREATE TABLE IF NOT EXISTS budget_proposal_votes (
            proposal_id UUID NOT NULL REFERENCES budget_proposals(id) ON DELETE CASCADE,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            PRIMARY KEY (proposal_id, user_id)
        )`,
    ];

    for (const statement of migrations) {
        await query(statement);
    }
};