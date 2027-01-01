const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  console.warn("DATABASE_URL is not set. Database-backed API routes will be unavailable.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Neon requires TLS. This is safe for the managed Neon endpoint when using
  // its standard connection string; credentials stay in environment variables.
  ssl: /localhost|127\.0\.0\.1/i.test(process.env.DATABASE_URL || "")
    ? false
    : { rejectUnauthorized: false },
  max: Math.max(4, Math.min(20, Number(process.env.PG_POOL_MAX) || 15)),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 25000,
  query_timeout: 15000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});

// Evict broken/dropped idle connections cleanly instead of leaving stale
// sockets in the pool or crashing the process with an unhandled error event.
pool.on("error", (error) => {
  console.warn("[DB POOL] Idle client error (discarded):", error.message);
});

let schemaPromise;

const SCHEMA_SQL = `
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

      -- Exactly one permanent referral root. This is a member identity, not an admin login role.
      CREATE TABLE IF NOT EXISTS system_root_identity (
        root_key SMALLINT PRIMARY KEY DEFAULT 1 CHECK (root_key = 1),
        member_id UUID NOT NULL UNIQUE REFERENCES members(id) ON DELETE RESTRICT,
        initialized_by VARCHAR(254) NOT NULL,
        initialized_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE OR REPLACE FUNCTION peergold_protect_system_root_status() RETURNS trigger AS $$
      BEGIN
        IF NEW.status <> 'active' AND EXISTS (
          SELECT 1 FROM system_root_identity WHERE member_id=OLD.id
        ) THEN
          RAISE EXCEPTION 'The permanent ADMIN ID / root account cannot be deactivated';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
      DROP TRIGGER IF EXISTS members_protect_system_root_status ON members;
      CREATE TRIGGER members_protect_system_root_status
        BEFORE UPDATE OF status ON members
        FOR EACH ROW EXECUTE FUNCTION peergold_protect_system_root_status();

      ALTER TABLE members ADD COLUMN IF NOT EXISTS wallet_address TEXT NOT NULL DEFAULT '';

      -- Keep the account-login wallet separate from the existing PH/GH payment wallet.
      ALTER TABLE members ADD COLUMN IF NOT EXISTS verified_wallet_address VARCHAR(42);
      ALTER TABLE members ADD COLUMN IF NOT EXISTS peergold_account_address VARCHAR(42);
      ALTER TABLE members ADD COLUMN IF NOT EXISTS active_session_id VARCHAR(64);
      CREATE UNIQUE INDEX IF NOT EXISTS members_peergold_account_address_uidx ON members (LOWER(peergold_account_address)) WHERE peergold_account_address IS NOT NULL AND peergold_account_address <> '';
      CREATE UNIQUE INDEX IF NOT EXISTS members_verified_wallet_address_uidx
        ON members (LOWER(verified_wallet_address))
        WHERE verified_wallet_address IS NOT NULL AND verified_wallet_address <> '';

      CREATE TABLE IF NOT EXISTS auth_captcha_challenges (
        id UUID PRIMARY KEY,
        answer_hash CHAR(64) NOT NULL,
        session_hash CHAR(64) NOT NULL,
        proof_hash CHAR(64) UNIQUE,
        attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 5),
        expires_at TIMESTAMPTZ NOT NULL,
        verified_at TIMESTAMPTZ,
        consumed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE auth_captcha_challenges ADD COLUMN IF NOT EXISTS session_hash CHAR(64) NOT NULL DEFAULT '';
      CREATE INDEX IF NOT EXISTS auth_captcha_expiry_idx ON auth_captcha_challenges(expires_at);
      CREATE INDEX IF NOT EXISTS auth_captcha_proof_idx ON auth_captcha_challenges(proof_hash) WHERE proof_hash IS NOT NULL;

      CREATE TABLE IF NOT EXISTS wallet_link_challenges (
        id UUID PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        wallet_address VARCHAR(42) NOT NULL,
        chain_id INTEGER NOT NULL CHECK (chain_id IN (56,97)),
        message TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        consumed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE wallet_link_challenges DROP CONSTRAINT IF EXISTS wallet_link_challenges_chain_id_check;
      ALTER TABLE wallet_link_challenges ADD CONSTRAINT wallet_link_challenges_chain_id_check CHECK (chain_id IN (56,97));
      CREATE INDEX IF NOT EXISTS wallet_link_challenges_member_created_idx
        ON wallet_link_challenges(member_id, created_at DESC);

      ALTER TABLE members ADD COLUMN IF NOT EXISTS user_code VARCHAR(32);
      UPDATE members
      SET user_code = 'ORB' || LPAD(FLOOR(RANDOM()*100)::int::text,2,'0') || UPPER(SUBSTRING(MD5(RANDOM()::text),1,3))
      WHERE user_code IS NULL OR user_code = '';
      UPDATE members SET referral_code = user_code WHERE referral_code IS NULL OR referral_code = '';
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

ALTER TABLE ph_requests
ADD COLUMN IF NOT EXISTS payment_sent_at TIMESTAMPTZ;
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
      ALTER TABLE member_income_ledger ADD COLUMN IF NOT EXISTS event_key VARCHAR(160);
      CREATE UNIQUE INDEX IF NOT EXISTS member_income_event_key_uidx ON member_income_ledger(event_key) WHERE event_key IS NOT NULL;
      CREATE INDEX IF NOT EXISTS member_income_type_date_idx ON member_income_ledger(source_type, earned_at DESC);

      -- Permanent one-time qualification for each direct referral after their first paid PH.
      CREATE TABLE IF NOT EXISTS member_direct_qualifications (
        id BIGSERIAL PRIMARY KEY,
        sponsor_member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        direct_member_id UUID NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
        first_ph_id VARCHAR(80) NOT NULL,
        qualified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(sponsor_member_id,direct_member_id)
      );
      CREATE INDEX IF NOT EXISTS member_direct_qualifications_sponsor_idx
        ON member_direct_qualifications(sponsor_member_id,qualified_at ASC);
      -- Backfill existing active directs who already have at least one completed/paid PH.
      INSERT INTO member_direct_qualifications(sponsor_member_id,direct_member_id,first_ph_id,qualified_at)
      SELECT parent.id,child.id,first_ph.id,first_ph.qualified_at
      FROM members child
      JOIN members parent ON parent.referral_code=child.sponsor_code AND parent.status='active'
      JOIN LATERAL (
        SELECT p.id,COALESCE(p.payment_sent_at,p.created_at) AS qualified_at
        FROM ph_requests p
        WHERE p.member_id=child.id
          AND (p.payment_sent_at IS NOT NULL OR p.status IN ('Completed','COMPLETED','Payment Sent','SUCCESSFUL'))
        ORDER BY COALESCE(p.payment_sent_at,p.created_at),p.id
        LIMIT 1
      ) first_ph ON TRUE
      WHERE child.status='active'
      ON CONFLICT(direct_member_id) DO NOTHING;


      CREATE TABLE IF NOT EXISTS system_wallet_profiles (
        id BIGSERIAL PRIMARY KEY,
        system_id VARCHAR(32) NOT NULL UNIQUE,
        wallet_address TEXT NOT NULL DEFAULT '',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE system_wallet_profiles ADD COLUMN IF NOT EXISTS public_uid VARCHAR(32);
      ALTER TABLE system_wallet_profiles ADD COLUMN IF NOT EXISTS full_name VARCHAR(120) NOT NULL DEFAULT '';
      UPDATE system_wallet_profiles SET public_uid=system_id WHERE public_uid IS NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS system_wallet_public_uid_uidx ON system_wallet_profiles(public_uid);

      CREATE TABLE IF NOT EXISTS system_pins (
        id UUID PRIMARY KEY,
        pin_code VARCHAR(48) NOT NULL UNIQUE,
        status VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE','ASSIGNED','REDEEMED','VOID')),
        assigned_member_id UUID REFERENCES members(id) ON DELETE SET NULL,
        generated_by VARCHAR(254) NOT NULL,
        assigned_by VARCHAR(254),
        generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        assigned_at TIMESTAMPTZ,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS system_pins_available_idx ON system_pins(status, generated_at) WHERE status='AVAILABLE';
      CREATE INDEX IF NOT EXISTS system_pins_member_idx ON system_pins(assigned_member_id, assigned_at DESC);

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
        ('compensation', '{"levelRates":[0,0,0,0,0,0,0,0,0,0],"levelUnlockDirects":[1,2,3,4,5,6,7,8,9,10],"enabled":true}'::jsonb),
        ('pinPrice', '5'::jsonb),
        ('phAmount', '20'::jsonb),
        ('collectiveRewardWithdrawalMinimum', '20'::jsonb)
      ON CONFLICT (key) DO NOTHING;
      UPDATE app_settings
      SET value = value || '{"levelAmounts":[0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5,0.5],"levelUnlockDirects":[1,2,3,4,5,6,7,8,9,10]}'::jsonb
      WHERE key='compensation' AND jsonb_typeof(value)='object' AND NOT (value ? 'levelAmounts');
      UPDATE app_settings SET value='20'::jsonb WHERE key='phAmount' AND value='100'::jsonb;
      UPDATE app_settings SET value=jsonb_set(value,'{levelUnlockDirects}','[1,2,3,4,5,6,7,8,9,10]'::jsonb)
      WHERE key='compensation' AND (NOT (value ? 'levelUnlockDirects') OR value->'levelUnlockDirects'='[1,1,1,1,1,1,1,1,1,1]'::jsonb);

      -- Retire Direct Income and Income on Income settings without touching
      -- historical member_income_ledger records or any Level Income settings.
      UPDATE app_settings
      SET value = value - 'directRate' - 'incomeOnIncomeRates'
      WHERE key='compensation' AND jsonb_typeof(value)='object'
        AND (value ? 'directRate' OR value ? 'incomeOnIncomeRates');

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
        role VARCHAR(30) NOT NULL DEFAULT 'department_admin',
        departments TEXT[] NOT NULL DEFAULT '{}',
        status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
        totp_secret_encrypted TEXT,
        totp_pending_secret_encrypted TEXT,
        totp_enabled_at TIMESTAMPTZ,
        totp_last_used_counter BIGINT NOT NULL DEFAULT -1,
        totp_backup_hashes JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE admin_accounts ADD COLUMN IF NOT EXISTS role VARCHAR(30) NOT NULL DEFAULT 'department_admin';
      ALTER TABLE admin_accounts ADD COLUMN IF NOT EXISTS totp_secret_encrypted TEXT;
      ALTER TABLE admin_accounts ADD COLUMN IF NOT EXISTS totp_pending_secret_encrypted TEXT;
      ALTER TABLE admin_accounts ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ;
      ALTER TABLE admin_accounts ADD COLUMN IF NOT EXISTS totp_last_used_counter BIGINT NOT NULL DEFAULT -1;
      ALTER TABLE admin_accounts ADD COLUMN IF NOT EXISTS totp_backup_hashes JSONB NOT NULL DEFAULT '[]'::jsonb;
      CREATE TABLE IF NOT EXISTS admin_audit_log (
        id BIGSERIAL PRIMARY KEY,
        actor_email VARCHAR(254) NOT NULL,
        action VARCHAR(80) NOT NULL,
        target_email VARCHAR(254),
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      -- Member Support Center and admin-managed wallet recovery workflow.
      CREATE TABLE IF NOT EXISTS support_tickets (
        id UUID PRIMARY KEY,
        ticket_code VARCHAR(40) NOT NULL UNIQUE,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        category VARCHAR(24) NOT NULL DEFAULT 'GENERAL' CHECK (category IN ('GENERAL','WALLET_CHANGE')),
        subject VARCHAR(140) NOT NULL,
        description TEXT NOT NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','IN_PROGRESS','CLOSED','PENDING_WALLET_VERIFICATION')),
        priority VARCHAR(16) NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW','NORMAL','HIGH','URGENT')),
        old_wallet_address VARCHAR(42),
        proposed_wallet_address VARCHAR(42),
        wallet_verified_at TIMESTAMPTZ,
        decision VARCHAR(16) CHECK (decision IN ('APPROVED','REJECTED')),
        decision_reason TEXT,
        closed_at TIMESTAMPTZ,
        closed_by VARCHAR(254),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK ((category <> 'WALLET_CHANGE') OR (old_wallet_address IS NOT NULL AND proposed_wallet_address IS NOT NULL))
      );
      CREATE INDEX IF NOT EXISTS support_tickets_member_created_idx ON support_tickets(member_id,created_at DESC);
      CREATE INDEX IF NOT EXISTS support_tickets_status_updated_idx ON support_tickets(status,updated_at DESC);
      CREATE INDEX IF NOT EXISTS support_tickets_category_created_idx ON support_tickets(category,created_at DESC);

      CREATE TABLE IF NOT EXISTS support_messages (
        id BIGSERIAL PRIMARY KEY,
        ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
        sender_type VARCHAR(12) NOT NULL CHECK (sender_type IN ('MEMBER','ADMIN','SYSTEM')),
        sender_id UUID,
        sender_label VARCHAR(254),
        message TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS sender_label VARCHAR(254);
      CREATE INDEX IF NOT EXISTS support_messages_ticket_created_idx ON support_messages(ticket_id,created_at);

      CREATE TABLE IF NOT EXISTS support_upload_intents (
        id UUID PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        object_key TEXT NOT NULL UNIQUE,
        file_name VARCHAR(180) NOT NULL,
        content_type VARCHAR(100) NOT NULL,
        size_bytes BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 262144000),
        expires_at TIMESTAMPTZ NOT NULL,
        used_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS support_upload_intents_member_idx ON support_upload_intents(member_id,created_at DESC);

      CREATE TABLE IF NOT EXISTS support_attachments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
        upload_intent_id UUID NOT NULL UNIQUE REFERENCES support_upload_intents(id) ON DELETE RESTRICT,
        object_key TEXT NOT NULL UNIQUE,
        file_name VARCHAR(180) NOT NULL,
        content_type VARCHAR(100) NOT NULL,
        size_bytes BIGINT NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 262144000),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE support_upload_intents DROP CONSTRAINT IF EXISTS support_upload_intents_size_bytes_check;
      ALTER TABLE support_upload_intents ADD CONSTRAINT support_upload_intents_size_bytes_check CHECK (size_bytes > 0 AND size_bytes <= 262144000);
      ALTER TABLE support_attachments DROP CONSTRAINT IF EXISTS support_attachments_size_bytes_check;
      ALTER TABLE support_attachments ADD CONSTRAINT support_attachments_size_bytes_check CHECK (size_bytes > 0 AND size_bytes <= 262144000);
      CREATE INDEX IF NOT EXISTS support_attachments_ticket_idx ON support_attachments(ticket_id,created_at);

      CREATE TABLE IF NOT EXISTS support_wallet_change_challenges (
        id UUID PRIMARY KEY,
        ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        wallet_address VARCHAR(42) NOT NULL,
        message TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        consumed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS support_wallet_challenges_ticket_idx ON support_wallet_change_challenges(ticket_id,created_at DESC);

      CREATE TABLE IF NOT EXISTS wallet_migration_audit (
        id BIGSERIAL PRIMARY KEY,
        ticket_id UUID NOT NULL UNIQUE REFERENCES support_tickets(id) ON DELETE RESTRICT,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
        old_wallet_address VARCHAR(42) NOT NULL,
        new_wallet_address VARCHAR(42) NOT NULL,
        previous_peergold_account_address VARCHAR(42),
        approved_by VARCHAR(254) NOT NULL,
        approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        details JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS wallet_migration_audit_member_idx ON wallet_migration_audit(member_id,approved_at DESC);

      -- Dedicated wallet replacement workflow v2: approval precedes ownership proof.
      ALTER TABLE support_tickets DROP CONSTRAINT IF EXISTS support_tickets_status_check;
      ALTER TABLE support_tickets ADD CONSTRAINT support_tickets_status_check CHECK (status IN
        ('OPEN','IN_PROGRESS','CLOSED','PENDING_WALLET_VERIFICATION','AWAITING_NEW_WALLET_VERIFICATION','WALLET_VERIFICATION_FAILED','AWAITING_MEMBER_INFORMATION'));
      ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS wallet_change_type VARCHAR(24) NOT NULL DEFAULT 'NORMAL'
        CHECK (wallet_change_type IN ('NORMAL','COMPROMISED'));
      ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS approved_by VARCHAR(254);
      ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
      ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS security_hold_at TIMESTAMPTZ;
      ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS new_wallet_verified_at TIMESTAMPTZ;
      ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS workflow_state VARCHAR(48) NOT NULL DEFAULT 'REQUEST_SUBMITTED';
      CREATE INDEX IF NOT EXISTS support_wallet_workflow_idx ON support_tickets(category,workflow_state,updated_at DESC);
      CREATE TABLE IF NOT EXISTS wallet_change_events (
        id BIGSERIAL PRIMARY KEY,
        ticket_id UUID NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
        actor_type VARCHAR(12) NOT NULL CHECK (actor_type IN ('MEMBER','ADMIN','SYSTEM')),
        actor_id UUID,
        actor_label VARCHAR(254),
        event_key VARCHAR(48) NOT NULL,
        event_note TEXT,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS wallet_change_events_ticket_idx ON wallet_change_events(ticket_id,created_at);

      -- PH confirmation, payment-sent timestamp and typed GH queue migration.
      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS payment_sent_at TIMESTAMPTZ;
      ALTER TABLE gh_requests ADD COLUMN IF NOT EXISTS gh_type VARCHAR(24) NOT NULL DEFAULT 'PH_USER';
      ALTER TABLE gh_requests ADD COLUMN IF NOT EXISTS eligible_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
      ALTER TABLE gh_requests ADD COLUMN IF NOT EXISTS source_ph_id VARCHAR(80) REFERENCES ph_requests(id) ON DELETE SET NULL;
      ALTER TABLE gh_requests ADD COLUMN IF NOT EXISTS source_installment SMALLINT;
      ALTER TABLE gh_requests ADD COLUMN IF NOT EXISTS system_wallet_profile_id BIGINT REFERENCES system_wallet_profiles(id) ON DELETE SET NULL;
      ALTER TABLE gh_requests ADD COLUMN IF NOT EXISTS system_id VARCHAR(32);
      ALTER TABLE gh_requests ADD COLUMN IF NOT EXISTS wallet_address TEXT;
      UPDATE gh_requests SET gh_type='WORKING_INCOME' WHERE gh_type='PH_USER' AND source_ph_id IS NULL AND member_id IS NOT NULL AND metadata->>'memberSubmitted'='true';
      ALTER TABLE gh_requests DROP CONSTRAINT IF EXISTS gh_requests_status_check;
      ALTER TABLE gh_requests ADD CONSTRAINT gh_requests_status_check CHECK (status IN ('OPEN','SCHEDULED','MATCHED','COMPLETED','CANCELLED'));
      CREATE UNIQUE INDEX IF NOT EXISTS gh_requests_ph_installment_uidx ON gh_requests(source_ph_id,source_installment) WHERE source_ph_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS gh_requests_due_queue_idx ON gh_requests(status,eligible_at,priority DESC,created_at ASC);
      ALTER TABLE help_links ALTER COLUMN receiver_id DROP NOT NULL;
      ALTER TABLE help_links ALTER COLUMN expires_at DROP NOT NULL;
      ALTER TABLE help_links ADD COLUMN IF NOT EXISTS system_wallet_profile_id BIGINT REFERENCES system_wallet_profiles(id) ON DELETE SET NULL;
      UPDATE help_links SET expires_at=created_at + INTERVAL '24 hours'
        WHERE status IN ('PENDING','SLIP_UPLOADED') AND expires_at IS DISTINCT FROM created_at + INTERVAL '24 hours';
      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS recipient_details_visible_at TIMESTAMPTZ;
      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS ph_payment_deadline_at TIMESTAMPTZ;
      -- Existing PH payment deadlines were sometimes started at GH assignment.
      -- Normalize active tracked streak PH rows (excluding 0-streak no-grace rows) to the fixed IST cutoff + 24h grace.
      UPDATE ph_requests SET ph_payment_deadline_at=(metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours'
        WHERE metadata->>'streakCycleStart' IS NOT NULL AND payment_sent_at IS NULL
          AND COALESCE(metadata->>'zeroStreakNoGrace', 'false') <> 'true'
          AND status NOT IN ('Completed', 'Expired', 'Cancelled')
          AND ph_payment_deadline_at IS DISTINCT FROM (metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours';
      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ;
      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS payment_tx_hash TEXT;
      ALTER TABLE pin_purchases ADD COLUMN IF NOT EXISTS transferred_at TIMESTAMPTZ;
      CREATE TABLE IF NOT EXISTS pin_transfer_logs (
        id BIGSERIAL PRIMARY KEY,
        pin_id VARCHAR(80) NOT NULL REFERENCES pin_purchases(id),
        sender_member_id UUID NOT NULL REFERENCES members(id),
        receiver_member_id UUID NOT NULL REFERENCES members(id),
        transferred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        status VARCHAR(20) NOT NULL DEFAULT 'SUCCESS',
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS pin_transfer_sender_idx ON pin_transfer_logs(sender_member_id,transferred_at DESC);
      CREATE INDEX IF NOT EXISTS pin_transfer_receiver_idx ON pin_transfer_logs(receiver_member_id,transferred_at DESC);
      ALTER TABLE pin_transfer_logs ADD COLUMN IF NOT EXISTS transfer_batch_id VARCHAR(80);
      CREATE INDEX IF NOT EXISTS pin_transfer_batch_idx ON pin_transfer_logs(transfer_batch_id,transferred_at DESC);
      CREATE INDEX IF NOT EXISTS ph_requests_payment_deadline_idx ON ph_requests(status,ph_payment_deadline_at);
      DROP INDEX IF EXISTS ph_requests_payment_tx_hash_uidx;
      CREATE INDEX IF NOT EXISTS ph_requests_payment_tx_hash_idx ON ph_requests(LOWER(payment_tx_hash)) WHERE payment_tx_hash IS NOT NULL AND payment_tx_hash <> '';
      CREATE TABLE IF NOT EXISTS ph_payment_batch_intents (
        id VARCHAR(80) PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        owner_address VARCHAR(42) NOT NULL,
        account_address VARCHAR(42) NOT NULL,
        request_ids JSONB NOT NULL,
        instructions JSONB NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'PREPARED' CHECK(status IN ('PREPARED','SUBMITTED','CONFIRMED','FAILED','EXPIRED')),
        transaction_hash VARCHAR(66),
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        confirmed_at TIMESTAMPTZ,
        block_number BIGINT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS ph_payment_batch_intents_active_member_uidx
        ON ph_payment_batch_intents(member_id) WHERE status IN ('PREPARED','SUBMITTED');
      CREATE INDEX IF NOT EXISTS ph_payment_batch_intents_member_date_idx ON ph_payment_batch_intents(member_id,created_at DESC);
      ALTER TABLE ph_requests ADD COLUMN IF NOT EXISTS payment_batch_intent_id VARCHAR(80)
        REFERENCES ph_payment_batch_intents(id) ON DELETE SET NULL;
      CREATE TABLE IF NOT EXISTS ph_payment_tx_claims (
        transaction_hash VARCHAR(66) PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        request_ids JSONB NOT NULL,
        payment_kind VARCHAR(16) NOT NULL DEFAULT 'SINGLE' CHECK(payment_kind IN ('SINGLE','BATCH')),
        status VARCHAR(16) NOT NULL DEFAULT 'SUBMITTED' CHECK(status IN ('SUBMITTED','CONFIRMED')),
        block_number BIGINT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        confirmed_at TIMESTAMPTZ
      );
      CREATE INDEX IF NOT EXISTS ph_payment_tx_claims_member_idx ON ph_payment_tx_claims(member_id,created_at DESC);
      INSERT INTO ph_payment_tx_claims(transaction_hash,member_id,request_ids,payment_kind,status,created_at,confirmed_at)
      SELECT LOWER(payment_tx_hash),MIN(member_id::text)::uuid,jsonb_agg(id ORDER BY id),
        CASE WHEN COUNT(*)>1 THEN 'BATCH' ELSE 'SINGLE' END,
        CASE WHEN BOOL_AND(payment_sent_at IS NOT NULL) THEN 'CONFIRMED' ELSE 'SUBMITTED' END,
        MIN(created_at),MAX(payment_sent_at)
      FROM ph_requests
      WHERE payment_tx_hash IS NOT NULL AND payment_tx_hash<>'' AND member_id IS NOT NULL
      GROUP BY LOWER(payment_tx_hash)
      HAVING COUNT(DISTINCT member_id)=1
      ON CONFLICT(transaction_hash) DO NOTHING; 
      -- Pin Wallet purchase and transfer audit ledgers. These are additive and preserve existing PIN rows.
      CREATE TABLE IF NOT EXISTS pin_purchase_orders (
        id VARCHAR(80) PRIMARY KEY,
        member_id UUID REFERENCES members(id) ON DELETE SET NULL,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        total_amount NUMERIC(18,6) NOT NULL DEFAULT 0,
        status VARCHAR(24) NOT NULL DEFAULT 'COMPLETED',
        transaction_hash TEXT,
        practice_reference VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      ALTER TABLE pin_purchases ADD COLUMN IF NOT EXISTS purchase_order_id VARCHAR(80) REFERENCES pin_purchase_orders(id) ON DELETE SET NULL;
      ALTER TABLE pin_purchase_orders ADD COLUMN IF NOT EXISTS recipient_wallet VARCHAR(42);
      ALTER TABLE pin_purchase_orders ADD COLUMN IF NOT EXISTS token_address VARCHAR(42);
      ALTER TABLE pin_purchase_orders ADD COLUMN IF NOT EXISTS chain_id INTEGER;
      ALTER TABLE pin_purchase_orders ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
      CREATE UNIQUE INDEX IF NOT EXISTS pin_purchase_orders_tx_hash_uidx ON pin_purchase_orders(transaction_hash) WHERE transaction_hash IS NOT NULL;

      CREATE INDEX IF NOT EXISTS pin_purchase_orders_member_date_idx ON pin_purchase_orders(member_id,created_at DESC);
      CREATE INDEX IF NOT EXISTS pin_purchase_orders_active_member_idx ON pin_purchase_orders(member_id,created_at DESC) WHERE status IN ('PENDING','PAYMENT_AUTHORIZING','PAYMENT_SUBMITTED');
      CREATE INDEX IF NOT EXISTS pin_purchases_member_status_idx ON pin_purchases(member_id,status,created_at DESC);
      -- Preserve legacy PIN purchases as individual historical entries when no order linkage exists.
      INSERT INTO pin_purchase_orders(id,member_id,quantity,total_amount,status,practice_reference,created_at,metadata)
      SELECT 'LEGACY-'||pp.id,COALESCE((SELECT t.sender_member_id FROM pin_transfer_logs t WHERE t.pin_id=pp.id ORDER BY t.transferred_at ASC,t.id ASC LIMIT 1),pp.member_id),pp.quantity,pp.amount,'COMPLETED','LEGACY-'||pp.id,pp.created_at,
             jsonb_build_object('legacyBackfill',true,'sourcePinId',pp.id)
      FROM pin_purchases pp WHERE pp.purchase_order_id IS NULL AND pp.member_id IS NOT NULL AND pp.status IN ('AVAILABLE','REQUESTED','CONSUMED','BURNED','Paid','paid','Completed','completed','Success','success')
      ON CONFLICT (id) DO NOTHING;
      UPDATE pin_purchases pp SET purchase_order_id='LEGACY-'||pp.id
      WHERE pp.purchase_order_id IS NULL AND EXISTS(SELECT 1 FROM pin_purchase_orders po WHERE po.id='LEGACY-'||pp.id);

      CREATE TABLE IF NOT EXISTS pin_transfer_batches (
        transfer_id VARCHAR(16) PRIMARY KEY,
        idempotency_key VARCHAR(120) UNIQUE,
        sender_member_id UUID NOT NULL REFERENCES members(id),
        receiver_member_id UUID NOT NULL REFERENCES members(id),
        quantity INTEGER NOT NULL CHECK(quantity > 0),
        transferred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        status VARCHAR(20) NOT NULL DEFAULT 'SUCCESS',
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      -- Convert legacy UUID batch references to the member-facing TRN-XXXXXXX pattern.
      UPDATE pin_transfer_logs SET transfer_batch_id='TRN-'||UPPER(SUBSTRING(MD5(id::text),1,7)) WHERE transfer_batch_id IS NULL;
      WITH legacy_batches AS (SELECT DISTINCT transfer_batch_id AS old_id FROM pin_transfer_logs WHERE transfer_batch_id IS NOT NULL AND transfer_batch_id !~ '^TRN-[A-Z0-9]{7}$')
      UPDATE pin_transfer_logs t SET transfer_batch_id='TRN-'||UPPER(SUBSTRING(MD5(legacy_batches.old_id),1,7)) FROM legacy_batches WHERE t.transfer_batch_id=legacy_batches.old_id;
      INSERT INTO pin_transfer_batches(transfer_id,sender_member_id,receiver_member_id,quantity,transferred_at,status,metadata)
      SELECT t.transfer_batch_id,MIN(t.sender_member_id::text)::uuid,MIN(t.receiver_member_id::text)::uuid,
             COUNT(*)::int,MAX(t.transferred_at),CASE WHEN BOOL_AND(t.status='SUCCESS') THEN 'SUCCESS' ELSE 'FAILED' END,
             jsonb_build_object('legacyBackfill',true)
      FROM pin_transfer_logs t
      WHERE t.transfer_batch_id ~ '^TRN-[A-Z0-9]{7}$'
      GROUP BY t.transfer_batch_id
      ON CONFLICT (transfer_id) DO NOTHING;
      CREATE INDEX IF NOT EXISTS pin_transfer_batches_sender_idx ON pin_transfer_batches(sender_member_id,transferred_at DESC);
      CREATE INDEX IF NOT EXISTS pin_transfer_batches_receiver_idx ON pin_transfer_batches(receiver_member_id,transferred_at DESC);
      CREATE TABLE IF NOT EXISTS pin_wallet_ledger (
        id BIGSERIAL PRIMARY KEY,
        pin_id VARCHAR(80) NOT NULL REFERENCES pin_purchases(id),
        member_id UUID NOT NULL REFERENCES members(id),
        event_type VARCHAR(24) NOT NULL CHECK(event_type IN ('PURCHASED','TRANSFER_IN','TRANSFER_OUT','PH_ALLOCATED','USED','BURNED')),
        reference_id VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS pin_wallet_ledger_member_date_idx ON pin_wallet_ledger(member_id,created_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS pin_wallet_ledger_event_uidx ON pin_wallet_ledger(pin_id,event_type,reference_id) WHERE reference_id IS NOT NULL;
      INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id,created_at,metadata)
      SELECT pp.id,po.member_id,'PURCHASED',po.id,pp.created_at,jsonb_build_object('backfilled',true)
      FROM pin_purchases pp JOIN pin_purchase_orders po ON po.id=pp.purchase_order_id
      WHERE po.member_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pin_wallet_ledger pl WHERE pl.pin_id=pp.id AND pl.event_type='PURCHASED');
      INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id,created_at,metadata)
      SELECT t.pin_id,t.sender_member_id,'TRANSFER_OUT',t.transfer_batch_id,t.transferred_at,jsonb_build_object('backfilled',true)
      FROM pin_transfer_logs t WHERE NOT EXISTS(SELECT 1 FROM pin_wallet_ledger pl WHERE pl.pin_id=t.pin_id AND pl.event_type='TRANSFER_OUT' AND pl.reference_id=t.transfer_batch_id);
      INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id,created_at,metadata)
      SELECT t.pin_id,t.receiver_member_id,'TRANSFER_IN',t.transfer_batch_id,t.transferred_at,jsonb_build_object('backfilled',true)
      FROM pin_transfer_logs t WHERE NOT EXISTS(SELECT 1 FROM pin_wallet_ledger pl WHERE pl.pin_id=t.pin_id AND pl.event_type='TRANSFER_IN' AND pl.reference_id=t.transfer_batch_id);
      INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id,created_at,metadata)
      SELECT pp.id,pp.member_id,'PH_ALLOCATED',pr.id,COALESCE(pr.approved_at,pr.created_at),jsonb_build_object('backfilled',true)
      FROM pin_purchases pp JOIN ph_requests pr ON pr.metadata->>'pinId'=pp.id
      WHERE pp.member_id IS NOT NULL AND pr.status<>'Not Requested'
        AND NOT EXISTS(SELECT 1 FROM pin_wallet_ledger pl WHERE pl.pin_id=pp.id AND pl.event_type='PH_ALLOCATED');
      INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id,created_at,metadata)
      SELECT pp.id,pp.member_id,CASE WHEN pp.status='CONSUMED' THEN 'USED' ELSE 'BURNED' END,pr.id,
             COALESCE(pr.payment_sent_at,pr.expired_at,pr.created_at),jsonb_build_object('backfilled',true)
      FROM pin_purchases pp JOIN ph_requests pr ON pr.metadata->>'pinId'=pp.id
      WHERE pp.member_id IS NOT NULL AND pp.status IN ('CONSUMED','BURNED')
        AND NOT EXISTS(SELECT 1 FROM pin_wallet_ledger pl WHERE pl.pin_id=pp.id AND pl.event_type IN ('USED','BURNED'));

      -- PH streak commitment and immutable member-facing event history.
      CREATE TABLE IF NOT EXISTS member_ph_streaks (
        id UUID PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        daily_ph_commitment SMALLINT NOT NULL CHECK (daily_ph_commitment BETWEEN 1 AND 5),
        successful_streak_count INTEGER NOT NULL DEFAULT 0 CHECK (successful_streak_count >= 0),
        completed_ph_count INTEGER NOT NULL DEFAULT 0 CHECK (completed_ph_count >= 0),
        status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','RESTORATION','BROKEN','COMPLETED')),
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ended_at TIMESTAMPTZ
      );
      ALTER TABLE member_ph_streaks ADD COLUMN IF NOT EXISTS restoration_lives_used SMALLINT NOT NULL DEFAULT 0;
      ALTER TABLE member_ph_streaks ADD COLUMN IF NOT EXISTS restoration_started_at TIMESTAMPTZ;
      ALTER TABLE member_ph_streaks ADD COLUMN IF NOT EXISTS restoration_deadline_at TIMESTAMPTZ;
      ALTER TABLE member_ph_streaks ADD COLUMN IF NOT EXISTS restoration_fee_paid_at TIMESTAMPTZ;
      ALTER TABLE member_ph_streaks ADD COLUMN IF NOT EXISTS post_restore_ph_deadline_at TIMESTAMPTZ;
      CREATE UNIQUE INDEX IF NOT EXISTS member_ph_streaks_one_active_uidx
        ON member_ph_streaks(member_id) WHERE status IN ('ACTIVE','RESTORATION');

      CREATE TABLE IF NOT EXISTS member_ph_streak_history (
        id BIGSERIAL PRIMARY KEY,
        streak_id UUID NOT NULL REFERENCES member_ph_streaks(id) ON DELETE CASCADE,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        event_key VARCHAR(180) NOT NULL UNIQUE,
        event_type VARCHAR(32) NOT NULL,
        streak_number INTEGER NOT NULL DEFAULT 0,
        ph_quantity INTEGER NOT NULL DEFAULT 0,
        ph_value NUMERIC(18,6) NOT NULL DEFAULT 0,
        status VARCHAR(40) NOT NULL,
        transaction_hash VARCHAR(80),
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS member_ph_streak_history_member_created_idx
        ON member_ph_streak_history(member_id, created_at DESC);

      -- Link assignment intelligence: additive tables; legacy PH/GH/link rows remain untouched.
      CREATE TABLE IF NOT EXISTS gh_assignment_exclusions (
        id BIGSERIAL PRIMARY KEY,
        gh_id VARCHAR(80) NOT NULL REFERENCES gh_requests(id) ON DELETE CASCADE,
        ph_member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        ph_cycle_key VARCHAR(120) NOT NULL,
        failed_ph_id VARCHAR(80) REFERENCES ph_requests(id) ON DELETE SET NULL,
        reason VARCHAR(80) NOT NULL DEFAULT 'ASSIGNMENT_EXPIRED',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (gh_id, ph_member_id, ph_cycle_key)
      );
      CREATE INDEX IF NOT EXISTS gh_assignment_exclusions_member_idx
        ON gh_assignment_exclusions(ph_member_id, ph_cycle_key);

      CREATE TABLE IF NOT EXISTS link_assignment_wallet_snapshots (
        id BIGSERIAL PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        wallet_address VARCHAR(42) NOT NULL,
        chain_id INTEGER NOT NULL,
        token_address VARCHAR(42) NOT NULL,
        token_balance NUMERIC(30, 8),
        native_balance NUMERIC(30, 18),
        block_number BIGINT,
        observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        result VARCHAR(20) NOT NULL CHECK (result IN ('SUFFICIENT','INSUFFICIENT','UNKNOWN')),
        details JSONB NOT NULL DEFAULT '{}'::jsonb
      );
      CREATE INDEX IF NOT EXISTS link_assignment_wallet_snapshot_latest_idx
        ON link_assignment_wallet_snapshots(member_id, observed_at DESC);
      -- Progressive PH streak engine (new source of truth; legacy tables retained for audit).
      CREATE TABLE IF NOT EXISTS ph_streak_member_state (
        member_id UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
        overall_successful_streak_count INTEGER NOT NULL DEFAULT 0 CHECK(overall_successful_streak_count>=0),
        last_successful_cycle_date DATE,
        restoration_attempts SMALLINT NOT NULL DEFAULT 0 CHECK(restoration_attempts BETWEEN 0 AND 2),
        streak_generation INTEGER NOT NULL DEFAULT 1,
        streak_active BOOLEAN NOT NULL DEFAULT TRUE,
        last_break_stage INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS ph_streak_commitment_groups (
        id UUID PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        group_number INTEGER NOT NULL,
        ph_quantity SMALLINT NOT NULL CHECK (ph_quantity BETWEEN 1 AND 10),
        successful_streak_count INTEGER NOT NULL DEFAULT 0 CHECK (successful_streak_count >= 0),
        max_streak_days INTEGER NOT NULL DEFAULT 45 CHECK (max_streak_days BETWEEN 7 AND 365),
        qualified_at TIMESTAMPTZ,
        completed_at TIMESTAMPTZ,
        status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' CHECK(status IN ('ACTIVE','COMPLETED','ARCHIVED')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(member_id, group_number)
      );
      CREATE INDEX IF NOT EXISTS ph_streak_groups_member_idx ON ph_streak_commitment_groups(member_id, group_number);
      CREATE TABLE IF NOT EXISTS ph_streak_daily_cycles (
        id UUID PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        cycle_date DATE NOT NULL,
        commitment_total SMALLINT NOT NULL CHECK (commitment_total BETWEEN 1 AND 10),
        requested_quantity SMALLINT NOT NULL CHECK (requested_quantity BETWEEN 1 AND 10),
        completed_quantity SMALLINT NOT NULL DEFAULT 0,
        status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','COMPLETED','MISSED','RESTORATION')),
        successful_cycle_number INTEGER,
        restoration_deadline_at TIMESTAMPTZ,
        restore_available_at TIMESTAMPTZ,
        restore_expires_at TIMESTAMPTZ,
        restored_at TIMESTAMPTZ,
        break_stage INTEGER NOT NULL DEFAULT 0,
        break_total_ph INTEGER NOT NULL DEFAULT 0,
        break_total_ph_value NUMERIC(18,6) NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        completed_at TIMESTAMPTZ,
        UNIQUE(member_id, cycle_date)
      );
      CREATE INDEX IF NOT EXISTS ph_streak_cycles_member_date_idx ON ph_streak_daily_cycles(member_id, cycle_date DESC);
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS post_completion_upgrade_pending BOOLEAN NOT NULL DEFAULT FALSE;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS post_completion_upgrade_streak_before INTEGER;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS post_completion_upgrade_requested_at TIMESTAMPTZ;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS post_completion_upgrade_grace_deadline_at TIMESTAMPTZ;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS post_completion_upgrade_completed_at TIMESTAMPTZ;
      CREATE INDEX IF NOT EXISTS ph_streak_upgrade_pending_deadline_idx
        ON ph_streak_daily_cycles(post_completion_upgrade_grace_deadline_at)
        WHERE post_completion_upgrade_pending=TRUE;
      CREATE TABLE IF NOT EXISTS ph_streak_cycle_groups (
        cycle_id UUID NOT NULL REFERENCES ph_streak_daily_cycles(id) ON DELETE CASCADE,
        group_id UUID NOT NULL REFERENCES ph_streak_commitment_groups(id) ON DELETE CASCADE,
        success_number INTEGER,
        PRIMARY KEY(cycle_id, group_id),
        UNIQUE(group_id, success_number)
      );
      ALTER TABLE ph_streak_cycle_groups ADD COLUMN IF NOT EXISTS is_incremental BOOLEAN NOT NULL DEFAULT FALSE;
      CREATE TABLE IF NOT EXISTS ph_streak_cycle_group_requests (
        cycle_id UUID NOT NULL,
        group_id UUID NOT NULL REFERENCES ph_streak_commitment_groups(id) ON DELETE CASCADE,
        ph_id VARCHAR(80) NOT NULL REFERENCES ph_requests(id) ON DELETE CASCADE,
        PRIMARY KEY(cycle_id,group_id,ph_id),
        UNIQUE(cycle_id,ph_id),
        FOREIGN KEY(cycle_id,group_id) REFERENCES ph_streak_cycle_groups(cycle_id,group_id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS ph_streak_upgrade_intents (
        id UUID PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        cycle_id UUID NOT NULL REFERENCES ph_streak_daily_cycles(id) ON DELETE CASCADE,
        group_id UUID NOT NULL REFERENCES ph_streak_commitment_groups(id) ON DELETE CASCADE,
        previous_commitment SMALLINT NOT NULL CHECK(previous_commitment BETWEEN 1 AND 10),
        upgraded_commitment SMALLINT NOT NULL CHECK(upgraded_commitment BETWEEN 2 AND 10),
        status VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','REQUESTED','REVERTED')),
        expires_at TIMESTAMPTZ NOT NULL,
        requested_at TIMESTAMPTZ,
        reverted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(group_id)
      );
      ALTER TABLE ph_streak_upgrade_intents DROP CONSTRAINT IF EXISTS ph_streak_upgrade_intents_status_check;
      ALTER TABLE ph_streak_upgrade_intents ADD CONSTRAINT ph_streak_upgrade_intents_status_check
        CHECK(status IN ('PENDING','REQUESTED','REVERTED','COMPLETED','EXPIRED'));
      CREATE INDEX IF NOT EXISTS ph_streak_upgrade_expiry_idx
        ON ph_streak_upgrade_intents(status,expires_at) WHERE status='PENDING';
      CREATE INDEX IF NOT EXISTS ph_streak_upgrade_member_idx
        ON ph_streak_upgrade_intents(member_id,created_at DESC);
      CREATE TABLE IF NOT EXISTS ph_streak_cycle_requests (
        cycle_id UUID NOT NULL REFERENCES ph_streak_daily_cycles(id) ON DELETE CASCADE,
        ph_id VARCHAR(80) NOT NULL REFERENCES ph_requests(id) ON DELETE CASCADE,
        completed_at TIMESTAMPTZ,
        PRIMARY KEY(cycle_id, ph_id),
        UNIQUE(ph_id)
      );
      CREATE TABLE IF NOT EXISTS ph_streak_event_history (
        id BIGSERIAL PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        cycle_id UUID REFERENCES ph_streak_daily_cycles(id) ON DELETE SET NULL,
        group_id UUID REFERENCES ph_streak_commitment_groups(id) ON DELETE SET NULL,
        event_key VARCHAR(180) NOT NULL UNIQUE,
        event_type VARCHAR(32) NOT NULL,
        streak_number INTEGER NOT NULL DEFAULT 0,
        ph_quantity INTEGER NOT NULL DEFAULT 0,
        ph_value NUMERIC(18,6) NOT NULL DEFAULT 0,
        status VARCHAR(40) NOT NULL,
        transaction_hash VARCHAR(80),
        details JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE ph_streak_member_state ADD COLUMN IF NOT EXISTS restoration_attempts SMALLINT NOT NULL DEFAULT 0;
      ALTER TABLE ph_streak_member_state ADD COLUMN IF NOT EXISTS streak_generation INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE ph_streak_member_state ADD COLUMN IF NOT EXISTS streak_active BOOLEAN NOT NULL DEFAULT TRUE;
      ALTER TABLE ph_streak_member_state ADD COLUMN IF NOT EXISTS last_break_stage INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE ph_streak_commitment_groups ADD COLUMN IF NOT EXISTS status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE';
      ALTER TABLE ph_streak_commitment_groups ADD COLUMN IF NOT EXISTS max_streak_days INTEGER NOT NULL DEFAULT 45;
      ALTER TABLE ph_streak_commitment_groups ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;
      DO $$
      DECLARE r RECORD;
      BEGIN
        FOR r IN (
          SELECT conname FROM pg_constraint
          WHERE conrelid = 'ph_streak_commitment_groups'::regclass
            AND contype = 'c'
            AND pg_get_constraintdef(oid) ILIKE '%status%'
            AND pg_get_constraintdef(oid) NOT ILIKE '%COMPLETED%'
        ) LOOP
          EXECUTE format('ALTER TABLE ph_streak_commitment_groups DROP CONSTRAINT IF EXISTS %I', r.conname);
        END LOOP;
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint
          WHERE conrelid = 'ph_streak_commitment_groups'::regclass
            AND conname = 'ph_streak_commitment_groups_status_valid_chk'
        ) THEN
          ALTER TABLE ph_streak_commitment_groups
            ADD CONSTRAINT ph_streak_commitment_groups_status_valid_chk
            CHECK (status IN ('ACTIVE','COMPLETED','ARCHIVED'));
        END IF;
      END $$;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS restore_available_at TIMESTAMPTZ;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS restore_expires_at TIMESTAMPTZ;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS restored_at TIMESTAMPTZ;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS break_stage INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS break_total_ph INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE ph_streak_daily_cycles ADD COLUMN IF NOT EXISTS break_total_ph_value NUMERIC(18,6) NOT NULL DEFAULT 0;
      CREATE TABLE IF NOT EXISTS ph_streak_restoration_payments (
        id BIGSERIAL PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        cycle_id UUID NOT NULL REFERENCES ph_streak_daily_cycles(id) ON DELETE RESTRICT,
        attempt_number SMALLINT NOT NULL CHECK(attempt_number IN (1,2)),
        streak_generation INTEGER NOT NULL DEFAULT 1,
        amount NUMERIC(18,6) NOT NULL CHECK(amount IN (5,10)),
        transaction_hash VARCHAR(80) NOT NULL UNIQUE,
        sender_wallet VARCHAR(42) NOT NULL,
        system_wallet VARCHAR(42) NOT NULL,
        block_number BIGINT NOT NULL,
        verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE ph_streak_restoration_payments ADD COLUMN IF NOT EXISTS streak_generation INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE ph_streak_restoration_payments ADD COLUMN IF NOT EXISTS recipient_wallet VARCHAR(42);
      CREATE TABLE IF NOT EXISTS ph_streak_restoration_intents (
        id VARCHAR(80) PRIMARY KEY,
        member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        cycle_id UUID NOT NULL REFERENCES ph_streak_daily_cycles(id) ON DELETE RESTRICT,
        attempt_number SMALLINT NOT NULL CHECK(attempt_number IN (1,2)),
        streak_generation INTEGER NOT NULL DEFAULT 1,
        amount NUMERIC(18,6) NOT NULL CHECK(amount IN (5,10)),
        sender_wallet VARCHAR(42) NOT NULL,
        recipient_wallet VARCHAR(42) NOT NULL,
        token_address VARCHAR(42) NOT NULL,
        chain_id INTEGER NOT NULL CHECK(chain_id IN (56, 97)),
        status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      ALTER TABLE ph_streak_restoration_intents DROP CONSTRAINT IF EXISTS ph_streak_restoration_intents_member_id_streak_generation_attempt_number_key;
      CREATE UNIQUE INDEX IF NOT EXISTS ph_streak_restoration_intents_pending_uidx
        ON ph_streak_restoration_intents(member_id,streak_generation,attempt_number) WHERE status='PENDING';

      ALTER TABLE ph_streak_restoration_payments DROP CONSTRAINT IF EXISTS ph_streak_restoration_payments_member_id_attempt_number_key;
      CREATE UNIQUE INDEX IF NOT EXISTS ph_streak_restoration_member_generation_attempt_uidx ON ph_streak_restoration_payments(member_id,streak_generation,attempt_number);
      CREATE INDEX IF NOT EXISTS ph_streak_event_history_member_idx ON ph_streak_event_history(member_id,created_at DESC);
      CREATE TABLE IF NOT EXISTS ph_streak_gh_releases (
        id BIGSERIAL PRIMARY KEY,
        group_id UUID NOT NULL REFERENCES ph_streak_commitment_groups(id) ON DELETE CASCADE,
        source_cycle_id UUID NOT NULL REFERENCES ph_streak_daily_cycles(id) ON DELETE CASCADE,
        source_ph_id VARCHAR(80) NOT NULL REFERENCES ph_requests(id) ON DELETE CASCADE,
        installment SMALLINT NOT NULL CHECK(installment BETWEEN 1 AND 3),
        gh_id VARCHAR(80) NOT NULL UNIQUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE(group_id, source_ph_id, installment)
      );

      INSERT INTO app_settings(key,value)
        VALUES ('link_assignment_automation','{"enabled":false,"changedBy":null,"changedAt":null,"reason":"Initial safe default"}'::jsonb)
        ON CONFLICT(key) DO NOTHING;

      -- Hot-path composite indexes for fast member & dashboard queries.
      CREATE INDEX IF NOT EXISTS ph_requests_member_created_idx ON ph_requests(member_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS gh_requests_member_type_status_idx ON gh_requests(member_id, gh_type, status);
      CREATE INDEX IF NOT EXISTS help_links_sender_status_idx ON help_links(sender_id, status);
      CREATE INDEX IF NOT EXISTS help_links_sender_status_expiry_idx ON help_links(sender_id, status, expires_at);
      CREATE INDEX IF NOT EXISTS help_links_ph_status_idx ON help_links(ph_id, status);
      CREATE INDEX IF NOT EXISTS help_links_gh_status_idx ON help_links(gh_id, status);
      CREATE INDEX IF NOT EXISTS pin_wallet_ledger_member_pin_latest_idx ON pin_wallet_ledger(member_id, pin_id, created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS pin_wallet_ledger_pin_event_ref_idx ON pin_wallet_ledger(pin_id, event_type, reference_id);

      -- Ensure GH_RECEIVED Telegram trigger includes split installment metadata (1/3..3/3 for normal GH, 1/2..2/2 for working GH).
      DO $tg$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'peergold_enqueue_telegram_notification') THEN
          CREATE OR REPLACE FUNCTION peergold_telegram_gh_received() RETURNS trigger AS $fn$
          DECLARE
            v_gh_type TEXT := COALESCE(NEW.gh_type, 'PH_USER');
            v_total_parts INTEGER := CASE
              WHEN COALESCE(NEW.gh_type, 'PH_USER') = 'WORKING_INCOME' THEN COALESCE(NULLIF((NEW.metadata->>'splitTotal')::int, 0), 2)
              ELSE COALESCE(NULLIF((NEW.metadata->>'splitTotal')::int, 0), 3)
            END;
            v_part_number INTEGER := CASE
              WHEN COALESCE(NEW.gh_type, 'PH_USER') = 'WORKING_INCOME' THEN COALESCE(NULLIF((NEW.metadata->>'splitPart')::int, 0), 1)
              ELSE COALESCE(NULLIF(NEW.source_installment, 0), NULLIF((NEW.metadata->>'splitPart')::int, 0), 1)
            END;
            v_master_gh_id TEXT := COALESCE(NULLIF(NEW.metadata->>'masterGhId', ''), NULLIF(NEW.metadata->>'memberRequestId', ''), NEW.id);
          BEGIN
            IF OLD.status <> 'COMPLETED' AND NEW.status = 'COMPLETED' THEN
              PERFORM peergold_enqueue_telegram_notification(
                NEW.member_id, 'gh-received:'||NEW.id, 'GH_RECEIVED',
                jsonb_build_object(
                  'ghId', NEW.id,
                  'masterGhId', v_master_gh_id,
                  'amount', NEW.requested_amount,
                  'ghType', v_gh_type,
                  'partNumber', v_part_number,
                  'totalParts', v_total_parts
                )
              );
            END IF;
            RETURN NEW;
          END;
          $fn$ LANGUAGE plpgsql;
        END IF;
      END
      $tg$;
`;

// Schema changes are deployment operations, never part of an HTTP request.
// A transaction-scoped advisory lock serializes concurrent migration runners
// across Vercel instances/processes. The entire migration is atomic.
async function migrateSchema() {
  if (!process.env.DATABASE_URL) {
    const error = new Error("Database is not configured. Set DATABASE_URL.");
    error.status = 503;
    throw error;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [734921806]);
    await client.query(SCHEMA_SQL);
    // Existing installations: preserve the original first registered member as the root.
    // Fresh installations create the root atomically during the authorized first registration.
    await client.query(
      `INSERT INTO system_root_identity(root_key,member_id,initialized_by)
       SELECT 1,id,'database-migration:first-registered-member'
         FROM members
        ORDER BY created_at ASC,id ASC
        LIMIT 1
       ON CONFLICT(root_key) DO NOTHING`
    );
    await client.query(
      `UPDATE members SET role='master_admin', updated_at=NOW()
        WHERE id=(SELECT member_id FROM system_root_identity WHERE root_key=1)
          AND role <> 'master_admin'`
    );
    await client.query("COMMIT");
    console.log("[DB MIGRATION] Schema migration completed successfully.");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { pool, migrateSchema };
