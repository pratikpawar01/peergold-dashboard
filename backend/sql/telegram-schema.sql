
-- PeerOrbit / PEERGOLD Telegram integration. Idempotent, additive migration.
CREATE TABLE IF NOT EXISTS telegram_chats (
  chat_id VARCHAR(32) PRIMARY KEY,
  chat_type VARCHAR(20) NOT NULL DEFAULT 'private',
  first_name VARCHAR(120) NOT NULL DEFAULT '',
  username VARCHAR(64),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (chat_id ~ '^-?[0-9]{1,20}$')
);

CREATE TABLE IF NOT EXISTS telegram_account_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  chat_id VARCHAR(32) NOT NULL REFERENCES telegram_chats(chat_id) ON DELETE CASCADE,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(member_id)
);
CREATE INDEX IF NOT EXISTS telegram_account_links_chat_idx ON telegram_account_links(chat_id, linked_at DESC);

CREATE TABLE IF NOT EXISTS telegram_link_tokens (
  token_hash CHAR(64) PRIMARY KEY,
  member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS telegram_link_tokens_member_idx ON telegram_link_tokens(member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS telegram_link_tokens_expiry_idx ON telegram_link_tokens(expires_at) WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS telegram_notification_preferences (
  member_id UUID PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS telegram_notification_queue (
  id BIGSERIAL PRIMARY KEY,
  event_key VARCHAR(220) NOT NULL UNIQUE,
  member_id UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  event_type VARCHAR(48) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING','PROCESSING','SENT','FAILED','CANCELLED')),
  attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS telegram_notification_queue_ready_idx
  ON telegram_notification_queue(status, available_at, id);

CREATE TABLE IF NOT EXISTS telegram_notification_logs (
  id BIGSERIAL PRIMARY KEY,
  queue_id BIGINT REFERENCES telegram_notification_queue(id) ON DELETE SET NULL,
  member_id UUID REFERENCES members(id) ON DELETE SET NULL,
  chat_id VARCHAR(32),
  event_type VARCHAR(48) NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('SENT','FAILED','SKIPPED')),
  telegram_message_id BIGINT,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS telegram_notification_logs_created_idx ON telegram_notification_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS telegram_notification_logs_member_idx ON telegram_notification_logs(member_id, created_at DESC);

CREATE OR REPLACE FUNCTION peergold_enqueue_telegram_notification(
  p_member_id UUID, p_event_key TEXT, p_event_type TEXT, p_payload JSONB DEFAULT '{}'::jsonb
) RETURNS VOID AS $$
BEGIN
  IF p_member_id IS NULL OR p_event_key IS NULL OR p_event_type IS NULL THEN RETURN; END IF;
  INSERT INTO telegram_notification_queue(event_key,member_id,event_type,payload)
  SELECT p_event_key,m.id,p_event_type,COALESCE(p_payload,'{}'::jsonb)
  FROM members m WHERE m.id=p_member_id AND m.status='active'
  ON CONFLICT(event_key) DO NOTHING;
END;
$$ LANGUAGE plpgsql;

-- Assignment notifications are generated from committed link records, not UI actions.
CREATE OR REPLACE FUNCTION peergold_telegram_help_link_event() RETURNS trigger AS $$
DECLARE
  ph_row RECORD;
  gh_row RECORD;
  ph_assigned NUMERIC(18,6);
  gh_assigned NUMERIC(18,6);
BEGIN
  SELECT p.id,p.member_id,p.member_name,p.amount INTO ph_row
    FROM ph_requests p WHERE p.id=NEW.ph_id;
  IF FOUND THEN
    SELECT COALESCE(SUM(l.amount),0) INTO ph_assigned
      FROM help_links l
      WHERE l.ph_id=NEW.ph_id AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED');
    IF ph_assigned >= ph_row.amount THEN
      PERFORM peergold_enqueue_telegram_notification(
        ph_row.member_id, 'ph-links-assigned:'||ph_row.id, 'PH_LINKS_ASSIGNED',
        jsonb_build_object('phId',ph_row.id,'amount',ph_row.amount)
      );
    END IF;
  END IF;

  SELECT g.id,g.member_id,g.member_name,g.requested_amount,g.unmatched_balance INTO gh_row
    FROM gh_requests g WHERE g.id=NEW.gh_id;
  IF FOUND THEN
    SELECT COALESCE(SUM(l.amount),0) INTO gh_assigned
      FROM help_links l
      WHERE l.gh_id=NEW.gh_id AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED');
    IF gh_assigned >= gh_row.requested_amount THEN
      PERFORM peergold_enqueue_telegram_notification(
        gh_row.member_id, 'gh-assigned:'||gh_row.id, 'GH_ASSIGNED',
        jsonb_build_object('ghId',gh_row.id,'amount',gh_row.requested_amount)
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS peergold_telegram_help_link_event_trigger ON help_links;
CREATE TRIGGER peergold_telegram_help_link_event_trigger
AFTER INSERT OR UPDATE OF status, amount ON help_links
FOR EACH ROW EXECUTE FUNCTION peergold_telegram_help_link_event();

CREATE OR REPLACE FUNCTION peergold_telegram_ph_completed() RETURNS trigger AS $$
BEGIN
  IF OLD.payment_sent_at IS NULL AND NEW.payment_sent_at IS NOT NULL THEN
    PERFORM peergold_enqueue_telegram_notification(
      NEW.member_id, 'ph-completed:'||NEW.id, 'PH_COMPLETED',
      jsonb_build_object('phId',NEW.id,'amount',NEW.amount,'transactionHash',NEW.payment_tx_hash)
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS peergold_telegram_ph_completed_trigger ON ph_requests;
CREATE TRIGGER peergold_telegram_ph_completed_trigger
AFTER UPDATE OF payment_sent_at ON ph_requests
FOR EACH ROW EXECUTE FUNCTION peergold_telegram_ph_completed();

CREATE OR REPLACE FUNCTION peergold_telegram_gh_received() RETURNS trigger AS $$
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
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS peergold_telegram_gh_received_trigger ON gh_requests;
CREATE TRIGGER peergold_telegram_gh_received_trigger
AFTER UPDATE OF status ON gh_requests
FOR EACH ROW EXECUTE FUNCTION peergold_telegram_gh_received();

CREATE OR REPLACE FUNCTION peergold_telegram_streak_event() RETURNS trigger AS $$
DECLARE
  v_group_number INTEGER;
  v_max_days INTEGER;
BEGIN
  SELECT
    COALESCE(NULLIF((NEW.details->>'groupNumber')::int, 0), g.group_number),
    COALESCE(NULLIF((NEW.details->>'maxStreakDays')::int, 0), g.max_streak_days, 45)
  INTO v_group_number, v_max_days
  FROM ph_streak_commitment_groups g
  WHERE g.id = NEW.group_id;

  IF v_group_number IS NULL THEN
    v_group_number := NULLIF((NEW.details->>'groupNumber')::int, 0);
  END IF;
  IF v_max_days IS NULL OR v_max_days <= 0 THEN
    v_max_days := COALESCE(NULLIF((NEW.details->>'maxStreakDays')::int, 0), 45);
  END IF;

  IF NEW.event_type = 'STREAK_COMPLETED' THEN
    PERFORM peergold_enqueue_telegram_notification(
      NEW.member_id, 'streak-completed:'||NEW.event_key, 'STREAK_UPDATED',
      jsonb_build_object(
        'streakCount', NEW.streak_number,
        'phQuantity', NEW.ph_quantity,
        'cycleId', NEW.cycle_id,
        'groupId', NEW.group_id,
        'groupNumber', v_group_number,
        'maxStreakDays', v_max_days
      )
    );
  ELSIF NEW.event_type = 'PH_REQUESTED' THEN
    PERFORM peergold_enqueue_telegram_notification(
      NEW.member_id, 'streak-ph-requested:'||NEW.event_key, 'PH_PENDING',
      jsonb_build_object(
        'streakCount', NEW.streak_number,
        'phQuantity', NEW.ph_quantity,
        'cycleId', NEW.cycle_id,
        'groupId', NEW.group_id,
        'groupNumber', v_group_number
      )
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS peergold_telegram_streak_event_trigger ON ph_streak_event_history;
CREATE TRIGGER peergold_telegram_streak_event_trigger
AFTER INSERT ON ph_streak_event_history
FOR EACH ROW EXECUTE FUNCTION peergold_telegram_streak_event();

CREATE OR REPLACE FUNCTION peergold_telegram_cycle_started() RETURNS trigger AS $$
DECLARE current_streak INTEGER;
BEGIN
  SELECT COALESCE(overall_successful_streak_count,0) INTO current_streak
    FROM ph_streak_member_state WHERE member_id=NEW.member_id;
  PERFORM peergold_enqueue_telegram_notification(
    NEW.member_id, 'streak-cycle-started:'||NEW.id, 'STREAK_CYCLE_STARTED',
    jsonb_build_object('cycleId',NEW.id,'cycleDate',NEW.cycle_date,'streakCount',COALESCE(current_streak,0))
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS peergold_telegram_cycle_started_trigger ON ph_streak_daily_cycles;
CREATE TRIGGER peergold_telegram_cycle_started_trigger
AFTER INSERT ON ph_streak_daily_cycles
FOR EACH ROW EXECUTE FUNCTION peergold_telegram_cycle_started();

CREATE OR REPLACE FUNCTION peergold_telegram_grace_started() RETURNS trigger AS $$
BEGIN
  IF NEW.status='RESTORATION' AND (TG_OP='INSERT' OR OLD.status IS DISTINCT FROM 'RESTORATION') THEN
    PERFORM peergold_enqueue_telegram_notification(
      NEW.member_id, 'streak-grace-started:'||NEW.id, 'STREAK_GRACE_STARTED',
      jsonb_build_object('cycleId',NEW.id,'streakCount',COALESCE(NEW.successful_cycle_number,0),'graceExpiresAt',NEW.restore_expires_at)
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS peergold_telegram_grace_started_trigger ON ph_streak_daily_cycles;
CREATE TRIGGER peergold_telegram_grace_started_trigger
AFTER INSERT OR UPDATE OF status ON ph_streak_daily_cycles
FOR EACH ROW EXECUTE FUNCTION peergold_telegram_grace_started();

-- Reminders are inserted idempotently by the protected scheduler endpoint.
CREATE OR REPLACE FUNCTION peergold_enqueue_telegram_reminders() RETURNS INTEGER AS $$
DECLARE queued_count INTEGER := 0;
        inserted_count INTEGER := 0;
BEGIN
  INSERT INTO telegram_notification_queue(event_key,member_id,event_type,payload)
  SELECT 'ph-reminder:'||c.id, c.member_id, 'PH_REMINDER',
         jsonb_build_object('cycleId',c.id,'streakCount',COALESCE(c.successful_cycle_number,0),
           'deadlineAt',((c.cycle_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))
  FROM ph_streak_daily_cycles c
  WHERE c.status='PENDING'
    AND c.completed_quantity < c.commitment_total
    AND NOW() >= (((c.cycle_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata') - INTERVAL '6 hours')
    AND NOW() < ((c.cycle_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
  ON CONFLICT(event_key) DO NOTHING;
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  queued_count := queued_count + inserted_count;

  INSERT INTO telegram_notification_queue(event_key,member_id,event_type,payload)
  SELECT 'ph-grace-reminder:'||c.id, c.member_id, 'PH_GRACE_REMINDER',
         jsonb_build_object('cycleId',c.id,'streakCount',COALESCE(c.successful_cycle_number,0),'graceExpiresAt',c.restore_expires_at)
  FROM ph_streak_daily_cycles c
  WHERE c.status='RESTORATION'
    AND c.restore_expires_at IS NOT NULL
    AND NOW() >= (c.restore_expires_at - INTERVAL '6 hours')
    AND NOW() < c.restore_expires_at
  ON CONFLICT(event_key) DO NOTHING;
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  queued_count := queued_count + inserted_count;

  -- Hourly pending PH reminder (every 1h after GH link is assigned until paid/expired)
  INSERT INTO telegram_notification_queue(event_key,member_id,event_type,payload)
  SELECT
    'ph-hourly-pending:' || sub.ph_id || ':h' || sub.hour_number,
    sub.member_id,
    'PH_HOURLY_PENDING_REMINDER',
    jsonb_build_object(
      'phId', sub.ph_id,
      'amount', sub.amount,
      'hourNumber', sub.hour_number,
      'firstAssignedAt', sub.first_assigned_at
    )
  FROM (
    SELECT
      p.id AS ph_id,
      p.member_id,
      p.amount,
      MIN(l.created_at) AS first_assigned_at,
      FLOOR(EXTRACT(EPOCH FROM (NOW() - MIN(l.created_at))) / 3600)::int AS hour_number
    FROM ph_requests p
    JOIN help_links l ON l.ph_id = p.id AND l.status IN ('PENDING','SLIP_UPLOADED')
    JOIN members m ON m.id = p.member_id AND m.status = 'active'
    WHERE p.payment_sent_at IS NULL
      AND p.payment_tx_hash IS NULL
      AND p.expired_at IS NULL
      AND p.status NOT IN ('EXPIRED','Completed','COMPLETED','Payment Sent','Rejected By Admin')
      AND (p.ph_payment_deadline_at IS NULL OR p.ph_payment_deadline_at > NOW())
    GROUP BY p.id, p.member_id, p.amount
    HAVING MIN(l.created_at) <= NOW() - INTERVAL '1 hour'
  ) sub
  WHERE sub.hour_number >= 1
  ON CONFLICT(event_key) DO NOTHING;
  GET DIAGNOSTICS inserted_count = ROW_COUNT;
  queued_count := queued_count + inserted_count;
  RETURN queued_count;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS telegram_broadcasts (
  id BIGSERIAL PRIMARY KEY,
  kind VARCHAR(20) NOT NULL DEFAULT 'NOTICE' CHECK (kind IN ('BANNER','OFFER','NOTICE')),
  title VARCHAR(140) NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  has_uploaded_image BOOLEAN NOT NULL DEFAULT FALSE,
  target_type VARCHAR(20) NOT NULL DEFAULT 'ALL' CHECK (target_type IN ('ALL','UID')),
  target_uid VARCHAR(64),
  include_muted BOOLEAN NOT NULL DEFAULT FALSE,
  total_recipients INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(20) NOT NULL DEFAULT 'SENT',
  created_by VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS telegram_broadcasts_created_idx ON telegram_broadcasts(created_at DESC);


CREATE TABLE IF NOT EXISTS telegram_webhook_updates (
  update_id BIGINT PRIMARY KEY,
  status VARCHAR(16) NOT NULL DEFAULT 'PROCESSING' CHECK(status IN ('PROCESSING','PROCESSED','FAILED')),
  attempts SMALLINT NOT NULL DEFAULT 1,
  last_error TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS telegram_webhook_updates_received_idx ON telegram_webhook_updates(received_at DESC);
