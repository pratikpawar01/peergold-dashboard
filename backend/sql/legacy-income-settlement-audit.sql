-- PEERGOLD legacy income settlement audit (READ ONLY)
-- Run against the production PostgreSQL database before the income-system cutover.
-- This query does NOT update, delete, claim, reverse, or settle any ledger entry.

-- Outstanding and historical totals per member and retired income type.
SELECT
  COALESCE(m.user_code, m.referral_code) AS user_id,
  m.full_name,
  l.source_type,
  l.status,
  COUNT(*) AS ledger_entries,
  SUM(l.amount)::numeric(18,6) AS total_amount,
  MIN(l.earned_at) AS first_entry_at,
  MAX(l.earned_at) AS last_entry_at
FROM member_income_ledger l
JOIN members m ON m.id = l.member_id
WHERE l.source_type IN ('DIRECT_INCOME', 'INCOME_ON_INCOME')
  AND l.status <> 'reversed'
GROUP BY m.user_code, m.referral_code, m.full_name, l.source_type, l.status
ORDER BY user_id, l.source_type, l.status;

-- Detailed unclaimed entries requiring owner review/settlement decision.
SELECT
  COALESCE(m.user_code, m.referral_code) AS user_id,
  m.full_name,
  l.id AS ledger_id,
  l.source_type,
  l.source_reference,
  l.amount,
  l.earned_at,
  l.metadata
FROM member_income_ledger l
JOIN members m ON m.id = l.member_id
WHERE l.source_type IN ('DIRECT_INCOME', 'INCOME_ON_INCOME')
  AND l.status = 'unclaimed'
ORDER BY l.earned_at, user_id, l.id;
