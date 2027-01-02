const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { generateId } = require('../idGenerator');
const { recordCompletedPhIncome } = require('../services/commissionEngine');
const { sweepExpiredLinks } = require('../services/linkSwap');
const blockchain = require('../services/peergoldBlockchain');
const { getActivePinWallet } = require('../services/pinWalletRotation');
const { expireUnrequestedPostCompletionUpgrades } = require('../services/phStreakUpgradeExpiry');
const { isZeroStreakFreezeWindow, getNextIstMidnightMs } = require('../services/phStreakDeadlines');
const { checkActionMaintenance } = require('../services/systemPersonalisation');
const router = express.Router();

router.use(requireAuth);
// Dashboard reads are available without wallet linking. Any member mutation
// (PH/GH, PIN transfers, payment confirmations, etc.) requires the linked wallet.
const { requireVerifiedWallet } = require("../middleware/requireVerifiedWallet");
router.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  return requireVerifiedWallet(req, res, next);
});
const id = (prefix) => {
  const upper = String(prefix || '').toUpperCase();
  if (prefix === 'PGPIN') return generateId('PIN');
  if (upper === 'GHO') return generateId('GHO');
  if (upper.startsWith('GH')) return generateId('GH');
  return generateId(prefix);
};
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const activeNetworkLabel = () => (Number(process.env.PEERGOLD_CHAIN_ID || 97) === 56 ? 'BNB Smart Chain' : 'BNB Testnet');
const activeTokenLabel = () => (Number(process.env.PEERGOLD_CHAIN_ID || 97) === 56 ? 'USDT' : 'mUSDT');

// A streak commitment is only a count commitment. Every PH request must also
// own one distinct PIN that has been reserved for that exact PH request.
async function assertPhPinAllocated(db, { phId, memberId, pinId, lock = false }) {
  const normalizedPinId = String(pinId || '').trim();
  if (!normalizedPinId) throw fail('This PH request has no PIN allocated. Purchase or receive an available PIN before proceeding.', 409);
  const result = await db.query(`
    SELECT pp.id, pp.status
    FROM pin_purchases pp
    WHERE pp.id=$1 AND pp.member_id=$2 AND pp.status='REQUESTED'
      AND EXISTS (
        SELECT 1 FROM pin_wallet_ledger pl
        WHERE pl.pin_id=pp.id AND pl.member_id=$2
          AND pl.event_type='PH_ALLOCATED' AND pl.reference_id=$3
      )
    ${lock ? 'FOR UPDATE' : ''}
  `, [normalizedPinId, memberId, phId]);
  if (!result.rowCount) throw fail('This PH request does not have its own valid reserved PIN. It cannot proceed to payment.', 409);
  return result.rows[0];
}

// Automatically marks GH records COMPLETED once BNB Testnet verification proves
// the exact USDT transfer reached the GH receiver's registered wallet address.
async function autoCompleteConfirmedGhRequests(client, { phId, txHash, verifiedRecipients = [], blockNumber = null }) {
  const normalizedTx = String(txHash || '').trim();
  if (!/^0x[a-fA-F0-9]{64}$/.test(normalizedTx)) return [];
  const recipientSet = new Set(
    verifiedRecipients
      .map((addr) => String(addr || '').trim().toLowerCase())
      .filter((addr) => /^0x[a-f0-9]{40}$/.test(addr))
  );
  if (!recipientSet.size) return [];

  const candidates = await client.query(`
    SELECT g.id, g.member_id, g.gh_type, g.requested_amount, g.unmatched_balance, g.status,
           COALESCE(NULLIF(m.verified_wallet_address,''), NULLIF(g.wallet_address,''), NULLIF(m.wallet_address,''), sw.wallet_address, '') AS receiver_wallet
    FROM gh_requests g
    LEFT JOIN members m ON m.id = g.member_id
    LEFT JOIN system_wallet_profiles sw ON sw.id = g.system_wallet_profile_id
    WHERE g.id IN (
      SELECT l.gh_id
      FROM help_links l
      WHERE l.ph_id = $1::varchar(80)
        AND l.status = 'CONFIRMED'
    )
      AND g.status NOT IN ('COMPLETED', 'CANCELLED')
    FOR UPDATE OF g
  `, [phId]);

  const completed = [];
  for (const gh of candidates.rows) {
    if (Number(gh.unmatched_balance || 0) > 0.000001) continue;
    const receiverWallet = String(gh.receiver_wallet || '').trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(receiverWallet)) continue;
    if (!recipientSet.has(receiverWallet)) continue;

    const linkCheck = await client.query(`
      SELECT
        COUNT(*)::int AS total_links,
        COUNT(*) FILTER (WHERE l.status = 'CONFIRMED')::int AS confirmed_links,
        COALESCE(SUM(l.amount) FILTER (WHERE l.status = 'CONFIRMED'), 0)::numeric AS confirmed_amount
      FROM help_links l
      WHERE l.gh_id = $1::varchar(80)
        AND l.status IN ('PENDING', 'SLIP_UPLOADED', 'CONFIRMED')
    `, [gh.id]);
    const stats = linkCheck.rows[0] || {};
    const totalLinks = Number(stats.total_links || 0);
    const confirmedLinks = Number(stats.confirmed_links || 0);
    const confirmedAmount = Number(stats.confirmed_amount || 0);
    if (totalLinks < 1 || confirmedLinks !== totalLinks) continue;
    if (confirmedAmount + 0.000001 < Number(gh.requested_amount || 0)) continue;

    const updated = await client.query(`
      UPDATE gh_requests
      SET status = 'COMPLETED',
          metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
            'practiceMode', false,
            'autoConfirmedOnChain', true,
            'receiverConfirmedAt', NOW(),
            'transactionHash', $2::text,
            'verifiedBlockNumber', $3::bigint,
            'verifiedRecipientWallet', $4::text
          )
      WHERE id = $1::varchar(80) AND status NOT IN ('COMPLETED', 'CANCELLED')
      RETURNING id
    `, [gh.id, normalizedTx, blockNumber === null ? null : Number(blockNumber), receiverWallet]);

    if (updated.rowCount) {
      await client.query(`
        INSERT INTO link_swap_logs(actor_email, action, link_id, details)
        SELECT 'system-onchain-auto', 'AUTO_GH_COMPLETED_ONCHAIN', l.id,
               jsonb_build_object('phId', $1::varchar(80), 'ghId', $2::varchar(80), 'txHash', $3::text,
                                  'blockNumber', $4::bigint, 'recipientWallet', $5::text, 'amount', l.amount)
        FROM help_links l
        WHERE l.ph_id = $1::varchar(80) AND l.gh_id = $2::varchar(80) AND l.status = 'CONFIRMED'
        LIMIT 1
      `, [phId, gh.id, normalizedTx, blockNumber === null ? null : Number(blockNumber), receiverWallet]);
      completed.push(gh.id);
    }
  }
  return completed;
}

async function getPhPaymentRecipients(db, phId) {
  const links = await db.query(`SELECT l.id,l.amount,l.status,
      COALESCE(NULLIF(m.verified_wallet_address,''),NULLIF(m.wallet_address,''),NULLIF(g.wallet_address,''),sw.wallet_address,'') AS recipient_wallet
    FROM help_links l
    LEFT JOIN gh_requests g ON g.id=l.gh_id
    LEFT JOIN members m ON m.id=l.receiver_id
    LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
    WHERE l.ph_id=$1::varchar(80)
      AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')
      AND COALESCE(g.status,'OPEN')<>'CANCELLED'
    ORDER BY l.created_at ASC,l.id ASC`, [phId]);
  const active = links.rows.filter((row) => Number(row.amount) > 0);
  const total = active.reduce((sum, row) => sum + Number(row.amount), 0);
  if (Math.abs(total - 20) > 0.000001) throw fail('This PH is not fully matched for the complete 20 USDT payment.', 409);
  if (active.some((row) => !/^0x[a-fA-F0-9]{40}$/.test(String(row.recipient_wallet || '')))) {
    throw fail('One or more assigned GH wallet addresses are missing or invalid.', 409);
  }
  if (active.length === 1 && Math.abs(Number(active[0].amount) - 20) < 0.000001) {
    return { recipientA: active[0].recipient_wallet, recipientB: active[0].recipient_wallet, links: active };
  }
  if (active.length === 2 && active.every((row) => Math.abs(Number(row.amount) - 10) < 0.000001)) {
    return { recipientA: active[0].recipient_wallet, recipientB: active[1].recipient_wallet, links: active };
  }
  throw fail('PH assignment must be one 20 USDT recipient or two 10 USDT recipients.', 409);
}

async function claimPhTransaction(client, { txHash, memberId, phRequestIds, paymentKind }) {
  const normalizedHash = String(txHash).toLowerCase();
  const idsJson = JSON.stringify(phRequestIds);
  await client.query(`INSERT INTO ph_payment_tx_claims(transaction_hash,member_id,request_ids,payment_kind,status)
    VALUES($1,$2::uuid,$3::jsonb,$4,'SUBMITTED') ON CONFLICT(transaction_hash) DO NOTHING`,
    [normalizedHash, memberId, idsJson, paymentKind]);
  const result = await client.query(`SELECT member_id,request_ids,payment_kind,status
    FROM ph_payment_tx_claims WHERE transaction_hash=$1 FOR UPDATE`, [normalizedHash]);
  const claim = result.rows[0];
  if (!claim || claim.member_id !== memberId || claim.payment_kind !== paymentKind ||
      JSON.stringify(claim.request_ids) !== JSON.stringify(phRequestIds)) {
    throw fail('This blockchain transaction hash is already reserved for a different PEERORBIT PH payment.', 409);
  }
  return claim;
}

async function assertPhNotReservedByBatch(db, ph) {
  if(!ph?.payment_batch_intent_id) return;
  const result=await db.query(`SELECT status,expires_at FROM ph_payment_batch_intents WHERE id=$1 FOR UPDATE`,[ph.payment_batch_intent_id]);
  const intent=result.rows[0];
  if(intent&&(intent.status==='SUBMITTED'||(intent.status==='PREPARED'&&new Date(intent.expires_at).getTime()>Date.now()))) {
    throw fail('This PH request is currently reserved by Send All PH. Finish or verify that batch before sending it individually.',409);
  }
  await db.query(`UPDATE ph_requests SET payment_batch_intent_id=NULL WHERE id=$1 AND payment_batch_intent_id=$2`,[ph.id,ph.payment_batch_intent_id]);
}
let _platformSettingsCache = null;
let _platformSettingsCacheAt = 0;
const PLATFORM_SETTINGS_TTL_MS = 30_000;
const getPlatformSettings = async (db=pool) => {
  const isDefaultPool = db === pool;
  if (isDefaultPool && _platformSettingsCache && Date.now() - _platformSettingsCacheAt < PLATFORM_SETTINGS_TTL_MS) {
    return _platformSettingsCache;
  }
  const r=await db.query("SELECT value FROM app_settings WHERE key='platform_settings'");
  const v=r.rows[0]?.value||{};
  const days=Array.isArray(v.ghInstallmentDays)&&v.ghInstallmentDays.length===2?v.ghInstallmentDays.map(Number):[8,16];
  const parsed = {pinPrice:Number(v.pinPrice??1),ghInstallmentDays:days,ghDueHours:Math.max(1,Math.min(168,Math.floor(Number(v.ghDueHours??24))))};
  if (isDefaultPool) {
    _platformSettingsCache = parsed;
    _platformSettingsCacheAt = Date.now();
  }
  return parsed;
};



async function resetThirdBreakIfExhausted(db, memberId) {
  const restoreState = await db.query(`SELECT restoration_attempts FROM ph_streak_member_state WHERE member_id=$1::uuid`, [memberId]);
  if (Number(restoreState.rows[0]?.restoration_attempts || 0) < 2) return false;
  const activeBatchIntent = await db.query(
    `SELECT id FROM ph_payment_batch_intents WHERE member_id=$1::uuid
     AND (status='SUBMITTED' OR (status='PREPARED' AND expires_at>NOW())) LIMIT 1`,
    [memberId]
  );
  if (activeBatchIntent.rowCount) return false;
  const thirdBreakCycle = await db.query(
    `SELECT id,break_stage,break_total_ph,break_total_ph_value FROM ph_streak_daily_cycles
     WHERE member_id=$1::uuid AND status='RESTORATION' AND restored_at IS NULL
       AND NOT EXISTS(
         SELECT 1 FROM ph_streak_daily_cycles c2
         WHERE c2.member_id=$1::uuid AND c2.status='COMPLETED' AND c2.cycle_date > ph_streak_daily_cycles.cycle_date
       )
     ORDER BY cycle_date DESC LIMIT 1`,
    [memberId]
  );
  if (!thirdBreakCycle.rowCount) return false;
  const broken = thirdBreakCycle.rows[0];
  await db.query(`UPDATE ph_streak_commitment_groups SET status='ARCHIVED' WHERE member_id=$1::uuid AND status='ACTIVE'`, [memberId]);
  await db.query(
    `UPDATE gh_requests SET status='CANCELLED',unmatched_balance=0,metadata=metadata || jsonb_build_object('lapsedByStreakReset',true,'lapsedAt',NOW())
     WHERE member_id=$1::uuid AND gh_type='PH_USER' AND metadata->>'source'='PH_STREAK' AND status NOT IN ('COMPLETED','CANCELLED')`,
    [memberId]
  );
  await db.query(
    `UPDATE pin_purchases pp SET status='AVAILABLE' FROM ph_requests p
     WHERE p.member_id=$1::uuid AND p.payment_sent_at IS NULL AND p.payment_tx_hash IS NULL AND p.payment_batch_intent_id IS NULL AND p.status NOT IN ('Completed','COMPLETED','EXPIRED')
       AND p.metadata->>'streakCycleId' IS NOT NULL AND p.metadata->>'pinId'=pp.id AND pp.member_id=$1::uuid AND pp.status='REQUESTED'`,
    [memberId]
  );
  await db.query(
    `UPDATE ph_requests SET status='EXPIRED',expired_at=COALESCE(expired_at,NOW()),unmatched_balance=0,
       metadata=metadata || jsonb_build_object('lapsedByStreakReset',true,'lapsedAt',NOW())
     WHERE member_id=$1::uuid AND payment_sent_at IS NULL AND payment_tx_hash IS NULL AND payment_batch_intent_id IS NULL AND status NOT IN ('Completed','COMPLETED','EXPIRED') AND metadata->>'streakCycleId' IS NOT NULL`,
    [memberId]
  );
  await db.query(
    `UPDATE ph_streak_member_state SET overall_successful_streak_count=0,last_successful_cycle_date=NULL,streak_active=FALSE,
       last_break_stage=$2,updated_at=NOW() WHERE member_id=$1::uuid`,
    [memberId, broken.break_stage]
  );
  await db.query(`UPDATE ph_streak_daily_cycles SET status='MISSED',post_completion_upgrade_pending=FALSE WHERE id=$1::uuid`, [broken.id]);
  await db.query(
    `INSERT INTO ph_streak_event_history(member_id,cycle_id,event_key,event_type,streak_number,ph_quantity,ph_value,status,details)
     VALUES($1::uuid,$2::uuid,$3,'STREAK_RESET',$4,$5,$6,'RESET',$7::jsonb) ON CONFLICT(event_key) DO NOTHING`,
    [memberId, broken.id, `streak-reset:${broken.id}`, broken.break_stage, broken.break_total_ph, broken.break_total_ph_value,
      JSON.stringify({ reason: 'THIRD_BREAK_NO_RESTORATION', historyPreserved: true, unreceivedGhLapsed: true })]
  );
  return true;
}

// Progressive PH streak API. Each upgrade creates an independent qualification group.
router.get('/ph-streak', async (req,res,next) => {
  try {
    const hasExpiredUpgrade = await pool.query(`SELECT EXISTS(
      SELECT 1 FROM ph_streak_upgrade_intents WHERE member_id=$1::uuid AND status='PENDING' AND expires_at<=NOW()
    ) OR EXISTS(
      SELECT 1 FROM ph_streak_daily_cycles WHERE member_id=$1::uuid AND post_completion_upgrade_pending=TRUE
        AND post_completion_upgrade_grace_deadline_at<=NOW() AND status='COMPLETED'
    ) AS needs_expiry`, [req.auth.sub]);
    if (hasExpiredUpgrade.rows[0]?.needs_expiry) {
      await expireUnrequestedPostCompletionUpgrades({ memberId: req.auth.sub });
    }
    const groups = await pool.query(`SELECT id,group_number,ph_quantity,successful_streak_count,max_streak_days,qualified_at,completed_at,status,created_at
      FROM ph_streak_commitment_groups WHERE member_id=$1 AND status='ACTIVE' ORDER BY group_number`,[req.auth.sub]);
    const total = groups.rows.reduce((n,g)=>n+Number(g.ph_quantity),0);
    // A missed IST cycle enters a separate 24-hour restoration window after its 48h grace deadline.
    // Always evaluate from last_successful_cycle_date + 1 (strict IST calendar dates, regardless of login gaps).
    if (groups.rowCount) {
      const missed = await pool.query(`WITH target_missed AS (
          SELECT COALESCE(
            (SELECT CASE
              WHEN s.last_successful_cycle_date IS NOT NULL THEN (s.last_successful_cycle_date + 1)
              ELSE ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1)
             END
             FROM ph_streak_member_state s WHERE s.member_id=$1),
            ((NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1)
          ) AS missed_date
        )
        INSERT INTO ph_streak_daily_cycles(id,member_id,cycle_date,commitment_total,requested_quantity,status,restoration_deadline_at,restore_available_at,restore_expires_at,break_stage,break_total_ph,break_total_ph_value)
        SELECT gen_random_uuid(),$1::uuid,tm.missed_date,$2,$2,'PENDING',
          ((tm.missed_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata'),
          ((tm.missed_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata'),
          ((tm.missed_date + 3)::timestamp AT TIME ZONE 'Asia/Kolkata'),
          COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1),0),
          COALESCE((SELECT COUNT(*)::int FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL),0),
          COALESCE((SELECT SUM(amount) FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL),0)
        FROM target_missed tm
        WHERE tm.missed_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
          AND EXISTS(SELECT 1 FROM ph_streak_commitment_groups WHERE member_id=$1 AND status='ACTIVE' AND created_at < ((tm.missed_date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'))
          AND COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1), 0) > 0
          AND NOT EXISTS(SELECT 1 FROM ph_streak_daily_cycles WHERE member_id=$1 AND cycle_date=tm.missed_date)
          AND NOT EXISTS(
            SELECT 1 FROM ph_streak_daily_cycles c2
            WHERE c2.member_id=$1 AND c2.status='COMPLETED' AND c2.completed_at IS NOT NULL
              AND (c2.completed_at AT TIME ZONE 'Asia/Kolkata')::date=tm.missed_date
          )
        ON CONFLICT(member_id,cycle_date) DO NOTHING RETURNING id,break_stage,break_total_ph,break_total_ph_value`,[req.auth.sub,total]);
      if (missed.rowCount) for (const group of groups.rows) await pool.query(`INSERT INTO ph_streak_cycle_groups(cycle_id,group_id) VALUES($1::uuid,$2::uuid) ON CONFLICT DO NOTHING`,[missed.rows[0].id,group.id]);
      // Heal any premature RESTORATION rows created before the Grace-Period fix (where
      // restore_available_at is still in the future) so the member gets their full 24h Grace Period.
      await pool.query(`UPDATE ph_streak_daily_cycles
        SET status='PENDING'
        WHERE member_id=$1
          AND status='RESTORATION'
          AND restored_at IS NULL
          AND COALESCE(post_completion_upgrade_pending,FALSE)=FALSE
          AND restore_available_at IS NOT NULL
          AND restore_available_at > NOW()`,[req.auth.sub]);
      await pool.query(`UPDATE ph_streak_daily_cycles SET status='RESTORATION',
        restoration_deadline_at=COALESCE(restoration_deadline_at,((cycle_date + 2)::timestamp) AT TIME ZONE 'Asia/Kolkata'),
        restore_available_at=COALESCE(restore_available_at,((cycle_date + 2)::timestamp) AT TIME ZONE 'Asia/Kolkata'),
        restore_expires_at=COALESCE(restore_expires_at,((cycle_date + 3)::timestamp) AT TIME ZONE 'Asia/Kolkata'),
        break_stage=CASE WHEN break_stage=0 THEN COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1),0) ELSE break_stage END,
        break_total_ph=CASE WHEN break_total_ph=0 THEN COALESCE((SELECT COUNT(*)::int FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL),0) ELSE break_total_ph END,
        break_total_ph_value=CASE WHEN break_total_ph_value=0 THEN COALESCE((SELECT SUM(amount) FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL),0) ELSE break_total_ph_value END
        WHERE member_id=$1 AND status='PENDING' AND cycle_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
          AND ((cycle_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata') <= NOW()
          AND COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1), 0) > 0
          AND NOT EXISTS(
            SELECT 1 FROM ph_requests p0
            WHERE p0.metadata->>'streakCycleId'=ph_streak_daily_cycles.id::text
              AND p0.metadata->>'zeroStreakNoGrace'='true'
          )
          AND NOT EXISTS(
            SELECT 1 FROM ph_streak_daily_cycles c2
            WHERE c2.member_id=$1 AND c2.status='COMPLETED' AND c2.completed_at IS NOT NULL
              AND (c2.completed_at AT TIME ZONE 'Asia/Kolkata')::date=ph_streak_daily_cycles.cycle_date
          )`,[req.auth.sub]);
      const expiredBatchIntents=await pool.query(`SELECT id FROM ph_payment_batch_intents WHERE member_id=$1::uuid AND status='PREPARED' AND expires_at<=NOW()`,[req.auth.sub]);
      for(const expiredIntent of expiredBatchIntents.rows){
        await pool.query(`UPDATE ph_payment_batch_intents SET status='EXPIRED' WHERE id=$1 AND status='PREPARED'`,[expiredIntent.id]);
        await pool.query(`UPDATE ph_requests SET payment_batch_intent_id=NULL WHERE member_id=$1::uuid AND payment_batch_intent_id=$2`,[req.auth.sub,expiredIntent.id]);
      }
      const activeBatchIntent=await pool.query(`SELECT id FROM ph_payment_batch_intents WHERE member_id=$1::uuid
        AND (status='SUBMITTED' OR (status='PREPARED' AND expires_at>NOW())) LIMIT 1`,[req.auth.sub]);
      if (await resetThirdBreakIfExhausted(pool, req.auth.sub)) {
        groups.rows=[]; groups.rowCount=0;
      }
      // Once the extra 24-hour restoration window expires, the streak is reset.
      // Event, PH, GH and payment rows remain as permanent history.
      const expiredRestore = await pool.query(`SELECT id,break_stage,break_total_ph,break_total_ph_value FROM ph_streak_daily_cycles
        WHERE member_id=$1 AND status='RESTORATION' AND restored_at IS NULL
          AND restore_expires_at IS NOT NULL AND restore_expires_at<=NOW()
          AND NOT EXISTS(
            SELECT 1 FROM ph_streak_daily_cycles c2
            WHERE c2.member_id=$1 AND c2.status='COMPLETED' AND c2.cycle_date > ph_streak_daily_cycles.cycle_date
          )
          AND (
            break_stage > 0
            OR EXISTS(
              SELECT 1 FROM ph_streak_daily_cycles c3
              WHERE c3.member_id=$1 AND c3.status='COMPLETED' AND c3.cycle_date < ph_streak_daily_cycles.cycle_date
            )
          )
        ORDER BY cycle_date DESC LIMIT 1`,[req.auth.sub]);
      if (expiredRestore.rowCount && !activeBatchIntent.rowCount) {
        await pool.query(`UPDATE ph_streak_commitment_groups SET status='ARCHIVED' WHERE member_id=$1 AND status='ACTIVE'`,[req.auth.sub]);
        await pool.query(`UPDATE gh_requests SET status='CANCELLED',unmatched_balance=0,
          metadata=metadata || jsonb_build_object('lapsedByStreakReset',true,'lapsedAt',NOW())
          WHERE member_id=$1 AND gh_type='PH_USER' AND metadata->>'source'='PH_STREAK'
            AND status NOT IN ('COMPLETED','CANCELLED')`,[req.auth.sub]);
        await pool.query(`UPDATE pin_purchases pp SET status='AVAILABLE' FROM ph_requests p
          WHERE p.member_id=$1 AND p.payment_sent_at IS NULL AND p.payment_tx_hash IS NULL AND p.payment_batch_intent_id IS NULL AND p.status NOT IN ('Completed','COMPLETED','EXPIRED')
            AND p.metadata->>'streakCycleId' IS NOT NULL AND p.metadata->>'pinId'=pp.id AND pp.member_id=$1 AND pp.status='REQUESTED'`,[req.auth.sub]);
        await pool.query(`UPDATE ph_requests SET status='EXPIRED',expired_at=COALESCE(expired_at,NOW()),unmatched_balance=0,
          metadata=metadata || jsonb_build_object('lapsedByStreakReset',true,'lapsedAt',NOW())
          WHERE member_id=$1 AND payment_sent_at IS NULL AND payment_tx_hash IS NULL AND payment_batch_intent_id IS NULL AND status NOT IN ('Completed','COMPLETED','EXPIRED') AND metadata->>'streakCycleId' IS NOT NULL`,[req.auth.sub]);
        await pool.query(`UPDATE ph_streak_member_state SET overall_successful_streak_count=0,last_successful_cycle_date=NULL,
          streak_active=FALSE,last_break_stage=$2,updated_at=NOW() WHERE member_id=$1`,[req.auth.sub,expiredRestore.rows[0].break_stage]);
        await pool.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,event_key,event_type,streak_number,ph_quantity,ph_value,status,details)
          VALUES($1::uuid,$2::uuid,$3,'STREAK_RESET',$4,$5,$6,'RESET',$7::jsonb) ON CONFLICT(event_key) DO NOTHING`,
          [req.auth.sub,expiredRestore.rows[0].id,`streak-reset:${expiredRestore.rows[0].id}`,expiredRestore.rows[0].break_stage,expiredRestore.rows[0].break_total_ph,expiredRestore.rows[0].break_total_ph_value,JSON.stringify({reason:'RESTORATION_WINDOW_EXPIRED',historyPreserved:true,unreceivedGhLapsed:true})]);
        await pool.query(`UPDATE ph_streak_daily_cycles SET status='MISSED',post_completion_upgrade_pending=FALSE WHERE id=$1::uuid`,[expiredRestore.rows[0].id]);
        groups.rows=[]; groups.rowCount=0;
      }
    }
    // Prioritize any unresolved RESTORATION cycle so the UI always matches the
    // exact row that POST /ph-streak/commit and POST /ph-requests/request-batch lock on.
    const [current, memberState, history, todayCycleResult, completedTodayResult, cycleHistory] = await Promise.all([
      pool.query(`SELECT id,cycle_date,commitment_total,completed_quantity,status,restoration_deadline_at,restore_available_at,restore_expires_at,restored_at,break_stage,break_total_ph,break_total_ph_value,
        post_completion_upgrade_pending,post_completion_upgrade_streak_before,post_completion_upgrade_requested_at,post_completion_upgrade_grace_deadline_at
      FROM ph_streak_daily_cycles
      WHERE member_id=$1
      ORDER BY (
        status='RESTORATION'
        AND restored_at IS NULL
        AND NOT EXISTS(
          SELECT 1 FROM ph_streak_daily_cycles c2
          WHERE c2.member_id=$1 AND c2.status='COMPLETED' AND c2.cycle_date > ph_streak_daily_cycles.cycle_date
        )
      ) DESC, cycle_date DESC
      LIMIT 1`,[req.auth.sub]),
      pool.query(`SELECT overall_successful_streak_count,restoration_attempts,streak_active,last_break_stage FROM ph_streak_member_state WHERE member_id=$1`,[req.auth.sub]),
      // One PH-centric history row per submitted request. Status changes from
      // REQUESTED to COMPLETED only after the verified 20 USDT payment is recorded.
      // Internal reset, restoration, upgrade and GH events are deliberately hidden.
      pool.query(`SELECT p.id,'PH_REQUEST'::text AS event_type,
        COALESCE(c.successful_cycle_number,0)::int AS streak_number,
        1::int AS ph_quantity,p.amount::numeric AS ph_value,
        CASE WHEN p.payment_sent_at IS NOT NULL THEN 'COMPLETED' WHEN p.status='EXPIRED' THEN 'EXPIRED' ELSE 'REQUESTED' END AS status,
        p.payment_tx_hash AS transaction_hash,
        jsonb_build_object('phRequestId',p.id,'cycleDate',c.cycle_date,
          'requestedAt',p.created_at,'completedAt',p.payment_sent_at) AS details,
        COALESCE(p.payment_sent_at,p.created_at) AS created_at
      FROM ph_streak_cycle_requests cr
      JOIN ph_streak_daily_cycles c ON c.id=cr.cycle_id
      JOIN ph_requests p ON p.id=cr.ph_id
      WHERE c.member_id=$1::uuid
      ORDER BY COALESCE(p.payment_sent_at,p.created_at) DESC,p.id DESC LIMIT 200`,[req.auth.sub]),
      pool.query(`SELECT c.id,c.cycle_date,c.commitment_total,c.requested_quantity,
        c.completed_quantity,c.status,c.successful_cycle_number,c.post_completion_upgrade_pending,
        c.post_completion_upgrade_streak_before,c.post_completion_upgrade_requested_at,c.post_completion_upgrade_grace_deadline_at,
        COUNT(DISTINCT cr.ph_id)::int AS requested_count
      FROM ph_streak_daily_cycles c
      LEFT JOIN ph_streak_cycle_requests cr ON cr.cycle_id=c.id
      WHERE c.member_id=$1::uuid AND c.cycle_date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date
      GROUP BY c.id LIMIT 1`,[req.auth.sub]),
      // Also detect a Grace Period cycle completed on TODAY's IST calendar date so the
      // member cannot run a second streak cycle on the same day (prevents overlapping GH dates).
      pool.query(`SELECT id,cycle_date::text AS cycle_date,
        commitment_total,requested_quantity,completed_quantity,successful_cycle_number,completed_at
      FROM ph_streak_daily_cycles
      WHERE member_id=$1::uuid
        AND status='COMPLETED'
        AND completed_at IS NOT NULL
        AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date
      ORDER BY completed_at DESC
      LIMIT 1`,[req.auth.sub]),
      pool.query(`SELECT c.id,
        c.cycle_date::text AS cycle_date,
        c.successful_cycle_number,
        c.commitment_total,
        c.requested_quantity,
        c.completed_quantity,
        c.status,
        c.completed_at,
        c.restored_at,
        COALESCE((
          SELECT SUM(p.amount)
          FROM ph_streak_cycle_requests cr
          JOIN ph_requests p ON p.id=cr.ph_id
          WHERE cr.cycle_id=c.id AND p.payment_sent_at IS NOT NULL
        ), c.completed_quantity * 20)::numeric AS total_ph_value,
        CASE
          WHEN c.restored_at IS NOT NULL THEN 'RESTORED'
          WHEN EXISTS (
            SELECT 1 FROM ph_streak_event_history eh
            WHERE eh.cycle_id=c.id AND eh.event_type='PH_COMPLETED' AND eh.status='BUFFER_COMPLETED'
          ) OR (c.completed_at IS NOT NULL AND (c.completed_at AT TIME ZONE 'Asia/Kolkata')::date > c.cycle_date)
            THEN 'GRACE'
          ELSE 'COMPLETED'
        END AS completion_type,
        COALESCE((
          SELECT json_agg(json_build_object(
            'groupId', g.id,
            'groupNumber', g.group_number,
            'phQuantity', g.ph_quantity,
            'successNumber', scg.success_number,
            'maxStreakDays', COALESCE(g.max_streak_days, 45),
            'status', g.status
          ) ORDER BY g.group_number)
          FROM ph_streak_cycle_groups scg
          JOIN ph_streak_commitment_groups g ON g.id=scg.group_id
          WHERE scg.cycle_id=c.id
        ), '[]'::json) AS cycle_groups
      FROM ph_streak_daily_cycles c
      WHERE c.member_id=$1::uuid
        AND c.status='COMPLETED'
        AND c.post_completion_upgrade_pending=FALSE
        AND c.completed_at IS NOT NULL
        AND COALESCE(c.successful_cycle_number,0) > 0
      ORDER BY c.completed_at DESC, c.cycle_date DESC
      LIMIT 2000`,[req.auth.sub]),
    ]);
    const [allGroupsResult, maxStreakSettingsResult] = await Promise.all([
      pool.query(`SELECT g.id,g.group_number,g.ph_quantity,g.successful_streak_count,
        COALESCE(g.max_streak_days, 45)::int AS max_streak_days,
        g.qualified_at,g.completed_at,g.status,g.created_at
        FROM ph_streak_commitment_groups g
        WHERE g.member_id=$1::uuid
        ORDER BY g.group_number ASC, g.created_at ASC`, [req.auth.sub]),
      pool.query("SELECT value FROM app_settings WHERE key='platform_settings'")
    ]);
    const maxGroupStreakDays = (() => {
      const n = Number(maxStreakSettingsResult.rows[0]?.value?.maxGroupStreakDays);
      return Number.isInteger(n) && n >= 7 && n <= 365 ? n : 45;
    })();
    const allGroupsFormatted = allGroupsResult.rows.map(g => {
      const limit = Number(g.max_streak_days || maxGroupStreakDays || 45);
      const count = Number(g.successful_streak_count || 0);
      const maxGh = Math.max(0, limit - 6);
      const releasedGh = Math.min(maxGh, Math.max(0, count - 6));
      return {
        ...g,
        group_number: Number(g.group_number),
        ph_quantity: Number(g.ph_quantity),
        successful_streak_count: count,
        max_streak_days: limit,
        remaining_days: Math.max(0, limit - count),
        gh_released_days: releasedGh,
        gh_total_days: maxGh
      };
    });
    const recentlyCompletedGroups = allGroupsFormatted.filter(
      g => g.status === 'COMPLETED' && g.completed_at && (Date.now() - new Date(g.completed_at).getTime()) <= 48 * 60 * 60 * 1000
    );
    const [commitmentHistory, restorationHistory, timer, totals, firstPhRequest] = await Promise.all([
      pool.query(`SELECT id,
        ph_quantity::int AS added_ph,
        COALESCE(NULLIF(details->>'dailyCommitment','')::int, ph_quantity::int) AS daily_commitment,
        CASE
          WHEN COALESCE(details->>'startsNewGeneration','false') = 'true'
            OR COALESCE(NULLIF(details->>'groupNumber','')::int, 0) = 1
            THEN 'COMMIT'
          ELSE 'UPGRADE'
        END AS action_type,
        created_at
      FROM ph_streak_event_history
      WHERE member_id=$1::uuid
        AND event_type='STREAK_STARTED'
      ORDER BY created_at ASC, id ASC
      LIMIT 200`,[req.auth.sub]),
      pool.query(`SELECT id,
        attempt_number::int AS attempt_number,
        streak_generation::int AS streak_generation,
        amount::numeric AS amount,
        transaction_hash,
        verified_at AS created_at
      FROM ph_streak_restoration_payments
      WHERE member_id=$1::uuid
      ORDER BY verified_at DESC, id DESC
      LIMIT 100`,[req.auth.sub]),
      pool.query(`SELECT NOW() AS server_now,
      ((date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') + INTERVAL '1 day') AT TIME ZONE 'Asia/Kolkata') AS regular_deadline_at,
      COALESCE(
        (SELECT MIN((p.metadata->>'streakCycleStart')::timestamptz + INTERVAL '24 hours')
         FROM ph_requests p WHERE p.member_id=$1::uuid AND p.payment_sent_at IS NULL AND p.expired_at IS NULL
           AND p.status <> 'EXPIRED'
           AND p.metadata->>'memberSubmitted'='true' AND p.metadata->>'streakCycleStart' IS NOT NULL
           AND COALESCE(p.metadata->>'zeroStreakNoGrace','false') <> 'true'
           AND (p.metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours' > NOW()
           AND COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1::uuid), 0) > 0),
        (SELECT MIN(((c.cycle_date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata')
         FROM ph_streak_daily_cycles c WHERE c.member_id=$1::uuid AND c.status='PENDING'
           AND c.cycle_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
           AND ((c.cycle_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata') > NOW()
           AND NOT EXISTS(
             SELECT 1 FROM ph_streak_daily_cycles c2
             WHERE c2.member_id=$1::uuid AND c2.status='COMPLETED' AND c2.completed_at IS NOT NULL
               AND (c2.completed_at AT TIME ZONE 'Asia/Kolkata')::date=c.cycle_date
           )
           AND NOT EXISTS(
             SELECT 1 FROM ph_streak_daily_cycles c3
             WHERE c3.member_id=$1::uuid AND c3.status='COMPLETED' AND c3.cycle_date > c.cycle_date
           )
           AND NOT EXISTS(
             SELECT 1 FROM ph_requests p0
             WHERE p0.metadata->>'streakCycleId'=c.id::text AND p0.metadata->>'zeroStreakNoGrace'='true'
           )
           AND COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1::uuid), 0) > 0)
      ) AS grace_started_at,
      COALESCE(
        (SELECT MIN((p.metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours')
         FROM ph_requests p WHERE p.member_id=$1::uuid AND p.payment_sent_at IS NULL AND p.expired_at IS NULL
           AND p.status <> 'EXPIRED'
           AND p.metadata->>'memberSubmitted'='true' AND p.metadata->>'streakCycleStart' IS NOT NULL
           AND COALESCE(p.metadata->>'zeroStreakNoGrace','false') <> 'true'
           AND (p.metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours' > NOW()
           AND COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1::uuid), 0) > 0),
        (SELECT MIN(((c.cycle_date + 2)::timestamp) AT TIME ZONE 'Asia/Kolkata')
         FROM ph_streak_daily_cycles c WHERE c.member_id=$1::uuid AND c.status='PENDING'
           AND c.cycle_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
           AND ((c.cycle_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata') > NOW()
           AND NOT EXISTS(
             SELECT 1 FROM ph_streak_daily_cycles c2
             WHERE c2.member_id=$1::uuid AND c2.status='COMPLETED' AND c2.completed_at IS NOT NULL
               AND (c2.completed_at AT TIME ZONE 'Asia/Kolkata')::date=c.cycle_date
           )
           AND NOT EXISTS(
             SELECT 1 FROM ph_streak_daily_cycles c3
             WHERE c3.member_id=$1::uuid AND c3.status='COMPLETED' AND c3.cycle_date > c.cycle_date
           )
           AND NOT EXISTS(
             SELECT 1 FROM ph_requests p0
             WHERE p0.metadata->>'streakCycleId'=c.id::text AND p0.metadata->>'zeroStreakNoGrace'='true'
           )
           AND COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1::uuid), 0) > 0)
      ) AS grace_deadline_at`,[req.auth.sub]),
      pool.query(`SELECT COUNT(*)::int AS total_ph,COALESCE(SUM(amount),0)::numeric AS total_ph_value FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL`,[req.auth.sub]),
      pool.query(`SELECT EXISTS(
       SELECT 1
       FROM ph_streak_cycle_group_requests cgr
       JOIN ph_streak_commitment_groups g ON g.id=cgr.group_id
       JOIN ph_requests p ON p.id=cgr.ph_id
       WHERE g.member_id=$1::uuid
         AND g.status='ACTIVE'
         AND p.member_id=$1::uuid
         AND p.metadata->>'memberSubmitted'='true'
     ) AS has_submitted_first_ph`,[req.auth.sub]),
    ]);
    const activeCycle=current.rows[0]||null;
    const restorationWalletResult = (activeCycle?.status === 'RESTORATION' && !activeCycle?.restored_at)
      ? await getActivePinWallet(pool).catch(()=>null)
      : null;
    const restorationAttempts=Number(memberState.rows[0]?.restoration_attempts||0);
    const restorationFee=restorationAttempts===0?5:10;
    const restoreWindowOpen=Boolean(activeCycle?.restore_available_at && activeCycle?.restore_expires_at && new Date(activeCycle.restore_available_at).getTime()<=Date.now() && new Date(activeCycle.restore_expires_at).getTime()>Date.now() && !activeCycle.restored_at && memberState.rows[0]?.streak_active!==false);
    const timerRow = timer.rows[0] || {};
    const serverNowMs = timerRow.server_now ? new Date(timerRow.server_now).getTime() : Date.now();
    const gracePeriodActive = Boolean(
      timerRow.grace_started_at &&
      timerRow.grace_deadline_at &&
      serverNowMs >= new Date(timerRow.grace_started_at).getTime() &&
      serverNowMs < new Date(timerRow.grace_deadline_at).getTime()
    );
    // Strict zero-streak rule: remains zero-streak (12:00 AM IST cutoff, no grace)
    // until Streak Day 1 is actually completed (overall_successful_streak_count >= 1).
    const isZeroStreakMember =
      Number(memberState.rows[0]?.overall_successful_streak_count || 0) === 0;
    const graceCycleResult = !isZeroStreakMember
      ? await pool.query(`SELECT c.id, c.cycle_date::text AS cycle_date, c.commitment_total, c.completed_quantity,
          ((c.cycle_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata') AS grace_deadline_at,
          (SELECT COUNT(DISTINCT cr.ph_id)::int FROM ph_streak_cycle_requests cr WHERE cr.cycle_id=c.id) AS allocated_count,
          (SELECT COUNT(*)::int FROM ph_requests p WHERE p.member_id=$1::uuid AND p.metadata->>'streakCycleId'=c.id::text
            AND p.payment_sent_at IS NULL AND p.expired_at IS NULL AND p.status <> 'EXPIRED') AS unpaid_count
        FROM ph_streak_daily_cycles c
        WHERE c.member_id=$1::uuid
          AND c.status='PENDING'
          AND c.cycle_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
          AND ((c.cycle_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata') > NOW()
          AND NOT EXISTS(
            SELECT 1 FROM ph_streak_daily_cycles c2
            WHERE c2.member_id=$1::uuid AND c2.status='COMPLETED' AND c2.completed_at IS NOT NULL
              AND (c2.completed_at AT TIME ZONE 'Asia/Kolkata')::date=c.cycle_date
          )
          AND NOT EXISTS(
            SELECT 1 FROM ph_streak_daily_cycles c3
            WHERE c3.member_id=$1::uuid AND c3.status='COMPLETED' AND c3.cycle_date > c.cycle_date
          )
          AND NOT EXISTS(
            SELECT 1 FROM ph_requests p0
            WHERE p0.metadata->>'streakCycleId'=c.id::text AND p0.metadata->>'zeroStreakNoGrace'='true'
          )
        ORDER BY c.cycle_date ASC
        LIMIT 1`, [req.auth.sub])
      : { rows: [] };
    const graceCycle = graceCycleResult.rows[0] || null;
    const hasUnresolvedRestoration = Boolean(activeCycle?.status === 'RESTORATION' && !activeCycle?.restored_at);
    const hasPendingPostUpgrade = Boolean(activeCycle?.post_completion_upgrade_pending);
    const graceAllocatedCount = Number(graceCycle?.allocated_count || 0);
    const graceUnpaidCount = Number(graceCycle?.unpaid_count || 0);
    const graceRemainingToRequest = (!hasUnresolvedRestoration && graceCycle) ? Math.max(0, total - graceAllocatedCount) : 0;
    const graceCycleNeedsRequest = Boolean(!hasUnresolvedRestoration && graceCycle && graceRemainingToRequest > 0);
    const graceFreezeActive = Boolean(!hasUnresolvedRestoration && (gracePeriodActive || graceCycle) && isZeroStreakFreezeWindow(Date.now()));
    const graceHasUnpaidPh = Boolean(!hasUnresolvedRestoration && (graceUnpaidCount > 0 || (gracePeriodActive && !graceCycleNeedsRequest)));
    const todayCycle=todayCycleResult.rows[0]||null;
    const completedTodayCycle=completedTodayResult.rows[0]||null;
    const todayStreakCompleted=Boolean(todayCycle?.status==='COMPLETED' || completedTodayCycle);
    const todayRequestedCount=graceCycle ? graceAllocatedCount : Number(todayCycle?.requested_count||0);
    let remainingPhToRequest = todayCycle && !['PENDING','COMPLETED'].includes(todayCycle.status)
      ? 0 : Math.max(0,total-todayRequestedCount);
    if (hasUnresolvedRestoration || hasPendingPostUpgrade) remainingPhToRequest = 0;
    if (!hasUnresolvedRestoration && graceCycleNeedsRequest) {
      // Case B: Member forgot to request yesterday's PH (or missed part of it).
      // Allow requesting the missing PH(s) during today's Grace Period, frozen 11 PM–12 AM IST.
      remainingPhToRequest = graceFreezeActive ? 0 : graceRemainingToRequest;
    } else if (!hasUnresolvedRestoration && gracePeriodActive) {
      // Case A: Yesterday's PH is already requested and unpaid — pay that one first.
      remainingPhToRequest = 0;
    }
    if (todayStreakCompleted) {
      // One completed streak per IST calendar day (whether regular or Grace Period).
      // Locks Request PH and Upgrade until 12:00 AM IST.
      remainingPhToRequest = 0;
    }
    const zeroStreakFreezeActive = isZeroStreakMember && isZeroStreakFreezeWindow(Date.now());
    // Single universal rule: Upgrade is allowed ONLY before PH is requested
    // (works identically inside regular daily timer AND unrequested Grace Period).
    const todayPhAlreadyRequested = Boolean(
      todayRequestedCount > 0 ||
      Number(todayCycle?.requested_count || 0) > 0 ||
      todayCycle?.status === 'COMPLETED' ||
      todayStreakCompleted
    );
    res.json({success:true,hasSubmittedFirstPh:Boolean(firstPhRequest.rows[0]?.has_submitted_first_ph),
    todayPhAlreadyRequested,todayStreakCompleted,
    graceCycleNeedsRequest,graceFreezeActive,graceRemainingToRequest,graceHasUnpaidPh,
    zeroStreakNoGrace:isZeroStreakMember,zeroStreakFreezeActive,
    streak:(groups.rows.length||memberState.rowCount)?{
      daily_ph_commitment:memberState.rows[0]?.streak_active===false?0:total,successful_streak_count:Number(memberState.rows[0]?.overall_successful_streak_count||0),
      restoration_attempts:restorationAttempts,streak_active:memberState.rows[0]?.streak_active!==false,
      total_ph_count:Number(totals.rows[0]?.total_ph||0),total_ph_usdt:Number(totals.rows[0]?.total_ph_value||0),
      last_break_stage:Number(activeCycle?.break_stage||memberState.rows[0]?.last_break_stage||0),
      completed_ph_count:Number(todayCycle?.completed_quantity ?? completedTodayCycle?.completed_quantity ?? 0),status:(todayCycle?.status==='RESTORATION'||current.rows[0]?.status==='RESTORATION')?'RESTORATION':(todayStreakCompleted && !gracePeriodActive ? 'COMPLETED' : (todayCycle?.status||current.rows[0]?.status||'ACTIVE')),restoration_deadline_at:current.rows[0]?.restoration_deadline_at||null
    }:null,groups:groups.rows.map(g=>{
      const limit=Number(g.max_streak_days||maxGroupStreakDays||45);
      const count=Number(g.successful_streak_count||0);
      const maxGh=Math.max(0,limit-6);
      return {...g,ph_quantity:Number(g.ph_quantity),successful_streak_count:count,max_streak_days:limit,remaining_days:Math.max(0,limit-count),gh_released_days:Math.min(maxGh,Math.max(0,count-6)),gh_total_days:maxGh};
    }),
    allGroups:allGroupsFormatted,
    recentlyCompletedGroups,
    maxGroupStreakDays,
    streakStarted:groups.rows.length>0,lockedDailyPhCommitment:total||null,
    history:history.rows.reverse(),cycle:current.rows[0]||null,todayCycle,
    streakReinstatementPending:false,
    streakReinstatementDeadline:null,
    todayRequestedCount,remainingPhToRequest,gracePeriodActive,cycleHistory:cycleHistory.rows.reverse(),commitmentHistory:commitmentHistory.rows,restorationHistory:restorationHistory.rows,
    timer:{...timer.rows[0],buffer_deadline_at:timer.rows[0]?.grace_deadline_at||null},
    restoration:{walletAddress:restorationWalletResult?.address||null,attempts:restorationAttempts,fee:restorationFee,availableAt:activeCycle?.restore_available_at||null,expiresAt:activeCycle?.restore_expires_at||null,available:restoreWindowOpen,breakStage:Number(activeCycle?.break_stage||0),totalStreak:Number(activeCycle?.break_stage||0),totalPH:Number(activeCycle?.break_total_ph||0),totalPHUsdt:Number(activeCycle?.break_total_ph_value||0)}});
  } catch(error) { next(error); }
});

router.post('/ph-streak/commit', async (req,res,next) => {
  const phGate = await checkActionMaintenance('phRequests');
  if (phGate.blocked) return res.status(503).json({ success: false, code: 'MAINTENANCE_MODE', message: phGate.message });
  const requested=Number(req.body?.dailyPhCommitment);
  if(!Number.isInteger(requested)||requested<1||requested>10)
    return res.status(400).json({success:false,message:'Choose a daily PH commitment between 1 and 10.'});
  await expireUnrequestedPostCompletionUpgrades({ memberId: req.auth.sub }).catch((error) => { throw error; });
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const member=await client.query("SELECT id,status FROM members WHERE id=$1::uuid FOR UPDATE",[req.auth.sub]);
    if(!member.rowCount||member.rows[0].status!=='active') throw fail('Active member account required.',403);
    await resetThirdBreakIfExhausted(client, req.auth.sub);
    const pendingRestore=await client.query(`SELECT id FROM ph_streak_daily_cycles
      WHERE member_id=$1::uuid AND status='RESTORATION' AND restored_at IS NULL
        AND NOT EXISTS(
          SELECT 1 FROM ph_streak_daily_cycles c2
          WHERE c2.member_id=$1::uuid AND c2.status='COMPLETED' AND c2.cycle_date > ph_streak_daily_cycles.cycle_date
        )
      LIMIT 1 FOR UPDATE`,[req.auth.sub]);
    if(pendingRestore.rowCount) throw fail('Restore your streak before changing your daily PH commitment.',409);
    // Single universal rule (regular timer AND Grace Period):
    // Upgrade is allowed as long as PH has NOT been requested yet for the open cycle.
    const pendingGraceRequested=await client.query(`SELECT c.id FROM ph_streak_daily_cycles c
      WHERE c.member_id=$1::uuid AND c.status='PENDING'
        AND c.cycle_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        AND ((c.cycle_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata') > NOW()
        AND EXISTS (SELECT 1 FROM ph_streak_cycle_requests cr WHERE cr.cycle_id=c.id)
      LIMIT 1 FOR UPDATE`,[req.auth.sub]);
    if(pendingGraceRequested.rowCount) throw fail("Today's PH has already been requested. PH commitment can only be upgraded before requesting PH.",409);
    const existing=await client.query(`SELECT COALESCE(SUM(ph_quantity),0)::int AS total,COUNT(*)::int AS groups
      FROM ph_streak_commitment_groups WHERE member_id=$1 AND status='ACTIVE'`,[req.auth.sub]);
    const total=Number(existing.rows[0].total||0);
    const streakState=await client.query(
      `SELECT COALESCE(overall_successful_streak_count,0)::int AS streak_count, streak_active
       FROM ph_streak_member_state WHERE member_id=$1::uuid FOR UPDATE`,
      [req.auth.sub]
    );
    const hasSubmittedFirstPhRow=await client.query(
      `SELECT EXISTS(
         SELECT 1
         FROM ph_streak_cycle_group_requests cgr
         JOIN ph_streak_commitment_groups g ON g.id=cgr.group_id
         JOIN ph_requests p ON p.id=cgr.ph_id
         WHERE g.member_id=$1::uuid
           AND g.status='ACTIVE'
           AND p.member_id=$1::uuid
           AND p.metadata->>'memberSubmitted'='true'
       ) AS has_submitted_first_ph`,
      [req.auth.sub]
    );
    const hasAnyCompletedPhRow=await client.query(
      `SELECT EXISTS(SELECT 1 FROM ph_requests WHERE member_id=$1::uuid AND payment_sent_at IS NOT NULL) AS has_completed_ph`,
      [req.auth.sub]
    );
    const canAdjustFreelyBeforeFirstPh =
      Number(streakState.rows[0]?.streak_count || 0) === 0 &&
      !Boolean(hasSubmittedFirstPhRow.rows[0]?.has_submitted_first_ph) &&
      !Boolean(hasAnyCompletedPhRow.rows[0]?.has_completed_ph);

    if(requested<total && !canAdjustFreelyBeforeFirstPh) {
      throw fail(`Your current commitment is ${total} PH. Downgrades are not allowed.`,409);
    }
    if(requested===total && total>0){await client.query('COMMIT');return res.json({success:true,dailyPhCommitment:total,alreadyCommitted:true,message:'Your current PH commitment is already active.'});}

    // Single universal rule for both zero-streak and regular users:
    // PH commitment can ONLY be changed BEFORE requesting today's PH,
    // and never after completing a streak (regular or Grace Period) today.
    const todayCycle=await client.query(`SELECT c.id,c.status,COUNT(DISTINCT cr.ph_id)::int AS requested_count
      FROM ph_streak_daily_cycles c
      LEFT JOIN ph_streak_cycle_requests cr ON cr.cycle_id=c.id
      WHERE c.member_id=$1::uuid AND c.cycle_date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date
      GROUP BY c.id LIMIT 1`,[req.auth.sub]);
    if(todayCycle.rowCount && (Number(todayCycle.rows[0].requested_count||0)>0 || todayCycle.rows[0].status==='COMPLETED')){
      throw fail("Today's PH has already been requested. PH commitment can only be upgraded before requesting PH.",409);
    }
    const completedToday=await client.query(`SELECT id FROM ph_streak_daily_cycles
      WHERE member_id=$1::uuid
        AND status='COMPLETED'
        AND completed_at IS NOT NULL
        AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date
      LIMIT 1`,[req.auth.sub]);
    if(completedToday.rowCount){
      throw fail("Today's streak is already completed. PH commitment can be upgraded again at 12:00 AM IST.",409);
    }

    // Before the user's very first PH is requested (0 streak & 0 PH requested),
    // allow adjusting the active Group 1 commitment up or down cleanly in place.
    if (canAdjustFreelyBeforeFirstPh && total > 0) {
      const activeGroups = await client.query(
        `SELECT id, group_number FROM ph_streak_commitment_groups
         WHERE member_id=$1::uuid AND status='ACTIVE'
         ORDER BY group_number ASC, created_at ASC FOR UPDATE`,
        [req.auth.sub]
      );
      const primaryGroup = activeGroups.rows[0];
      if (primaryGroup) {
        await client.query(
          `UPDATE ph_streak_commitment_groups SET ph_quantity=$2 WHERE id=$1::uuid`,
          [primaryGroup.id, requested]
        );
        if (activeGroups.rows.length > 1) {
          const extraIds = activeGroups.rows.slice(1).map((g) => g.id);
          await client.query(
            `UPDATE ph_streak_commitment_groups SET status='ARCHIVED' WHERE id = ANY($1::uuid[])`,
            [extraIds]
          );
        }
        await client.query(
          `INSERT INTO ph_streak_event_history(member_id,group_id,event_key,event_type,ph_quantity,status,details)
           VALUES($1::uuid,$2::uuid,$3,'COMMITMENT_ADJUSTED',$4,'ACTIVE',$5::jsonb) ON CONFLICT(event_key) DO NOTHING`,
          [
            req.auth.sub,
            primaryGroup.id,
            `streak-group-adjusted:${primaryGroup.id}:${Date.now()}`,
            requested,
            JSON.stringify({ previousCommitment: total, dailyCommitment: requested, direction: requested < total ? 'DOWNGRADE' : 'UPGRADE' })
          ]
        );
        await client.query('COMMIT');
        return res.status(200).json({
          success: true,
          groupId: primaryGroup.id,
          dailyPhCommitment: requested,
          addedPH: requested - total,
          temporaryPostCompletionUpgrade: false,
          message: `Daily PH commitment updated to ${requested} PH${requested === 1 ? '' : 's'} daily.`
        });
      }
    }

    const increase=requested-total;
    const allGroups=await client.query(`SELECT COALESCE(MAX(group_number),0)::int AS max_group FROM ph_streak_commitment_groups WHERE member_id=$1`,[req.auth.sub]);
    const groupNumber=Number(allGroups.rows[0].max_group||0)+1;
    const groupId=crypto.randomUUID();
    await client.query(`INSERT INTO ph_streak_member_state(member_id,streak_active) VALUES($1::uuid,TRUE) ON CONFLICT(member_id) DO UPDATE SET
      restoration_attempts=CASE WHEN ph_streak_member_state.streak_active=FALSE THEN 0 ELSE ph_streak_member_state.restoration_attempts END,
      overall_successful_streak_count=CASE WHEN ph_streak_member_state.streak_active=FALSE THEN 0 ELSE ph_streak_member_state.overall_successful_streak_count END,
      last_successful_cycle_date=CASE WHEN ph_streak_member_state.streak_active=FALSE THEN NULL ELSE ph_streak_member_state.last_successful_cycle_date END,
      last_break_stage=CASE WHEN ph_streak_member_state.streak_active=FALSE THEN 0 ELSE ph_streak_member_state.last_break_stage END,
      streak_generation=CASE WHEN ph_streak_member_state.streak_active=FALSE THEN ph_streak_member_state.streak_generation+1 ELSE ph_streak_member_state.streak_generation END,
      streak_active=TRUE,updated_at=NOW()`,[req.auth.sub]);
    const { getMaxGroupStreakDays } = require('../services/phStreakEngine');
    const maxStreakDays = await getMaxGroupStreakDays(client);
    await client.query(`INSERT INTO ph_streak_commitment_groups(id,member_id,group_number,ph_quantity,max_streak_days)
      VALUES($1::uuid,$2::uuid,$3,$4,$5)`,[groupId,req.auth.sub,groupNumber,increase,maxStreakDays]);
    await client.query(`INSERT INTO ph_streak_event_history(member_id,group_id,event_key,event_type,ph_quantity,status,details)
      VALUES($1::uuid,$2::uuid,$3,'STREAK_STARTED',$4,'ACTIVE',$5::jsonb) ON CONFLICT(event_key) DO NOTHING`,
      [req.auth.sub,groupId,`streak-group-started:${groupId}`,increase,JSON.stringify({groupNumber,dailyCommitment:requested,startsNewGeneration:total===0})]);
    await client.query('COMMIT');
    res.status(total?200:201).json({success:true,groupId,dailyPhCommitment:requested,addedPH:increase,
      temporaryPostCompletionUpgrade:false,
      message:total?`Commitment increased to ${requested} PH. Your additional ${increase} PH qualification group starts its own 7-success track.`:`Your initial commitment of ${requested} PH per day is active.`});
  } catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);} finally{client.release();}
});

// Prepare a restoration payment against the same rotating PIN receiving wallet.
router.post('/ph-streak/restore/prepare', async(req,res,next)=>{
  if (isZeroStreakFreezeWindow(Date.now())) {
    return res.status(403).json({
      success: false,
      code: 'RESTORE_FREEZE_WINDOW',
      message: 'Restoration is frozen from 11:00 PM to 12:00 AM IST. Restore before 11:00 PM IST to save your streak.'
    });
  }
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT id FROM members WHERE id=$1::uuid FOR UPDATE',[req.auth.sub]);
    const state=await client.query(`SELECT restoration_attempts,streak_active,streak_generation FROM ph_streak_member_state WHERE member_id=$1::uuid FOR UPDATE`,[req.auth.sub]);
    if(!state.rowCount||state.rows[0].streak_active===false) throw fail('There is no active streak available to restore. Start a new streak.',409);
    const attempt=Number(state.rows[0].restoration_attempts||0)+1;
    if(attempt>2) throw fail('The two restoration attempts have already been used. This streak cannot be restored.',409);
    const cycleResult=await client.query(`SELECT id,restore_available_at,restore_expires_at,restored_at FROM ph_streak_daily_cycles
      WHERE member_id=$1::uuid AND status='RESTORATION' AND restored_at IS NULL ORDER BY cycle_date DESC LIMIT 1 FOR UPDATE`,[req.auth.sub]);
    const cycle=cycleResult.rows[0];
    if(!cycle||!cycle.restore_available_at||!cycle.restore_expires_at||new Date(cycle.restore_available_at).getTime()>Date.now()||new Date(cycle.restore_expires_at).getTime()<=Date.now())
      throw fail('The restoration payment is available only during the active restoration window.',409);
    const member=await client.query("SELECT verified_wallet_address FROM members WHERE id=$1::uuid AND status='active'",[req.auth.sub]);
    const sender=String(member.rows[0]?.verified_wallet_address||'');
    if(!sender||sender.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()) throw fail('Your connected wallet does not match your verified member wallet.',403);
    const existingIntent=await client.query(`SELECT id,amount,recipient_wallet,token_address,chain_id,expires_at FROM ph_streak_restoration_intents
      WHERE member_id=$1::uuid AND streak_generation=$2 AND attempt_number=$3 AND status='PENDING' AND expires_at>NOW()
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,[req.auth.sub,Number(state.rows[0].streak_generation||1),attempt]);
    if(existingIntent.rowCount){
      const saved=existingIntent.rows[0];
      await client.query('COMMIT');
      return res.json({success:true,intentId:saved.id,attempt,amount:Number(saved.amount),recipientAddress:saved.recipient_wallet,
        tokenAddress:saved.token_address,chainId:Number(saved.chain_id),expiresAt:saved.expires_at,
        message:'Your existing restoration payment details are still active. Continue with this exact payment.'});
    }
    await client.query(`UPDATE ph_streak_restoration_intents SET status='EXPIRED'
      WHERE member_id=$1::uuid AND streak_generation=$2 AND attempt_number=$3 AND status='PENDING' AND expires_at<=NOW()`,
      [req.auth.sub,Number(state.rows[0].streak_generation||1),attempt]);
    const receiving=await getActivePinWallet(client);
    const cfg=blockchain.config();
    const amount=attempt===1?5:10;
    const intentId=`STR-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    const expiresAt=new Date(Math.min(Date.now()+2*60*60*1000,new Date(cycle.restore_expires_at).getTime())).toISOString();
    await client.query(`INSERT INTO ph_streak_restoration_intents(id,member_id,cycle_id,attempt_number,streak_generation,amount,sender_wallet,recipient_wallet,token_address,chain_id,expires_at)
      VALUES($1,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [intentId,req.auth.sub,cycle.id,attempt,Number(state.rows[0].streak_generation||1),amount,sender,receiving.address,cfg.tokenAddress,cfg.chainId,expiresAt]);
    await client.query('COMMIT');
    res.status(201).json({success:true,intentId,attempt,amount,recipientAddress:receiving.address,tokenAddress:cfg.tokenAddress,chainId:cfg.chainId,expiresAt,
      message:`Restoration payment prepared. Send exactly ${amount.toFixed(2)} USDT to the displayed PIN receiving wallet.`});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}finally{client.release();}
});

// Verify the exact payment to the recipient snapshotted in the prepared intent.
router.post('/ph-streak/restore', async (req,res,next) => {
  if (isZeroStreakFreezeWindow(Date.now())) {
    return res.status(403).json({
      success: false,
      code: 'RESTORE_FREEZE_WINDOW',
      message: 'Restoration is frozen from 11:00 PM to 12:00 AM IST. Restore before 11:00 PM IST to save your streak.'
    });
  }
  const txHash=String(req.body?.txHash||'').trim();
  const intentId=String(req.body?.intentId||'').trim();
  if(!/^0x[0-9a-fA-F]{64}$/.test(txHash)||!intentId) return res.status(400).json({success:false,message:`A valid payment intent and ${activeNetworkLabel()} transaction hash are required.`});
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM members WHERE id=$1::uuid FOR UPDATE',[req.auth.sub]);
    const intentResult=await client.query(`SELECT * FROM ph_streak_restoration_intents WHERE id=$1 AND member_id=$2::uuid FOR UPDATE`,[intentId,req.auth.sub]);
    if(!intentResult.rowCount) throw fail('Restoration payment details were not found. Prepare a new payment.',404);
    const intent=intentResult.rows[0];
    if(intent.status!=='PENDING') throw fail('This restoration payment intent has already been used.',409);
    if(new Date(intent.expires_at).getTime()<=Date.now()) throw fail('This restoration payment intent expired. Prepare a new payment.',410);
    const state=await client.query(`SELECT restoration_attempts,streak_active,streak_generation FROM ph_streak_member_state WHERE member_id=$1::uuid FOR UPDATE`,[req.auth.sub]);
    if(!state.rowCount||state.rows[0].streak_active===false||Number(state.rows[0].restoration_attempts||0)+1!==Number(intent.attempt_number)||Number(state.rows[0].streak_generation||1)!==Number(intent.streak_generation))
      throw fail('Your streak restoration state changed. Refresh and prepare a new payment.',409);
    const member=await client.query(`SELECT verified_wallet_address FROM members WHERE id=$1::uuid AND status='active'`,[req.auth.sub]);
    const sender=String(member.rows[0]?.verified_wallet_address||'');
    if(!sender||sender.toLowerCase()!==String(intent.sender_wallet).toLowerCase()||sender.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase())
      throw fail('Payment sender does not match your verified member wallet.',403);
    const verified=await blockchain.verifySystemFeeTransfer({txHash,senderAddress:sender,recipientAddress:intent.recipient_wallet,amount:Number(intent.amount)});
    const cfg=blockchain.config();
    if(String(intent.token_address).toLowerCase()!==cfg.tokenAddress.toLowerCase()||Number(intent.chain_id)!==cfg.chainId) throw fail('The payment intent token/network configuration is invalid.',409);
    const cycleResult=await client.query(`SELECT id,restore_available_at,restore_expires_at,restored_at,break_stage,break_total_ph,break_total_ph_value,post_completion_upgrade_pending,post_completion_upgrade_streak_before
      FROM ph_streak_daily_cycles WHERE id=$1::uuid AND member_id=$2::uuid FOR UPDATE`,[intent.cycle_id,req.auth.sub]);
    const cycle=cycleResult.rows[0];
    if(!cycle||cycle.restored_at||new Date(cycle.restore_expires_at).getTime()<=Date.now()) throw fail('The restoration window has closed.',409);
    await client.query(`INSERT INTO ph_streak_restoration_payments(member_id,cycle_id,attempt_number,streak_generation,amount,transaction_hash,sender_wallet,system_wallet,recipient_wallet,block_number)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$8,$9)`,
      [req.auth.sub,cycle.id,intent.attempt_number,intent.streak_generation,intent.amount,verified.transactionHash,verified.senderAddress,verified.recipientAddress,verified.blockNumber]);
    await client.query(`UPDATE ph_streak_restoration_intents SET status='COMPLETED' WHERE id=$1`,[intentId]);
    await client.query(`UPDATE ph_streak_member_state SET restoration_attempts=$2,streak_active=TRUE,
      overall_successful_streak_count=CASE WHEN $3::boolean THEN GREATEST(overall_successful_streak_count,$4::int) ELSE overall_successful_streak_count END,
      last_successful_cycle_date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1,updated_at=NOW() WHERE member_id=$1::uuid`,
      [req.auth.sub,intent.attempt_number,Boolean(cycle.post_completion_upgrade_pending),Number(cycle.post_completion_upgrade_streak_before||cycle.break_stage||0)]);
    await client.query(`UPDATE ph_streak_daily_cycles SET restored_at=NOW(),post_completion_upgrade_pending=FALSE WHERE id=$1::uuid`,[cycle.id]);
    const activeGroups=await client.query(`SELECT id,ph_quantity FROM ph_streak_commitment_groups WHERE member_id=$1::uuid AND status='ACTIVE' ORDER BY group_number`,[req.auth.sub]);
    const activeCommitmentTotal=activeGroups.rows.reduce((n,g)=>n+Number(g.ph_quantity||0),0);
    if(activeCommitmentTotal>0){
      const todayPending=await client.query(
        `INSERT INTO ph_streak_daily_cycles(id,member_id,cycle_date,commitment_total,requested_quantity,status)
         VALUES(gen_random_uuid(),$1::uuid,(NOW() AT TIME ZONE 'Asia/Kolkata')::date,$2,$2,'PENDING')
         ON CONFLICT(member_id,cycle_date) DO NOTHING RETURNING id`,
        [req.auth.sub,activeCommitmentTotal]
      );
      if(todayPending.rowCount){
        for(const g of activeGroups.rows){
          await client.query(`INSERT INTO ph_streak_cycle_groups(cycle_id,group_id) VALUES($1::uuid,$2::uuid) ON CONFLICT DO NOTHING`,[todayPending.rows[0].id,g.id]);
        }
      }
    }
    await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,event_key,event_type,streak_number,ph_quantity,ph_value,status,transaction_hash,details)
      VALUES($1::uuid,$2::uuid,$3,'STREAK_RESTORED',$4,$5,$6,'RESTORED',$7,$8::jsonb) ON CONFLICT(event_key) DO NOTHING`,
      [req.auth.sub,cycle.id,`streak-restored:${cycle.id}:${intent.attempt_number}`,cycle.break_stage,cycle.break_total_ph,cycle.break_total_ph_value,verified.transactionHash,
       JSON.stringify({attempt:Number(intent.attempt_number),fee:Number(intent.amount),recipientWallet:intent.recipient_wallet,blockNumber:verified.blockNumber,progressPreserved:true})]);
    await client.query('COMMIT');
    res.json({success:true,restored:true,attempt:Number(intent.attempt_number),fee:Number(intent.amount),txHash:verified.transactionHash,message:'Streak restored successfully. Your previous streak progress is preserved. You can request PH again.'});
  } catch(error) { try{await client.query('ROLLBACK')}catch(_){} if(error.code==='23505') return res.status(409).json({success:false,message:'This transaction or restoration attempt has already been used.'}); next(error); }
  finally { client.release(); }
});

// Member-facing settings endpoint used by the dashboard refresh loop.
 // Keep this separate from the admin settings endpoint: members may read the
 // values that affect their own PIN/PH limits but cannot modify platform rules.
router.get('/platform-settings', async (req,res,next) => {
  try {
    
    const settings = await getPlatformSettings();
    const usage = await pool.query(`SELECT COUNT(*)::int AS today
      FROM ph_requests
      WHERE member_id=$1 AND metadata->>'memberSubmitted'='true'
        AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
      [req.auth.sub]);
    const phRequestsToday = Number(usage.rows[0]?.today || 0);
    res.json({
      success: true,
      ...settings,
      phRequestsToday,
      ghInstallmentDays: settings.ghInstallmentDays,
      ghDueHours: settings.ghDueHours
    });
  } catch (error) {
    next(error);
  }
});


const _teamOverviewCache = new Map();
const TEAM_OVERVIEW_TTL_MS = 60_000;
const TEAM_OVERVIEW_CACHE_MAX = 500;
function getCachedTeamOverview(memberId) {
  const entry = _teamOverviewCache.get(memberId);
  if (!entry) return null;
  if (Date.now() - entry.at >= TEAM_OVERVIEW_TTL_MS) {
    _teamOverviewCache.delete(memberId);
    return null;
  }
  return entry.data;
}
function setCachedTeamOverview(memberId, data) {
  if (_teamOverviewCache.size >= TEAM_OVERVIEW_CACHE_MAX) {
    const oldestKey = _teamOverviewCache.keys().next().value;
    if (oldestKey) _teamOverviewCache.delete(oldestKey);
  }
  _teamOverviewCache.set(memberId, { at: Date.now(), data });
}

router.get('/team-overview', async (req,res,next)=>{
  const memberId = req.auth.sub;
  const forceRefresh = req.query?.refresh === '1' || req.query?.refresh === 'true';
  if (!forceRefresh) {
    const cached = getCachedTeamOverview(memberId);
    if (cached) return res.json(cached);
  }
  const db = await pool.connect();
  try {
    // Aggregate level totals directly in PostgreSQL on 1 single connection so
    // even a 10,000-member leader returns ~2.5 KB instead of a 7+ MB payload.
    const levelRowsResult = await db.query(`
      WITH RECURSIVE downline AS (
        SELECT m.id,m.referral_code,m.sponsor_code,m.status,1 AS level, ARRAY[m.id] AS path
        FROM members m
        JOIN members root ON root.id=$1 AND m.sponsor_code=root.referral_code
        UNION ALL
        SELECT child.id,child.referral_code,child.sponsor_code,child.status,parent.level+1,parent.path || child.id
        FROM members child
        JOIN downline parent ON child.sponsor_code=parent.referral_code
        WHERE parent.level < 10 AND child.id <> ALL(parent.path)
      ),
      downline_ids AS (SELECT DISTINCT id FROM downline),
      inv_by_member AS (
        SELECT member_id, SUM(amount) AS total_investment
        FROM ph_requests
        WHERE member_id IN (SELECT id FROM downline_ids)
          AND status NOT IN ('Not Requested','REJECTED','Rejected','CANCELLED','Cancelled','EXPIRED')
        GROUP BY member_id
      ),
      ph_by_member AS (
        SELECT member_id,
          SUM(amount) FILTER (WHERE payment_sent_at IS NOT NULL OR status IN ('Completed','COMPLETED','Payment Sent','SUCCESSFUL')) AS total_ph,
          COUNT(*) FILTER (WHERE payment_sent_at IS NOT NULL OR status IN ('Completed','COMPLETED','Payment Sent','SUCCESSFUL')) AS ph_qty
        FROM ph_requests
        WHERE member_id IN (SELECT id FROM downline_ids)
        GROUP BY member_id
      ),
      li_by_member AS (
        SELECT metadata->>'sourceMemberId' AS src_member_id, SUM(amount) AS level_income
        FROM member_income_ledger
        WHERE member_id=$1::uuid AND source_type='LEVEL_INCOME' AND status<>'reversed'
        GROUP BY metadata->>'sourceMemberId'
      )
      SELECT d.level,
             COUNT(*)::int AS member_count,
             COUNT(*) FILTER (WHERE d.status='active')::int AS active_members,
             COALESCE(SUM(inv.total_investment),0)::numeric AS total_investment,
             COALESCE(SUM(ph.ph_qty),0)::int AS total_ph_qty,
             COALESCE(SUM(ph.total_ph),0)::numeric AS total_ph,
             COALESCE(SUM(li.level_income),0)::numeric AS level_income
      FROM downline d
      LEFT JOIN inv_by_member inv ON inv.member_id=d.id
      LEFT JOIN ph_by_member ph ON ph.member_id=d.id
      LEFT JOIN li_by_member li ON li.src_member_id=d.id::text
      GROUP BY d.level
      ORDER BY d.level
    `,[memberId]);
    const income = await db.query(`
      SELECT
        COALESCE(SUM(amount),0)::numeric AS total_income,
        COALESCE(SUM(amount) FILTER (WHERE (earned_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date),0)::numeric AS today_income,
        COALESCE(SUM(amount),0)::numeric AS level_income
      FROM member_income_ledger
      WHERE member_id=$1 AND source_type='LEVEL_INCOME' AND status<>'reversed'
    `,[memberId]);
    const qualifiedDirectsResult = await db.query('SELECT COUNT(*)::int AS total FROM member_direct_qualifications WHERE sponsor_member_id=$1',[memberId]);
    const working = await db.query(`SELECT
      COALESCE((SELECT SUM(amount) FROM member_income_ledger WHERE member_id=$1 AND source_type IN ('LEVEL_INCOME','WORKING_INCOME') AND status='unclaimed'),0)::numeric AS earned,
      COALESCE((SELECT SUM(requested_amount) FROM gh_requests WHERE member_id=$1 AND gh_type='WORKING_INCOME' AND status<>'CANCELLED'),0)::numeric AS requested`,[memberId]);
    const workingHistory = await db.query(`SELECT id,requested_amount,status,created_at,metadata,
      NULLIF(metadata->>'receiverConfirmedAt','') AS received_at,
      COALESCE(NULLIF(metadata->>'transactionHash',''),NULLIF(metadata->>'txHash',''),NULLIF(metadata->>'tx_hash','')) AS tx_hash
      FROM gh_requests WHERE member_id=$1 AND gh_type='WORKING_INCOME' ORDER BY created_at DESC,id DESC LIMIT 500`,[memberId]);
    const byLevel = new Map(levelRowsResult.rows.map(r => [Number(r.level), r]));
    const qualifiedDirectCount = Number(qualifiedDirectsResult.rows[0]?.total || 0);
    const levels = Array.from({ length: 10 }, (_, i) => {
      const level = i + 1;
      const row = byLevel.get(level);
      const required = level;
      const unlocked = qualifiedDirectCount >= required;
      return {
        level,
        requiredActiveDirects: required,
        unlocked,
        memberCount: Number(row?.member_count || 0),
        activeMembers: Number(row?.active_members || 0),
        totalInvestment: Number(row?.total_investment || 0),
        totalPHQty: Number(row?.total_ph_qty || 0),
        totalPH: Number(row?.total_ph || 0),
        levelIncome: Number(row?.level_income || 0),
        members: []
      };
    });
    const totalMembers = levels.reduce((s, l) => s + l.memberCount, 0);
    const directMembers = levels[0]?.memberCount || 0;
    const activeMembers = levels.reduce((s, l) => s + l.activeMembers, 0);
    const totals = income.rows[0] || {};
    const workingIncome = {
      earned: Number(working.rows[0].earned),
      used: Number(working.rows[0].requested),
      available: Math.max(0, Number(working.rows[0].earned) - Number(working.rows[0].requested))
    };
    workingIncome.eligibleRequests = Math.floor((workingIncome.available + 0.000001) / 20);
    const workingGroups = new Map();
    for (const row of workingHistory.rows) {
      const groupId = String(row.metadata?.masterGhId || row.metadata?.memberRequestId || row.id);
      const group = workingGroups.get(groupId) || { id: groupId, requested_amount: 0, status: 'COMPLETED', created_at: row.created_at, received_at: null, tx_hash: row.tx_hash || null, childGhIds: [] };
      group.requested_amount += Number(row.requested_amount || 0);
      group.childGhIds.push(row.id);
      if (row.status !== 'COMPLETED') group.status = row.status;
      if (row.received_at && (!group.received_at || new Date(row.received_at) > new Date(group.received_at))) group.received_at = row.received_at;
      if (!group.tx_hash && row.tx_hash) group.tx_hash = row.tx_hash;
      if (new Date(row.created_at) < new Date(group.created_at)) group.created_at = row.created_at;
      workingGroups.set(groupId, group);
    }
    workingIncome.history = [...workingGroups.values()].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    const payload = {
      success: true,
      workingIncome,
      team: {
        members: [],
        levels,
        totalMembers,
        directMembers,
        activeDirectMembers: qualifiedDirectCount,
        activeMembers,
        unlockedLevels: levels.filter(l => l.unlocked).length
      },
      income: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Number(v || 0)])),
      levelUnlockDirects: Array.from({ length: 10 }, (_, i) => i + 1)
    };
    setCachedTeamOverview(memberId, payload);
    res.json(payload);
  } catch(error){next(error);}
  finally { db.release(); }
});

// Paginated per-level member lookup: single-pass CTE with window COUNT(*) OVER()
// (avoids walking the recursive referral tree twice) plus a short 30s cache.
const _teamLevelCache = new Map();
const TEAM_LEVEL_TTL_MS = 30_000;
const TEAM_LEVEL_CACHE_MAX = 500;
function getCachedTeamLevel(key) {
  const entry = _teamLevelCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at >= TEAM_LEVEL_TTL_MS) {
    _teamLevelCache.delete(key);
    return null;
  }
  return entry.data;
}
function setCachedTeamLevel(key, data) {
  if (_teamLevelCache.size >= TEAM_LEVEL_CACHE_MAX) {
    const oldestKey = _teamLevelCache.keys().next().value;
    if (oldestKey) _teamLevelCache.delete(oldestKey);
  }
  _teamLevelCache.set(key, { at: Date.now(), data });
}

router.get('/team-level-members', async (req,res,next)=>{
  const level = Math.max(1, Math.min(10, Number.parseInt(req.query.level, 10) || 1));
  const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
  const pageSize = Math.max(1, Math.min(100, Number.parseInt(req.query.pageSize, 10) || 50));
  const search = String(req.query.search || '').trim().slice(0, 80);
  const offset = (page - 1) * pageSize;
  const memberId = req.auth.sub;
  const cacheKey = `${memberId}:${level}:${page}:${pageSize}:${search.toLowerCase()}`;
  const cached = getCachedTeamLevel(cacheKey);
  if (cached) return res.json(cached);

  const db = await pool.connect();
  try {
    const searchPattern = search ? `%${search}%` : '';
    const rowsRes = await db.query(`
      WITH RECURSIVE downline AS (
        SELECT m.id,m.full_name,m.email,m.wallet_address,m.user_code,m.referral_code,m.sponsor_code,m.status,m.created_at,
               1 AS level, ARRAY[m.id] AS path
        FROM members m
        JOIN members root ON root.id=$1 AND m.sponsor_code=root.referral_code
        UNION ALL
        SELECT child.id,child.full_name,child.email,child.wallet_address,child.user_code,child.referral_code,child.sponsor_code,
               child.status,child.created_at,parent.level+1,parent.path || child.id
        FROM members child
        JOIN downline parent ON child.sponsor_code=parent.referral_code
        WHERE parent.level < $2::int AND child.id <> ALL(parent.path)
      ),
      filtered AS (
        SELECT d.id,d.full_name,d.email,COALESCE(d.wallet_address,'') AS wallet_address,
               COALESCE(NULLIF(d.user_code,''),d.referral_code) AS user_id,
               d.status,d.created_at,d.level,
               COUNT(*) OVER()::int AS _total_count
        FROM downline d
        WHERE d.level = $2::int
          AND ($3::text = '' OR d.user_code ILIKE $3 OR d.referral_code ILIKE $3 OR d.full_name ILIKE $3 OR COALESCE(d.wallet_address,'') ILIKE $3)
      ),
      page_members AS (
        SELECT * FROM filtered
        ORDER BY created_at DESC
        LIMIT $4::int OFFSET $5::int
      ),
      inv_by_member AS (
        SELECT member_id, SUM(amount) AS total_investment
        FROM ph_requests
        WHERE member_id IN (SELECT id FROM page_members)
          AND status NOT IN ('Not Requested','REJECTED','Rejected','CANCELLED','Cancelled','EXPIRED')
        GROUP BY member_id
      ),
      ph_by_member AS (
        SELECT member_id,
          SUM(amount) FILTER (WHERE payment_sent_at IS NOT NULL OR status IN ('Completed','COMPLETED','Payment Sent','SUCCESSFUL')) AS total_ph,
          COUNT(*) FILTER (WHERE payment_sent_at IS NOT NULL OR status IN ('Completed','COMPLETED','Payment Sent','SUCCESSFUL')) AS ph_qty,
          (ARRAY_AGG(status ORDER BY created_at DESC))[1] AS latest_ph_status
        FROM ph_requests
        WHERE member_id IN (SELECT id FROM page_members)
        GROUP BY member_id
      ),
      li_by_member AS (
        SELECT metadata->>'sourceMemberId' AS src_member_id, SUM(amount) AS level_income
        FROM member_income_ledger
        WHERE member_id=$1::uuid AND source_type='LEVEL_INCOME' AND status<>'reversed'
          AND metadata->>'sourceMemberId' IN (SELECT id::text FROM page_members)
        GROUP BY metadata->>'sourceMemberId'
      ),
      pins_by_member AS (
        SELECT member_id, COUNT(*)::int AS pin_holding
        FROM (
          SELECT DISTINCT ON (member_id, pin_id) member_id, pin_id, event_type
          FROM pin_wallet_ledger
          WHERE member_id IN (SELECT id FROM page_members)
          ORDER BY member_id, pin_id, created_at DESC, id DESC
        ) current_pins
        WHERE event_type IN ('PURCHASED','TRANSFER_IN')
        GROUP BY member_id
      )
      SELECT p.*,
             COALESCE(inv.total_investment,0)::numeric AS total_investment,
             COALESCE(ph.total_ph,0)::numeric AS total_ph,
             COALESCE(ph.ph_qty,0)::int AS ph_qty,
             COALESCE(ph.latest_ph_status,'No PH') AS ph_status,
             COALESCE(li.level_income,0)::numeric AS level_income,
             COALESCE(pins.pin_holding,0)::int AS pin_holding
      FROM page_members p
      LEFT JOIN inv_by_member inv ON inv.member_id=p.id
      LEFT JOIN ph_by_member ph ON ph.member_id=p.id
      LEFT JOIN li_by_member li ON li.src_member_id=p.id::text
      LEFT JOIN pins_by_member pins ON pins.member_id=p.id
      ORDER BY p.created_at DESC
    `, [memberId, level, searchPattern, pageSize, offset]);
    const total = Number(rowsRes.rows[0]?._total_count || 0);
    const members = rowsRes.rows.map(({ _total_count, ...r }) => ({
      ...r,
      level: Number(r.level),
      total_investment: Number(r.total_investment),
      total_ph: Number(r.total_ph),
      ph_qty: Number(r.ph_qty),
      level_income: Number(r.level_income),
      pin_holding: Number(r.pin_holding)
    }));
    const payload = {
      success: true,
      level,
      page,
      pageSize,
      total,
      pages: Math.max(1, Math.ceil(total / pageSize)),
      members
    };
    setCachedTeamLevel(cacheKey, payload);
    res.json(payload);
  } catch (error) { next(error); }
  finally { db.release(); }
});

router.get('/income-history', async(req,res,next)=>{
  try{
    const page=Math.max(1,Math.min(100000,Number.parseInt(req.query.page,10)||1));
    const pageSize=10;
    const offset=(page-1)*pageSize;
    const result=await pool.query(`
      WITH ledger_rows AS (
        SELECT l.id,l.source_type,l.source_reference,l.amount,l.status,l.earned_at,l.claimed_at,l.metadata,
               COALESCE(NULLIF(src.user_code,''),src.referral_code,l.metadata->>'sourceMemberId') AS source_member_user_id,
               COALESCE(src.full_name,l.metadata->>'sourceMemberName','Member') AS source_member_name,
               COALESCE(NULLIF(p.metadata->>'quantity','')::int,1)::int AS ph_quantity,
               COALESCE(p.amount::text,l.metadata->>'phAmount',l.metadata->>'baseAmount','0')::numeric AS ph_value,
               NULLIF(BTRIM(COALESCE(p.metadata->>'batchPaymentTxHash',p.payment_tx_hash,'')),'') AS tx_hash,
               CASE
                 WHEN NULLIF(BTRIM(COALESCE(p.metadata->>'batchPaymentTxHash',p.payment_tx_hash,'')),'') IS NOT NULL
                   THEN 'TX:' || LOWER(BTRIM(COALESCE(p.metadata->>'batchPaymentTxHash',p.payment_tx_hash)))
                        || ':SRC:' || COALESCE(l.metadata->>'sourceMemberId','')
                        || ':LVL:' || COALESCE(l.metadata->>'level',l.metadata->>'generation','')
                 ELSE 'ROW:' || l.id::text
               END AS group_key
        FROM member_income_ledger l
        LEFT JOIN members src ON src.id=NULLIF(l.metadata->>'sourceMemberId','')::uuid
        LEFT JOIN ph_requests p ON p.id=l.source_reference
        WHERE l.member_id=$1 AND l.source_type='LEVEL_INCOME' AND l.status<>'reversed'
      ),
      grouped AS (
        SELECT
          group_key AS id,
          'LEVEL_INCOME'::text AS source_type,
          MIN(source_reference) AS source_reference,
          SUM(amount)::numeric AS amount,
          MAX(status) AS status,
          MAX(earned_at) AS earned_at,
          MAX(claimed_at) AS claimed_at,
          (ARRAY_AGG(metadata ORDER BY earned_at DESC,id DESC))[1] AS metadata,
          MAX(source_member_user_id) AS source_member_user_id,
          MAX(source_member_name) AS source_member_name,
          SUM(ph_quantity)::int AS ph_quantity,
          SUM(ph_value)::numeric AS ph_value,
          MAX(tx_hash) AS tx_hash,
          COUNT(*)::int AS grouped_ph_count
        FROM ledger_rows
        GROUP BY group_key
      )
      SELECT *,COUNT(*) OVER()::int AS _total_count
      FROM grouped
      ORDER BY earned_at DESC,id DESC
      LIMIT $2 OFFSET $3
    `,[req.auth.sub,pageSize,offset]);
    const total=Number(result.rows[0]?._total_count||0);
    const rows=result.rows.map(({_total_count,...row})=>({
      ...row,
      amount:Number(row.amount),
      ph_quantity:Number(row.ph_quantity||1),
      ph_value:Number(row.ph_value||0),
      grouped_ph_count:Number(row.grouped_ph_count||1),
      incomeType:'LEVEL_INCOME'
    }));
    const summaryResult=await pool.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM member_income_ledger WHERE member_id=$1 AND source_type='LEVEL_INCOME' AND status<>'reversed'`,[req.auth.sub]);
    res.json({success:true,history:rows,summary:{LEVEL_INCOME:Number(summaryResult.rows[0]?.total||0)},page,pageSize,total,pages:Math.max(1,Math.ceil(total/pageSize))});
  }catch(error){next(error);}
});

// Lightweight pulse used only while a member is actively viewing the dashboard
// to detect newly assigned GH links without polling the full activity payload.
router.get('/ph-links/pulse', async (req, res, next) => {
  try {
    const r = await pool.query(
      `SELECT COUNT(*)::int AS active_link_count, COALESCE(MAX(id), 0)::bigint AS latest_link_id
       FROM help_links
       WHERE sender_id=$1::uuid AND status IN ('PENDING','SLIP_UPLOADED')`,
      [req.auth.sub]
    );
    res.json({
      success: true,
      activeLinkCount: Number(r.rows[0]?.active_link_count || 0),
      latestLinkId: Number(r.rows[0]?.latest_link_id || 0)
    });
  } catch (error) { next(error); }
});

router.get('/activity', async (req, res, next) => {
  try {
    
    const memberId = req.auth.sub;
    const platformSettings=await getPlatformSettings();
    const historyPage=Math.max(1,Math.min(10000,Number.parseInt(req.query.historyPage,10)||1));
    const historyPageSize=Math.min(100,Math.max(10,Number.parseInt(req.query.historyPageSize,10)||50));
    const historyOffset=(historyPage-1)*historyPageSize;
    const historySort=String(req.query.historySort||'desc').toLowerCase()==='asc'?'ASC':'DESC';
    // Fast indexed check: only run the transactional global expiry sweep when
    // this member actually has an overdue active link or expired PH waiting.
    const needsExpirySweep = await pool.query(`SELECT EXISTS(
        SELECT 1 FROM help_links l
        JOIN ph_requests p ON p.id=l.ph_id
        WHERE l.sender_id=$1::uuid AND l.status IN ('PENDING','SLIP_UPLOADED') AND p.payment_sent_at IS NULL
          AND (l.expires_at <= NOW()
            OR (p.ph_payment_deadline_at IS NOT NULL AND p.ph_payment_deadline_at <= NOW())
            OR (p.metadata->>'streakCycleStart' IS NOT NULL AND (p.metadata->>'streakCycleStart')::timestamptz +
              CASE WHEN p.metadata->>'zeroStreakNoGrace' = 'true' THEN INTERVAL '24 hours' ELSE INTERVAL '48 hours' END <= NOW()))
      ) OR EXISTS(
        SELECT 1 FROM ph_requests p
        WHERE p.member_id=$1::uuid AND p.payment_sent_at IS NULL AND p.payment_tx_hash IS NULL AND p.expired_at IS NULL
          AND ((p.ph_payment_deadline_at IS NOT NULL AND p.ph_payment_deadline_at <= NOW())
            OR (p.metadata->>'streakCycleStart' IS NOT NULL AND (p.metadata->>'streakCycleStart')::timestamptz +
              CASE WHEN p.metadata->>'zeroStreakNoGrace' = 'true' THEN INTERVAL '24 hours' ELSE INTERVAL '48 hours' END <= NOW()))
      ) AS due`, [memberId]);
    if (needsExpirySweep.rows[0]?.due) {
      try {
        await sweepExpiredLinks({ limit: 500, adminEmail: 'member-activity-expiry' });
      } catch (sweepError) {
        console.error('[member/activity] sweepExpiredLinks failed:', sweepError?.message || sweepError);
      }
    }
    // Self-heal any PH that already has a submitted on-chain txHash but didn't finish confirming.
    const needsReconcile = await pool.query(
      `SELECT EXISTS(SELECT 1 FROM ph_requests WHERE member_id=$1::uuid AND payment_tx_hash IS NOT NULL AND payment_sent_at IS NULL) AS due`,
      [memberId]
    );
    if (needsReconcile.rows[0]?.due) {
      try {
        const { reconcilePendingPhTransactions } = require('../services/phReconciliation');
        await reconcilePendingPhTransactions({ memberId, limit: 5, actor: 'member-activity-auto-reconcile' });
      } catch (recError) {
        console.error('[member/activity] auto-reconcile failed:', recError?.message || recError);
      }
    }
    // Legacy PH-linked Day 8 / Day 16 records remain historical; new PH streaks
    // create one 12–24h GH entitlement after the full committed PH count is verified.
    // Release this member's scheduled PH-user entitlements when their own due time arrives.
    // Run all read queries on ONE single pooled connection instead of grabbing
    // 9–13 connections simultaneously via Promise.all (which starved the pool).
    const db = await pool.connect();
    let pins, ph, gh, counts, wallet, matchedLinks, pinTransfers, availablePins, totalProfit;
    let purchaseHistory, pinUseHistory, phHistory, pinWalletSummary;
    try {
      await db.query("UPDATE gh_requests SET status='OPEN' WHERE member_id=$1::uuid AND gh_type='PH_USER' AND status='SCHEDULED' AND eligible_at<=NOW()",[memberId]);
      pins = await db.query('SELECT id,quantity,amount,status,created_at,metadata FROM pin_purchases WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 100', [memberId]);
      ph = await db.query(`SELECT id,member_id,member_name,amount,status,created_at,approved_at,rejected_at,payment_sent_at,metadata,unmatched_balance,recipient_details_visible_at,ph_payment_deadline_at,expired_at,payment_tx_hash,
          CASE WHEN metadata->>'streakCycleStart' IS NOT NULL THEN (metadata->>'streakCycleStart')::timestamptz + INTERVAL '24 hours' ELSE NULL END AS streak_regular_deadline_at,
          CASE WHEN metadata->>'zeroStreakNoGrace' = 'true' AND metadata->>'streakCycleStart' IS NOT NULL THEN (metadata->>'streakCycleStart')::timestamptz + INTERVAL '24 hours'
               WHEN metadata->>'streakCycleStart' IS NOT NULL THEN (metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours'
               ELSE ph_payment_deadline_at END AS streak_grace_deadline_at
        FROM ph_requests WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 100`, [memberId]);
      gh = await db.query(`SELECT g.id,g.requested_amount,g.unmatched_balance,g.status,g.created_at,g.eligible_at,g.gh_type,g.source_ph_id,g.source_installment,g.metadata,
          sp.payment_sent_at AS source_ph_completed_at,
          COALESCE(NULLIF(g.metadata->>'groupNumber','')::int, cg.group_number, 0) AS streak_group_number,
          COALESCE(linked.gh_user_id,'') AS gh_user_id, COALESCE(linked.gh_username,'') AS gh_username,
          COALESCE(linked.gh_wallet_address,'') AS gh_wallet_address,
          COALESCE(linked.payments,'[]'::jsonb) AS payments,
          linked.completed_at,linked.assignment_expires_at,linked.payment_submitted,
          linked.has_match,
          CASE
            WHEN g.status='COMPLETED' THEN 'COMPLETED'
            WHEN NOW() < g.eligible_at THEN 'UPCOMING'
            WHEN linked.has_match THEN 'MATCHED'
            WHEN NOW() > g.eligible_at + make_interval(hours => $2::int) THEN 'OVERDUE'
            ELSE 'DUE'
          END AS activity_status
        FROM gh_requests g
        LEFT JOIN ph_requests sp ON sp.id=g.source_ph_id
        LEFT JOIN ph_streak_commitment_groups cg ON cg.id::text=g.metadata->>'groupId'
        LEFT JOIN LATERAL (
          SELECT
            STRING_AGG(DISTINCT COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),l.sender_id::text), ', ' ORDER BY COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),l.sender_id::text)) AS gh_user_id,
            STRING_AGG(DISTINCT COALESCE(NULLIF(m.full_name,''),'Member'), ', ' ORDER BY COALESCE(NULLIF(m.full_name,''),'Member')) AS gh_username,
            STRING_AGG(DISTINCT COALESCE(NULLIF(m.wallet_address,''),''), ', ') AS gh_wallet_address,
            BOOL_OR(l.id IS NOT NULL) AS has_match,
            MIN(l.expires_at) FILTER (WHERE l.status IN ('PENDING','SLIP_UPLOADED') AND p.payment_tx_hash IS NULL AND p.payment_sent_at IS NULL) AS assignment_expires_at,
            BOOL_AND(p.payment_tx_hash IS NOT NULL OR p.payment_sent_at IS NOT NULL)
              FILTER (WHERE l.status IN ('PENDING','SLIP_UPLOADED')) AS payment_submitted,
            MAX(p.payment_sent_at) FILTER (WHERE p.payment_sent_at IS NOT NULL) AS completed_at,
            COALESCE(
              jsonb_agg(
                jsonb_build_object(
                  'linkId', l.id,
                  'phUserId', COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),l.sender_id::text),
                  'phUsername', COALESCE(NULLIF(m.full_name,''),'Member'),
                  'phWallet', COALESCE(NULLIF(m.verified_wallet_address,''),NULLIF(m.wallet_address,''),''),
                  'amount', l.amount,
                  'linkStatus', l.status,
                  'ghStatus', g.status,
                  'receivedAt', COALESCE(NULLIF(g.metadata->>'receiverConfirmedAt',''), p.payment_sent_at::text),
                  'txHash', COALESCE(NULLIF(p.payment_tx_hash,''),NULLIF(g.metadata->>'transactionHash',''),NULLIF(g.metadata->>'txHash',''),'')
                ) ORDER BY l.created_at ASC
              ) FILTER (WHERE l.id IS NOT NULL),
              '[]'::jsonb
            ) AS payments
          FROM help_links l
          LEFT JOIN members m ON m.id=l.sender_id
          LEFT JOIN ph_requests p ON p.id=l.ph_id
          WHERE l.gh_id=g.id AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')
        ) linked ON TRUE
        WHERE g.member_id=$1::uuid
        ORDER BY g.eligible_at ASC,g.created_at ASC LIMIT 200`, [memberId, platformSettings.ghDueHours]);
      counts = await db.query(`SELECT COUNT(*)::int AS today FROM ph_requests
        WHERE member_id=$1::uuid AND metadata->>'memberSubmitted'='true'
          AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date`, [memberId]);
      wallet = await db.query('SELECT wallet_address FROM members WHERE id=$1::uuid',[memberId]);
      matchedLinks = await db.query(`SELECT l.id,l.ph_id,l.gh_id,l.amount,l.status,l.expires_at,l.created_at,
                         p.payment_tx_hash,p.payment_sent_at,
                         g.gh_type,g.member_name AS gh_member_name,
                         CASE WHEN sw.id IS NOT NULL THEN CASE WHEN COALESCE(sw.full_name,'') ~* '^System ID:' THEN 'PEERORBIT Receiver' ELSE COALESCE(NULLIF(sw.full_name,''),'PEERORBIT Receiver') END ELSE COALESCE(NULLIF(m.full_name,''),NULLIF(g.member_name,''),'Member') END AS receiver_name,
                         COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),NULLIF(sw.public_uid,''),g.system_id,'—') AS receiver_user_id,
                         COALESCE(NULLIF(m.verified_wallet_address,''),NULLIF(m.wallet_address,''),NULLIF(g.wallet_address,''),sw.wallet_address,'') AS receiver_wallet
                  FROM help_links l
                  LEFT JOIN ph_requests p ON p.id=l.ph_id
                  LEFT JOIN gh_requests g ON g.id=l.gh_id
                  LEFT JOIN members m ON m.id=l.receiver_id
                  LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
                  WHERE l.sender_id=$1::uuid AND l.status NOT IN ('SWAPPED','EXPIRED')
                  ORDER BY l.created_at DESC`, [memberId]);
      pinTransfers = await db.query(`SELECT b.transfer_id AS id,b.transfer_id,b.quantity,b.transferred_at,b.status,
          CASE WHEN b.metadata->>'source'='ADMIN_SYSTEM_PIN' THEN 'SYSTEM'
               WHEN b.sender_member_id=$1::uuid THEN COALESCE(NULLIF(rm.user_code,''),NULLIF(rm.referral_code,''))
               ELSE COALESCE(NULLIF(sm.user_code,''),NULLIF(sm.referral_code,'')) END AS counterparty_user_id,
          CASE WHEN b.metadata->>'source'='ADMIN_SYSTEM_PIN' THEN 'PeerOrbit'
               WHEN b.sender_member_id=$1::uuid THEN COALESCE(NULLIF(rm.full_name,''),'Member')
               ELSE COALESCE(NULLIF(sm.full_name,''),'Member') END AS counterparty_name,
          CASE WHEN b.metadata->>'source'='ADMIN_SYSTEM_PIN' THEN 'RECEIVED'
               WHEN b.sender_member_id=$1::uuid THEN 'SENT'
               ELSE 'RECEIVED' END AS direction
        FROM pin_transfer_batches b
        JOIN members sm ON sm.id=b.sender_member_id
        JOIN members rm ON rm.id=b.receiver_member_id
        WHERE b.sender_member_id=$1::uuid OR b.receiver_member_id=$1::uuid
        ORDER BY b.transferred_at ${historySort} LIMIT $2::int OFFSET $3::int`,[memberId,historyPageSize,historyOffset]);
      availablePins = await db.query(`SELECT COUNT(*)::int AS available FROM pin_purchases WHERE member_id=$1::uuid AND status='AVAILABLE'`,[memberId]);
      totalProfit = await db.query(`SELECT COALESCE(SUM(requested_amount),0)::numeric AS total_profit
        FROM gh_requests
        WHERE member_id=$1::uuid
          AND gh_type='PH_USER'
          AND metadata->>'source'='PH_STREAK'
          AND status='COMPLETED'`,[memberId]);
      purchaseHistory = await db.query(`SELECT id AS tx_id,quantity,total_amount,status,transaction_hash,practice_reference,created_at,metadata
        FROM pin_purchase_orders WHERE member_id=$1::uuid AND status IN ('COMPLETED','SUCCESS','PRACTICE_CREATED')
        ORDER BY created_at ${historySort},id ${historySort} LIMIT $2::int OFFSET $3::int`,[memberId,historyPageSize,historyOffset]);
      pinUseHistory = await db.query(`SELECT pp.id AS pin_id,pr.id AS ph_id,pp.status,COALESCE(pl.created_at,pr.payment_sent_at,pr.expired_at,pr.approved_at,pr.created_at) AS event_at,
          CASE WHEN pp.status='CONSUMED' THEN 'USED' WHEN pp.status='BURNED' THEN 'BURNED' ELSE pp.status END AS display_status
        FROM pin_purchases pp LEFT JOIN ph_requests pr ON pr.metadata->>'pinId'=pp.id
        LEFT JOIN pin_wallet_ledger pl ON pl.pin_id=pp.id AND pl.event_type='PH_ALLOCATED'
        WHERE pp.member_id=$1::uuid AND pp.status IN ('REQUESTED','CONSUMED','BURNED')
        ORDER BY COALESCE(pl.created_at,pr.payment_sent_at,pr.expired_at,pr.approved_at,pr.created_at,pp.created_at) ${historySort} LIMIT $2::int OFFSET $3::int`,[memberId,historyPageSize,historyOffset]);
      phHistory = await db.query(`SELECT p.id AS ph_id,p.amount,p.payment_sent_at,p.payment_tx_hash,p.created_at,p.metadata,
          COALESCE(jsonb_agg(jsonb_build_object(
            'linkId',l.id,
            'amount',l.amount,
            'ghUserId',COALESCE(NULLIF(gm.user_code,''),NULLIF(gm.referral_code,''),NULLIF(sw.public_uid,''),g.system_id,'—'),
            'walletAddress',COALESCE(NULLIF(gm.wallet_address,''),gm.verified_wallet_address,NULLIF(g.wallet_address,''),sw.wallet_address,'')
          ) ORDER BY l.created_at ASC, l.id ASC) FILTER (WHERE l.id IS NOT NULL),'[]'::jsonb) AS gh_recipients
        FROM ph_requests p
        LEFT JOIN help_links l ON l.ph_id=p.id AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')
        LEFT JOIN gh_requests g ON g.id=l.gh_id
        LEFT JOIN members gm ON gm.id=l.receiver_id
        LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
        WHERE p.member_id=$1::uuid AND p.payment_sent_at IS NOT NULL
        GROUP BY p.id ORDER BY p.payment_sent_at ${historySort} LIMIT $2::int OFFSET $3::int`,[memberId,historyPageSize,historyOffset]);
      pinWalletSummary = await db.query(`SELECT
        (SELECT COALESCE(SUM(quantity),0)::int FROM pin_purchase_orders WHERE member_id=$1::uuid AND status IN ('COMPLETED','SUCCESS','PRACTICE_CREATED')) AS purchased,
        (SELECT COALESCE(SUM(quantity),0)::int FROM pin_transfer_batches WHERE sender_member_id=$1::uuid AND status='SUCCESS' AND COALESCE(metadata->>'source','')<>'ADMIN_SYSTEM_PIN') AS transferred,
        (SELECT COALESCE(SUM(quantity),0)::int FROM pin_transfer_batches WHERE receiver_member_id=$1::uuid AND status='SUCCESS') AS received,
        (SELECT COUNT(*)::int FROM pin_purchases WHERE member_id=$1::uuid AND status='AVAILABLE') AS available,
        (SELECT COUNT(*)::int FROM pin_purchases WHERE member_id=$1::uuid AND status IN ('CONSUMED','BURNED')) AS used_burned`,[memberId]);
    } finally {
      db.release();
    }
    // Keep PH_USER streak-linked GH separate from WORKING_INCOME GH requests.
    const timeBasedGhRows = gh.rows.filter(row => row.gh_type === 'PH_USER' && row.metadata?.source === 'PH_STREAK');
    const workingIncomeGhRowsRaw = gh.rows.filter(row => row.gh_type === 'WORKING_INCOME');
    // Group Working Income child GH rows (2 x 10 USDT) into ONE logical Master GH
    // card matching GH Activity's exact UI — while keeping each split payment as its
    // own separate row inside payments[] so users see both 10 USDT splits clearly.
    const workingIncomeGroups = new Map();
    const workingMasterGroups = new Map();
    for (const row of workingIncomeGhRowsRaw) {
      if (row.status === 'CANCELLED') continue;
      const groupId=String(row.metadata?.masterGhId||row.metadata?.memberRequestId||row.id);
      const group=workingIncomeGroups.get(groupId)||{id:groupId,requested_amount:0,unmatched_balance:0,status:'OPEN',created_at:row.created_at,gh_type:'WORKING_INCOME',childGhIds:[]};
      group.requested_amount+=Number(row.requested_amount||0);
      group.unmatched_balance+=Number(row.unmatched_balance||0);
      group.childGhIds.push(row.id);
      if(row.status==='COMPLETED') group.status='COMPLETED';
      else if(row.status==='MATCHED' && group.status!=='COMPLETED') group.status='MATCHED';
      else if(row.status!=='OPEN' && group.status==='OPEN') group.status=row.status;
      workingIncomeGroups.set(groupId,group);

      let wg = workingMasterGroups.get(groupId);
      if (!wg) {
        wg = {
          id: groupId,
          masterGhId: groupId,
          phId: '—',
          phCompletedAt: null,
          streakBased: false,
          isWorkingIncome: true,
          sourceStreakNumber: 0,
          releasedAtStreak: 0,
          amount: 0,
          unmatchedAmount: 0,
          childCount: 0,
          completedCount: 0,
          matchedCount: 0,
          createdAt: row.created_at,
          dueAt: row.eligible_at,
          completedAt: null,
          paymentSubmitted: false,
          payments: []
        };
        workingMasterGroups.set(groupId, wg);
      }
      wg.amount += Number(row.requested_amount || 0);
      wg.unmatchedAmount += Number(row.unmatched_balance || 0);
      wg.childCount += 1;
      const isRowCompleted = row.status === 'COMPLETED';
      const rowPayments = Array.isArray(row.payments) ? row.payments : [];
      const isRowMatched = Boolean(row.has_match || rowPayments.length > 0 || row.status === 'MATCHED' || isRowCompleted);
      if (isRowCompleted) wg.completedCount += 1;
      if (isRowMatched) wg.matchedCount += 1;
      if (row.payment_submitted) wg.paymentSubmitted = true;
      const rowCompletedAt = row.metadata?.receiverConfirmedAt || row.completed_at || row.metadata?.simulatedCompletedAt || null;
      if (rowCompletedAt && (!wg.completedAt || new Date(rowCompletedAt) > new Date(wg.completedAt))) {
        wg.completedAt = rowCompletedAt;
      }
      // Keep each split link as its OWN row (do NOT merge same sender/txHash).
      for (const p of rowPayments) {
        const tx = String(p.txHash || '').trim();
        wg.payments.push({
          linkId: p.linkId || null,
          splitPart: Number(row.metadata?.splitPart || wg.payments.length + 1),
          phUserId: p.phUserId || '—',
          phUsername: p.phUsername || 'Member',
          phWallet: p.phWallet || '',
          amount: Number(p.amount || 0),
          receivedAt: p.receivedAt || null,
          txHash: tx,
          status: p.ghStatus === 'COMPLETED' ? 'COMPLETED' : (tx ? 'SUBMITTED' : 'MATCHED')
        });
      }
    }
    const workingIncomeGhRows=[...workingIncomeGroups.values()];
    const groupedWorkingGhRecords = [...workingMasterGroups.values()].map((wg) => {
      const allCompleted = wg.childCount > 0 && wg.completedCount >= wg.childCount;
      const anyMatched = wg.matchedCount > 0;
      const status = allCompleted ? 'COMPLETED' : (anyMatched ? (wg.completedCount > 0 ? 'PARTIAL' : 'MATCHED') : 'PENDING');
      const assignLabel = allCompleted
        ? 'Completed'
        : wg.matchedCount === wg.childCount && wg.childCount > 0
          ? 'Matched'
          : wg.matchedCount > 0
            ? `Matched (${wg.matchedCount}/${wg.childCount})`
            : 'Waiting';
      const receivedAt = wg.payments.reduce((latest, p) => {
        if (!p.receivedAt) return latest;
        if (!latest || new Date(p.receivedAt) > new Date(latest)) return p.receivedAt;
        return latest;
      }, wg.completedAt);
      return {
        id: wg.id,
        masterGhId: wg.masterGhId,
        phId: wg.phId,
        phCompletedAt: null,
        streakBased: false,
        isWorkingIncome: true,
        sourceStreakNumber: 0,
        releasedAtStreak: 0,
        amount: Number(wg.amount.toFixed(2)),
        unmatchedAmount: Number(wg.unmatchedAmount.toFixed(2)),
        childCount: wg.childCount,
        completedCount: wg.completedCount,
        matchedCount: wg.matchedCount,
        assignLabel,
        dueAt: wg.dueAt,
        createdAt: wg.createdAt,
        completedAt: allCompleted ? receivedAt : null,
        receivedAt: receivedAt || null,
        paymentSubmitted: wg.paymentSubmitted,
        status,
        payments: wg.payments
      };
    });
    groupedWorkingGhRecords.sort((a, b) => {
      const tDiff = new Date(a.createdAt || a.dueAt || 0) - new Date(b.createdAt || b.dueAt || 0);
      if (tDiff !== 0) return tDiff;
      return String(a.masterGhId || a.id || '').localeCompare(String(b.masterGhId || b.id || ''));
    });
    groupedWorkingGhRecords.forEach((rec, idx) => { rec.recordNumber = idx + 1; });
    const workingIncomeGhActivity = groupedWorkingGhRecords.filter(row => row.status !== 'COMPLETED');
    const workingIncomeGhHistory = groupedWorkingGhRecords.filter(row => row.status === 'COMPLETED');
    // Group streak PH child GH rows (typically 3 x 10 USDT) into ONE logical
    // Master GH card for members so they never see duplicate cards or GHO IDs.
    const masterGhGroups = new Map();
    for (const row of timeBasedGhRows) {
      if (row.status === 'CANCELLED') continue;
      const masterGhId = String(row.metadata?.masterGhId || row.metadata?.memberRequestId || row.id);
      const groupKey = row.source_ph_id ? `${masterGhId}:${row.source_ph_id}` : masterGhId;
      let group = masterGhGroups.get(groupKey);
      if (!group) {
        group = {
          id: masterGhId,
          masterGhId,
          phId: row.source_ph_id || '—',
          phCompletedAt: row.source_ph_completed_at || null,
          streakBased: row.metadata?.source === 'PH_STREAK',
          groupNumber: Number(row.streak_group_number || row.metadata?.groupNumber || 0),
          groupGhNumber: Number(row.metadata?.sourceSuccessNumber || row.metadata?.sourceStreakNumber || 0),
          sourceStreakNumber: Number(row.metadata?.sourceSuccessNumber || row.metadata?.sourceStreakNumber || 0),
          releasedAtStreak: Number(row.metadata?.releasedAtSuccess || row.metadata?.releasedAtStreak || 0),
          amount: 0,
          unmatchedAmount: 0,
          childCount: 0,
          completedCount: 0,
          matchedCount: 0,
          createdAt: row.created_at,
          dueAt: row.eligible_at,
          completedAt: null,
          paymentSubmitted: false,
          rawPayments: []
        };
        masterGhGroups.set(groupKey, group);
      }
      group.amount += Number(row.requested_amount || 0);
      group.unmatchedAmount += Number(row.unmatched_balance || 0);
      group.childCount += 1;
      if (row.source_ph_completed_at && !group.phCompletedAt) group.phCompletedAt = row.source_ph_completed_at;
      if (Number(row.streak_group_number || row.metadata?.groupNumber || 0) && !group.groupNumber) {
        group.groupNumber = Number(row.streak_group_number || row.metadata?.groupNumber);
      }
      const rowGhNum = Number(row.metadata?.sourceSuccessNumber || row.metadata?.sourceStreakNumber || 0);
      if (rowGhNum && !group.groupGhNumber) {
        group.groupGhNumber = rowGhNum;
        group.sourceStreakNumber = rowGhNum;
      }
      const isRowCompleted = row.status === 'COMPLETED';
      const rowPayments = Array.isArray(row.payments) ? row.payments : [];
      const isRowMatched = Boolean(row.has_match || rowPayments.length > 0 || row.status === 'MATCHED' || isRowCompleted);
      if (isRowCompleted) group.completedCount += 1;
      if (isRowMatched) group.matchedCount += 1;
      if (row.payment_submitted) group.paymentSubmitted = true;
      const rowCompletedAt = row.metadata?.receiverConfirmedAt || row.completed_at || row.metadata?.simulatedCompletedAt || null;
      if (rowCompletedAt && (!group.completedAt || new Date(rowCompletedAt) > new Date(group.completedAt))) {
        group.completedAt = rowCompletedAt;
      }
      for (const p of rowPayments) {
        group.rawPayments.push(p);
      }
    }

    const groupedGhRecords = [...masterGhGroups.values()].map((group) => {
      // Combine split links sent by the exact same PH sender in the exact same
      // transaction hash (e.g., one 20 USDT transfer split across two 10 USDT rows).
      const paymentMap = new Map();
      for (const p of group.rawPayments) {
        const tx = String(p.txHash || '').trim();
        const key = tx ? `${p.phUserId}|${tx.toLowerCase()}` : `${p.phUserId}|link:${p.linkId}`;
        const existing = paymentMap.get(key);
        if (!existing) {
          paymentMap.set(key, {
            phUserId: p.phUserId || '—',
            phUsername: p.phUsername || 'Member',
            phWallet: p.phWallet || '',
            amount: Number(p.amount || 0),
            receivedAt: p.receivedAt || null,
            txHash: tx,
            status: p.ghStatus === 'COMPLETED' ? 'COMPLETED' : (tx ? 'SUBMITTED' : 'MATCHED')
          });
        } else {
          existing.amount += Number(p.amount || 0);
          if (p.receivedAt && (!existing.receivedAt || new Date(p.receivedAt) > new Date(existing.receivedAt))) {
            existing.receivedAt = p.receivedAt;
          }
          if (p.ghStatus !== 'COMPLETED') existing.status = tx ? 'SUBMITTED' : 'MATCHED';
        }
      }
      const payments = [...paymentMap.values()];
      const allCompleted = group.childCount > 0 && group.completedCount >= group.childCount;
      const anyMatched = group.matchedCount > 0;
      const status = allCompleted ? 'COMPLETED' : (anyMatched ? (group.completedCount > 0 ? 'PARTIAL' : 'MATCHED') : 'PENDING');
      const assignLabel = allCompleted
        ? 'Completed'
        : group.matchedCount === group.childCount && group.childCount > 0
          ? 'Matched'
          : group.matchedCount > 0
            ? `Matched (${group.matchedCount}/${group.childCount})`
            : 'Waiting';
      const receivedAt = payments.reduce((latest, p) => {
        if (!p.receivedAt) return latest;
        if (!latest || new Date(p.receivedAt) > new Date(latest)) return p.receivedAt;
        return latest;
      }, group.completedAt);
      return {
        id: group.id,
        masterGhId: group.masterGhId,
        phId: group.phId,
        phCompletedAt: group.phCompletedAt,
        streakBased: group.streakBased,
        groupNumber: group.groupNumber,
        groupGhNumber: group.groupGhNumber,
        sourceStreakNumber: group.sourceStreakNumber,
        releasedAtStreak: group.releasedAtStreak,
        amount: Number(group.amount.toFixed(2)),
        unmatchedAmount: Number(group.unmatchedAmount.toFixed(2)),
        childCount: group.childCount,
        completedCount: group.completedCount,
        matchedCount: group.matchedCount,
        assignLabel,
        dueAt: group.dueAt,
        createdAt: group.createdAt,
        completedAt: allCompleted ? receivedAt : null,
        receivedAt: receivedAt || null,
        paymentSubmitted: group.paymentSubmitted,
        status,
        payments
      };
    });

    // Assign permanent chronological record numbers (1, 2, 3, 4, ...) across
    // ALL Master GH records (Active + History combined) so moving a GH into
    // History never renumbers Active or History records.
    groupedGhRecords.sort((a, b) => {
      const tDiff = new Date(a.createdAt || a.dueAt || 0) - new Date(b.createdAt || b.dueAt || 0);
      if (tDiff !== 0) return tDiff;
      const pDiff = String(a.phId || '').localeCompare(String(b.phId || ''));
      if (pDiff !== 0) return pDiff;
      return String(a.masterGhId || a.id || '').localeCompare(String(b.masterGhId || b.id || ''));
    });
    const perGroupGhCounter = new Map();
    groupedGhRecords.forEach((rec, idx) => {
      rec.recordNumber = idx + 1;
      if (!rec.groupGhNumber && rec.groupNumber > 0) {
        const nextNum = (perGroupGhCounter.get(rec.groupNumber) || 0) + 1;
        perGroupGhCounter.set(rec.groupNumber, nextNum);
        rec.groupGhNumber = nextNum;
      }
    });

    const ghActivity = groupedGhRecords.filter(row => row.status !== 'COMPLETED');
    const ghHistory = groupedGhRecords.filter(row => row.status === 'COMPLETED');
    res.json({
      success:true,
      pins:pins.rows,
      phRequests:ph.rows,
      ghRequests:workingIncomeGhRows,
      workingIncomeGhActivity,
      workingIncomeGhHistory,
      timeBasedGhRequests:timeBasedGhRows,
      ghActivity,
      ghHistory,
      matchedLinks:matchedLinks.rows,
      pinTransfers:pinTransfers.rows,
      purchaseHistory:purchaseHistory.rows,
      pinUseHistory:pinUseHistory.rows,
      phHistory:phHistory.rows,
      pinWalletSummary:pinWalletSummary.rows[0]||{available:0,purchased:0,transferred:0,received:0,used_burned:0},
      historyPagination:{page:historyPage,pageSize:historyPageSize,sort:historySort.toLowerCase(),purchaseHasMore:purchaseHistory.rows.length===historyPageSize,transferHasMore:pinTransfers.rows.length===historyPageSize,pinUseHasMore:pinUseHistory.rows.length===historyPageSize,phHasMore:phHistory.rows.length===historyPageSize},
      phRequestsToday:counts.rows[0].today,
      pinPrice:platformSettings.pinPrice,
      availablePinCount:availablePins.rows[0].available,
      totalProfitUsdt:Number(totalProfit.rows[0]?.total_profit||0),
      pinCountToday:counts.rows[0].today,
      walletAddress:wallet.rows[0]?.wallet_address||''
    });
  } catch (error) { next(error); }
});

// Cancel an abandoned wallet authorization only after its sender's pending
// nonce has not advanced since the claim. If nonce evidence is missing or has
// advanced, preserve the order for transaction-hash reconciliation.
function getPinClaimChainId(order, configuredChainId) {
  const recorded = Number(order?.metadata?.paymentClaimChainId);
  if (Number.isSafeInteger(recorded) && recorded > 0) {
    // paymentClaimChainId is captured from the wallet/provider at the moment
    // authorization starts. It is the authoritative network for nonce recovery.
    // The order's chain_id may be stale legacy checkout metadata; requiring it
    // to equal the claim-time chain would make an otherwise verifiable abandoned
    // authorization permanently unrecoverable after a configuration migration.
    return recorded;
  }
  // Backward compatibility: the previous claim implementation always queried
  // the configured BNB Testnet provider (chain 97). Only infer that legacy
  // value when the order itself also belongs to the currently configured chain.
  if (Number(order?.chain_id) === Number(configuredChainId) && [56, 97].includes(Number(configuredChainId))) {
    return Number(configuredChainId);
  }
  return null;
}

async function recoverAbandonedPinAuthorization(db, order, memberId, senderAddress) {
  if (!order || order.status !== 'PAYMENT_AUTHORIZING' || order.transaction_hash) return order;

  const cfg = blockchain.config();
  const claimedAt = Date.parse(String(order.metadata?.paymentClaimedAt || ''));
  const baselineNonce = Number(order.metadata?.paymentClaimNonce);
  const claimToken = String(order.metadata?.paymentClaimToken || '');
  const claimWallet = String(order.metadata?.paymentClaimWallet || '');
  const claimChainId = getPinClaimChainId(order, cfg.chainId);
  const ageMs = Date.now() - claimedAt;

  // Never use the current network's nonce as evidence for a checkout claimed
  // on another network. Missing legacy chain evidence is fail-closed.
  if (!Number.isFinite(claimedAt) || ageMs < 10 * 60 * 1000 ||
      !Number.isSafeInteger(baselineNonce) || baselineNonce < 0 || !claimToken ||
      !senderAddress || !claimWallet ||
      claimWallet.toLowerCase() !== String(senderAddress).toLowerCase() ||
      claimChainId !== cfg.chainId || ![56, 97].includes(cfg.chainId)) return order;

  const currentNonce = await blockchain.getPendingTransactionCount(claimWallet,{minResponses:2});
  // Equality is required. A higher nonce may indicate a submitted payment; a
  // lower nonce can indicate RPC inconsistency/reorg. Neither is safe to cancel.
  if (currentNonce !== baselineNonce) return order;

  const released = await db.query(`UPDATE pin_purchase_orders
    SET status='CANCELLED',metadata=metadata || $4::jsonb
    WHERE id=$1 AND member_id=$2::uuid AND status='PAYMENT_AUTHORIZING' AND transaction_hash IS NULL
      AND metadata->>'paymentClaimToken'=$3 RETURNING *`,
    [order.id,memberId,claimToken,JSON.stringify({
      cancelledAt:new Date().toISOString(),
      cancelReason:'ABANDONED_WALLET_AUTHORIZATION_NONCE_UNCHANGED',
      recoveryNonce:currentNonce,
      recoveryChainId:claimChainId
    })]);
  if (released.rows[0]) return released.rows[0];
  const latest = await db.query('SELECT * FROM pin_purchase_orders WHERE id=$1 AND member_id=$2::uuid',[order.id,memberId]);
  return latest.rows[0] || order;
}

// Restore the member's active checkout so a reload cannot silently start a second payment.
router.get('/pins/pending', async (req,res,next) => {
  // Never restore a stale payment authorization/order from browser or proxy cache.
  res.set('Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma','no-cache');
  res.set('Expires','0');
  try {
    const result = await pool.query(`SELECT id,quantity,total_amount,status,transaction_hash,recipient_wallet,token_address,chain_id,expires_at,metadata
      FROM pin_purchase_orders
      WHERE member_id=$1::uuid AND status IN ('PENDING','PAYMENT_AUTHORIZING','PAYMENT_SUBMITTED')
        AND (status IN ('PAYMENT_SUBMITTED','PAYMENT_AUTHORIZING') OR transaction_hash IS NOT NULL OR expires_at IS NULL OR expires_at>NOW())
      ORDER BY CASE WHEN status='PAYMENT_SUBMITTED' THEN 0 WHEN status='PAYMENT_AUTHORIZING' THEN 1 ELSE 2 END,created_at DESC LIMIT 1`, [req.auth.sub]);
    if (!result.rowCount) return res.json({ success:true, orderId:null });
    let row=result.rows[0];
    if(row.status==='PAYMENT_AUTHORIZING' && !row.transaction_hash){
      const member=await pool.query("SELECT verified_wallet_address FROM members WHERE id=$1::uuid AND status='active'",[req.auth.sub]);
      try { row=await recoverAbandonedPinAuthorization(pool,row,req.auth.sub,member.rows[0]?.verified_wallet_address); }
      catch(error) { /* RPC uncertainty is fail-closed: keep the authorization locked. */ }
    }
    if(row.status==='CANCELLED') return res.json({success:true,orderId:null,message:'The previous unpaid PIN checkout was safely cancelled. You can start a new purchase.'});
    if(row.status==='PENDING' && !row.transaction_hash){
      const cfg=blockchain.config();
      const staleConfig=Number(row.chain_id)!==cfg.chainId || String(row.token_address||'').toLowerCase()!==cfg.tokenAddress.toLowerCase();
      const expired=row.expires_at && new Date(row.expires_at).getTime()<=Date.now();
      if(staleConfig || expired){
        await pool.query(`UPDATE pin_purchase_orders SET status='EXPIRED',metadata=metadata || $2::jsonb
          WHERE id=$1 AND member_id=$3::uuid AND status='PENDING' AND transaction_hash IS NULL`,
          [row.id,JSON.stringify({expiredReason:staleConfig?'TOKEN_CONFIGURATION_CHANGED':'PAYMENT_ORDER_EXPIRED',expiredAt:new Date().toISOString()}),req.auth.sub]);
        return res.json({success:true,orderId:null,message:`The old unpaid PIN order was safely closed. Prepare a fresh order with the current ${activeNetworkLabel()} configuration.`});
      }
    }
    const recoveryMessage = row.status==='PAYMENT_AUTHORIZING' && !row.transaction_hash
      ? `This wallet authorization is still protected. The backend can release it only after the original ${activeNetworkLabel()} wallet nonce is verified unchanged. If this order was created on another network or its original nonce evidence is missing, it must be reconciled before another payment can start.`
      : '';
    res.json({ success:true,orderId:row.id,quantity:Number(row.quantity),totalAmount:Number(row.total_amount),
      unitPrice:Number(row.metadata?.unitPrice || (Number(row.total_amount)/Number(row.quantity))),
      recipientAddress:row.recipient_wallet,tokenAddress:row.token_address,chainId:Number(row.chain_id),
      expiresAt:row.expires_at,txHash:row.transaction_hash || '',status:row.status,recoveryMessage });
  } catch(error){ next(error); }
});

// Prepare one real BNB Testnet USDT PIN purchase. Serialize by member and reuse
// any active checkout rather than creating a second payable order.
router.post('/pins/prepare', async (req,res,next) => {
  const pinGate = await checkActionMaintenance('pinPurchase');
  if (pinGate.blocked) return res.status(503).json({ success: false, code: 'MAINTENANCE_MODE', message: pinGate.message });
  const quantity=Number(req.body?.quantity);
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>5000)
    return res.status(400).json({success:false,message:'Enter a quantity between 1 and 5,000 PINs.'});
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const member=await client.query("SELECT id,status,verified_wallet_address FROM members WHERE id=$1::uuid FOR UPDATE",[req.auth.sub]);
    if(!member.rowCount||member.rows[0].status!=='active') throw fail('Active member account required.',403);
    const sender=String(member.rows[0].verified_wallet_address||'');
    if(!sender||sender.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()) throw fail('Your connected wallet does not match your verified member wallet.',403);

    const cfg=blockchain.config();
    const active=await client.query(`SELECT * FROM pin_purchase_orders
      WHERE member_id=$1::uuid AND status IN ('PENDING','PAYMENT_AUTHORIZING','PAYMENT_SUBMITTED')
      ORDER BY CASE WHEN status='PAYMENT_SUBMITTED' THEN 0 WHEN status='PAYMENT_AUTHORIZING' THEN 1 ELSE 2 END,created_at DESC
      FOR UPDATE`,[req.auth.sub]);
    // Submitted transactions are immutable recovery records. An unpaid PENDING order
    // created with a previous token/network is expired and replaced with the current config.
    for (const candidate of active.rows) {
      if(candidate.status==='PAYMENT_AUTHORIZING' && !candidate.transaction_hash){
        try {
          const recovered=await recoverAbandonedPinAuthorization(client,candidate,req.auth.sub,sender);
          if(recovered && ['PENDING','CANCELLED'].includes(recovered.status)) candidate.status=recovered.status;
        } catch(error) {
          // An RPC outage must never release a wallet authorization automatically.
        }
      }
      if(candidate.status==='PAYMENT_SUBMITTED' && !candidate.transaction_hash) {
        throw fail('This PIN order is marked submitted but has no saved transaction hash. Do not pay again; contact support for reconciliation.',409);
      }
      const staleUnpaid = candidate.status==='PENDING' && !candidate.transaction_hash &&
        (Number(candidate.chain_id)!==cfg.chainId || String(candidate.token_address||'').toLowerCase()!==cfg.tokenAddress.toLowerCase());
      const expiredUnpaid = candidate.status==='PENDING' && !candidate.transaction_hash &&
        candidate.expires_at && new Date(candidate.expires_at).getTime()<Date.now();
      if(staleUnpaid || expiredUnpaid) {
        await client.query("UPDATE pin_purchase_orders SET status='EXPIRED',metadata=metadata || $2::jsonb WHERE id=$1 AND status='PENDING' AND transaction_hash IS NULL",
          [candidate.id,JSON.stringify({expiredReason:staleUnpaid?'TOKEN_CONFIGURATION_CHANGED':'PAYMENT_ORDER_EXPIRED',expiredAt:new Date().toISOString()})]);
        candidate.status='EXPIRED';
      }
      if(candidate.status==='PAYMENT_AUTHORIZING' && !candidate.transaction_hash &&
         (Number(candidate.chain_id)!==cfg.chainId || String(candidate.token_address||'').toLowerCase()!==cfg.tokenAddress.toLowerCase())) {
        throw fail('This older PIN checkout is still protected because its wallet authorization could not be proven unused on the original network. Do not pay again. The original network/nonce must be reconciled before a new checkout can be opened.',409);
      }
    }
    const existing=active.rows.find(row => row.status==='PAYMENT_SUBMITTED' || row.transaction_hash ||
      (row.status==='PAYMENT_AUTHORIZING') ||
      (row.status==='PENDING' && Number(row.chain_id)===cfg.chainId && String(row.token_address||'').toLowerCase()===cfg.tokenAddress.toLowerCase() &&
       !(row.expires_at && new Date(row.expires_at).getTime()<Date.now())));
    if(existing){
      await client.query('COMMIT');
      return res.json({success:true,reused:true,orderId:existing.id,quantity:Number(existing.quantity),
        unitPrice:Number(existing.metadata?.unitPrice || (Number(existing.total_amount)/Number(existing.quantity))),
        totalAmount:Number(existing.total_amount),recipientAddress:existing.recipient_wallet,tokenAddress:existing.token_address,
        chainId:Number(existing.chain_id),expiresAt:existing.expires_at,txHash:existing.transaction_hash || '',status:existing.status,
        message:existing.transaction_hash ? 'An existing payment was already submitted. Resume verification; do not pay again.' : 'An unfinished order already exists. Reuse it instead of creating another order.'});
    }

    const receiving=await getActivePinWallet(client);
    const unitPrice=(await getPlatformSettings(client)).pinPrice;
    if(!Number.isFinite(unitPrice)||unitPrice<=0) throw fail('PIN price is not configured correctly.',503);
    const totalAmount=Number((quantity*unitPrice).toFixed(6));
    let orderId = '';
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = id('TX');
      const exists = await client.query('SELECT 1 FROM pin_purchase_orders WHERE id=$1 LIMIT 1', [candidate]);
      if (!exists.rowCount) { orderId = candidate; break; }
    }
    if (!orderId) throw fail('Could not generate a unique Order ID. Please retry.', 503);
    const expiresAt=new Date(Date.now()+30*60*1000).toISOString();
    await client.query(`INSERT INTO pin_purchase_orders(id,member_id,quantity,total_amount,status,recipient_wallet,token_address,chain_id,expires_at,metadata)
      VALUES($1,$2,$3,$4,'PENDING',$5,$6,$7,$8,$9::jsonb)`,
      [orderId,req.auth.sub,quantity,totalAmount,receiving.address,cfg.tokenAddress,cfg.chainId,expiresAt,
       JSON.stringify({unitPrice,recipientSlot:receiving.slot,rotationNextAt:receiving.nextRotationAt,paymentMethod:cfg.chainId===56?'BNB_MAINNET_USDT':'BNB_TESTNET_USDT'})]);
    await client.query('COMMIT');
    res.status(201).json({success:true,orderId,quantity,unitPrice,totalAmount,recipientAddress:receiving.address,
      tokenAddress:cfg.tokenAddress,chainId:cfg.chainId,expiresAt,txHash:'',status:'PENDING',message:'Payment details prepared. Complete the USDT transfer from your connected wallet.'});
  } catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

// A per-tab checkout claim prevents another tab/session from opening a second wallet prompt for the same order.
router.post('/pins/claim', async(req,res,next)=>{
  const orderId=String(req.body?.orderId||'').trim();
  const checkoutToken=String(req.body?.checkoutToken||'').trim();
  if(!orderId||!/^[a-zA-Z0-9-]{16,100}$/.test(checkoutToken)) return res.status(400).json({success:false,message:'A valid order ID and checkout session token are required.'});
  // Fetch the wallet pending nonce BEFORE opening a DB transaction so slow
  // BNB Testnet RPC responses never hold a pool connection or row locks.
  let paymentClaimNonce;
  try {
    paymentClaimNonce = await blockchain.getPendingTransactionCount(req.verifiedWalletAddress, { minResponses: 2 });
  } catch (rpcError) {
    return next(rpcError);
  }
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT id FROM members WHERE id=$1::uuid FOR UPDATE',[req.auth.sub]);
    const found=await client.query('SELECT * FROM pin_purchase_orders WHERE id=$1 AND member_id=$2::uuid FOR UPDATE',[orderId,req.auth.sub]);
    if(!found.rowCount) throw fail('PIN purchase order was not found.',404);
    const order=found.rows[0];
    if(order.status==='PAYMENT_SUBMITTED' && order.transaction_hash){await client.query('COMMIT');return res.json({success:true,alreadySubmitted:true,txHash:order.transaction_hash,orderId});}
    if(order.status==='PAYMENT_AUTHORIZING')
      throw fail('This PIN order is already claimed by a checkout session. Do not open another wallet prompt. If no payment was approved, refresh after 10 minutes so the backend can verify the wallet nonce before releasing it; if a transfer was submitted, reconcile its transaction hash first.',409);
    if(order.status!=='PENDING') throw fail('This purchase order is not available for payment.',409);
    if(order.expires_at&&new Date(order.expires_at).getTime()<Date.now()) throw fail('This payment order expired. Prepare a new order.',410);
    const cfg=blockchain.config();
    if(Number(order.chain_id)!==cfg.chainId ||
       String(order.token_address||'').toLowerCase()!==cfg.tokenAddress.toLowerCase()) {
      throw fail('This unpaid PIN order belongs to an older network or token configuration. It must be safely closed before payment can be authorized. Prepare a fresh order.',409);
    }
    await client.query(`UPDATE pin_purchase_orders SET status='PAYMENT_AUTHORIZING',metadata=metadata || $2::jsonb WHERE id=$1 AND status='PENDING'`,
      [orderId,JSON.stringify({
        paymentClaimToken:checkoutToken,
        paymentClaimedAt:new Date().toISOString(),
        paymentClaimNonce,
        paymentClaimWallet:req.verifiedWalletAddress,
        paymentClaimChainId:cfg.chainId,
        paymentClaimTokenAddress:cfg.tokenAddress
      })]);
    await client.query('COMMIT');res.json({success:true,claimed:true,orderId});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

router.post('/pins/release', async(req,res,next)=>{
  const orderId=String(req.body?.orderId||'').trim();
  const checkoutToken=String(req.body?.checkoutToken||'').trim();
  if(!orderId||!checkoutToken) return res.status(400).json({success:false,message:'Order and checkout session are required.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const found=await client.query(`SELECT * FROM pin_purchase_orders
      WHERE id=$1 AND member_id=$2::uuid FOR UPDATE`,[orderId,req.auth.sub]);
    if(!found.rowCount) throw fail('PIN purchase order was not found.',404);
    const order=found.rows[0];
    if(order.status!=='PAYMENT_AUTHORIZING' || order.transaction_hash ||
       String(order.metadata?.paymentClaimToken||'')!==checkoutToken){
      await client.query('COMMIT');
      return res.json({success:true,released:false,orderId,message:'The payment claim is no longer releasable.'});
    }
    const baselineNonce=Number(order.metadata?.paymentClaimNonce);
    const claimWallet=String(order.metadata?.paymentClaimWallet||'');
    const claimChainId=getPinClaimChainId(order,blockchain.config().chainId);
    if(!Number.isSafeInteger(baselineNonce)||baselineNonce<0||!claimWallet||
       claimWallet.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()||
       claimChainId!==blockchain.config().chainId){
      throw fail('The checkout has no verifiable nonce snapshot for its original network. Keep it locked for payment reconciliation.',409);
    }
    const currentNonce=await blockchain.getPendingTransactionCount(claimWallet,{minResponses:2});
    if(currentNonce!==baselineNonce){
      throw fail('The wallet nonce changed or RPC responses disagree with the original snapshot. The order was not released; reconcile the payment before trying again.',409);
    }
    const result=await client.query(`UPDATE pin_purchase_orders
      SET status='CANCELLED',metadata=metadata || $4::jsonb
      WHERE id=$1 AND member_id=$2::uuid AND status='PAYMENT_AUTHORIZING' AND transaction_hash IS NULL
        AND metadata->>'paymentClaimToken'=$3 RETURNING id`,[orderId,req.auth.sub,checkoutToken,JSON.stringify({cancelledAt:new Date().toISOString(),cancelReason:'WALLET_REJECTED_NONCE_UNCHANGED'})]);
    await client.query('COMMIT');
    res.json({success:true,released:Boolean(result.rowCount),cancelled:Boolean(result.rowCount),orderId,status:result.rowCount?'CANCELLED':'PAYMENT_AUTHORIZING'});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

// Explicit member cancellation for an unpaid PIN order. A claimed wallet
// authorization is cancelled only after a two-endpoint nonce quorum confirms
// that the verified wallet has not broadcast a transaction since the claim.
router.post('/pins/cancel', async(req,res,next)=>{
  const orderId=String(req.body?.orderId||'').trim();
  if(!orderId) return res.status(400).json({success:false,message:'A PIN order ID is required.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const found=await client.query('SELECT * FROM pin_purchase_orders WHERE id=$1 AND member_id=$2::uuid FOR UPDATE',[orderId,req.auth.sub]);
    if(!found.rowCount) throw fail('PIN purchase order was not found.',404);
    const order=found.rows[0];
    if(['CANCELLED','EXPIRED','FAILED'].includes(order.status)){
      await client.query('COMMIT');
      return res.json({success:true,cancelled:true,alreadyClosed:true,orderId,status:order.status});
    }
    if(['COMPLETED','SUCCESS'].includes(order.status) || order.transaction_hash || order.status==='PAYMENT_SUBMITTED'){
      await client.query('COMMIT');
      return res.status(409).json({success:false,cancelled:false,requiresReconciliation:true,orderId,message:'A transaction may already have been submitted. This order cannot be cancelled; retry payment verification and do not pay again.'});
    }
    if(order.status==='PAYMENT_AUTHORIZING'){
      const baselineNonce=Number(order.metadata?.paymentClaimNonce);
      const claimWallet=String(order.metadata?.paymentClaimWallet||'');
      const claimChainId=getPinClaimChainId(order,blockchain.config().chainId);
      if(!Number.isSafeInteger(baselineNonce)||baselineNonce<0||!claimWallet||
         claimWallet.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()||
         claimChainId!==blockchain.config().chainId)
        throw fail('The wallet authorization has no verifiable nonce snapshot for its original network. Keep this order for payment reconciliation.',409);
      const currentNonce=await blockchain.getPendingTransactionCount(claimWallet,{minResponses:2});
      if(currentNonce!==baselineNonce){
        await client.query('COMMIT');
        return res.status(409).json({success:false,cancelled:false,requiresReconciliation:true,orderId,message:'The wallet nonce changed or RPC responses disagree with the original snapshot. A transaction may have been broadcast, so this order remains protected for verification.'});
      }
    } else if(order.status!=='PENDING') {
      throw fail('This PIN order cannot be cancelled from its current state.',409);
    }
    const updated=await client.query(`UPDATE pin_purchase_orders SET status='CANCELLED',metadata=metadata || $3::jsonb
      WHERE id=$1 AND member_id=$2::uuid AND status IN ('PENDING','PAYMENT_AUTHORIZING') AND transaction_hash IS NULL RETURNING id`,
      [orderId,req.auth.sub,JSON.stringify({cancelledAt:new Date().toISOString(),cancelReason:'MEMBER_CANCELLED'})]);
    if(!updated.rowCount) throw fail('The PIN order changed while cancellation was being processed. Refresh its status before continuing.',409);
    await client.query('COMMIT');
    res.json({success:true,cancelled:true,orderId,status:'CANCELLED',message:'PIN purchase cancelled. You can start a new order.'});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

// Persist the wallet's transaction hash immediately after broadcast. This makes
// refreshes and verification retries resume the same payment instead of prompting again.
router.post('/pins/submit', async(req,res,next)=>{
  const orderId=String(req.body?.orderId||'').trim();
  const txHash=String(req.body?.txHash||'').trim();
  const checkoutToken=String(req.body?.checkoutToken||'').trim();
  if(!orderId||!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return res.status(400).json({success:false,message:`A valid order ID and ${activeNetworkLabel()} transaction hash are required.`});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT id FROM members WHERE id=$1::uuid FOR UPDATE',[req.auth.sub]);
    const found=await client.query('SELECT * FROM pin_purchase_orders WHERE id=$1 AND member_id=$2::uuid FOR UPDATE',[orderId,req.auth.sub]);
    if(!found.rowCount) throw fail('PIN purchase order was not found.',404);
    const order=found.rows[0];
    if(['COMPLETED','SUCCESS'].includes(order.status)){
      if(String(order.transaction_hash||'').toLowerCase()===txHash.toLowerCase()){await client.query('COMMIT');return res.json({success:true,alreadyCompleted:true,orderId,txHash});}
      throw fail('This purchase order has already been completed.',409);
    }
    // Do not reject a submitted hash solely because legacy order metadata has a
    // stale chain_id. /pins/confirm verifies the hash on the configured BNB
    // Testnet RPC against the saved sender, recipient, token and exact amount.
    // This route only persists the candidate hash; it never credits PINs.
    if(order.transaction_hash && String(order.transaction_hash).toLowerCase()!==txHash.toLowerCase())
      throw fail('A different transaction is already attached to this order. Do not submit another payment.',409);
    if(!['PENDING','PAYMENT_AUTHORIZING','PAYMENT_SUBMITTED'].includes(order.status)) throw fail('This purchase order is no longer awaiting payment.',409);
    if(order.status==='PAYMENT_AUTHORIZING' && String(order.metadata?.paymentClaimToken||'')!==checkoutToken) throw fail('This checkout session does not own the active payment authorization.',409);
    if(order.status==='PENDING' && order.expires_at && new Date(order.expires_at).getTime()<Date.now())
      throw fail('This payment order expired before a transaction was submitted. Create a new order.',410);
    await client.query(`UPDATE pin_purchase_orders SET status='PAYMENT_SUBMITTED',transaction_hash=$2,
      metadata=metadata || $3::jsonb WHERE id=$1 AND status IN ('PENDING','PAYMENT_AUTHORIZING','PAYMENT_SUBMITTED')`,
      [orderId,txHash,JSON.stringify({submittedAt:new Date().toISOString(),submittedByWallet:req.verifiedWalletAddress})]);
    await client.query('COMMIT');
    res.json({success:true,orderId,txHash,status:'PAYMENT_SUBMITTED',message:'Transaction hash saved. Retry verification for this order if needed; do not pay again.'});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} if(error.code==='23505') return res.status(409).json({success:false,message:'This transaction has already been attached to another PIN purchase.'}); next(error);}
  finally{client.release();}
});

router.post('/pins/fail', async(req,res,next)=>{
  const orderId=String(req.body?.orderId||'').trim();
  const txHash=String(req.body?.txHash||'').trim();
  if(!orderId||!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return res.status(400).json({success:false,message:'A valid order ID and transaction hash are required.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT id FROM members WHERE id=$1::uuid FOR UPDATE',[req.auth.sub]);
    const found=await client.query('SELECT * FROM pin_purchase_orders WHERE id=$1 AND member_id=$2::uuid FOR UPDATE',[orderId,req.auth.sub]);
    if(!found.rowCount) throw fail('PIN purchase order was not found.',404);
    const order=found.rows[0];
    if(order.status==='FAILED' && String(order.transaction_hash||'').toLowerCase()===txHash.toLowerCase()){await client.query('COMMIT');return res.json({success:true,status:'FAILED',orderId});}
    if(order.status!=='PAYMENT_SUBMITTED'||String(order.transaction_hash||'').toLowerCase()!==txHash.toLowerCase()) throw fail('This order does not match the submitted transaction.',409);
    const receipt=await blockchain.getSystemFeeTransferReceiptStatus(txHash);
    if(!receipt.found||receipt.status!==0) throw fail('The blockchain has not confirmed this transaction as failed. Keep this order and retry verification; do not pay again.',409);
    await client.query("UPDATE pin_purchase_orders SET status='FAILED',metadata=metadata || $2::jsonb WHERE id=$1 AND status='PAYMENT_SUBMITTED'",[orderId,JSON.stringify({failedAt:new Date().toISOString(),failureReceipt:receipt.transactionHash})]);
    await client.query('COMMIT');
    res.json({success:true,status:'FAILED',orderId,message:'The blockchain confirmed that this payment reverted. You may create a new PIN purchase order.'});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

router.post('/pins/confirm', async(req,res,next)=>{
  const orderId=String(req.body?.orderId||'').trim();
  const txHash=String(req.body?.txHash||'').trim();
  if(!orderId||!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return res.status(400).json({success:false,message:`A valid order ID and ${activeNetworkLabel()} transaction hash are required.`});
  let client;
  try{
    // Read the immutable checkout snapshot first, then verify the blockchain receipt
    // without holding PostgreSQL row locks during potentially slow RPC requests.
    const previewResult=await pool.query(`SELECT * FROM pin_purchase_orders WHERE id=$1 AND member_id=$2::uuid`,[orderId,req.auth.sub]);
    if(!previewResult.rowCount) throw fail('PIN purchase order was not found.',404);
    const preview=previewResult.rows[0];
    if(preview.status==='COMPLETED'||preview.status==='SUCCESS'){
      if(String(preview.transaction_hash||'').toLowerCase()!==txHash.toLowerCase()) throw fail('This purchase order has already been completed.',409);
      const balance=await pool.query("SELECT COUNT(*)::int AS available FROM pin_purchases WHERE member_id=$1::uuid AND status='AVAILABLE'",[req.auth.sub]);
      return res.json({success:true,alreadyCompleted:true,quantity:Number(preview.quantity),totalAmount:Number(preview.total_amount),availablePinCount:Number(balance.rows[0]?.available||0),orderId,message:'This PIN purchase has already been completed.'});
    }
    if(!['PENDING','PAYMENT_AUTHORIZING','PAYMENT_SUBMITTED'].includes(preview.status)) throw fail('This purchase order is not awaiting payment verification.',409);
    if(preview.transaction_hash && String(preview.transaction_hash).toLowerCase()!==txHash.toLowerCase()) throw fail('This order is locked to a different submitted transaction. Do not pay again.',409);
    if(preview.status==='PENDING' && !preview.transaction_hash && preview.expires_at && new Date(preview.expires_at).getTime()<Date.now()){
      await pool.query("UPDATE pin_purchase_orders SET status='EXPIRED' WHERE id=$1 AND member_id=$2::uuid AND status='PENDING' AND transaction_hash IS NULL",[orderId,req.auth.sub]);
      throw fail('This payment order expired before payment was submitted. Create a new order.',410);
    }
    const paymentNetwork=blockchain.config();
    const activeChainId = blockchain.config().chainId;
    if(Number(paymentNetwork.chainId)!==activeChainId) throw fail(`PIN payment verification is not configured for chain ${activeChainId}. No PINs were issued.`,503);
    if(!preview.token_address || !/^0x[0-9a-fA-F]{40}$/.test(String(preview.token_address)) ||
       !preview.recipient_wallet || !/^0x[0-9a-fA-F]{40}$/.test(String(preview.recipient_wallet)) ||
       !Number.isFinite(Number(preview.total_amount)) || Number(preview.total_amount)<=0 ||
       !Number.isSafeInteger(Number(preview.quantity)) || Number(preview.quantity)<1) {
      throw fail('This PIN order is missing valid payment details required for safe transaction recovery. Contact support; do not pay again.',409);
    }
    // The saved chain_id is historical metadata, not proof of the transaction's
    // network. Verify the actual receipt on the configured BNB Testnet provider.
    // This safely recovers a valid testnet transfer even if the old order's
    // chain_id was stored incorrectly; a transaction from another chain will not
    // exist on this provider and cannot pass the receipt/log checks.
    const memberPreview=await pool.query("SELECT verified_wallet_address FROM members WHERE id=$1::uuid AND status='active'",[req.auth.sub]);
    const sender=String(memberPreview.rows[0]?.verified_wallet_address||'');
    if(!sender||sender.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()) throw fail('Your connected wallet does not match your verified member wallet.',403);

    const verified=await blockchain.verifySystemFeeTransfer({
      txHash,senderAddress:sender,recipientAddress:preview.recipient_wallet,
      amount:Number(preview.total_amount),tokenAddress:preview.token_address,chainId:paymentNetwork.chainId
    });

    client=await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT id FROM members WHERE id=$1::uuid FOR UPDATE',[req.auth.sub]);
    const lockedResult=await client.query(`SELECT * FROM pin_purchase_orders WHERE id=$1 AND member_id=$2::uuid FOR UPDATE`,[orderId,req.auth.sub]);
    if(!lockedResult.rowCount) throw fail('PIN purchase order was not found.',404);
    const order=lockedResult.rows[0];
    if(order.status==='COMPLETED'||order.status==='SUCCESS'){
      if(String(order.transaction_hash||'').toLowerCase()!==txHash.toLowerCase()) throw fail('This purchase order has already been completed.',409);
      const balance=await client.query("SELECT COUNT(*)::int AS available FROM pin_purchases WHERE member_id=$1::uuid AND status='AVAILABLE'",[req.auth.sub]);
      await client.query('COMMIT');
      return res.json({success:true,alreadyCompleted:true,quantity:Number(order.quantity),totalAmount:Number(order.total_amount),availablePinCount:Number(balance.rows[0]?.available||0),orderId,message:'This PIN purchase has already been completed.'});
    }
    if(!['PENDING','PAYMENT_AUTHORIZING','PAYMENT_SUBMITTED'].includes(order.status)) throw fail('This purchase order is no longer awaiting payment verification.',409);
    if(String(order.token_address||'').toLowerCase()!==String(preview.token_address||'').toLowerCase() ||
       Number(order.chain_id)!==Number(preview.chain_id) || String(order.recipient_wallet||'').toLowerCase()!==String(preview.recipient_wallet||'').toLowerCase() ||
       Number(order.total_amount)!==Number(preview.total_amount) || Number(order.quantity)!==Number(preview.quantity))
      throw fail('PIN order details changed during blockchain verification. Retry the same transaction for reconciliation.',409);
    if(order.transaction_hash && String(order.transaction_hash).toLowerCase()!==txHash.toLowerCase()) throw fail('This order is locked to a different submitted transaction. Do not pay again.',409);
    const txUpdate=await client.query(`UPDATE pin_purchase_orders SET status='COMPLETED',transaction_hash=$2,metadata=metadata || $3::jsonb
      WHERE id=$1 AND status IN ('PENDING','PAYMENT_AUTHORIZING','PAYMENT_SUBMITTED')
        AND (transaction_hash IS NULL OR LOWER(transaction_hash)=LOWER($2)) RETURNING id`,
      [orderId,verified.transactionHash,JSON.stringify({verifiedAt:new Date().toISOString(),blockNumber:verified.blockNumber,senderWallet:verified.senderAddress,verifiedTokenAddress:preview.token_address,verifiedChainId:paymentNetwork.chainId,originalOrderChainId:preview.chain_id,chainMetadataReconciled:Number(preview.chain_id)!==Number(paymentNetwork.chainId)})]);
    if(!txUpdate.rowCount) throw fail('Purchase order changed while payment was being verified.',409);
    const created=[];
    const unitPrice=Number(order.total_amount)/Number(order.quantity);
    for(let i=0;i<Number(order.quantity);i++){
      const pinId=id('PGPIN'); const phId=id('PH');
      await client.query(`INSERT INTO pin_purchases(id,member_id,quantity,amount,status,purchase_order_id,metadata)
        VALUES($1,$2,1,$3,'AVAILABLE',$4,$5::jsonb)`,[pinId,req.auth.sub,unitPrice,orderId,JSON.stringify({purchaseOrderId:orderId,unitPrice,transactionHash:verified.transactionHash})]);
      await client.query(`INSERT INTO ph_requests(id,member_id,member_name,amount,status,metadata)
        SELECT $1,id,full_name,20,'Not Requested',$3::jsonb FROM members WHERE id=$2`,[phId,req.auth.sub,JSON.stringify({pinId,purchaseOrderId:orderId})]);
      await client.query(`INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id,metadata) VALUES($1,$2,'PURCHASED',$3,$4::jsonb)`,
        [pinId,req.auth.sub,orderId,JSON.stringify({transactionHash:verified.transactionHash})]);
      created.push({id:pinId,phId,status:'AVAILABLE'});
    }
    await client.query(`INSERT INTO transactions(id,member_id,type,amount,status,metadata)
      VALUES($1,$2,'PIN_PURCHASE',$3,'COMPLETED',$4::jsonb)
      ON CONFLICT(id) DO UPDATE SET status='COMPLETED',metadata=transactions.metadata || EXCLUDED.metadata`,
      [orderId,req.auth.sub,Number(order.total_amount),JSON.stringify({purchaseOrderId:orderId,quantity:Number(order.quantity),transactionHash:verified.transactionHash})]);
    const wallet=await client.query("SELECT COUNT(*)::int AS available FROM pin_purchases WHERE member_id=$1::uuid AND status='AVAILABLE'",[req.auth.sub]);
    await client.query('COMMIT');
    res.json({success:true,orderId,transactionHash:verified.transactionHash,quantity:Number(order.quantity),totalAmount:Number(order.total_amount),created,availablePinCount:Number(wallet.rows[0]?.available||0),message:`Payment verified. ${created.length} PIN(s) have been added to your PIN Wallet.`});
  }catch(error){if(client) try{await client.query('ROLLBACK')}catch(_){} if(error.code==='23505') return res.status(409).json({success:false,message:'This transaction has already been used for another purchase.'}); next(error);}
  finally{if(client)client.release();}
});

// Legacy practice endpoint is intentionally disabled so no PIN can be credited without on-chain verification.
router.post('/pins', async (_req,res)=>res.status(410).json({success:false,message:'Practice PIN orders are disabled. Use the secure PIN purchase checkout.'}));

router.post('/wallet', async (_req,res)=>res.status(410).json({success:false,message:'Direct wallet overwrite is disabled. Use cryptographic wallet linking or Support wallet recovery.'}));


// Request multiple PIN-backed PH records in one action. The daily quota is
// 10 PH requests per Asia/Kolkata calendar day; PIN purchases are unlimited.
router.post('/ph-requests/request-batch', async (req,res,next)=>{
  const phGate = await checkActionMaintenance('phRequests');
  if (phGate.blocked) return res.status(503).json({ success: false, code: 'MAINTENANCE_MODE', message: phGate.message });
  const quantity=Number(req.body?.quantity);
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>10) return res.status(400).json({success:false,message:'Choose a valid remaining PH request quantity.'});
  await expireUnrequestedPostCompletionUpgrades({ memberId: req.auth.sub });
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const platformSettings=await getPlatformSettings(client);
    const member=await client.query("SELECT id,status FROM members WHERE id=$1::uuid FOR UPDATE",[req.auth.sub]);
    if(!member.rowCount||member.rows[0].status!=='active') throw fail('Active member account required.',403);
    const telegramLinkCheck = await client.query(
      "SELECT 1 FROM telegram_account_links WHERE member_id=$1::uuid LIMIT 1",
      [req.auth.sub]
    );
    if (!telegramLinkCheck.rowCount) {
      throw Object.assign(
        new Error('Please connect the PeerOrbit Telegram Bot first to receive instant PH, GH, and streak notifications before submitting your PH request.'),
        { status: 403, code: 'TELEGRAM_REQUIRED' }
      );
    }
    await resetThirdBreakIfExhausted(client, req.auth.sub);
    const streakState=await client.query(`SELECT streak_active,overall_successful_streak_count,last_successful_cycle_date FROM ph_streak_member_state WHERE member_id=$1::uuid FOR UPDATE`,[req.auth.sub]);
    if(streakState.rowCount && streakState.rows[0].streak_active===false) throw fail('Your previous streak has ended. Start a new streak before requesting PH again.',409);
    const completedPhRow = await client.query(
      "SELECT COUNT(*)::int AS total FROM ph_requests WHERE member_id=$1::uuid AND payment_sent_at IS NOT NULL",
      [req.auth.sub]
    );
    const upgradeRevertCheck = await client.query(
      `SELECT 1 FROM ph_streak_daily_cycles
       WHERE member_id=$1::uuid
         AND (COALESCE(post_completion_upgrade_streak_before, 0) > 0 OR post_completion_upgrade_pending = TRUE OR status = 'COMPLETED')
       LIMIT 1`,
      [req.auth.sub]
    );
    // Strict zero-streak rule: remains zero-streak (12:00 AM IST cutoff, no grace)
    // until Streak Day 1 is actually completed (overall_successful_streak_count >= 1).
    const isZeroStreakUser =
      Number(streakState.rows[0]?.overall_successful_streak_count || 0) === 0 &&
      !upgradeRevertCheck.rowCount;
    if(isZeroStreakUser && isZeroStreakFreezeWindow(Date.now())) {
      throw Object.assign(new Error('Zero-streak PH requests are paused from 11:00 PM to 12:00 AM IST. Requests reopen at 12:00 AM IST.'), { status: 403, code: 'ZERO_STREAK_FREEZE_WINDOW' });
    }
    const pendingRestore=await client.query(`SELECT id FROM ph_streak_daily_cycles
      WHERE member_id=$1::uuid AND status='RESTORATION' AND restored_at IS NULL
        AND NOT EXISTS(
          SELECT 1 FROM ph_streak_daily_cycles c2
          WHERE c2.member_id=$1::uuid AND c2.status='COMPLETED' AND c2.cycle_date > ph_streak_daily_cycles.cycle_date
        )
      LIMIT 1 FOR UPDATE`,[req.auth.sub]);
    if(pendingRestore.rowCount) throw fail('Your streak is awaiting restoration. Complete the restoration process before requesting PH again.',409);
    const pendingUpgrade=await client.query(`SELECT id FROM ph_streak_daily_cycles
      WHERE member_id=$1::uuid AND post_completion_upgrade_pending=TRUE AND restored_at IS NULL
        AND post_completion_upgrade_grace_deadline_at>NOW() LIMIT 1 FOR UPDATE`,[req.auth.sub]);
    if(pendingUpgrade.rowCount) throw fail('Your additional PH is still pending. Complete its payment before requesting the next daily PH cycle.',409);
    const completedToday=await client.query(`SELECT id FROM ph_streak_daily_cycles
      WHERE member_id=$1::uuid
        AND status='COMPLETED'
        AND completed_at IS NOT NULL
        AND (completed_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date
      LIMIT 1`,[req.auth.sub]);
    if(completedToday.rowCount){
      throw fail("Today's streak is already completed. Your next PH cycle opens at 12:00 AM IST.",409);
    }

    const istCycle=await client.query(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date::text AS cycle_date,
      (date_trunc('day',NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS cycle_start`);
    const todayCycleDate=istCycle.rows[0].cycle_date;
    // Detect whether the member has an open missed Grace Period cycle from yesterday
    // (regular users who forgot to request PH yesterday can still request before 11:00 PM IST).
    const graceCycleQuery = !isZeroStreakUser
      ? await client.query(`SELECT id, status, commitment_total, requested_quantity, completed_quantity, successful_cycle_number,
            post_completion_upgrade_pending, post_completion_upgrade_streak_before,
            cycle_date::text AS cycle_date,
            (cycle_date::timestamp AT TIME ZONE 'Asia/Kolkata') AS cycle_start,
            ((cycle_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata') AS grace_deadline_at
          FROM ph_streak_daily_cycles
          WHERE member_id=$1::uuid
            AND status='PENDING'
            AND cycle_date < $2::date
            AND ((cycle_date + 2)::timestamp AT TIME ZONE 'Asia/Kolkata') > NOW()
          ORDER BY cycle_date ASC
          LIMIT 1 FOR UPDATE`, [req.auth.sub, todayCycleDate])
      : { rows: [] };
    const graceTargetCycle = graceCycleQuery.rows[0] || null;
    const isGracePeriodRequest = Boolean(graceTargetCycle);
    if (isGracePeriodRequest && isZeroStreakFreezeWindow(Date.now())) {
      throw Object.assign(
        new Error('Grace Period PH requests are frozen from 11:00 PM to 12:00 AM IST. Request before 11:00 PM IST to save your streak.'),
        { status: 403, code: 'GRACE_FREEZE_WINDOW' }
      );
    }
    const existingCycleResult = isGracePeriodRequest
      ? { rows: [graceTargetCycle] }
      : await client.query(`SELECT id,status,commitment_total,requested_quantity,completed_quantity,successful_cycle_number,
          post_completion_upgrade_pending,post_completion_upgrade_streak_before
        FROM ph_streak_daily_cycles WHERE member_id=$1::uuid AND cycle_date=$2::date FOR UPDATE`,[req.auth.sub,todayCycleDate]);
    const cycleDate = isGracePeriodRequest ? graceTargetCycle.cycle_date : todayCycleDate;
    const cycleStartValue = isGracePeriodRequest ? graceTargetCycle.cycle_start : istCycle.rows[0].cycle_start;
    const graceDeadlineIso = isGracePeriodRequest ? new Date(graceTargetCycle.grace_deadline_at).toISOString() : null;
    const existingCycle=existingCycleResult.rows[0]||null;
    if(existingCycle && !['PENDING','COMPLETED'].includes(existingCycle.status))
      throw fail('Today’s PH cycle is in restoration or is no longer eligible for new PH requests.',409);

    const groups=await client.query(`SELECT g.id,g.ph_quantity,g.group_number,COALESCE(cg.is_incremental,FALSE) AS is_incremental
      FROM ph_streak_commitment_groups g
      LEFT JOIN ph_streak_cycle_groups cg ON cg.group_id=g.id AND cg.cycle_id=$2::uuid
      WHERE g.member_id=$1::uuid AND g.status='ACTIVE'
      ORDER BY g.group_number FOR UPDATE OF g`,[req.auth.sub,existingCycle?.id||null]);
    if(existingCycle?.status==='COMPLETED' && !groups.rows.some(group=>group.is_incremental))
      throw fail('Today’s completed commitment has no additional PH commitment awaiting submission.',409);
    const commitmentTotal=groups.rows.reduce((sum,g)=>sum+Number(g.ph_quantity),0);
    if(!commitmentTotal) throw fail('Commit your daily PH count before submitting PH requests.',409);
    const allocatedByGroup=existingCycle
      ? await client.query(`SELECT group_id,COUNT(*)::int AS allocated
          FROM ph_streak_cycle_group_requests WHERE cycle_id=$1::uuid
          GROUP BY group_id`,[existingCycle.id])
      : {rows:[]};
    const allocatedMap=new Map(allocatedByGroup.rows.map(row=>[row.group_id,Number(row.allocated||0)]));
    const allocations=[];
    for(const group of groups.rows){
      const missing=Math.max(0,Number(group.ph_quantity)-Number(allocatedMap.get(group.id)||0));
      for(let i=0;i<missing;i++) allocations.push(group.id);
    }
    const remainingQuantity=allocations.length;
    if(!remainingQuantity){
      if(isGracePeriodRequest) throw fail('Your Grace Period PH is already requested. Complete its payment before 12:00 AM IST to save your streak.',409);
      throw fail('All PH requests for today’s current commitment have already been submitted.',409);
    }
    if(quantity!==remainingQuantity)
      throw fail(`You have ${remainingQuantity} remaining PH request(s) to submit for ${isGracePeriodRequest ? 'your Grace Period cycle' : 'today’s commitment'}.`,409);

    const used=await client.query(`SELECT COUNT(*)::int AS total FROM ph_requests
      WHERE member_id=$1::uuid AND metadata->>'memberSubmitted'='true'
        AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date`,[req.auth.sub]);

    const available=await client.query(`SELECT pp.id AS pin_id,pr.id AS ph_id
      FROM pin_purchases pp
      JOIN ph_requests pr ON pr.metadata->>'pinId'=pp.id
      WHERE pp.member_id=$1::uuid AND pp.status='AVAILABLE'
        AND pr.member_id=$1::uuid AND pr.status='Not Requested'
      ORDER BY pp.created_at ASC,pp.id ASC
      FOR UPDATE OF pp,pr LIMIT $2::int`,[req.auth.sub,quantity]);
    if(available.rowCount<quantity) throw fail(`Only ${available.rowCount} unused PIN(s) are available. ${quantity} PIN(s) are required for the remaining PH requests.`,409);

    const cycleId=existingCycle?.id||crypto.randomUUID();
    if(existingCycle){
      await client.query(`UPDATE ph_streak_daily_cycles
        SET commitment_total=$2::smallint,requested_quantity=$3::smallint
        WHERE id=$1::uuid AND status IN ('PENDING','COMPLETED')`,
        [cycleId,commitmentTotal,Array.from(allocatedMap.values()).reduce((sum,count)=>sum+Number(count||0),0)+quantity]);
    }else{
      await client.query(`INSERT INTO ph_streak_daily_cycles(id,member_id,cycle_date,commitment_total,requested_quantity)
        VALUES($1::uuid,$2::uuid,$3::date,$4::smallint,$5::smallint)`,
        [cycleId,req.auth.sub,cycleDate,commitmentTotal,quantity]);
    }
    for(const group of groups.rows){
      if(Number(group.ph_quantity)>Number(allocatedMap.get(group.id)||0)){
        await client.query(`INSERT INTO ph_streak_cycle_groups(cycle_id,group_id,is_incremental)
          VALUES($1::uuid,$2::uuid,$3::boolean) ON CONFLICT(cycle_id,group_id) DO NOTHING`,
          [cycleId,group.id,existingCycle?.status==='COMPLETED']);
      }
    }

    const requests=[];
    const effectiveDeadlineIso = isZeroStreakUser
      ? new Date(getNextIstMidnightMs(Date.now())).toISOString()
      : graceDeadlineIso;
    const hasCustomDeadline = Boolean(effectiveDeadlineIso);
    for(let requestIndex=0;requestIndex<available.rows.length;requestIndex++){
      const item=available.rows[requestIndex];
      const groupId=allocations[requestIndex];
      const pin=await client.query(`UPDATE pin_purchases SET status='REQUESTED'
        WHERE id=$1 AND member_id=$2::uuid AND status='AVAILABLE' RETURNING id`,
        [item.pin_id,req.auth.sub]);
      if(!pin.rowCount) throw fail('A selected PIN is no longer available. Refresh and try again.',409);
      await client.query(`INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id)
        VALUES($1,$2::uuid,'PH_ALLOCATED',$3)`,[item.pin_id,req.auth.sub,item.ph_id]);
      const request=await client.query(`UPDATE ph_requests
        SET status='Approved',approved_at=NOW(),unmatched_balance=amount,created_at=NOW(),
            ph_payment_deadline_at=CASE WHEN $6::boolean THEN $7::timestamptz ELSE ph_payment_deadline_at END,
            metadata=metadata || jsonb_build_object('memberSubmitted',true,'practiceMode',false,
              'blockchainMode',true,'submittedAt',NOW(),'autoConfirmed',true,'queueReleasedAt',NOW(),
              'streakCycleId',$3::text,'streakCycleStart',$4::text,'streakGroupId',$5::text,
              'zeroStreakNoGrace',$8::boolean,'gracePeriodRequest',$9::boolean,
              'graceCycleDate',$10::text,'graceDeadlineAt',$11::text)
        WHERE id=$1 AND member_id=$2::uuid AND status='Not Requested'
        RETURNING id,status,amount,created_at,metadata`, [
          item.ph_id,req.auth.sub,cycleId,new Date(cycleStartValue).toISOString(),groupId,
          hasCustomDeadline,effectiveDeadlineIso,isZeroStreakUser,isGracePeriodRequest,
          isGracePeriodRequest ? cycleDate : null, isGracePeriodRequest ? graceDeadlineIso : null
        ]);
      if(!request.rowCount) throw fail('A selected PH record is no longer available. Refresh and try again.',409);
      await client.query(`INSERT INTO ph_streak_cycle_requests(cycle_id,ph_id)
        VALUES($1::uuid,$2) ON CONFLICT(cycle_id,ph_id) DO NOTHING`,[cycleId,item.ph_id]);
      await client.query(`INSERT INTO ph_streak_cycle_group_requests(cycle_id,group_id,ph_id)
        VALUES($1::uuid,$2::uuid,$3)`,[cycleId,groupId,item.ph_id]);
      await client.query(`UPDATE ph_streak_upgrade_intents SET status='REQUESTED',requested_at=COALESCE(requested_at,NOW())
        WHERE member_id=$1::uuid AND cycle_id=$2::uuid AND group_id=$3::uuid AND status='PENDING'`,
        [req.auth.sub,cycleId,groupId]);
      await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,group_id,event_key,event_type,
          streak_number,ph_quantity,ph_value,status,details)
        VALUES($1::uuid,$2::uuid,$3::uuid,$4,'PH_REQUESTED',0,1,$5,'REQUESTED',$6::jsonb)
        ON CONFLICT(event_key) DO NOTHING`,
        [req.auth.sub,cycleId,groupId,`ph-requested:${item.ph_id}`,Number(request.rows[0].amount||20),
          JSON.stringify({phRequestId:item.ph_id,pinId:item.pin_id,groupNumber:Number(groups.rows.find(g=>g.id===groupId)?.group_number||0)})]);
      requests.push(request.rows[0]);
    }
    // Streak-revert system removed: post-request/post-completion upgrades are
    // blocked upfront, so requesting today's PH never reverts a counted streak.
    const streakReinstatementPending = false;
    const remainingPins = await client.query(`SELECT COUNT(*)::int AS available FROM pin_purchases WHERE member_id=$1::uuid AND status='AVAILABLE'`, [req.auth.sub]);
    await client.query('COMMIT');
    await require('../services/telegram/notificationService').flushQueueSafely({ limit: 12 });
    res.status(201).json({success:true,cycleId,requests,requested:requests.length,streakReinstatementPending,
      availablePinCount:Number(remainingPins.rows[0]?.available||0),
      phRequestsToday:Number(used.rows[0].total||0)+requests.length,
      remainingPhToRequest:0,
      message:`${requests.length} remaining PH request(s) submitted and released to Link Swap assignment.`});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

// Backward-compatible one-PIN request endpoint; it uses the same daily quota.
router.post('/ph-requests/:id/request', async (_req,res)=>res.status(410).json({success:false,message:'Single PH requests are retired. Submit your complete daily PH commitment using the batch request.'}));

// Legacy simulator endpoint is intentionally disabled. PH completion now requires
// a real BNB Testnet receipt verified by the blockchain service below.
router.post('/ph-requests/:id/payment-sent', async (_req,res)=>{
  return res.status(410).json({success:false,code:'BLOCKCHAIN_PAYMENT_REQUIRED',message:'Simulated PH completion is disabled. Use the on-chain Send 20 USDT flow.'});
});

// Recover a submitted batch after a browser refresh or lost client-side session state.
router.get('/ph-requests/batch/pending', async(req,res,next)=>{
  try{
    const result=await pool.query(`SELECT id AS batch_id,request_ids,transaction_hash,status,expires_at,created_at
      FROM ph_payment_batch_intents WHERE member_id=$1::uuid AND status='SUBMITTED'
      ORDER BY created_at DESC LIMIT 1`,[req.auth.sub]);
    const row=result.rows[0];
    res.json({success:true,pendingBatch:row?{batchId:row.batch_id,phRequestIds:row.request_ids,txHash:row.transaction_hash,status:row.status,expiresAt:row.expires_at}:null});
  }catch(error){next(error);}
});

// Prepare one atomic batch for 1-10 PH requests that are already fully matched.
// The backend re-reads every PH and GH assignment; the frontend cannot supply recipient addresses.
router.post('/ph-requests/batch/prepare-payment', async (req,res,next)=>{
  const requestedIds = Array.isArray(req.body?.phRequestIds) ? req.body.phRequestIds.map((id)=>String(id||'').trim()) : [];
  if (requestedIds.length < 1 || requestedIds.length > 10 || requestedIds.some((id)=>!id) || new Set(requestedIds).size !== requestedIds.length) {
    return res.status(400).json({success:false,message:'Select between 1 and 10 unique PH requests for one batch.'});
  }
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    const member=await client.query(`SELECT verified_wallet_address,peergold_account_address FROM members
      WHERE id=$1::uuid AND status='active' FOR UPDATE`,[req.auth.sub]);
    const ownerAddress=String(member.rows[0]?.verified_wallet_address||'').trim();
    const accountAddress=String(member.rows[0]?.peergold_account_address||'').trim();
    if(!ownerAddress || ownerAddress.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()) throw fail('Your connected wallet does not match your verified member wallet.',403);
    if(!accountAddress) throw fail('Your individual PEERORBIT smart account has not been created yet.',409);
    const currentConfig=blockchain.config();

    const activeIntentResult=await client.query(`SELECT * FROM ph_payment_batch_intents
      WHERE member_id=$1::uuid AND status IN ('PREPARED','SUBMITTED') ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,[req.auth.sub]);
    if(activeIntentResult.rowCount){
      const activeIntent=activeIntentResult.rows[0];
      if(activeIntent.status==='SUBMITTED') throw fail('A previous Send All PH transaction is awaiting blockchain reconciliation. Verify that same transaction before preparing another batch.',409);
      const savedInstructions=Array.isArray(activeIntent.instructions)?activeIntent.instructions:[];
      const snapshotMatches=Boolean(savedInstructions[0]?.tokenAddress && savedInstructions[0]?.factoryAddress &&
        String(savedInstructions[0].tokenAddress).toLowerCase()===currentConfig.tokenAddress.toLowerCase() &&
        String(savedInstructions[0].factoryAddress).toLowerCase()===currentConfig.factoryAddress.toLowerCase() &&
        Number(savedInstructions[0].chainId)===currentConfig.chainId);
      if(new Date(activeIntent.expires_at).getTime()>Date.now() && snapshotMatches){
        if(JSON.stringify(activeIntent.request_ids)!==JSON.stringify(requestedIds) || activeIntent.owner_address.toLowerCase()!==ownerAddress.toLowerCase() || activeIntent.account_address.toLowerCase()!==accountAddress.toLowerCase())
          throw fail('Another Send All PH authorization is still active. Complete or wait for that authorization to expire before preparing a different batch.',409);
        await client.query('COMMIT');
        return res.json({success:true,batchId:activeIntent.id,chainId:currentConfig.chainId,accountAddress,ownerAddress,
          factoryAddress:currentConfig.factoryAddress,tokenAddress:currentConfig.tokenAddress,
          phCount:savedInstructions.length,recipientCount:savedInstructions.length*2,totalAmount:savedInstructions.length*20,instructions:savedInstructions,
          expiresAt:activeIntent.expires_at,reused:true});
      }
      // A prepared authorization from a previous Factory/token deployment cannot be reused.
      await client.query(`UPDATE ph_payment_batch_intents SET status='EXPIRED' WHERE id=$1 AND status='PREPARED'`,[activeIntent.id]);
      await client.query(`UPDATE ph_requests SET payment_batch_intent_id=NULL WHERE payment_batch_intent_id=$1`,[activeIntent.id]);
    }

    const found=await client.query(`SELECT id,member_id,amount,status,metadata,ph_payment_deadline_at,payment_sent_at,payment_tx_hash,payment_batch_intent_id
      FROM ph_requests WHERE id=ANY($1::varchar(80)[]) AND member_id=$2::uuid ORDER BY id FOR UPDATE`,[requestedIds,req.auth.sub]);
    if(found.rowCount!==requestedIds.length) throw fail('One or more selected PH requests were not found for your account.',404);
    const byId=new Map(found.rows.map((row)=>[row.id,row]));
    const instructions=[];
    for(const phId of requestedIds){
      const ph=byId.get(phId);
      if(ph.payment_batch_intent_id) throw fail(`PH ${ph.id} is reserved by another active batch authorization. Retry in a few minutes.`,409);
      if(ph.status==='EXPIRED'||ph.metadata?.lapsedByStreakReset) throw fail(`PH ${ph.id} has expired and cannot be included in Send All PH.`,409);
      if(ph.payment_sent_at) throw fail(`PH ${ph.id} has already been paid. Refresh your PH Activity.`,409);
      if(ph.payment_tx_hash) throw fail(`PH ${ph.id} already has a submitted transaction awaiting reconciliation. Verify it before sending another batch.`,409);
      if(Math.abs(Number(ph.amount)-20)>0.000001) throw fail(`PH ${ph.id} is not a 20 USDT request.`,409);
      if(!ph.ph_payment_deadline_at || new Date(ph.ph_payment_deadline_at).getTime()<=Date.now()) throw fail(`PH ${ph.id} has no active payment window.`,409);
      await assertPhPinAllocated(client,{phId:ph.id,memberId:req.auth.sub,pinId:ph.metadata?.pinId,lock:true});
      const assigned=await getPhPaymentRecipients(client,ph.id);
      const deadline=Math.min(Math.floor(new Date(ph.ph_payment_deadline_at).getTime()/1000),Math.floor(Date.now()/1000)+300);
      instructions.push({phRequestId:ph.id,recipientA:assigned.recipientA,recipientB:assigned.recipientB,deadline});
    }
    const signed=await blockchain.signPHBatchAuthorizations({accountAddress,ownerAddress,instructions});
    const batchId=`PHB-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;
    const expiresAt=new Date(Math.min(...signed.map((item)=>item.deadline))*1000).toISOString();
    await client.query(`INSERT INTO ph_payment_batch_intents(id,member_id,owner_address,account_address,request_ids,instructions,status,expires_at)
      VALUES($1,$2::uuid,$3,$4,$5::jsonb,$6::jsonb,'PREPARED',$7::timestamptz)`,
      [batchId,req.auth.sub,ownerAddress,accountAddress,JSON.stringify(requestedIds),JSON.stringify(signed),expiresAt]);
    const reserved=await client.query(`UPDATE ph_requests SET payment_batch_intent_id=$2
      WHERE id=ANY($1::varchar(80)[]) AND member_id=$3::uuid AND payment_sent_at IS NULL AND payment_tx_hash IS NULL AND payment_batch_intent_id IS NULL`,
      [requestedIds,batchId,req.auth.sub]);
    if(reserved.rowCount!==requestedIds.length) throw fail('One or more PH requests changed while the batch authorization was being prepared. Refresh and try again.',409);
    await client.query('COMMIT');
    res.json({success:true,batchId,chainId:currentConfig.chainId,accountAddress,ownerAddress,
      factoryAddress:currentConfig.factoryAddress,tokenAddress:currentConfig.tokenAddress,
      phCount:signed.length,recipientCount:signed.length*2,totalAmount:signed.length*20,instructions:signed,expiresAt});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

// Record one submitted transaction against every PH included in the atomic batch.
router.post('/ph-requests/batch/submit-tx', async(req,res,next)=>{
  const txHash=String(req.body?.txHash||'').trim();
  const batchId=String(req.body?.batchId||'').trim();
  const phRequestIds=Array.isArray(req.body?.phRequestIds)?req.body.phRequestIds.map((id)=>String(id||'').trim()):[];
  if(!/^0x[0-9a-fA-F]{64}$/.test(txHash)||!/^PHB-[A-F0-9]{24}$/.test(batchId)||phRequestIds.length<1||phRequestIds.length>10||phRequestIds.some((id)=>!id)||new Set(phRequestIds).size!==phRequestIds.length)
    return res.status(400).json({success:false,message:'A valid batch ID, transaction hash and 1–10 unique PH request IDs are required.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const intentResult=await client.query(`SELECT * FROM ph_payment_batch_intents WHERE id=$1 AND member_id=$2::uuid FOR UPDATE`,[batchId,req.auth.sub]);
    const intent=intentResult.rows[0];
    if(!intent||JSON.stringify(intent.request_ids)!==JSON.stringify(phRequestIds)) throw fail('The batch authorization does not match these PH requests.',409);
    if(['SUBMITTED','CONFIRMED'].includes(intent.status)&&String(intent.transaction_hash||'').toLowerCase()===txHash.toLowerCase()){
      await client.query('COMMIT');return res.json({success:true,alreadySubmitted:true,batchId,txHash,phRequestIds});
    }
    if(intent.status!=='PREPARED') throw fail('This batch authorization is no longer available. Refresh PH Activity and prepare a new batch.',409);
    const member=await client.query(`SELECT verified_wallet_address FROM members WHERE id=$1::uuid AND status='active' FOR UPDATE`,[req.auth.sub]);
    const owner=String(member.rows[0]?.verified_wallet_address||'');
    if(!owner||owner.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()) throw fail('Verified wallet is missing or does not match this member.',403);
    if(intent.owner_address.toLowerCase()!==owner.toLowerCase()) throw fail('The batch authorization belongs to a different verified wallet.',409);
    const rows=await client.query(`SELECT id,payment_sent_at,payment_tx_hash,payment_batch_intent_id FROM ph_requests
      WHERE id=ANY($1::varchar(80)[]) AND member_id=$2::uuid ORDER BY id FOR UPDATE`,[phRequestIds,req.auth.sub]);
    if(rows.rowCount!==phRequestIds.length) throw fail('One or more PH requests were not found for your account.',404);
    if(rows.rows.every((row)=>row.payment_sent_at&&String(row.payment_tx_hash||'').toLowerCase()===txHash.toLowerCase())){
      await claimPhTransaction(client,{txHash,memberId:req.auth.sub,phRequestIds,paymentKind:'BATCH'});
      await client.query('COMMIT');
      return res.json({success:true,alreadySubmitted:true,txHash,phRequestIds});
    }
    if(rows.rows.some((row)=>row.payment_sent_at)) throw fail('Some PH requests in this batch have already been completed. Refresh before sending.',409);
    if(rows.rows.some((row)=>row.payment_batch_intent_id!==batchId)) throw fail('One or more PH requests are no longer reserved by this batch authorization.',409);
    if(rows.rows.some((row)=>row.payment_tx_hash&&String(row.payment_tx_hash).toLowerCase()!==txHash.toLowerCase())) throw fail('A selected PH already has a different transaction awaiting reconciliation. Do not send again.',409);
    const provider=blockchain.getProvider();
    const transaction=await provider.getTransaction(txHash);
    if(!transaction) throw fail(`The batch transaction is not visible on ${activeNetworkLabel()} yet. Retry with the same transaction hash.`,409);
    if(String(transaction.from||'').toLowerCase()!==owner.toLowerCase()||String(transaction.to||'').toLowerCase()!==String(intent.account_address||'').toLowerCase()) throw fail('Batch transaction sender or destination does not match the prepared PEERORBIT account.',400);
    await claimPhTransaction(client,{txHash,memberId:req.auth.sub,phRequestIds,paymentKind:'BATCH'});
    const updated=await client.query(`UPDATE ph_requests SET payment_tx_hash=$2,
      metadata=metadata || jsonb_build_object('batchPayment',true,'batchPaymentTxHash',$2::text,'batchPaymentRequestIds',$3::jsonb,'batchPaymentSubmittedAt',NOW())
      WHERE id=ANY($1::varchar(80)[]) AND member_id=$4::uuid AND payment_sent_at IS NULL`,
      [phRequestIds,txHash,JSON.stringify(phRequestIds),req.auth.sub]);
    if(updated.rowCount!==phRequestIds.length) throw fail('Could not reserve every PH request for the submitted batch. Retry verification with the same transaction hash.',409);
    await client.query(`UPDATE ph_payment_batch_intents SET status='SUBMITTED',transaction_hash=$2 WHERE id=$1 AND status='PREPARED'`,[batchId,txHash]);
    await client.query('COMMIT');
    res.json({success:true,recorded:true,txHash,phRequestIds,message:'Batch transaction recorded for all selected PH requests. Waiting for blockchain confirmation.'});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

// Release a batch reservation only after BNB Testnet proves that exact transaction reverted.
router.post('/ph-requests/batch/fail-tx', async(req,res,next)=>{
  const txHash=String(req.body?.txHash||'').trim();
  const batchId=String(req.body?.batchId||'').trim();
  const phRequestIds=Array.isArray(req.body?.phRequestIds)?req.body.phRequestIds.map((id)=>String(id||'').trim()):[];
  if(!/^0x[0-9a-fA-F]{64}$/.test(txHash)||!/^PHB-[A-F0-9]{24}$/.test(batchId)||phRequestIds.length<1||phRequestIds.length>10||phRequestIds.some((id)=>!id)||new Set(phRequestIds).size!==phRequestIds.length)
    return res.status(400).json({success:false,message:'A valid batch ID, transaction hash and 1–10 unique PH request IDs are required.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const member=await client.query(`SELECT verified_wallet_address FROM members WHERE id=$1::uuid AND status='active' FOR UPDATE`,[req.auth.sub]);
    const owner=String(member.rows[0]?.verified_wallet_address||'');
    const intentResult=await client.query(`SELECT * FROM ph_payment_batch_intents WHERE id=$1 AND member_id=$2::uuid FOR UPDATE`,[batchId,req.auth.sub]);
    const intent=intentResult.rows[0];
    if(!owner||owner.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()||!intent) throw fail('Verified wallet or batch authorization is missing.',403);
    if(intent.owner_address.toLowerCase()!==owner.toLowerCase() || intent.status!=='SUBMITTED' || String(intent.transaction_hash||'').toLowerCase()!==txHash.toLowerCase() || JSON.stringify(intent.request_ids)!==JSON.stringify(phRequestIds))
      throw fail('Only the exact transaction already recorded against this submitted batch can release its PH reservations.',409);
    const transaction=await blockchain.getProvider().getTransaction(txHash);
    if(!transaction || String(transaction.from||'').toLowerCase()!==owner.toLowerCase() || String(transaction.to||'').toLowerCase()!==String(intent.account_address||'').toLowerCase())
      throw fail('The submitted transaction sender or destination does not match this batch authorization.',409);
    const receipt=await blockchain.getSystemFeeTransferReceiptStatus(txHash);
    if(!receipt.found||receipt.status!==0) throw fail('The blockchain has not confirmed this exact batch transaction as reverted. Keep the batch reserved and retry verification; do not pay again.',409);
    const rows=await client.query(`SELECT id,payment_batch_intent_id,payment_tx_hash FROM ph_requests WHERE id=ANY($1::varchar(80)[]) AND member_id=$2::uuid FOR UPDATE`,[phRequestIds,req.auth.sub]);
    if(rows.rowCount!==phRequestIds.length || rows.rows.some(row=>row.payment_batch_intent_id!==batchId || String(row.payment_tx_hash||'').toLowerCase()!==txHash.toLowerCase()))
      throw fail('The PH reservations no longer match this submitted transaction. Manual reconciliation is required.',409);
    await client.query(`UPDATE ph_requests SET payment_tx_hash=NULL,payment_batch_intent_id=NULL
      WHERE id=ANY($1::varchar(80)[]) AND member_id=$2::uuid AND payment_batch_intent_id=$3 AND LOWER(payment_tx_hash)=LOWER($4)`,[phRequestIds,req.auth.sub,batchId,txHash]);
    await client.query(`DELETE FROM ph_payment_tx_claims WHERE transaction_hash=$1 AND member_id=$2::uuid AND status='SUBMITTED'`,[txHash.toLowerCase(),req.auth.sub]);
    await client.query(`UPDATE ph_payment_batch_intents SET status='FAILED' WHERE id=$1 AND member_id=$2::uuid AND status='SUBMITTED'`,[batchId,req.auth.sub]);
    await client.query('COMMIT');
    res.json({success:true,released:true,batchId,txHash,message:'The exact batch transaction was confirmed reverted. Its PH reservations have been released; you may retry Send All PH.'});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

// Verify the entire batch receipt once, then reconcile all PH/PIN/streak ledgers atomically.
router.post('/ph-requests/batch/confirm-payment', async(req,res,next)=>{
  const txHash=String(req.body?.txHash||'').trim();
  const batchId=String(req.body?.batchId||'').trim();
  const phRequestIds=Array.isArray(req.body?.phRequestIds)?req.body.phRequestIds.map((id)=>String(id||'').trim()):[];
  if(!/^0x[0-9a-fA-F]{64}$/.test(txHash)||!/^PHB-[A-F0-9]{24}$/.test(batchId)||phRequestIds.length<1||phRequestIds.length>10||phRequestIds.some((id)=>!id)||new Set(phRequestIds).size!==phRequestIds.length)
    return res.status(400).json({success:false,message:'A valid batch ID, transaction hash and 1–10 unique PH request IDs are required.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const intentResult=await client.query(`SELECT * FROM ph_payment_batch_intents WHERE id=$1 AND member_id=$2::uuid FOR UPDATE`,[batchId,req.auth.sub]);
    const intent=intentResult.rows[0];
    if(!intent||JSON.stringify(intent.request_ids)!==JSON.stringify(phRequestIds)||
       (intent.transaction_hash && String(intent.transaction_hash).toLowerCase()!==txHash.toLowerCase())||
       !['PREPARED','SUBMITTED','CONFIRMED'].includes(intent.status)) throw fail('The transaction does not match a valid PEERORBIT batch authorization.',409);
    const rowsResult=await client.query(`SELECT id,member_id,member_name,amount,status,metadata,ph_payment_deadline_at,payment_sent_at,payment_tx_hash,payment_batch_intent_id
      FROM ph_requests WHERE id=ANY($1::varchar(80)[]) AND member_id=$2::uuid ORDER BY id FOR UPDATE`,[phRequestIds,req.auth.sub]);
    if(rowsResult.rowCount!==phRequestIds.length) throw fail('One or more PH requests were not found for your account.',404);
    const byId=new Map(rowsResult.rows.map((row)=>[row.id,row]));
    const phRows=phRequestIds.map((id)=>byId.get(id));
    if(phRows.every((ph)=>ph.payment_sent_at&&String(ph.payment_tx_hash||'').toLowerCase()===txHash.toLowerCase())){
      await claimPhTransaction(client,{txHash,memberId:req.auth.sub,phRequestIds,paymentKind:'BATCH'});
      await client.query('COMMIT');
      return res.json({success:true,alreadyConfirmed:true,txHash,phRequestIds,amount:phRows.length*20,requestCount:phRows.length,message:'This PH batch was already verified.'});
    }
    if(phRows.some((ph)=>ph.payment_sent_at)) throw fail('Some PH requests in this batch were already completed with another transaction.',409);
    if(phRows.some((ph)=>ph.payment_batch_intent_id!==batchId)) throw fail('One or more PH requests are no longer reserved by this batch authorization.',409);
    if(phRows.some((ph)=>ph.payment_tx_hash&&String(ph.payment_tx_hash).toLowerCase()!==txHash.toLowerCase())) throw fail('A selected PH has a different submitted transaction awaiting reconciliation. Do not send again.',409);

    const member=await client.query(`SELECT verified_wallet_address FROM members
      WHERE id=$1::uuid AND status='active'`,[req.auth.sub]);
    const ownerAddress=String(member.rows[0]?.verified_wallet_address||'');
    const accountAddress=String(intent.account_address||'');
    if(!ownerAddress||ownerAddress.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()||!accountAddress) throw fail('Verified wallet or prepared smart account is missing.',403);
    if(intent.owner_address.toLowerCase()!==ownerAddress.toLowerCase()) throw fail('The batch authorization belongs to a different verified wallet.',409);

    const savedInstructions=Array.isArray(intent.instructions)?intent.instructions:[];
    if(savedInstructions.length!==phRows.length) throw fail('The stored batch authorization is incomplete. Do not retry payment; contact support for reconciliation.',409);
    const instructions=[];
    const allocatedPins=new Map();
    for(let index=0;index<phRows.length;index++){
      const ph=phRows[index];
      const saved=savedInstructions[index];
      if(ph.id!==phRequestIds[index]||saved.phRequestId!==ph.id) throw fail('Stored batch authorization order does not match the selected PH requests.',409);
      if(ph.status==='EXPIRED'||ph.metadata?.lapsedByStreakReset) throw fail(`PH ${ph.id} expired before its payment was submitted.`,409);
      if(Math.abs(Number(ph.amount)-20)>0.000001) throw fail(`PH ${ph.id} is not a 20 USDT request.`,409);
      const pin=await assertPhPinAllocated(client,{phId:ph.id,memberId:req.auth.sub,pinId:ph.metadata?.pinId,lock:true});
      allocatedPins.set(ph.id,pin);
      const assigned=await getPhPaymentRecipients(client,ph.id);
      if(assigned.recipientA.toLowerCase()!==String(saved.recipientA).toLowerCase()||assigned.recipientB.toLowerCase()!==String(saved.recipientB).toLowerCase()) throw fail(`GH assignment for PH ${ph.id} changed after authorization. Manual transaction reconciliation is required.`,409);
      instructions.push({phRequestId:ph.id,phRequestBytes32:saved.phRequestBytes32,recipientA:saved.recipientA,recipientB:saved.recipientB});
    }
    const verified=await blockchain.verifyBatchPHTransaction({txHash,accountAddress,ownerAddress,instructions,
      tokenAddress:savedInstructions[0]?.tokenAddress || undefined});
    await claimPhTransaction(client,{txHash,memberId:req.auth.sub,phRequestIds,paymentKind:'BATCH'});

    const batchChainId = blockchain.config().chainId;
    for(const ph of phRows){
      const sent=await client.query(`UPDATE ph_requests SET payment_sent_at=NOW(),status='Completed',payment_tx_hash=$2,
        metadata=metadata || jsonb_build_object('blockchainMode',true,'practiceMode',false,'paymentSubmittedByMember',true,
          'verifiedChainId',$6::int,'verifiedBlockNumber',$3::bigint,'batchPayment',true,'batchPaymentTxHash',$2::text,'batchPaymentRequestIds',$4::jsonb,'batchPaymentIntentId',$5::text)
        WHERE id=$1::varchar(80) AND payment_sent_at IS NULL AND payment_batch_intent_id=$5 RETURNING payment_sent_at,amount`,
        [ph.id,verified.transactionHash,verified.blockNumber,JSON.stringify(phRequestIds),batchId,batchChainId]);
      if(!sent.rowCount) throw fail(`PH ${ph.id} changed during batch verification. Refresh and reconcile the same transaction.`,409);
      await client.query(`UPDATE help_links SET status='CONFIRMED',updated_at=NOW() WHERE ph_id=$1::varchar(80) AND status IN ('PENDING','SLIP_UPLOADED')`,[ph.id]);
      const verifiedInstruction=instructions.find((item)=>item.phRequestId===ph.id);
      await autoCompleteConfirmedGhRequests(client,{
        phId:ph.id,
        txHash:verified.transactionHash,
        verifiedRecipients:verifiedInstruction?[verifiedInstruction.recipientA,verifiedInstruction.recipientB]:[],
        blockNumber:verified.blockNumber
      });
      await client.query(`INSERT INTO link_swap_logs(actor_email,action,link_id,details)
        SELECT $1::varchar(254),'ONCHAIN_PH_BATCH_PAYMENT_VERIFIED',l.id,
          jsonb_build_object('phId',$2::varchar(80),'txHash',$3::text,'chainId',$5::int,'amount',20,'batchCount',$4::int)
        FROM help_links l WHERE l.ph_id=$2::varchar(80) AND l.status='CONFIRMED'`,
        [req.auth.email||'member',ph.id,verified.transactionHash,phRows.length,batchChainId]);
      await require('../services/commissionEngine').recordCompletedPhIncome(client,{phId:ph.id,memberId:ph.member_id,phAmount:sent.rows[0].amount,memberName:ph.member_name||''});
      const consumedPin=await client.query(`UPDATE pin_purchases SET status='CONSUMED'
        WHERE id=$1::varchar(80) AND member_id=$2::uuid AND status='REQUESTED' RETURNING id`,[allocatedPins.get(ph.id).id,req.auth.sub]);
      if(!consumedPin.rowCount) throw fail(`The reserved PIN for PH ${ph.id} changed during batch completion. Manual reconciliation is required.`,409);
      await client.query(`INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id)
        SELECT $1::varchar(80),$2::uuid,'USED',$3::varchar(80)
        WHERE NOT EXISTS(SELECT 1 FROM pin_wallet_ledger WHERE pin_id=$1::varchar(80) AND event_type='USED' AND reference_id=$3::varchar(80))`,
        [allocatedPins.get(ph.id).id,req.auth.sub,ph.id]);
      await require('../services/phStreakEngine').recordVerifiedPH(client,{ph,memberId:req.auth.sub,transactionHash:verified.transactionHash,verifiedAt:verified.blockTimestamp});
    }
    await client.query(`UPDATE ph_payment_tx_claims SET status='CONFIRMED',block_number=$2::bigint,confirmed_at=NOW()
      WHERE transaction_hash=$1 AND member_id=$3::uuid`,[txHash.toLowerCase(),verified.blockNumber,req.auth.sub]);
    await client.query(`UPDATE ph_payment_batch_intents SET status='CONFIRMED',transaction_hash=$4,confirmed_at=NOW(),block_number=$2::bigint
      WHERE id=$1 AND member_id=$3::uuid`,[batchId,verified.blockNumber,req.auth.sub,verified.transactionHash]);
    await client.query(`UPDATE ph_requests SET payment_batch_intent_id=NULL WHERE id=ANY($1::varchar(80)[]) AND member_id=$2::uuid AND payment_batch_intent_id=$3`,[phRequestIds,req.auth.sub,batchId]);
    await client.query('COMMIT');
    res.json({success:true,blockchainVerified:true,batchId,txHash:verified.transactionHash,blockNumber:verified.blockNumber,
      amount:verified.totalAmount,requestCount:verified.phCount,recipientCount:verified.recipientCount,
      message:`${verified.phCount} PH requests were verified in one ${activeNetworkLabel()} transaction. ${verified.recipientCount} recipient transfers were confirmed.`});
    // Run post-commit auto-matching & Telegram flush asynchronously so they NEVER
    // hold the user's PH confirmation response hostage for 30-180s or cause a 504 timeout.
    Promise.resolve().then(async () => {
      try { await require('../services/linkAssignment').processAutomaticAssignments({ limit: 15, actor: 'post-ph-batch-confirmation' }); }
      catch (assignmentError) { console.error('[LINK ASSIGNMENT] Post-PH batch matching deferred:', assignmentError.message); }
      try { await require('../services/telegram/notificationService').flushQueueSafely({ limit: 20, timeoutMs: 3500 }); }
      catch (_) {}
    });
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

// Prepare a short-lived EIP-712 authorization for the exact two 10 mUSDT recipients.
router.post('/ph-requests/:id/prepare-payment', async (req,res,next)=>{
  try {
    const phResult = await pool.query(`SELECT id,member_id,amount,status,metadata,ph_payment_deadline_at,payment_sent_at,payment_tx_hash,payment_batch_intent_id
      FROM ph_requests WHERE id=$1 AND member_id=$2`, [req.params.id, req.auth.sub]);
    const ph = phResult.rows[0];
    if (!ph) throw fail('PH request not found.',404);
    if (ph.status==='EXPIRED' || ph.metadata?.lapsedByStreakReset) throw fail('This PH request lapsed when your streak was reset. Start a new streak to submit new PH.',409);
    if (ph.payment_sent_at) throw fail('This PH request has already been paid.',409);
    if (ph.payment_tx_hash) throw fail('This PH request already has a submitted transaction awaiting reconciliation. Verify it before sending again.',409);
    await assertPhNotReservedByBatch(pool,ph);
    await assertPhPinAllocated(pool, { phId: ph.id, memberId: req.auth.sub, pinId: ph.metadata?.pinId });
    if (Math.abs(Number(ph.amount)-20) > 0.000001) throw fail('This PH request is not a 20 USDT PH record. Refresh and contact support.',409);
    if (!ph.ph_payment_deadline_at || new Date(ph.ph_payment_deadline_at).getTime() <= Date.now()) throw fail('PH payment window is missing or expired.',409);

    const member = await pool.query(`SELECT verified_wallet_address,peergold_account_address
      FROM members WHERE id=$1 AND status='active'`, [req.auth.sub]);
    const ownerAddress = String(member.rows[0]?.verified_wallet_address || '').trim();
    const accountAddress = String(member.rows[0]?.peergold_account_address || '').trim();
    if (!ownerAddress || ownerAddress.toLowerCase() !== String(req.verifiedWalletAddress).toLowerCase()) throw fail('Verified wallet does not match the PH account owner.',403);
    if (!accountAddress) throw fail('Your individual PEERORBIT smart account has not been created yet.',409);

    const links = await pool.query(`SELECT l.id,l.amount,l.status,
        COALESCE(NULLIF(m.verified_wallet_address,''),NULLIF(m.wallet_address,''),NULLIF(g.wallet_address,''),sw.wallet_address,'') AS recipient_wallet
      FROM help_links l
      LEFT JOIN gh_requests g ON g.id=l.gh_id
      LEFT JOIN members m ON m.id=l.receiver_id
      LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
      WHERE l.ph_id=$1 AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')
      ORDER BY l.created_at ASC,l.id ASC`, [ph.id]);
    const activeLinks = links.rows.filter(row => Number(row.amount) > 0);
    const assignedTotal = activeLinks.reduce((sum,row)=>sum+Number(row.amount),0);
    if (Math.abs(assignedTotal-20)>0.000001) throw fail('The complete 20 USDT PH amount has not been assigned yet.',409);
    if (activeLinks.some(row => !/^0x[a-fA-F0-9]{40}$/.test(String(row.recipient_wallet||'')))) throw fail('One or more assigned GH wallet addresses are missing or invalid.',409);

    let recipientA, recipientB;
    if (activeLinks.length === 1 && Math.abs(Number(activeLinks[0].amount)-20)<0.000001) {
      recipientA = activeLinks[0].recipient_wallet;
      recipientB = activeLinks[0].recipient_wallet;
    } else if (activeLinks.length === 2 && activeLinks.every(row => Math.abs(Number(row.amount)-10)<0.000001)) {
      recipientA = activeLinks[0].recipient_wallet;
      recipientB = activeLinks[1].recipient_wallet;
    } else {
      throw fail('PH assignment must be either one 20 USDT GH wallet or two 10 USDT GH wallets.',409);
    }

    const deadline = Math.min(Math.floor(new Date(ph.ph_payment_deadline_at).getTime()/1000), Math.floor(Date.now()/1000)+300);
    const signed = await blockchain.signPHAuthorization({accountAddress,ownerAddress,phRequestId:ph.id,recipientA,recipientB,deadline});
    res.json({success:true,phRequestId:ph.id,phRequestBytes32:signed.phRequestBytes32,accountAddress,tokenAddress:blockchain.config().tokenAddress,ownerAddress,recipientA,recipientB,amount:20,amountPerRecipient:10,deadline,signature:signed.signature,expiresAt:new Date(deadline*1000).toISOString()});
  } catch(error) { next(error); }
});

// Persist the submitted transaction hash before waiting for mining. Expiry
// processing must never recycle this assignment while chain reconciliation is pending.
router.post('/ph-requests/:id/submit-tx', async (req,res,next)=>{
  const client = await pool.connect();
  try {
    const txHash = String(req.body?.txHash || '').trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw fail(`A valid ${activeNetworkLabel()} transaction hash is required.`);
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT id,member_id,amount,status,metadata,payment_sent_at,payment_tx_hash,payment_batch_intent_id
       FROM ph_requests WHERE id=$1 AND member_id=$2 FOR UPDATE`,
      [req.params.id,req.auth.sub]
    );
    const ph = locked.rows[0];
    if (!ph) throw fail('PH request not found.',404);
    if (ph.status==='EXPIRED') throw fail('This PH request lapsed when your streak was reset. Start a new streak to submit new PH.',409);
    if (ph.payment_sent_at) throw fail('This PH request has already been completed.',409);
    await assertPhNotReservedByBatch(client,ph);
    if (Math.abs(Number(ph.amount)-20)>0.000001) throw fail('Only 20 USDT PH requests can be submitted through this flow.',409);
    const member = await client.query(
      `SELECT verified_wallet_address,peergold_account_address FROM members
       WHERE id=$1 AND status='active'`,
      [req.auth.sub]
    );
    const owner = String(member.rows[0]?.verified_wallet_address || '');
    const account = String(member.rows[0]?.peergold_account_address || '');
    if (!owner || owner.toLowerCase() !== String(req.verifiedWalletAddress).toLowerCase() || !account) {
      throw fail('Verified wallet or individual smart account is missing.',403);
    }
    const provider = blockchain.getProvider();
    const transaction = await provider.getTransaction(txHash);
    if (!transaction) throw fail(`The transaction is not visible on ${activeNetworkLabel()} yet. Wait briefly and submit the same hash again.`,409);
    const submittedReceipt = await provider.getTransactionReceipt(txHash);
    if (submittedReceipt && submittedReceipt.status === 0) throw fail('This PH transaction reverted. Submit a new transaction hash after correcting the issue.',409);
    if (String(transaction.from||'').toLowerCase() !== owner.toLowerCase() ||
        String(transaction.to||'').toLowerCase() !== account.toLowerCase()) {
      throw fail('Transaction sender or destination does not match this PH request.',400);
    }
    const previousHash = String(ph.payment_tx_hash || '');
    if (previousHash && previousHash.toLowerCase() !== txHash.toLowerCase()) {
      const previousReceipt = await provider.getTransactionReceipt(previousHash);
      if (!previousReceipt || previousReceipt.status === 1) {
        throw fail('A previous PH transaction is still pending or succeeded. Reconcile that same transaction; do not send another payment.',409);
      }
    }
    await claimPhTransaction(client,{txHash,memberId:req.auth.sub,phRequestIds:[ph.id],paymentKind:'SINGLE'});
    await client.query(
      `UPDATE ph_requests SET payment_tx_hash=$2,
         metadata=metadata || jsonb_build_object('paymentAccountAddress',$3::text,'paymentSubmittedAt',NOW())
       WHERE id=$1 AND payment_sent_at IS NULL`,
      [ph.id,txHash,account]
    );
    await client.query('COMMIT');
    res.json({success:true,txHash,recorded:true,message:'Submitted PH transaction recorded. The assignment will be held until blockchain reconciliation.'});
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>{});
    next(error);
  } finally { client.release(); }
});

// Release a single PH transaction reservation only after on-chain verification proves it reverted.
router.post('/ph-requests/:id/fail-tx', async (req,res,next)=>{
  const client = await pool.connect();
  try {
    const txHash = String(req.body?.txHash || '').trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw fail(`A valid ${activeNetworkLabel()} transaction hash is required.`);
    const provider = blockchain.getProvider();
    const receipt = await provider.getTransactionReceipt(txHash);
    if (!receipt) throw fail('Transaction is still pending on-chain. Do not retry payment yet.',409);
    if (Number(receipt.status) !== 0) throw fail('This transaction succeeded on-chain. Reconcile it instead of releasing.',409);
    await client.query('BEGIN');
    const released = await client.query(
      `UPDATE ph_requests SET payment_tx_hash=NULL
       WHERE id=$1 AND member_id=$2::uuid AND payment_sent_at IS NULL AND LOWER(payment_tx_hash)=LOWER($3)
       RETURNING id`,
      [req.params.id, req.auth.sub, txHash]
    );
    await client.query(
      `DELETE FROM ph_payment_tx_claims WHERE LOWER(transaction_hash)=LOWER($1) AND status='SUBMITTED'`,
      [txHash]
    );
    await client.query('COMMIT');
    res.json({success:true,released:Boolean(released.rowCount),message:'Reverted transaction released. You can safely retry payment.'});
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>{});
    next(error);
  } finally { client.release(); }
});

// Verify the actual transaction on-chain before updating PEERORBIT's PH ledger.
router.post('/ph-requests/:id/confirm-payment', async (req,res,next)=>{
  const client = await pool.connect();
  try {
    const txHash = String(req.body?.txHash || '').trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw fail(`A valid ${activeNetworkLabel()} transaction hash is required.`);
    await client.query('BEGIN');
    const locked = await client.query(`SELECT id,member_id,member_name,amount,status,metadata,created_at,ph_payment_deadline_at,payment_sent_at,payment_tx_hash,payment_batch_intent_id
      FROM ph_requests WHERE id=$1::varchar(80) AND member_id=$2::uuid FOR UPDATE`, [req.params.id,req.auth.sub]);
    const ph = locked.rows[0];
    if (!ph) throw fail('PH request not found.',404);
    if (ph.payment_sent_at) {
      if (String((await client.query('SELECT payment_tx_hash FROM ph_requests WHERE id=$1::varchar(80)',[ph.id])).rows[0]?.payment_tx_hash||'').toLowerCase()===txHash.toLowerCase()) {
        await client.query('COMMIT');
        return res.json({success:true,alreadyConfirmed:true,txHash,message:'This PH transaction was already verified.'});
      }
      throw fail('This PH request has already been completed with another transaction.',409);
    }
    await assertPhNotReservedByBatch(client,ph);
    if (ph.payment_tx_hash && String(ph.payment_tx_hash).toLowerCase() !== txHash.toLowerCase()) {
      throw fail('This PH request has a different submitted transaction awaiting reconciliation. Do not send again.',409);
    }
    const allocatedPin = await assertPhPinAllocated(client, { phId: ph.id, memberId: req.auth.sub, pinId: ph.metadata?.pinId, lock: true });
    if (Math.abs(Number(ph.amount)-20)>0.000001) throw fail('Only 20 USDT PH requests can be confirmed through this flow.',409);
    // Do not reject delayed backend reconciliation solely because the off-chain payment window has elapsed.
    // verifyPHTransaction below independently verifies the successful on-chain execution and signed PH reference.
    const member = await client.query('SELECT verified_wallet_address,peergold_account_address FROM members WHERE id=$1::uuid AND status=\'active\'', [req.auth.sub]);
    const ownerAddress = member.rows[0]?.verified_wallet_address;
    const accountAddress = ph.metadata?.paymentAccountAddress || member.rows[0]?.peergold_account_address;
    if (!ownerAddress || ownerAddress.toLowerCase()!==String(req.verifiedWalletAddress).toLowerCase() || !accountAddress) throw fail('Verified wallet or individual smart account is missing.',403);
    const links = await client.query(`SELECT l.amount,COALESCE(NULLIF(m.verified_wallet_address,''),NULLIF(m.wallet_address,''),NULLIF(g.wallet_address,''),sw.wallet_address,'') AS recipient_wallet
      FROM help_links l LEFT JOIN gh_requests g ON g.id=l.gh_id LEFT JOIN members m ON m.id=l.receiver_id
      LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
      WHERE l.ph_id=$1::varchar(80) AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED') AND COALESCE(g.status,'OPEN')<>'CANCELLED' ORDER BY l.created_at ASC,l.id ASC`,[ph.id]);
    const activeLinks=links.rows.filter(row=>Number(row.amount)>0);
    let recipientA,recipientB;
    if(activeLinks.length===1 && Math.abs(Number(activeLinks[0].amount)-20)<0.000001) recipientA=recipientB=activeLinks[0].recipient_wallet;
    else if(activeLinks.length===2 && activeLinks.every(row=>Math.abs(Number(row.amount)-10)<0.000001)){recipientA=activeLinks[0].recipient_wallet;recipientB=activeLinks[1].recipient_wallet;}
    else throw fail('Current GH assignment is not a valid two-part 20 USDT PH allocation.',409);
    const phRequestBytes32 = require('ethers').keccak256(require('ethers').toUtf8Bytes(String(ph.id)));
    const verified = await blockchain.verifyPHTransaction({txHash,accountAddress,ownerAddress,phRequestBytes32,recipientA,recipientB});
    await claimPhTransaction(client,{txHash,memberId:req.auth.sub,phRequestIds:[ph.id],paymentKind:'SINGLE'});
    const singleChainId = blockchain.config().chainId;
    const sent = await client.query(`UPDATE ph_requests SET payment_sent_at=NOW(),status='Completed',payment_tx_hash=$2,
      metadata=metadata || jsonb_build_object('blockchainMode',true,'practiceMode',false,'paymentSubmittedByMember',true,'verifiedChainId',$4::int,'verifiedBlockNumber',$3::bigint)
      WHERE id=$1::varchar(80) AND payment_sent_at IS NULL RETURNING payment_sent_at,amount`,[ph.id,verified.transactionHash,verified.blockNumber,singleChainId]);
    if(!sent.rowCount) throw fail('PH payment status changed during verification. Refresh and check history.',409);
    await client.query(`UPDATE help_links SET status='CONFIRMED',updated_at=NOW() WHERE ph_id=$1::varchar(80) AND status IN ('PENDING','SLIP_UPLOADED')`,[ph.id]);
    await autoCompleteConfirmedGhRequests(client,{
      phId:ph.id,
      txHash:verified.transactionHash,
      verifiedRecipients:[recipientA,recipientB],
      blockNumber:verified.blockNumber
    });
    await client.query(`INSERT INTO link_swap_logs(actor_email,action,link_id,details)
      SELECT $1::varchar(254),'ONCHAIN_PH_PAYMENT_VERIFIED',l.id,jsonb_build_object('phId',$2::varchar(80),'txHash',$3::text,'chainId',$4::int,'amount',20)
      FROM help_links l WHERE l.ph_id=$2::varchar(80) AND l.status='CONFIRMED'`,[req.auth.email||'member',ph.id,verified.transactionHash,singleChainId]);
    await require('../services/commissionEngine').recordCompletedPhIncome(client,{phId:ph.id,memberId:ph.member_id,phAmount:sent.rows[0].amount,memberName:ph.member_name||''});
    const consumedPin = await client.query(`UPDATE pin_purchases SET status='CONSUMED'
      WHERE id=$1::varchar(80) AND member_id=$2::uuid AND status='REQUESTED' RETURNING id`,[allocatedPin.id,req.auth.sub]);
    if (!consumedPin.rowCount) throw fail('The reserved PIN changed before PH completion. Payment has been verified but PIN reconciliation needs review.',409);
    await client.query(`INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id)
      SELECT $1::varchar(80),$2::uuid,'USED',$3::varchar(80)
      WHERE NOT EXISTS(SELECT 1 FROM pin_wallet_ledger WHERE pin_id=$1::varchar(80) AND event_type='USED' AND reference_id=$3::varchar(80))`,[allocatedPin.id,req.auth.sub,ph.id]);
    // New progressive streak engine: daily completion is idempotent and each PH row
    // releases its own three GH installments after the relevant group's six-success lag.
    await require('../services/phStreakEngine').recordVerifiedPH(client,{ph,memberId:req.auth.sub,transactionHash:verified.transactionHash,verifiedAt:verified.blockTimestamp});
    await client.query(`UPDATE ph_payment_tx_claims SET status='CONFIRMED',block_number=$2::bigint,confirmed_at=NOW()
      WHERE transaction_hash=$1 AND member_id=$3::uuid`,[txHash.toLowerCase(),verified.blockNumber,req.auth.sub]);
    await client.query('COMMIT');
    res.json({success:true,blockchainVerified:true,txHash:verified.transactionHash,blockNumber:verified.blockNumber,amount:20,message:`Two 10 ${activeTokenLabel()} transfers were verified on ${activeNetworkLabel()}. PH is completed.`});
    // Run post-commit auto-matching & Telegram flush asynchronously so they NEVER
    // hold the user's PH confirmation response hostage for 30-180s or cause a 504 timeout.
    Promise.resolve().then(async () => {
      try { await require('../services/linkAssignment').processAutomaticAssignments({ limit: 15, actor: 'post-ph-confirmation' }); }
      catch (assignmentError) { console.error('[LINK ASSIGNMENT] Post-PH matching deferred:', assignmentError.message); }
      try { await require('../services/telegram/notificationService').flushQueueSafely({ limit: 15, timeoutMs: 3500 }); }
      catch (_) {}
    });
  } catch(error) { try{await client.query('ROLLBACK');}catch(_){} next(error); }
  finally { client.release(); }
});

// Manual practice-mode GH receipt confirmation has been retired.
// GH completion is now performed automatically after BNB Testnet verification
// matches the receiver's registered wallet address and transaction hash.
router.post('/gh-requests/:id/received', async (_req, res) => {
  return res.status(410).json({
    success: false,
    code: 'AUTO_ONCHAIN_VERIFICATION',
    message: 'Manual GH confirmation is disabled. GH records are automatically marked Completed once the blockchain verifies the receiver wallet address and transaction hash.'
  });
});


// Resolve a recipient UID to a minimal identity preview before PIN transfer.
router.get('/pins/recipient/:userId', async(req,res,next)=>{
  try{
    
    const code=String(req.params.userId||'').trim();
    if(!code) return res.status(400).json({success:false,message:'Enter a recipient User ID.'});
    const result=await pool.query(`SELECT id,user_code,referral_code,full_name
      FROM members WHERE (UPPER(user_code)=UPPER($1) OR UPPER(referral_code)=UPPER($1)) AND status='active' LIMIT 1`,[code]);
    if(!result.rowCount) return res.status(404).json({success:false,message:'No active member was found for this User ID.'});
    if(result.rows[0].id===req.auth.sub) return res.status(400).json({success:false,message:'You cannot transfer PINs to your own account.'});
    res.json({success:true,recipient:{userId:result.rows[0].user_code||result.rows[0].referral_code,fullName:result.rows[0].full_name}});
  }catch(error){next(error);}
});

// Transfer one or more unused PINs to another registered member by User ID.
router.post('/pins/transfer', async(req,res,next)=>{
  const transferGate = await checkActionMaintenance('pinTransfer');
  if (transferGate.blocked) return res.status(503).json({ success: false, code: 'MAINTENANCE_MODE', message: transferGate.message });
  const recipientCode=String(req.body?.recipientUserId||'').trim();
  const quantity=Number(req.body?.quantity);
  const idempotencyKey=String(req.body?.idempotencyKey||'').trim();
  if(!recipientCode) return res.status(400).json({success:false,message:'Recipient User ID is required.'});
  if(!Number.isInteger(quantity)||quantity<1||quantity>5000) return res.status(400).json({success:false,message:'Enter a PIN quantity between 1 and 5,000.'});
  if(!idempotencyKey||idempotencyKey.length>120) return res.status(400).json({success:false,message:'A valid transfer request key is required. Refresh and retry.'});
  
  const client=await pool.connect();
  try{ await client.query('BEGIN');
    const prior=await client.query(`SELECT b.transfer_id,b.quantity,b.receiver_member_id,m.user_code,m.full_name
      FROM pin_transfer_batches b JOIN members m ON m.id=b.receiver_member_id
      WHERE b.idempotency_key=$1 AND b.sender_member_id=$2`,[idempotencyKey,req.auth.sub]);
    if(prior.rowCount){await client.query('COMMIT');return res.json({success:true,transferred:prior.rows[0].quantity,transferBatchId:prior.rows[0].transfer_id,transferId:prior.rows[0].transfer_id,recipientUserId:prior.rows[0].user_code,recipientName:prior.rows[0].full_name,idempotentReplay:true,message:`Transfer ${prior.rows[0].transfer_id} was already completed.`});}
    const receiver=await client.query(`SELECT id,user_code,full_name,status FROM members WHERE (UPPER(user_code)=UPPER($1) OR UPPER(referral_code)=UPPER($1)) AND status='active' LIMIT 1`,[recipientCode]);
    if(!receiver.rowCount) throw fail('Recipient User ID was not found or is not active.',404);
    if(receiver.rows[0].id===req.auth.sub) throw fail('You cannot transfer PINs to yourself.');
    // Lock both participant rows in deterministic order to avoid opposite-direction transfer deadlocks.
    const participants=await client.query("SELECT id,status FROM members WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE",[[req.auth.sub,receiver.rows[0].id]]);
    if(participants.rowCount!==2||participants.rows.some(row=>row.status!=='active')) throw fail('Both sender and recipient must be active members.',403);
    const sender=participants.rows.find(row=>row.id===req.auth.sub);
    if(!sender) throw fail('Active sender account not found.',403);
    const owned=await client.query(`SELECT id,metadata FROM pin_purchases WHERE member_id=$1 AND status='AVAILABLE' ORDER BY created_at ASC,id ASC LIMIT $2 FOR UPDATE`,[req.auth.sub,quantity]);
    if(owned.rowCount<quantity) throw fail(`Only ${owned.rowCount} unused PIN(s) are available to transfer.`,409);
    let transferId;
    for(let attempt=0;attempt<5;attempt++){
      transferId=`TRN-${Array.from({length:7},()=> 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'[crypto.randomInt(36)]).join('')}`;
      const exists=await client.query('SELECT 1 FROM pin_transfer_batches WHERE transfer_id=$1',[transferId]);
      if(!exists.rowCount) break;
      transferId=null;
    }
    if(!transferId) throw fail('Could not generate a unique transfer reference. Please retry.',503);
    await client.query(`INSERT INTO pin_transfer_batches(transfer_id,idempotency_key,sender_member_id,receiver_member_id,quantity,metadata)
      VALUES($1,$2,$3,$4,$5,$6::jsonb)`,[transferId,idempotencyKey,req.auth.sub,receiver.rows[0].id,owned.rowCount,JSON.stringify({source:'MEMBER_PIN_TRANSFER'})]);
    for(const pin of owned.rows){
      await client.query(`UPDATE pin_purchases SET member_id=$1,status='AVAILABLE',transferred_at=NOW(),
        metadata=metadata || jsonb_build_object('lastTransferredFrom',$5::text,'lastTransferredTo',$6::text,'lastTransferId',$4::text)
        WHERE id=$3 AND member_id=$2 AND status='AVAILABLE'`,
        [receiver.rows[0].id,req.auth.sub,pin.id,transferId,String(req.auth.sub),String(receiver.rows[0].id)]);
      await client.query(`UPDATE ph_requests SET member_id=$1,member_name=$2 WHERE metadata->>'pinId'=$3 AND status='Not Requested'`,[receiver.rows[0].id,receiver.rows[0].full_name,pin.id]);
      await client.query(`INSERT INTO pin_transfer_logs(pin_id,sender_member_id,receiver_member_id,transfer_batch_id,metadata)
        VALUES($1,$2,$3,$4,$5::jsonb)`,[pin.id,req.auth.sub,receiver.rows[0].id,transferId,JSON.stringify({transferId})]);
      await client.query(`INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id,metadata)
        VALUES($1,$2,'TRANSFER_OUT',$3,$4::jsonb),($1,$5,'TRANSFER_IN',$3,$4::jsonb)`,[pin.id,req.auth.sub,transferId,JSON.stringify({transferId}),receiver.rows[0].id]);
    }
    await client.query('COMMIT');
    res.json({success:true,transferred:owned.rows.length,transferBatchId:transferId,transferId,recipientUserId:receiver.rows[0].user_code,recipientName:receiver.rows[0].full_name,message:`Successfully transferred ${owned.rows.length} PIN(s) to ${receiver.rows[0].full_name}.`});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} if(error.code==='23505'&&error.constraint?.includes('idempotency')) return res.status(409).json({success:false,message:'This transfer request was already submitted. Refresh your Pin Wallet to confirm its status.'}); next(error);}finally{client.release();}
});

router.post('/gh-requests', async (req,res,next) => {
  const ghGate = await checkActionMaintenance('workingGhWithdraw');
  if (ghGate.blocked) return res.status(503).json({ success: false, code: 'MAINTENANCE_MODE', message: ghGate.message });
  const client=await pool.connect();
  try { await client.query('BEGIN');
    const quantity=Number(req.body?.quantity ?? 1);
    if(!Number.isInteger(quantity)||quantity<1||quantity>100) throw fail('Choose between 1 and 100 GH requests.');
    const member=await client.query('SELECT full_name,status FROM members WHERE id=$1 FOR UPDATE',[req.auth.sub]);
    if(!member.rowCount||member.rows[0].status!=='active') throw fail('Active member account required.',403);
    const earned=await client.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM member_income_ledger WHERE member_id=$1 AND source_type IN ('LEVEL_INCOME','WORKING_INCOME') AND status='unclaimed'`,[req.auth.sub]);
    const reserved=await client.query(`SELECT COALESCE(SUM(requested_amount),0)::numeric AS total FROM gh_requests WHERE member_id=$1 AND gh_type='WORKING_INCOME' AND status<>'CANCELLED'`,[req.auth.sub]);
    const available=Number(earned.rows[0].total)-Number(reserved.rows[0].total);
    const eligible=Math.floor((available+0.000001)/20);
    if(quantity>eligible) throw fail(`You can currently request ${eligible} Working Income GH request(s). Available Working Income: ${Math.max(0,available).toFixed(2)} USDT. Each request requires 20 USDT.`,409);
    const created=[];
    for(let i=0;i<quantity;i++){
      const memberRequestId=id('GH');
      const childRows=[];
      for(let part=1;part<=2;part++){
        let insertedRow=null;
        for(let attempt=0;attempt<10&&!insertedRow;attempt++){
          const requestId=id('GHO');
          const exists=await client.query('SELECT 1 FROM gh_requests WHERE id=$1 LIMIT 1',[requestId]);
          if(exists.rowCount) continue;
          const result=await client.query(`INSERT INTO gh_requests(id,member_id,member_name,requested_amount,unmatched_balance,status,metadata,gh_type,eligible_at)
            VALUES($1,$2,$3,10,10,'OPEN',$4::jsonb,'WORKING_INCOME',NOW())
            RETURNING id,requested_amount,unmatched_balance,status,created_at,eligible_at,gh_type`,
            [requestId,req.auth.sub,member.rows[0].full_name,JSON.stringify({practiceMode:true,memberSubmitted:true,source:'WORKING_INCOME',masterGhId:memberRequestId,memberRequestId,memberRequestAmount:20,splitPart:part,splitTotal:2})]);
          insertedRow=result.rows[0];
        }
        if(!insertedRow) throw fail('Could not generate a unique GH system ID. Please retry.',503);
        childRows.push(insertedRow);
      }
      created.push({id:memberRequestId,requested_amount:20,parts:childRows});
    }
    await client.query('COMMIT');
    if (typeof _teamOverviewCache !== 'undefined') _teamOverviewCache.delete(String(req.auth.sub));
    res.status(201).json({success:true,requests:created,requestCount:created.length,adminGhRecordCount:created.length*2,message:`${created.length} Working Income GH request(s) created. Each member request is represented by two separate 10 USDT GH records in Admin Link Swap.`});
  } catch(error){try{await client.query('ROLLBACK');}catch(_){} next(error);} finally{client.release();}
});

module.exports=router;
