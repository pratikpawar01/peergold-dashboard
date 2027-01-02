const { pool } = require('../db');
const linkAssignment = require('./linkAssignment');
const {
  assertStreakMaintenanceOpen,
  getPhPaymentDeadline,
  isZeroStreakPh,
  getCurrentIstMidnightMs,
  getNextIstMidnightMs
} = require('./phStreakDeadlines');
const { flushQueueSafely } = require('./telegram/notificationService');

const ACTIVE_LINK_STATUSES = ['PENDING', 'SLIP_UPLOADED'];
const SWAPPABLE_SENDER_STATUSES = ['PENDING', 'SLIP_UPLOADED', 'EXPIRED', 'DISPUTED'];
const MAX_EXTEND_HOURS = 168;

function requiredId(value, label) {
  const id = String(value ?? '').trim();
  if (!id || id.length > 80) throw Object.assign(new Error(`${label} is required.`), { status: 400 });
  return id;
}
function extendHours(value) {
  // Assignment lifetime is a fixed business rule: 24 hours from activation.
  if (value != null && Number(value) !== 24) {
    throw Object.assign(new Error('Each PH/GH assignment has a fixed 24-hour timer.'), { status: 400 });
  }
  return 24;
}
function amountString(value) {
  const s = String(value ?? '').trim();
  if (!/^\d+(?:\.\d{1,6})?$/.test(s) || Number(s) <= 0) {
    throw Object.assign(new Error('Enter a valid positive match amount (up to 6 decimals).'), { status: 400 });
  }
  return s;
}
async function withTransaction(work) {
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally { client.release(); }
}
async function audit(client, actor, action, linkId, details) {
  await client.query(
    `INSERT INTO link_swap_logs(actor_email, action, link_id, details)
     VALUES ($1,$2,$3,$4::jsonb)`,
    [actor, action, linkId || null, JSON.stringify(details || {})]
  );
}

async function assertPhBatchNotReserved(client, ph) {
  if (!ph?.payment_batch_intent_id) return;
  const result=await client.query(`SELECT status,expires_at FROM ph_payment_batch_intents WHERE id=$1 FOR UPDATE`,[ph.payment_batch_intent_id]);
  const intent=result.rows[0];
  if(intent && (intent.status==='SUBMITTED' || (intent.status==='PREPARED' && new Date(intent.expires_at).getTime()>Date.now()))) {
    throw Object.assign(new Error('This PH request is reserved by an active Send All PH authorization. Wait for the wallet transaction to finish or the authorization to expire.'),{status:409});
  }
  await client.query(`UPDATE ph_requests SET payment_batch_intent_id=NULL WHERE id=$1 AND payment_batch_intent_id=$2`,[ph.id,ph.payment_batch_intent_id]);
}
async function hasEnough(client, available, needed) {
  const result = await client.query('SELECT $1::numeric >= $2::numeric AS enough', [available, needed]);
  return result.rows[0].enough;
}
async function refreshPhStatus(client, id) {
  await client.query(
    `UPDATE ph_requests SET status = CASE WHEN unmatched_balance <= 0 THEN 'Matched' ELSE 'Approved' END
     WHERE id=$1`, [id]
  );
}
async function refreshGhStatus(client, id) {
  await client.query(
    `UPDATE gh_requests SET status = CASE WHEN status='COMPLETED' THEN 'COMPLETED' WHEN unmatched_balance <= 0 THEN 'MATCHED' ELSE 'OPEN' END
     WHERE id=$1`, [id]
  );
}

async function getQueues({ phLimit = 50, ghLimit = 50 } = {}) {
  // Process expired assignments first so the GH reservation is released before
  // queue snapshots are returned. This is idempotent because only active links
  // are selected by sweepExpiredLinks().
  await sweepExpiredLinks({ limit: 500, adminEmail: 'system' });

  await pool.query("UPDATE gh_requests SET status='OPEN' WHERE status='SCHEDULED' AND eligible_at <= NOW()");
  const [ph, gh, links, walletChecks, reconciliationQueue] = await Promise.all([
    pool.query(
      `SELECT p.id,p.member_id,p.member_name,p.amount,p.unmatched_balance,p.status,p.address,p.created_at,
              p.ph_payment_deadline_at,
              COALESCE(
                NULLIF(p.metadata->>'streakCycleStart',''),
                TO_CHAR(p.created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD')
              ) AS cycle_group_key,
              (
                COALESCE(p.metadata->>'gracePeriodRequest','false') = 'true'
                OR (
                  p.metadata->>'streakCycleStart' IS NOT NULL
                  AND COALESCE(p.metadata->>'zeroStreakNoGrace','false') <> 'true'
                  AND (p.metadata->>'streakCycleStart')::timestamptz + INTERVAL '24 hours' <= NOW()
                  AND (p.metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours' > NOW()
                )
              ) AS is_grace_ph,
              COALESCE(
                p.ph_payment_deadline_at,
                NULLIF(p.metadata->>'graceDeadlineAt','')::timestamptz,
                CASE
                  WHEN p.metadata->>'streakCycleStart' IS NOT NULL
                    THEN (p.metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours'
                  ELSE NULL
                END
              ) AS grace_deadline_at,
              m.user_code,m.referral_code,COALESCE(NULLIF(m.verified_wallet_address,''),NULLIF(m.wallet_address,''),'') AS wallet_address
       FROM ph_requests p LEFT JOIN members m ON m.id=p.member_id
       WHERE UPPER(BTRIM(p.status)) IN ('APPROVED','CONFIRMED','PARTIALLY_MATCHED') AND p.unmatched_balance > 0
       ORDER BY is_grace_ph DESC, grace_deadline_at ASC NULLS LAST, p.created_at DESC LIMIT $1`, [Math.min(Math.max(Number(phLimit) || 50, 1), 200)]
    ),
    pool.query(
      `SELECT g.id,g.member_id,
              COALESCE(NULLIF(sw.full_name,''),NULLIF(m.full_name,''),g.member_name) AS member_name,
              NULLIF(sw.full_name,'') AS system_name,
              g.requested_amount,g.unmatched_balance,GREATEST(g.priority,CASE WHEN g.created_at<=NOW()-INTERVAL '24 hours' THEN 20000 ELSE 0 END) AS priority,g.status,g.created_at,
              g.gh_type,g.eligible_at,g.system_wallet_profile_id,g.metadata,
              (g.created_at <= NOW() - INTERVAL '24 hours') AS waited_24h,
              COALESCE(NULLIF(g.metadata->>'requeuedReason',''), req_log.expiry_type) AS requeued_reason,
              CASE
                WHEN g.gh_type = 'SYSTEM_ID' THEN CONCAT('sys:',COALESCE(g.system_wallet_profile_id::text,g.system_id,'0'),':',TO_CHAR(g.created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD HH24:MI'))
                WHEN g.gh_type = 'WORKING_INCOME' THEN CONCAT('wi:',COALESCE(NULLIF(g.metadata->>'masterGhId',''),NULLIF(g.metadata->>'memberRequestId',''),g.id))
                ELSE CONCAT('ph:',COALESCE(g.member_id::text,'0'),':',COALESCE(NULLIF(g.metadata->>'releasedAtSuccess',''),NULLIF(g.metadata->>'sourceCycleId',''),TO_CHAR(g.created_at AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD HH24:MI')))
              END AS cycle_group_key,
              COALESCE(NULLIF(g.metadata->>'masterGhId',''),NULLIF(g.metadata->>'memberRequestId',''),g.id) AS master_gh_id,
              COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),NULLIF(sw.public_uid,''),g.system_id) AS system_id,
              COALESCE(NULLIF(m.verified_wallet_address,''),NULLIF(g.wallet_address,''),NULLIF(m.wallet_address,''),sw.wallet_address,'') AS wallet_address,
              m.user_code,m.referral_code
       FROM gh_requests g
       LEFT JOIN members m ON m.id=g.member_id
       LEFT JOIN system_wallet_profiles sw ON sw.id=g.system_wallet_profile_id
       LEFT JOIN LATERAL (
         SELECT a.details->>'expiryType' AS expiry_type
         FROM link_swap_logs a
         WHERE a.action = 'LINK_EXPIRED_REQUEUED'
           AND a.details->>'ghId' = g.id
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT 1
       ) req_log ON (COALESCE(g.metadata->>'requeuedAfter24h','false') = 'true' AND NULLIF(g.metadata->>'requeuedReason','') IS NULL)
       WHERE g.status='OPEN' AND g.eligible_at <= NOW() AND g.unmatched_balance > 0
       ORDER BY GREATEST(g.priority,CASE WHEN g.created_at<=NOW()-INTERVAL '24 hours' THEN 20000 ELSE 0 END) DESC,g.created_at ASC,g.id ASC LIMIT $1`, [Math.min(Math.max(Number(ghLimit) || 50, 1), 200)]
    ),
    pool.query(
      `SELECT l.id,l.ph_id,l.gh_id,l.sender_id,l.receiver_id,l.system_wallet_profile_id,l.amount,l.status,l.expires_at,l.created_at,
              l.slip_url,p.payment_sent_at AS ph_completed_at,p.expired_at AS ph_expired_at,p.created_at AS ph_requested_at,p.status AS ph_status,
              sp.member_name AS sender_name,COALESCE(NULLIF(sm.user_code,''),NULLIF(sm.referral_code,'')) AS sender_uid,
              COALESCE(NULLIF(sw.full_name,''),NULLIF(gm.full_name,''),NULLIF(gp.member_name,''), 'System ID: '||COALESCE(NULLIF(sw.public_uid,''),sw.system_id)) AS receiver_name,
              COALESCE(NULLIF(gp.metadata->>'masterGhId',''),NULLIF(gp.metadata->>'memberRequestId',''),gp.id) AS master_gh_id,
              gp.gh_type,COALESCE(NULLIF(gm.user_code,''),NULLIF(gm.referral_code,''),NULLIF(sw.public_uid,''),gp.system_id) AS system_id,COALESCE(NULLIF(gm.verified_wallet_address,''),NULLIF(gp.wallet_address,''),NULLIF(gm.wallet_address,''),sw.wallet_address,'') AS wallet_address
       FROM help_links l
       LEFT JOIN ph_requests p ON p.id=l.ph_id
       LEFT JOIN ph_requests sp ON sp.id=l.ph_id
       LEFT JOIN members sm ON sm.id=l.sender_id
       LEFT JOIN gh_requests gp ON gp.id=l.gh_id
       LEFT JOIN members gm ON gm.id=l.receiver_id
       LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
       ORDER BY l.created_at DESC LIMIT 1000`
    ),
    pool.query(
      `SELECT DISTINCT ON (s.member_id) s.member_id,COALESCE(m.user_code,m.referral_code) AS user_id,
         m.full_name,s.wallet_address,s.token_balance,s.native_balance,s.block_number,s.observed_at,s.result,s.details
       FROM link_assignment_wallet_snapshots s JOIN members m ON m.id=s.member_id
       ORDER BY s.member_id,s.observed_at DESC LIMIT 100`
    ),
    pool.query(
      `SELECT p.id,p.member_id,COALESCE(m.user_code,m.referral_code) AS user_id,m.full_name,
         p.amount,p.payment_tx_hash,p.ph_payment_deadline_at,p.created_at
       FROM ph_requests p JOIN members m ON m.id=p.member_id
       WHERE p.payment_tx_hash IS NOT NULL AND p.payment_sent_at IS NULL
       ORDER BY p.created_at ASC LIMIT 200`
    )
  ]);
  return { phRequests: ph.rows, ghRequests: gh.rows, links: links.rows, walletChecks: walletChecks.rows, reconciliationQueue: reconciliationQueue.rows };
}

async function interceptLink({ phId, ghId, amount, adminEmail, reason = '', extendHours: hours }) {
  phId = requiredId(phId, 'PH request'); ghId = requiredId(ghId, 'GH request');
  const matchAmount = amountString(amount); const timer = extendHours(hours);
  const cleanReason = String(reason || '').trim().slice(0,500) || 'Manual link assignment';
  if (phId === ghId) throw Object.assign(new Error('PH and GH request IDs must be different.'), { status: 400 });
  const out = await withTransaction(async (client) => {
    const phResult = await client.query('SELECT * FROM ph_requests WHERE id=$1 FOR UPDATE', [phId]);
    const ghResult = await client.query('SELECT * FROM gh_requests WHERE id=$1 FOR UPDATE', [ghId]);
    const ph = phResult.rows[0], gh = ghResult.rows[0];
    if (!ph) throw Object.assign(new Error('PH request not found.'), { status: 404 });
    await assertPhBatchNotReserved(client,ph);
    assertStreakMaintenanceOpen(ph);
    if (!gh) throw Object.assign(new Error('GH request not found.'), { status: 404 });
    if (!['10.000000', '20.000000'].includes(Number(matchAmount).toFixed(6))) throw Object.assign(new Error('Manual link amount must be 10 or 20 USDT so the PH remains payable on-chain.'), { status: 400 });
    if (!['Approved','Confirmed','PARTIALLY_MATCHED'].includes(ph.status) || !(await hasEnough(client, ph.unmatched_balance, matchAmount))) throw Object.assign(new Error('PH request is not eligible or has insufficient unmatched balance.'), { status: 409 });
    if (gh.status !== 'OPEN' || new Date(gh.eligible_at || 0).getTime() > Date.now() || !(await hasEnough(client, gh.unmatched_balance, matchAmount))) throw Object.assign(new Error('GH request is not open or has insufficient unmatched balance.'), { status: 409 });
    if (!ph.member_id) throw Object.assign(new Error('PH sender must be a valid member.'), { status: 409 });
    if (gh.member_id && ph.member_id === gh.member_id) throw Object.assign(new Error('Sender cannot be matched to themselves.'), { status: 409 });
    if (gh.member_id) {
      const pair = await client.query(`SELECT id,LOWER(COALESCE(NULLIF(verified_wallet_address,''),NULLIF(wallet_address,''),'')) AS wallet
        FROM members WHERE id=ANY($1::uuid[]) FOR UPDATE`, [[ph.member_id, gh.member_id]]);
      if (pair.rowCount !== 2 || pair.rows[0].wallet && pair.rows[0].wallet === pair.rows[1].wallet) {
        throw Object.assign(new Error('A member cannot be matched to the same verified wallet, even through another PEERORBIT ID.'), { status: 409 });
      }
    }
    const cycleKey = String(ph.metadata?.streakCycleStart || ph.created_at || ph.id);
    const priorFailure = await client.query(
      `SELECT 1 FROM gh_assignment_exclusions WHERE gh_id=$1 AND ph_member_id=$2 AND ph_cycle_key=$3 LIMIT 1`,
      [gh.id, ph.member_id, cycleKey]
    );
    if (priorFailure.rowCount) throw Object.assign(new Error('This GH request cannot be reassigned to the same member in the same failed PH cycle.'), { status: 409 });
    if (!gh.member_id && !gh.system_wallet_profile_id) throw Object.assign(new Error('GH receiver must be a member or an active System ID wallet.'), { status: 409 });
    const memberIds = gh.member_id ? [ph.member_id, gh.member_id] : [ph.member_id];
    const members = await client.query(`SELECT id,status,COALESCE(NULLIF(wallet_address,''),verified_wallet_address,'') AS wallet_address FROM members WHERE id = ANY($1::uuid[]) FOR UPDATE`, [memberIds]);
    if (members.rowCount !== memberIds.length || members.rows.some(m => m.status !== 'active')) throw Object.assign(new Error('PH sender and member receiver must be active.'), { status: 409 });
    if (gh.member_id && !String(members.rows.find(m => m.id === gh.member_id)?.wallet_address || '').trim()) throw Object.assign(new Error('The assigned GH member must register a wallet address before receiving PH.'), { status: 409 });
    if (!gh.member_id) {
      const sw = await client.query('SELECT id,LOWER(wallet_address) AS wallet_address FROM system_wallet_profiles WHERE id=$1 AND active=TRUE FOR UPDATE',[gh.system_wallet_profile_id]);
      if(!sw.rowCount) throw Object.assign(new Error('System ID wallet is no longer active.'),{status:409});
      const sender = await client.query("SELECT LOWER(COALESCE(NULLIF(verified_wallet_address,''),NULLIF(wallet_address,''),'')) AS wallet FROM members WHERE id=$1",[ph.member_id]);
      if (sender.rows[0]?.wallet && sender.rows[0].wallet === sw.rows[0].wallet_address) throw Object.assign(new Error('A member cannot be matched to their own verified wallet.'),{status:409});
    }
    await client.query('UPDATE ph_requests SET unmatched_balance=unmatched_balance-$1::numeric WHERE id=$2', [matchAmount, phId]);
    await client.query(`UPDATE gh_requests SET unmatched_balance=unmatched_balance-$1::numeric,priority=0,metadata=metadata || jsonb_build_object('requeuedAfter24h',false) WHERE id=$2`, [matchAmount, ghId]);
    await refreshPhStatus(client, phId); await refreshGhStatus(client, ghId);
    const inserted = await client.query(
      `INSERT INTO help_links(ph_id,gh_id,sender_id,receiver_id,system_wallet_profile_id,amount,status,expires_at)
       VALUES($1,$2,$3,$4,$5,$6::numeric,'PENDING',NOW()+INTERVAL '24 hours') RETURNING *`,
      [phId, ghId, ph.member_id, gh.member_id, gh.system_wallet_profile_id || null, matchAmount]
    );
    // Start the PH payment grace deadline only when the full PH amount is
    // assigned. Each GH link already has its own independent 24-hour expiry.
    const assigned = await client.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM help_links WHERE ph_id=$1 AND status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')`, [phId]);
    if (Number(assigned.rows[0].total) >= Number(ph.amount)) {
      const paymentDeadline = ph.ph_payment_deadline_at ? new Date(ph.ph_payment_deadline_at) : getPhPaymentDeadline(ph);
      await client.query(`UPDATE ph_requests SET recipient_details_visible_at=COALESCE(recipient_details_visible_at,NOW()),
        ph_payment_deadline_at=COALESCE(ph_payment_deadline_at,$2::timestamptz),
        status=CASE WHEN status IN ('Approved','PARTIALLY_MATCHED','Matched') THEN 'Awaiting PH Payment' ELSE status END
        WHERE id=$1 AND payment_sent_at IS NULL AND expired_at IS NULL`, [phId, paymentDeadline]);
    }
    await audit(client, adminEmail, 'INTERCEPT_CREATE', inserted.rows[0].id, { phId, ghId, amount: matchAmount, reason: cleanReason });
    return { success: true, link: inserted.rows[0] };
  });
  await flushQueueSafely({ limit: 8 });
  return out;
}

async function swapReceiver({ linkId, newGhId, adminEmail, reason = '', extendHours: hours }) {
  linkId = requiredId(linkId, 'Link'); newGhId = requiredId(newGhId, 'Replacement GH request');
  const timer = extendHours(hours);
  const cleanReason = String(reason || '').trim().slice(0,500);
  if (!cleanReason) throw Object.assign(new Error('A reason is required for a manual receiver swap.'), { status: 400 });
  const out = await withTransaction(async (client) => {
    const lr = await client.query('SELECT * FROM help_links WHERE id=$1 FOR UPDATE', [linkId]);
    const link = lr.rows[0];
    if (!link) throw Object.assign(new Error('Link not found.'), { status: 404 });
    if (!ACTIVE_LINK_STATUSES.includes(link.status)) throw Object.assign(new Error(`Receiver swap is not allowed for ${link.status} links.`), { status: 409 });
    if (link.gh_id === newGhId) throw Object.assign(new Error('Choose a different GH request.'), { status: 400 });
    const ids = [link.gh_id, newGhId].sort();
    const gr = await client.query('SELECT * FROM gh_requests WHERE id = ANY($1::varchar[]) ORDER BY id FOR UPDATE', [ids]);
    const oldGh = gr.rows.find(x => x.id === link.gh_id), newGh = gr.rows.find(x => x.id === newGhId);
    if (!oldGh || !newGh) throw Object.assign(new Error('Old or replacement GH request not found.'), { status: 404 });
    if (newGh.status !== 'OPEN' || new Date(newGh.eligible_at || 0).getTime() > Date.now() || !(await hasEnough(client, newGh.unmatched_balance, link.amount))) throw Object.assign(new Error('Replacement GH request is not eligible or has insufficient balance.'), { status: 409 });
    const senderPh = await client.query('SELECT * FROM ph_requests WHERE id=$1 FOR UPDATE', [link.ph_id]);
    await assertPhBatchNotReserved(client,senderPh.rows[0]);
    assertStreakMaintenanceOpen(senderPh.rows[0]);
    const senderCycle = String(senderPh.rows[0]?.metadata?.streakCycleStart || senderPh.rows[0]?.created_at || link.ph_id);
    const receiverExclusion = await client.query(
      'SELECT 1 FROM gh_assignment_exclusions WHERE gh_id=$1 AND ph_member_id=$2 AND ph_cycle_key=$3 LIMIT 1',
      [newGh.id, link.sender_id, senderCycle]
    );
    if (receiverExclusion.rowCount) throw Object.assign(new Error('This GH request cannot be assigned to the same member in the same failed PH cycle.'), { status: 409 });
    if (newGh.member_id && newGh.member_id === link.sender_id) throw Object.assign(new Error('Sender cannot be matched to themselves.'), { status: 409 });
    if (newGh.member_id) {
      const pair = await client.query(`SELECT id,status,LOWER(COALESCE(NULLIF(verified_wallet_address,''),NULLIF(wallet_address,''),'')) AS wallet
        FROM members WHERE id=ANY($1::uuid[]) FOR UPDATE`, [[link.sender_id, newGh.member_id]]);
      if (pair.rowCount !== 2 || pair.rows.some(member => member.status !== 'active') ||
          !String(pair.rows.find(member => member.id === newGh.member_id)?.wallet || '').trim()) {
        throw Object.assign(new Error('Both members must be active and the GH member must have a registered verified wallet.'), { status: 409 });
      }
      if (pair.rows[0].wallet && pair.rows[0].wallet === pair.rows[1].wallet) {
        throw Object.assign(new Error('A member cannot be matched to the same verified wallet, even through another PEERORBIT ID.'), { status: 409 });
      }
    }
    if (!newGh.member_id && !newGh.system_wallet_profile_id) throw Object.assign(new Error('Replacement GH receiver is not a valid member or System ID.'), { status: 409 });
    if (!newGh.member_id) {
      const sw=await client.query('SELECT id,LOWER(wallet_address) AS wallet_address FROM system_wallet_profiles WHERE id=$1 AND active=TRUE FOR UPDATE',[newGh.system_wallet_profile_id]);
      if(!sw.rowCount) throw Object.assign(new Error('Replacement System ID wallet is inactive.'),{status:409});
      const sender=await client.query("SELECT status,LOWER(COALESCE(NULLIF(verified_wallet_address,''),NULLIF(wallet_address,''),'')) AS wallet FROM members WHERE id=$1 FOR UPDATE",[link.sender_id]);
      if(!sender.rowCount || sender.rows[0].status!=='active' || !sender.rows[0].wallet) throw Object.assign(new Error('PH sender must be active with a registered verified wallet.'),{status:409});
      if(sender.rows[0].wallet===sw.rows[0].wallet_address) throw Object.assign(new Error('A member cannot be matched to their own verified wallet.'),{status:409});
    }
    await client.query(`UPDATE gh_requests SET unmatched_balance=unmatched_balance+$1::numeric,status='OPEN' WHERE id=$2`, [link.amount, oldGh.id]);
    await client.query(`UPDATE gh_requests SET unmatched_balance=unmatched_balance-$1::numeric,priority=0,metadata=metadata || jsonb_build_object('requeuedAfter24h',false) WHERE id=$2`, [link.amount, newGh.id]);
    await refreshGhStatus(client, newGh.id);
    await client.query(`UPDATE help_links SET gh_id=$1,receiver_id=$2,system_wallet_profile_id=$3,expires_at=NOW()+($4::int * INTERVAL '1 hour'),status='PENDING',updated_at=NOW() WHERE id=$5`, [newGh.id,newGh.member_id,newGh.system_wallet_profile_id||null,timer,link.id]);
    await audit(client, adminEmail, 'RECEIVER_SWAP', link.id, { oldGhId: oldGh.id, newGhId, oldReceiverId: link.receiver_id, newReceiverId: newGh.member_id, systemWalletProfileId:newGh.system_wallet_profile_id||null, reason: cleanReason });
    return { success: true, linkId: link.id, oldReceiverId: link.receiver_id, newReceiverId: newGh.member_id, systemWalletProfileId:newGh.system_wallet_profile_id||null };
  });
  await flushQueueSafely({ limit: 8 });
  return out;
}

async function swapSender({ linkId, newPhId, adminEmail, blockOldSender = false, reason = '', extendHours: hours }) {
  linkId = requiredId(linkId, 'Link'); newPhId = requiredId(newPhId, 'Replacement PH request');
  const timer = extendHours(hours);
  const cleanReason = String(reason || '').trim().slice(0,500);
  if (!cleanReason) throw Object.assign(new Error('A reason is required for a manual sender swap.'), { status: 400 });
  const out = await withTransaction(async (client) => {
    const lr = await client.query('SELECT * FROM help_links WHERE id=$1 FOR UPDATE', [linkId]);
    const old = lr.rows[0];
    if (!old) throw Object.assign(new Error('Link not found.'), { status: 404 });
    if (!SWAPPABLE_SENDER_STATUSES.includes(old.status)) throw Object.assign(new Error(`Sender swap is not allowed for ${old.status} links.`), { status: 409 });
    const ids = [old.ph_id, newPhId].sort();
    const pr = await client.query('SELECT * FROM ph_requests WHERE id = ANY($1::varchar[]) ORDER BY id FOR UPDATE', [ids]);
    const oldPh = pr.rows.find(x => x.id === old.ph_id), newPh = pr.rows.find(x => x.id === newPhId);
    if (!oldPh || !newPh) throw Object.assign(new Error('Old or replacement PH request not found.'), { status: 404 });
    await assertPhBatchNotReserved(client,oldPh);
    await assertPhBatchNotReserved(client,newPh);
    assertStreakMaintenanceOpen(newPh);
    if (old.ph_id === newPhId) throw Object.assign(new Error('Choose a different PH request.'), { status: 400 });
    if (!['Approved','Confirmed','PARTIALLY_MATCHED'].includes(newPh.status) || !(await hasEnough(client, newPh.unmatched_balance, old.amount))) throw Object.assign(new Error('Replacement PH request is not eligible or has insufficient balance.'), { status: 409 });
    const newCycle = String(newPh.metadata?.streakCycleStart || newPh.created_at || newPh.id);
    const senderExclusion = await client.query(
      'SELECT 1 FROM gh_assignment_exclusions WHERE gh_id=$1 AND ph_member_id=$2 AND ph_cycle_key=$3 LIMIT 1',
      [old.gh_id, newPh.member_id, newCycle]
    );
    if (senderExclusion.rowCount) throw Object.assign(new Error('This GH request cannot be assigned to the same member in the same failed PH cycle.'), { status: 409 });
    if (!newPh.member_id || newPh.member_id === old.receiver_id) throw Object.assign(new Error('Replacement sender cannot be the receiver.'), { status: 409 });
    const newSender = await client.query(`SELECT id,status,LOWER(COALESCE(NULLIF(verified_wallet_address,''),NULLIF(wallet_address,''),'')) AS wallet
      FROM members WHERE id=$1 FOR UPDATE`, [newPh.member_id]);
    if (!newSender.rowCount || newSender.rows[0].status !== 'active' || !newSender.rows[0].wallet) {
      throw Object.assign(new Error('Replacement PH sender must be active and have a registered verified wallet.'), { status: 409 });
    }
    if (old.receiver_id) {
      const pair = await client.query(`SELECT id,status,LOWER(COALESCE(NULLIF(verified_wallet_address,''),NULLIF(wallet_address,''),'')) AS wallet
        FROM members WHERE id=ANY($1::uuid[]) FOR UPDATE`, [[newPh.member_id, old.receiver_id]]);
      const receiverRow = pair.rows.find(r => String(r.id) === String(old.receiver_id));
      if (!receiverRow || receiverRow.status !== 'active' || !receiverRow.wallet) {
        throw Object.assign(new Error('Original GH receiver must be active and have a registered verified wallet.'), { status: 409 });
      }
      if (pair.rowCount === 2 && pair.rows[0].wallet && pair.rows[0].wallet === pair.rows[1].wallet) {
        throw Object.assign(new Error('A member cannot be matched to the same verified wallet, even through another PEERORBIT ID.'), { status: 409 });
      }
    } else if (old.system_wallet_profile_id) {
      const systemWallet = await client.query('SELECT LOWER(wallet_address) AS wallet FROM system_wallet_profiles WHERE id=$1 AND active=TRUE FOR UPDATE',[old.system_wallet_profile_id]);
      if (!systemWallet.rowCount) throw Object.assign(new Error('Original System ID wallet is inactive.'), { status: 409 });
      if (newSender.rows[0].wallet === systemWallet.rows[0].wallet) throw Object.assign(new Error('A member cannot be matched to their own verified wallet.'), { status: 409 });
    }
    // Active/disputed links still hold the old PH reservation. Expired links were
    // already released by the expiry sweep, so never refund them a second time.
    if (old.status !== 'EXPIRED') {
      await client.query('UPDATE ph_requests SET unmatched_balance=unmatched_balance+$1::numeric WHERE id=$2', [old.amount, oldPh.id]);
      await refreshPhStatus(client, oldPh.id);
    }
    await client.query('UPDATE ph_requests SET unmatched_balance=unmatched_balance-$1::numeric WHERE id=$2', [old.amount, newPh.id]);
    await refreshPhStatus(client, newPh.id);

    // Expiry releases the receiver's GH reservation back to the queue. Re-reserve
    // it here before assigning a replacement sender.
    if (old.status === 'EXPIRED') {
      const ghResult = await client.query('SELECT * FROM gh_requests WHERE id=$1 FOR UPDATE', [old.gh_id]);
      const gh = ghResult.rows[0];
      if (!gh || gh.status !== 'OPEN' || !(await hasEnough(client, gh.unmatched_balance, old.amount))) {
        throw Object.assign(new Error('Receiver GH request no longer has enough available balance for replacement.'), { status: 409 });
      }
      await client.query(`UPDATE gh_requests SET unmatched_balance=unmatched_balance-$1::numeric,priority=0,metadata=metadata || jsonb_build_object('requeuedAfter24h',false) WHERE id=$2`, [old.amount, old.gh_id]);
      await refreshGhStatus(client, old.gh_id);
    }
    await client.query("UPDATE help_links SET status='SWAPPED' WHERE id=$1", [old.id]);
    if (blockOldSender) await client.query("UPDATE members SET status='blocked',updated_at=NOW() WHERE id=$1", [old.sender_id]);
    const inserted = await client.query(
      `INSERT INTO help_links(ph_id,gh_id,sender_id,receiver_id,system_wallet_profile_id,amount,status,expires_at)
       VALUES($1,$2,$3,$4,$5,$6::numeric,'PENDING',NOW()+INTERVAL '24 hours') RETURNING *`,
      [newPh.id, old.gh_id, newPh.member_id, old.receiver_id, old.system_wallet_profile_id||null, old.amount]
    );
    const newAssigned = await client.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total
      FROM help_links WHERE ph_id=$1 AND status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')`, [newPh.id]);
    if (Number(newAssigned.rows[0].total) >= Number(newPh.amount)) {
      const paymentDeadline = newPh.ph_payment_deadline_at ? new Date(newPh.ph_payment_deadline_at) : getPhPaymentDeadline(newPh);
      await client.query(`UPDATE ph_requests SET recipient_details_visible_at=COALESCE(recipient_details_visible_at,NOW()),
        ph_payment_deadline_at=COALESCE(ph_payment_deadline_at,$2::timestamptz),
        status='Awaiting PH Payment' WHERE id=$1 AND payment_sent_at IS NULL AND expired_at IS NULL`, [newPh.id, paymentDeadline]);
    }
    await audit(client, adminEmail, 'SENDER_SWAP', old.id, { replacementLinkId: inserted.rows[0].id, oldPhId: old.ph_id, newPhId, oldSenderId: old.sender_id, newSenderId: newPh.member_id, blockOldSender, reason: cleanReason });
    return { success: true, oldLinkId: old.id, newLink: inserted.rows[0] };
  });
  await flushQueueSafely({ limit: 8 });
  return out;
}

async function sweepExpiredLinks({ limit = 100, adminEmail = 'system' } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const result = await withTransaction(async (client) => {
    // 0. Zero-streak UNMATCHED PH rollover at 12:00 AM IST:
    // If a zero-streak PH had NO GH link assigned before midnight, keep it in
    // the queue with its reserved PIN and give it a fresh window until the next
    // 12:00 AM IST (still no grace period).
    const nowMs = Date.now();
    const freshCycleStartIso = new Date(getCurrentIstMidnightMs(nowMs)).toISOString();
    const freshDeadlineIso = new Date(getNextIstMidnightMs(nowMs)).toISOString();
    const rolledOver = await client.query(
      `UPDATE ph_requests p
       SET ph_payment_deadline_at = $2::timestamptz,
           metadata = COALESCE(p.metadata, '{}'::jsonb) || jsonb_build_object(
             'streakCycleStart', $1::text,
             'zeroStreakRolledOverAt', NOW(),
             'zeroStreakRolloverCount', COALESCE((p.metadata->>'zeroStreakRolloverCount')::int, 0) + 1
           )
       WHERE p.metadata->>'zeroStreakNoGrace' = 'true'
         AND p.payment_sent_at IS NULL
         AND p.payment_tx_hash IS NULL
         AND p.expired_at IS NULL
         AND p.status IN ('Pending Approval','Approved','Confirmed','PARTIALLY_MATCHED')
         AND NOT EXISTS (
           SELECT 1 FROM help_links l
           WHERE l.ph_id = p.id AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')
         )
         AND (
           (p.ph_payment_deadline_at IS NOT NULL AND p.ph_payment_deadline_at <= NOW())
           OR (p.metadata->>'streakCycleStart' IS NOT NULL
               AND (p.metadata->>'streakCycleStart')::timestamptz + INTERVAL '24 hours' <= NOW())
         )
       RETURNING p.id`,
      [freshCycleStartIso, freshDeadlineIso]
    );
    const zeroStreakRolledOver = rolledOver.rowCount || 0;

    // expires_at is the independent 24-hour GH assignment validity window.
    // ph_payment_deadline_at is the separate daily-streak + 24-hour PH grace deadline
    // (or strict 12:00 AM IST for zero-streak accounts).
    const expired = await client.query(
      `SELECT l.*, p.ph_payment_deadline_at, p.payment_sent_at, p.payment_tx_hash,
              ((p.ph_payment_deadline_at IS NOT NULL AND p.ph_payment_deadline_at <= NOW()) OR
               (p.metadata->>'streakCycleStart' IS NOT NULL AND
                (p.metadata->>'streakCycleStart')::timestamptz +
                  CASE WHEN p.metadata->>'zeroStreakNoGrace' = 'true' THEN INTERVAL '24 hours' ELSE INTERVAL '48 hours' END <= NOW())) AS ph_window_expired,
              (p.metadata->>'zeroStreakNoGrace' = 'true') AS is_zero_streak_no_grace
       FROM help_links l
       JOIN ph_requests p ON p.id=l.ph_id
       WHERE l.status IN ('PENDING','SLIP_UPLOADED')
         AND (l.expires_at <= NOW()
              OR (p.ph_payment_deadline_at IS NOT NULL AND p.ph_payment_deadline_at <= NOW())
              OR (p.metadata->>'streakCycleStart' IS NOT NULL AND
                  (p.metadata->>'streakCycleStart')::timestamptz +
                    CASE WHEN p.metadata->>'zeroStreakNoGrace' = 'true' THEN INTERVAL '24 hours' ELSE INTERVAL '48 hours' END <= NOW()))
         AND p.payment_sent_at IS NULL
         AND (p.payment_batch_intent_id IS NULL OR NOT EXISTS (
           SELECT 1 FROM ph_payment_batch_intents bi WHERE bi.id=p.payment_batch_intent_id
             AND (bi.status='SUBMITTED' OR (bi.status='PREPARED' AND bi.expires_at>NOW()))
         ))
       ORDER BY COALESCE(LEAST(l.expires_at, p.ph_payment_deadline_at), (p.metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours', l.expires_at), l.id
       LIMIT $1
       FOR UPDATE OF l SKIP LOCKED`, [safeLimit]
    );

    let processed = 0;
    let phExpired = 0;
    let ghRequeued = 0;

    for (const link of expired.rows) {
      // Lock PH then GH rows and re-check payment/deadline after acquiring locks.
      const phResult = await client.query(
        `SELECT id, member_id, amount, status, metadata, created_at, ph_payment_deadline_at,
                payment_sent_at, payment_tx_hash, expired_at, payment_batch_intent_id
         FROM ph_requests WHERE id=$1 FOR UPDATE`, [link.ph_id]
      );
      const ph = phResult.rows[0];
      const ghResult = await client.query(
        `SELECT id, status, unmatched_balance, priority, metadata
         FROM gh_requests WHERE id=$1 FOR UPDATE`, [link.gh_id]
      );
      const gh = ghResult.rows[0];

      // A concurrent payment confirmation or active batch authorization wins over expiry.
      if (!ph || ph.payment_sent_at || ph.payment_tx_hash || link.status === 'COMPLETED') continue;
      if (ph.payment_batch_intent_id) {
        const activeIntent=await client.query(`SELECT status,expires_at FROM ph_payment_batch_intents WHERE id=$1 FOR UPDATE`,[ph.payment_batch_intent_id]);
        const intent=activeIntent.rows[0];
        if(intent && (intent.status==='SUBMITTED' || (intent.status==='PREPARED' && new Date(intent.expires_at).getTime()>Date.now()))) continue;
        await client.query(`UPDATE ph_requests SET payment_batch_intent_id=NULL WHERE id=$1 AND payment_batch_intent_id=$2`,[ph.id,ph.payment_batch_intent_id]);
      }

      const parentDeadlinePassed = Boolean(link.ph_window_expired);

      if (!parentDeadlinePassed) {
        await client.query(
          'UPDATE ph_requests SET unmatched_balance=unmatched_balance+$1::numeric WHERE id=$2 AND payment_sent_at IS NULL AND expired_at IS NULL',
          [link.amount, link.ph_id]
        );
        await refreshPhStatus(client, link.ph_id);
      } else {
        const zeroStreakExpiry = Boolean(link.is_zero_streak_no_grace || isZeroStreakPh(ph));
        await client.query(
          `UPDATE ph_requests
           SET status='EXPIRED', expired_at=COALESCE(expired_at,NOW()), unmatched_balance=0,
               metadata=metadata || jsonb_build_object(
                 'expiryReason',$2::text,'expiredAt',NOW()
               )
           WHERE id=$1 AND payment_sent_at IS NULL`,
          [link.ph_id, zeroStreakExpiry ? 'ZERO_STREAK_MIDNIGHT_EXPIRED' : 'PH_PAYMENT_WINDOW_EXPIRED']
        );
        const pinId = ph.metadata?.pinId;
        if (pinId) {
          await client.query(
            `UPDATE pin_purchases SET status='BURNED'
             WHERE id=$1 AND member_id=$2 AND status NOT IN ('CONSUMED','BURNED')`,
            [pinId, ph.member_id]
          );
          await client.query(
            `INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id)
             SELECT $1::varchar(80),$2::uuid,'BURNED',$3::varchar(80)
             WHERE NOT EXISTS (
               SELECT 1 FROM pin_wallet_ledger WHERE pin_id=$1::varchar(80) AND event_type='BURNED'
             )`,
            [pinId, ph.member_id, ph.id]
          );
        }
        if (zeroStreakExpiry && ph.metadata?.streakCycleId) {
          await client.query(
            `UPDATE ph_streak_daily_cycles
             SET status='MISSED'
             WHERE id=$1::uuid AND member_id=$2::uuid AND status='PENDING' AND completed_quantity < commitment_total`,
            [ph.metadata.streakCycleId, ph.member_id]
          );
        }
      }

      const zeroStreakExpiry = Boolean(link.is_zero_streak_no_grace || isZeroStreakPh(ph));
      const expiryReasonTag = parentDeadlinePassed
        ? (zeroStreakExpiry ? 'ZERO_STREAK_MIDNIGHT' : 'PH_GRACE_DEADLINE')
        : 'GH_ASSIGNMENT_24H';

      if (gh && !['COMPLETED','CANCELLED'].includes(String(gh.status || '').toUpperCase())) {
        const reopened = await client.query(
          `UPDATE gh_requests
           SET unmatched_balance=unmatched_balance+$1::numeric,
               status='OPEN',
               priority=32767,
               metadata=metadata || jsonb_build_object(
                 'requeuedAfter24h',true,
                 'requeuedAt',NOW(),
                 'requeuedFromLinkId',$3::text,
                 'requeuedReason',$4::text
               )
           WHERE id=$2 AND status NOT IN ('COMPLETED','CANCELLED')
           RETURNING id`,
          [link.amount, link.gh_id, String(link.id), expiryReasonTag]
        );
        if (reopened.rowCount) ghRequeued++;
      }

      if (ph?.member_id) {
        const cycleKey = String(ph.metadata?.streakCycleStart || ph.created_at || ph.id);
        await client.query(
          `INSERT INTO gh_assignment_exclusions(gh_id,ph_member_id,ph_cycle_key,failed_ph_id,reason)
           VALUES($1,$2,$3,$4,'ASSIGNMENT_EXPIRED')
           ON CONFLICT(gh_id,ph_member_id,ph_cycle_key) DO NOTHING`,
          [link.gh_id, ph.member_id, cycleKey, ph.id]
        );
      }
      await client.query(
        `UPDATE help_links SET status='EXPIRED',updated_at=NOW()
         WHERE id=$1 AND status IN ('PENDING','SLIP_UPLOADED')`, [link.id]
      );
      // Never block member accounts on PH expiry. Zero-streak accounts stay active
      // after midnight PH expiry (matched PIN burns & GH re-queues). Streak 1+
      // accounts stay active too so they can open the Restore Streak window and
      // pay the restore fee (or reset to 0 automatically after 24 hours).
      const shouldBlockSender = false;
      await audit(client, adminEmail, 'LINK_EXPIRED_REQUEUED', link.id, {
        phId: link.ph_id, ghId: link.gh_id, amount: link.amount,
        senderBlocked: shouldBlockSender, parentDeadlineExpired: parentDeadlinePassed,
        expiryType: expiryReasonTag
      });
      processed++;
      if (parentDeadlinePassed) phExpired++;
    }

    // Recover legacy links that older builds marked EXPIRED directly from the
    // member activity endpoint before releasing the reserved GH amount. Only
    // links without our requeue audit event are eligible, so this runs once.
    const legacyExpired = await client.query(
      `SELECT l.*
       FROM help_links l
       JOIN ph_requests p ON p.id=l.ph_id
       WHERE l.status='EXPIRED'
         AND p.payment_sent_at IS NULL
         AND p.expired_at IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM link_swap_logs a
           WHERE a.link_id=l.id AND a.action IN ('LINK_EXPIRED_REQUEUED','LINK_EXPIRED_REQUEUED_LEGACY_RECOVERY')
         )
       ORDER BY l.updated_at,l.id
       LIMIT $1
       FOR UPDATE OF l SKIP LOCKED`,
      [safeLimit]
    );
    for (const link of legacyExpired.rows) {
      const ghResult = await client.query(
        `SELECT id,status FROM gh_requests WHERE id=$1 FOR UPDATE`, [link.gh_id]
      );
      const gh = ghResult.rows[0];
      if (gh && !['COMPLETED','CANCELLED'].includes(String(gh.status || '').toUpperCase())) {
        const reopened = await client.query(
          `UPDATE gh_requests
           SET unmatched_balance=unmatched_balance+$1::numeric,status='OPEN',priority=32767,
               metadata=metadata || jsonb_build_object(
                 'requeuedAfter24h',true,'requeuedAt',NOW(),'requeuedFromLinkId',$3::text
               )
           WHERE id=$2 AND status NOT IN ('COMPLETED','CANCELLED')
           RETURNING id`,
          [link.amount,link.gh_id,String(link.id)]
        );
        if (reopened.rowCount) ghRequeued++;
      }
      await audit(client,adminEmail,'LINK_EXPIRED_REQUEUED_LEGACY_RECOVERY',link.id,{
        phId:link.ph_id,ghId:link.gh_id,amount:link.amount,legacyRecovery:true
      });
      processed++;
    }

    // Expire PH payment windows even if they have no remaining active link row.
    // This is also idempotent and burns the linked PIN once.
    const orphanExpiredPh = await client.query(
      `SELECT id,member_id,metadata FROM ph_requests
       WHERE payment_sent_at IS NULL AND payment_tx_hash IS NULL AND expired_at IS NULL
         AND ((ph_payment_deadline_at IS NOT NULL AND ph_payment_deadline_at <= NOW()) OR
              (metadata->>'streakCycleStart' IS NOT NULL AND
               (metadata->>'streakCycleStart')::timestamptz +
                 CASE WHEN metadata->>'zeroStreakNoGrace' = 'true' THEN INTERVAL '24 hours' ELSE INTERVAL '48 hours' END <= NOW()))
         AND NOT EXISTS (SELECT 1 FROM help_links l WHERE l.ph_id=ph_requests.id AND l.status IN ('PENDING','SLIP_UPLOADED'))
         AND (
           COALESCE(metadata->>'zeroStreakNoGrace','false') <> 'true'
           OR EXISTS (SELECT 1 FROM help_links l WHERE l.ph_id=ph_requests.id)
         )
         AND (payment_batch_intent_id IS NULL OR NOT EXISTS (
           SELECT 1 FROM ph_payment_batch_intents bi WHERE bi.id=ph_requests.payment_batch_intent_id
             AND (bi.status='SUBMITTED' OR (bi.status='PREPARED' AND bi.expires_at>NOW()))
         ))
       ORDER BY COALESCE(ph_payment_deadline_at,(metadata->>'streakCycleStart')::timestamptz + INTERVAL '48 hours'),id
       LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [Math.max(1, safeLimit - processed)]
    );
    for (const ph of orphanExpiredPh.rows) {
      const zeroStreakExpiry = isZeroStreakPh(ph);
      await client.query(
        `UPDATE ph_requests
         SET status='EXPIRED',expired_at=NOW(),unmatched_balance=0,
             metadata=metadata || jsonb_build_object(
               'expiryReason',$2::text,'expiredAt',NOW()
             )
         WHERE id=$1 AND payment_sent_at IS NULL AND expired_at IS NULL`,
        [ph.id, zeroStreakExpiry ? 'ZERO_STREAK_MIDNIGHT_EXPIRED' : 'PH_PAYMENT_WINDOW_EXPIRED']
      );
      const pinId = ph.metadata?.pinId;
      if (pinId) {
        await client.query(
          `UPDATE pin_purchases SET status='BURNED'
           WHERE id=$1 AND member_id=$2 AND status NOT IN ('CONSUMED','BURNED')`,
          [pinId, ph.member_id]
        );
        await client.query(
          `INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id)
           SELECT $1::varchar(80),$2::uuid,'BURNED',$3::varchar(80)
           WHERE NOT EXISTS (SELECT 1 FROM pin_wallet_ledger WHERE pin_id=$1::varchar(80) AND event_type='BURNED')`,
          [pinId, ph.member_id, ph.id]
        );
      }
      if (zeroStreakExpiry && ph.metadata?.streakCycleId) {
        await client.query(
          `UPDATE ph_streak_daily_cycles
           SET status='MISSED'
           WHERE id=$1::uuid AND member_id=$2::uuid AND status='PENDING' AND completed_quantity < commitment_total`,
          [ph.metadata.streakCycleId, ph.member_id]
        );
      }
      phExpired++;
    }

    await client.query(
      "UPDATE gh_requests SET status='OPEN' WHERE status='SCHEDULED' AND eligible_at <= NOW()"
    );

    return { success: true, processed, phExpired, ghRequeued, zeroStreakRolledOver };
  });
  // Immediately try to refill re-queued GH demand with a different eligible PH.
  // The existing scheduled worker remains a retry path if wallet/RPC checks fail.
  if (result.ghRequeued > 0) {
    try {
      result.automaticAssignment = await linkAssignment.processAutomaticAssignments({
        limit: Math.min(safeLimit, 100), actor: `post-expiry:${adminEmail}`
      });
    } catch (error) {
      result.automaticAssignmentError = String(error?.message || 'Automatic GH reassignment could not run.');
    }
  }
  return result;
}

async function assignBatch({ phIds, ghIds, pairs: explicitPairs, adminEmail, reason = '' }) {
  const hasExplicitPairs = Array.isArray(explicitPairs) && explicitPairs.length > 0;
  let normalizedPhIds = [];
  let normalizedGhIds = [];
  let plannedPairs = [];
  let isSplitMode = false;

  if (hasExplicitPairs) {
    if (explicitPairs.length > 50) {
      throw Object.assign(new Error('Assign at most 50 PH pairs at a time.'), { status: 400 });
    }
    const seenPh = new Set();
    const seenGh = new Set();
    for (const entry of explicitPairs) {
      const phId = requiredId(entry?.phId, 'PH request');
      const ghList = Array.isArray(entry?.ghIds) ? entry.ghIds.map(v => requiredId(v, 'GH request')) : [];
      if (ghList.length !== 1 && ghList.length !== 2) {
        throw Object.assign(new Error(`Each PH pair must have exactly 2 GH slots (1a & 1b) or 1 GH for a single match.`), { status: 400 });
      }
      if (seenPh.has(phId)) throw Object.assign(new Error('Duplicate PH selection is not allowed.'), { status: 400 });
      seenPh.add(phId);
      normalizedPhIds.push(phId);
      const splitForThisPh = ghList.length === 2;
      if (splitForThisPh) isSplitMode = true;
      for (const ghId of ghList) {
        if (seenGh.has(ghId)) throw Object.assign(new Error('Duplicate GH selection is not allowed.'), { status: 400 });
        seenGh.add(ghId);
        normalizedGhIds.push(ghId);
        plannedPairs.push({ phId, ghId, splitAmount: splitForThisPh ? 10 : null });
      }
    }
  } else {
    const splitSinglePh = Array.isArray(phIds) && phIds.length === 1 && Array.isArray(ghIds) && ghIds.length === 2;
    const legacyBatch = Array.isArray(phIds) && Array.isArray(ghIds) && phIds.length >= 1 && phIds.length === ghIds.length;
    if ((!splitSinglePh && !legacyBatch) || phIds.length > 100 || ghIds.length > 100) {
      throw Object.assign(new Error('Select equal PH/GH counts, or pair each PH with 2 GH slots (1 → 1a/1b, 2 → 2a/2b).'), { status: 400 });
    }
    normalizedPhIds = phIds.map(v => requiredId(v, 'PH request'));
    normalizedGhIds = ghIds.map(v => requiredId(v, 'GH request'));
    if (new Set(normalizedPhIds).size !== normalizedPhIds.length || new Set(normalizedGhIds).size !== normalizedGhIds.length) {
      throw Object.assign(new Error('Duplicate selections are not allowed.'), { status: 400 });
    }
    isSplitMode = splitSinglePh;
    plannedPairs = splitSinglePh
      ? normalizedGhIds.map(ghId => ({ phId: normalizedPhIds[0], ghId, splitAmount: 10 }))
      : normalizedPhIds.map((phId, i) => ({ phId, ghId: normalizedGhIds[i], splitAmount: null }));
  }

  const cleanReason = String(reason || '').trim().slice(0,500) || 'Manual link assignment';
  const uniquePh = [...new Set(normalizedPhIds)];
  const uniqueGh = [...new Set(normalizedGhIds)];
  const out = await withTransaction(async client => {
    const phRows = await client.query('SELECT * FROM ph_requests WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [uniquePh]);
    const ghRows = await client.query('SELECT * FROM gh_requests WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [uniqueGh]);
    if (phRows.rowCount !== uniquePh.length || ghRows.rowCount !== uniqueGh.length) throw Object.assign(new Error('One or more selected requests could not be found.'), { status: 404 });
    const phMap = new Map(phRows.rows.map(r => [r.id,r]));
    const ghMap = new Map(ghRows.rows.map(r => [r.id,r]));

    // Ensure every split PH (2 GH slots) starts with at least 20 USDT unmatched.
    const splitCountByPh = new Map();
    for (const p of plannedPairs) {
      if (p.splitAmount === 10) splitCountByPh.set(p.phId, (splitCountByPh.get(p.phId) || 0) + 1);
    }
    for (const [phId, slots] of splitCountByPh.entries()) {
      const ph = phMap.get(phId);
      if (Number(ph.unmatched_balance) < slots * 10) {
        throw Object.assign(new Error(`PH request ${phId} must have at least ${slots * 10} USDT unmatched for a ${slots}-GH split.`), { status: 409 });
      }
    }
    for (const phId of uniquePh) {
      await assertPhBatchNotReserved(client, phMap.get(phId));
    }

    const created = [];
    for (const pair of plannedPairs) {
      const ph=phMap.get(pair.phId), gh=ghMap.get(pair.ghId);
      assertStreakMaintenanceOpen(ph);
      const phBalance = Number(ph.unmatched_balance);
      const ghBalance = Number(gh.unmatched_balance);
      const matchAmount = pair.splitAmount === null ? Math.min(phBalance, ghBalance) : pair.splitAmount;
      if (!['Approved','Confirmed','PARTIALLY_MATCHED'].includes(ph.status) || !Number.isFinite(phBalance) || phBalance <= 0) throw Object.assign(new Error(`PH request ${ph.id} has no eligible unmatched balance.`), { status: 409 });
      if (gh.status!=='OPEN' || new Date(gh.eligible_at||0).getTime()>Date.now() || !Number.isFinite(ghBalance) || ghBalance < matchAmount) throw Object.assign(new Error(`GH request ${gh.id} must have at least ${matchAmount.toFixed(6)} USDT eligible unmatched balance.`), { status: 409 });
      if (phBalance < matchAmount) throw Object.assign(new Error(`PH request ${ph.id} does not have enough unmatched balance for this allocation.`), { status: 409 });
      if (!Number.isFinite(matchAmount) || matchAmount <= 0) throw Object.assign(new Error('The selected PH/GH pair has no matchable balance.'), { status: 409 });
      const matchAmountSql = matchAmount.toFixed(6);
      if (!ph.member_id || (gh.member_id && ph.member_id===gh.member_id)) throw Object.assign(new Error('Invalid PH/GH member pairing.'), { status: 409 });
      if (gh.member_id) {
        const members=await client.query("SELECT id,status,LOWER(COALESCE(NULLIF(verified_wallet_address,''),NULLIF(wallet_address,''),'')) AS wallet_address FROM members WHERE id=ANY($1::uuid[]) FOR UPDATE",[ [ph.member_id,gh.member_id] ]);
        if(members.rowCount!==2 || members.rows.some(m=>m.status!=='active') || !String(members.rows.find(m=>m.id===gh.member_id)?.wallet_address||'').trim()) throw Object.assign(new Error('Both members must be active and the GH user must have a registered wallet.'),{status:409});
        const senderWallet=members.rows.find(m=>m.id===ph.member_id)?.wallet_address||'';
        const receiverWallet=members.rows.find(m=>m.id===gh.member_id)?.wallet_address||'';
        if(senderWallet && senderWallet===receiverWallet) throw Object.assign(new Error('A member cannot be matched to the same verified wallet, even through another PEERORBIT ID.'),{status:409});
      } else {
        if(!gh.system_wallet_profile_id) throw Object.assign(new Error('System GH wallet is missing.'),{status:409});
        const sw=await client.query('SELECT id,LOWER(wallet_address) AS wallet_address FROM system_wallet_profiles WHERE id=$1 AND active=TRUE FOR UPDATE',[gh.system_wallet_profile_id]);
        if(!sw.rowCount) throw Object.assign(new Error('System ID wallet is no longer active.'),{status:409});
        const sender=await client.query("SELECT status,LOWER(COALESCE(NULLIF(verified_wallet_address,''),NULLIF(wallet_address,''),'')) AS wallet FROM members WHERE id=$1 FOR UPDATE",[ph.member_id]);
        if(!sender.rowCount || sender.rows[0].status!=='active' || !sender.rows[0].wallet) throw Object.assign(new Error('PH sender must be active with a registered verified wallet.'),{status:409});
        if(sender.rows[0].wallet===sw.rows[0].wallet_address) throw Object.assign(new Error('A member cannot be matched to their own verified wallet.'),{status:409});
      }
      const cycleKey=String(ph.metadata?.streakCycleStart||ph.created_at||ph.id);
      const anyExcluded=await client.query("SELECT 1 FROM gh_assignment_exclusions WHERE gh_id=$1 AND ph_member_id=$2 AND ph_cycle_key=$3 LIMIT 1",[gh.id,ph.member_id,cycleKey]);
      if(anyExcluded.rowCount) throw Object.assign(new Error('This GH request cannot be reassigned to the same member in the same failed PH cycle.'),{status:409});
      await client.query('UPDATE ph_requests SET unmatched_balance=GREATEST(0,unmatched_balance-$1::numeric) WHERE id=$2',[matchAmountSql,ph.id]);
      await client.query("UPDATE gh_requests SET unmatched_balance=GREATEST(0,unmatched_balance-$1::numeric),priority=0,metadata=(metadata || jsonb_build_object('requeuedAfter24h',false)) - 'requeuedReason',status=CASE WHEN unmatched_balance-$1::numeric<=0 THEN 'MATCHED' ELSE 'OPEN' END WHERE id=$2",[matchAmountSql,gh.id]);
      await refreshPhStatus(client,ph.id);
      const link=await client.query(`INSERT INTO help_links(ph_id,gh_id,sender_id,receiver_id,system_wallet_profile_id,amount,status,expires_at)
        VALUES($1,$2,$3,$4,$5,$6::numeric,'PENDING',NOW()+INTERVAL '24 hours') RETURNING *`,
        [ph.id,gh.id,ph.member_id,gh.member_id,gh.system_wallet_profile_id||null,matchAmountSql]);
      const assigned=await client.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM help_links WHERE ph_id=$1 AND status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')`,[ph.id]);
      if(Number(assigned.rows[0].total)>=Number(ph.amount)) {
         const paymentDeadline=ph.ph_payment_deadline_at?new Date(ph.ph_payment_deadline_at):getPhPaymentDeadline(ph);
         await client.query(`UPDATE ph_requests SET recipient_details_visible_at=COALESCE(recipient_details_visible_at,NOW()),
           ph_payment_deadline_at=COALESCE(ph_payment_deadline_at,$2::timestamptz),status='Awaiting PH Payment'
           WHERE id=$1 AND payment_sent_at IS NULL AND expired_at IS NULL`,[ph.id,paymentDeadline]);
       }
      await audit(client,adminEmail,pair.splitAmount===10?'LINK_SPLIT_ASSIGN':'LINK_BATCH_ASSIGN',link.rows[0].id,{phId:ph.id,ghId:gh.id,amount:matchAmountSql,ghType:gh.gh_type||'PH_USER',multiSplit:hasExplicitPairs,splitSinglePh:pair.splitAmount===10,reason:cleanReason});
      created.push(link.rows[0]);
      ph.unmatched_balance = Math.max(0, phBalance-matchAmount);
      gh.unmatched_balance = Math.max(0, ghBalance-matchAmount);
    }
    const totalAmount = created.reduce((sum, link) => sum + Number(link.amount || 0), 0);
    return {success:true,links:created,assignedCount:created.length,totalAmount:Number(totalAmount.toFixed(6)),split:isSplitMode,pairCount:uniquePh.length};
  });
  await flushQueueSafely({ limit: 15 });
  return out;
}

module.exports = { getQueues, interceptLink, assignBatch, swapReceiver, swapSender, sweepExpiredLinks };
