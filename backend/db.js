const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  console.warn("DATABASE_URL is not set. Database-backed API routes will be unavailable.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Neon requires TLS. This is safe for the managed Neon endpoint when using
  // its standard connection string; credentials stay in environment variables.
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

let schemaPromise;

async function ensureSchema() {
  if (!process.env.DATABASE_URL) {
    const error = new Error("Database is not configured. Set DATABASE_URL.");
    error.status = 503;
    throw error;
  }
  if (!schemaPromise) {
    schemaPromise = pool.query(`
      CREATE TABLE IF NOT EXISTS members (
        id UUID PRIMARY KEY,
        full_name VARCHAR(120) NOT NULL,
        email VARCHAR(254) NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        referral_code VARCHAR(32) NOT NULL UNIQUE,
        sponsor_code VARCHAR(32) NOT NULL DEFAULT '',
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
        role VARCHAR(20) NOT NULL DEFAULT 'member',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS members_created_at_idx ON members (created_at DESC);
      CREATE INDEX IF NOT EXISTS members_sponsor_code_idx ON members (sponsor_code);

      ALTER TABLE members ADD COLUMN IF NOT EXISTS user_code VARCHAR(32);
      UPDATE members SET user_code = referral_code WHERE user_code IS NULL OR user_code = '';
      CREATE UNIQUE INDEX IF NOT EXISTS members_user_code_uidx ON members(user_code);

      CREATE TABLE IF NOT EXISTS ph_requests (
        id VARCHAR(80) PRIMARY KEY,
        member_id UUID REFERENCES members(id) ON DELETE SET NULL,
        member_name VARCHAR(120) NOT NULL DEFAULT 'Member',
        amount NUMERIC(18, 6) NOT NULL DEFAULT 0,
        status VARCHAR(40) NOT NULL DEFAULT 'Pending Approval',
        address TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        approved_at TIMESTAMPTZ,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS ph_requests_created_at_idx ON ph_requests (created_at DESC);

      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS recipient_member_id UUID REFERENCES members(id) ON DELETE SET NULL;
      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS recipient_name VARCHAR(120);
      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;
      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
      CREATE INDEX IF NOT EXISTS ph_requests_status_created_idx ON ph_requests(status, created_at DESC);

      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS unmatched_balance NUMERIC(18,6);
      UPDATE ph_requests SET unmatched_balance = amount WHERE unmatched_balance IS NULL;
      ALTER TABLE ph_requests ALTER COLUMN unmatched_balance SET DEFAULT 0;
      ALTER TABLE ph_requests ALTER COLUMN unmatched_balance SET NOT NULL;
      CREATE INDEX IF NOT EXISTS ph_requests_swap_queue_idx ON ph_requests(status, created_at DESC) WHERE unmatched_balance > 0;

      CREATE TABLE IF NOT EXISTS gh_requests (
        id VARCHAR(80) PRIMARY KEY,
        member_id UUID REFERENCES members(id) ON DELETE SET NULL,
        member_name VARCHAR(120) NOT NULL DEFAULT 'Member',
        requested_amount NUMERIC(18,6) NOT NULL CHECK (requested_amount > 0),
        unmatched_balance NUMERIC(18,6) NOT NULL CHECK (unmatched_balance >= 0),
        priority SMALLINT NOT NULL DEFAULT 0,
        status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','MATCHED','COMPLETED','CANCELLED')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS gh_requests_swap_queue_idx ON gh_requests(priority DESC, created_at ASC) WHERE status='OPEN' AND unmatched_balance > 0;

      CREATE TABLE IF NOT EXISTS help_links (
        id BIGSERIAL PRIMARY KEY,
        ph_id VARCHAR(80) NOT NULL REFERENCES ph_requests(id),
        gh_id VARCHAR(80) NOT NULL REFERENCES gh_requests(id),
        sender_id UUID NOT NULL REFERENCES members(id),
        receiver_id UUID NOT NULL REFERENCES members(id),
        amount NUMERIC(18,6) NOT NULL CHECK (amount > 0),
        slip_url TEXT,
        status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SLIP_UPLOADED','CONFIRMED','DISPUTED','EXPIRED','SWAPPED')),
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS help_links_status_expiry_idx ON help_links(status, expires_at);
      CREATE INDEX IF NOT EXISTS help_links_created_idx ON help_links(created_at DESC);

      CREATE TABLE IF NOT EXISTS link_swap_logs (
        id BIGSERIAL PRIMARY KEY,
        actor_email VARCHAR(254) NOT NULL,
        action VARCHAR(48) NOT NULL,
        link_id BIGINT,
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS link_swap_logs_created_idx ON link_swap_logs(created_at DESC);

      CREATE TABLE IF NOT EXISTS member_income_ledger (
        id BIGSERIAL PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        source_type VARCHAR(40) NOT NULL DEFAULT 'referral',
        source_reference VARCHAR(100),
        amount NUMERIC(18,6) NOT NULL CHECK (amount > 0),
        status VARCHAR(20) NOT NULL DEFAULT 'unclaimed' CHECK (status IN ('unclaimed','claimed','reversed')),
        earned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        claimed_at TIMESTAMPTZ,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS member_income_member_date_idx ON member_income_ledger(member_id, earned_at DESC);
      CREATE INDEX IF NOT EXISTS member_income_status_idx ON member_income_ledger(status, claimed_at DESC);

      CREATE TABLE IF NOT EXISTS pin_purchases (
        id VARCHAR(80) PRIMARY KEY,
        member_id UUID REFERENCES members(id) ON DELETE SET NULL,
        quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
        amount NUMERIC(18, 6) NOT NULL DEFAULT 0,
        status VARCHAR(40) NOT NULL DEFAULT 'Pending payment',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id VARCHAR(80) PRIMARY KEY,
        member_id UUID REFERENCES members(id) ON DELETE SET NULL,
        type VARCHAR(40) NOT NULL,
        amount NUMERIC(18, 6) NOT NULL DEFAULT 0,
        status VARCHAR(40) NOT NULL DEFAULT 'Pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key VARCHAR(80) PRIMARY KEY,
        value JSONB NOT NULL
      );
      INSERT INTO app_settings (key, value) VALUES
        ('pinPrice', '5'::jsonb),
        ('dailyPinLimit', '10'::jsonb),
        ('phAmount', '100'::jsonb),
        ('collectiveRewardWithdrawalMinimum', '20'::jsonb)
      ON CONFLICT (key) DO NOTHING;

      CREATE TABLE IF NOT EXISTS otp_challenges (
        id UUID PRIMARY KEY,
        email VARCHAR(254) NOT NULL,
        purpose VARCHAR(40) NOT NULL,
        code_hash TEXT NOT NULL,
        payload JSONB NOT NULL DEFAULT '{}'::jsonb,
        expires_at TIMESTAMPTZ NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        consumed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS otp_challenges_email_purpose_idx ON otp_challenges(email, purpose, created_at DESC);

      CREATE TABLE IF NOT EXISTS admin_accounts (
        id UUID PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        email VARCHAR(254) NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        departments TEXT[] NOT NULL DEFAULT '{}',
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS admin_audit_log (
        id BIGSERIAL PRIMARY KEY,
        actor_email VARCHAR(254) NOT NULL,
        action VARCHAR(80) NOT NULL,
        target_email VARCHAR(254),
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `).catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}

module.exports = { pool, ensureSchema };
