const { pool } = require('../db');

const ACTIVE_LINK_STATUSES = ['PENDING', 'SLIP_UPLOADED'];
const SWAPPABLE_SENDER_STATUSES = ['PENDING', 'SLIP_UPLOADED', 'EXPIRED', 'DISPUTED'];
const MAX_EXTEND_HOURS = 168;

function requiredId(value, label) {
  const id = String(value ?? '').trim();
  if (!id || id.length > 80) throw Object.assign(new Error(`${label} is required.`), { status: 400 });
  return id;
}
function extendHours(value) {
  const n = value == null ? 24 : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > MAX_EXTEND_HOURS) {
    throw Object.assign(new Error('Timer extension must be between 1 and 168 hours.'), { status: 400 });
  }
  return n;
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

  await pool.query(`WITH expired AS (
      UPDATE ph_requests SET status='EXPIRED',expired_at=NOW(),unmatched_balance=0,
        metadata=metadata || jsonb_build_object('expiryReason','PH_PAYMENT_WINDOW_EXPIRED','expiredAt',NOW())
      WHERE payment_sent_at IS NULL AND expired_at IS NULL AND ph_payment_deadline_at IS NOT NULL AND ph_payment_deadline_at<NOW()
      RETURNING id,member_id,metadata
    ), burned AS (
      UPDATE pin_purchases pp SET status='BURNED' FROM expired e
      WHERE pp.id=e.metadata->>'pinId' AND pp.member_id=e.member_id AND pp.status='REQUESTED'
      RETURNING pp.id,pp.member_id
    ), ledger AS (
      INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id)
      SELECT b.id,b.member_id,'BURNED',e.id FROM burned b JOIN expired e ON e.metadata->>'pinId'=b.id
      WHERE NOT EXISTS(SELECT 1 FROM pin_wallet_ledger pl WHERE pl.pin_id=b.id AND pl.event_type='BURNED')
      RETURNING id
    )
    SELECT id FROM expired`);
  await pool.query("UPDATE gh_requests SET status='OPEN' WHERE status='SCHEDULED' AND eligible_at <= NOW()");
  const [ph, gh, links] = await Promise.all([
    pool.query(
      `SELECT p.id,p.member_id,p.member_name,p.amount,p.unmatched_balance,p.status,p.address,p.created_at,
              m.user_code,m.referral_code,m.wallet_address
       FROM ph_requests p LEFT JOIN members m ON m.id=p.member_id
       WHERE p.status IN ('Approved','Confirmed','PARTIALLY_MATCHED') AND p.unmatched_balance > 0
       ORDER BY p.created_at DESC LIMIT $1`, [Math.min(Math.max(Number(phLimit) || 50, 1), 200)]
    ),
    pool.query(
      `SELECT g.id,g.member_id,g.member_name,g.requested_amount,g.unmatched_balance,g.priority,g.status,g.created_at,
              g.gh_type,g.eligible_at,g.system_wallet_profile_id,g.metadata,
              COALESCE(g.system_id,m.user_code,m.referral_code) AS system_id,
              COALESCE(NULLIF(g.wallet_address,''),NULLIF(m.wallet_address,''),sw.wallet_address,'') AS wallet_address,
              m.user_code,m.referral_code
       FROM gh_requests g
       LEFT JOIN members m ON m.id=g.member_id
       LEFT JOIN system_wallet_profiles sw ON sw.id=g.system_wallet_profile_id
       WHERE g.status='OPEN' AND g.eligible_at <= NOW() AND g.unmatched_balance > 0
       ORDER BY g.priority DESC,g.created_at ASC,g.id ASC LIMIT $1`, [Math.min(Math.max(Number(ghLimit) || 50, 1), 200)]
    ),
    pool.query(
      `SELECT l.id,l.ph_id,l.gh_id,l.sender_id,l.receiver_id,l.system_wallet_profile_id,l.amount,l.status,l.expires_at,l.created_at,
              l.slip_url,p.payment_sent_at AS ph_completed_at,p.created_at AS ph_requested_at,p.status AS ph_status,
              sp.member_name AS sender_name,COALESCE(gp.member_name, 'System ID: '||sw.system_id) AS receiver_name,
              gp.gh_type,COALESCE(gp.system_id,gm.user_code,gm.referral_code) AS system_id,COALESCE(NULLIF(gp.wallet_address,''),NULLIF(gm.wallet_address,''),sw.wallet_address,'') AS wallet_address
       FROM help_links l
       LEFT JOIN ph_requests p ON p.id=l.ph_id
       LEFT JOIN ph_requests sp ON sp.id=l.ph_id
       LEFT JOIN gh_requests gp ON gp.id=l.gh_id
       LEFT JOIN members gm ON gm.id=l.receiver_id
       LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
       ORDER BY l.created_at DESC LIMIT 1000`
    )
  ]);
  return { phRequests: ph.rows, ghRequests: gh.rows, links: links.rows };
}

async function interceptLink({ phId, ghId, amount, adminEmail, extendHours: hours }) {
  phId = requiredId(phId, 'PH request'); ghId = requiredId(ghId, 'GH request');
  const matchAmount = amountString(amount); const timer = extendHours(hours);
  if (phId === ghId) throw Object.assign(new Error('PH and GH request IDs must be different.'), { status: 400 });
  return withTransaction(async (client) => {
    const phResult = await client.query('SELECT * FROM ph_requests WHERE id=$1 FOR UPDATE', [phId]);
    const ghResult = await client.query('SELECT * FROM gh_requests WHERE id=$1 FOR UPDATE', [ghId]);
    const ph = phResult.rows[0], gh = ghResult.rows[0];
    if (!ph) throw Object.assign(new Error('PH request not found.'), { status: 404 });
    if (!gh) throw Object.assign(new Error('GH request not found.'), { status: 404 });
    if (!['Approved','Confirmed','PARTIALLY_MATCHED'].includes(ph.status) || !(await hasEnough(client, ph.unmatched_balance, matchAmount))) throw Object.assign(new Error('PH request is not eligible or has insufficient unmatched balance.'), { status: 409 });
    if (gh.status !== 'OPEN' || new Date(gh.eligible_at || 0).getTime() > Date.now() || !(await hasEnough(client, gh.unmatched_balance, matchAmount))) throw Object.assign(new Error('GH request is not open or has insufficient unmatched balance.'), { status: 409 });
    if (!ph.member_id) throw Object.assign(new Error('PH sender must be a valid member.'), { status: 409 });
    if (gh.member_id && ph.member_id === gh.member_id) throw Object.assign(new Error('Sender cannot be matched to themselves.'), { status: 409 });
    if (!gh.member_id && !gh.system_wallet_profile_id) throw Object.assign(new Error('GH receiver must be a member or an active System ID wallet.'), { status: 409 });
    const memberIds = gh.member_id ? [ph.member_id, gh.member_id] : [ph.member_id];
    const members = await client.query('SELECT id,status,wallet_address FROM members WHERE id = ANY($1::uuid[]) FOR UPDATE', [memberIds]);
    if (members.rowCount !== memberIds.length || members.rows.some(m => m.status !== 'active')) throw Object.assign(new Error('PH sender and member receiver must be active.'), { status: 409 });
    if (gh.member_id && !String(members.rows.find(m => m.id === gh.member_id)?.wallet_address || '').trim()) throw Object.assign(new Error('The assigned GH member must register a wallet address before receiving PH.'), { status: 409 });
    if (!gh.member_id) { const sw = await client.query('SELECT id FROM system_wallet_profiles WHERE id=$1 AND active=TRUE FOR UPDATE',[gh.system_wallet_profile_id]); if(!sw.rowCount) throw Object.assign(new Error('System ID wallet is no longer active.'),{status:409}); }
    await client.query('UPDATE ph_requests SET unmatched_balance=unmatched_balance-$1::numeric WHERE id=$2', [matchAmount, phId]);
    await client.query(`UPDATE gh_requests SET unmatched_balance=unmatched_balance-$1::numeric,priority=0,metadata=metadata || jsonb_build_object('requeuedAfter24h',false) WHERE id=$2`, [matchAmount, ghId]);
    await refreshPhStatus(client, phId); await refreshGhStatus(client, ghId);
    const inserted = await client.query(
      `INSERT INTO help_links(ph_id,gh_id,sender_id,receiver_id,system_wallet_profile_id,amount,status,expires_at)
       VALUES($1,$2,$3,$4,$5,$6::numeric,'PENDING',NOW()+($7::int * INTERVAL '1 hour')) RETURNING *`,
      [phId, ghId, ph.member_id, gh.member_id, gh.system_wallet_profile_id || null, matchAmount, timer]
    );
    // Start the member's 24-hour PH payment window only when the complete PH
    // amount has been assigned and recipient details can be displayed.
    const assigned = await client.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM help_links WHERE ph_id=$1 AND status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')`, [phId]);
    if (Number(assigned.rows[0].total) >= Number(ph.amount)) {
      await client.query(`UPDATE ph_requests SET recipient_details_visible_at=COALESCE(recipient_details_visible_at,NOW()),
        ph_payment_deadline_at=COALESCE(ph_payment_deadline_at,NOW()+INTERVAL '24 hours'),
        status=CASE WHEN status IN ('Approved','PARTIALLY_MATCHED','Matched') THEN 'Awaiting PH Payment' ELSE status END
        WHERE id=$1 AND payment_sent_at IS NULL AND expired_at IS NULL`, [phId]);
    }
    await audit(client, adminEmail, 'INTERCEPT_CREATE', inserted.rows[0].id, { phId, ghId, amount: matchAmount });
    return { success: true, link: inserted.rows[0] };
  });
}

async function swapReceiver({ linkId, newGhId, adminEmail, reason = '', extendHours: hours }) {
  linkId = requiredId(linkId, 'Link'); newGhId = requiredId(newGhId, 'Replacement GH request');
  const timer = extendHours(hours);
  return withTransaction(async (client) => {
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
    if (newGh.member_id && newGh.member_id === link.sender_id) throw Object.assign(new Error('Sender cannot be matched to themselves.'), { status: 409 });
    if (!newGh.member_id && !newGh.system_wallet_profile_id) throw Object.assign(new Error('Replacement GH receiver is not a valid member or System ID.'), { status: 409 });
    if (!newGh.member_id) { const sw=await client.query('SELECT id FROM system_wallet_profiles WHERE id=$1 AND active=TRUE FOR UPDATE',[newGh.system_wallet_profile_id]); if(!sw.rowCount) throw Object.assign(new Error('Replacement System ID wallet is inactive.'),{status:409}); }
    await client.query(`UPDATE gh_requests SET unmatched_balance=unmatched_balance+$1::numeric,status='OPEN' WHERE id=$2`, [link.amount, oldGh.id]);
    await client.query(`UPDATE gh_requests SET unmatched_balance=unmatched_balance-$1::numeric,priority=0,metadata=metadata || jsonb_build_object('requeuedAfter24h',false) WHERE id=$2`, [link.amount, newGh.id]);
    await refreshGhStatus(client, newGh.id);
    await client.query(`UPDATE help_links SET gh_id=$1,receiver_id=$2,system_wallet_profile_id=$3,expires_at=NOW()+($4::int * INTERVAL '1 hour'),status='PENDING',updated_at=NOW() WHERE id=$5`, [newGh.id,newGh.member_id,newGh.system_wallet_profile_id||null,timer,link.id]);
    await audit(client, adminEmail, 'RECEIVER_SWAP', link.id, { oldGhId: oldGh.id, newGhId, oldReceiverId: link.receiver_id, newReceiverId: newGh.member_id, systemWalletProfileId:newGh.system_wallet_profile_id||null, reason: String(reason).slice(0,500) });
    return { success: true, linkId: link.id, oldReceiverId: link.receiver_id, newReceiverId: newGh.member_id, systemWalletProfileId:newGh.system_wallet_profile_id||null };
  });
}

async function swapSender({ linkId, newPhId, adminEmail, blockOldSender = false, reason = '', extendHours: hours }) {
  linkId = requiredId(linkId, 'Link'); newPhId = requiredId(newPhId, 'Replacement PH request');
  const timer = extendHours(hours);
  return withTransaction(async (client) => {
    const lr = await client.query('SELECT * FROM help_links WHERE id=$1 FOR UPDATE', [linkId]);
    const old = lr.rows[0];
    if (!old) throw Object.assign(new Error('Link not found.'), { status: 404 });
    if (!SWAPPABLE_SENDER_STATUSES.includes(old.status)) throw Object.assign(new Error(`Sender swap is not allowed for ${old.status} links.`), { status: 409 });
    const ids = [old.ph_id, newPhId].sort();
    const pr = await client.query('SELECT * FROM ph_requests WHERE id = ANY($1::varchar[]) ORDER BY id FOR UPDATE', [ids]);
    const oldPh = pr.rows.find(x => x.id === old.ph_id), newPh = pr.rows.find(x => x.id === newPhId);
    if (!oldPh || !newPh) throw Object.assign(new Error('Old or replacement PH request not found.'), { status: 404 });
    if (old.ph_id === newPhId) throw Object.assign(new Error('Choose a different PH request.'), { status: 400 });
    if (!['Approved','Confirmed','PARTIALLY_MATCHED'].includes(newPh.status) || !(await hasEnough(client, newPh.unmatched_balance, old.amount))) throw Object.assign(new Error('Replacement PH request is not eligible or has insufficient balance.'), { status: 409 });
    if (!newPh.member_id || newPh.member_id === old.receiver_id) throw Object.assign(new Error('Replacement sender cannot be the receiver.'), { status: 409 });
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
       VALUES($1,$2,$3,$4,$5,$6::numeric,'PENDING',NOW()+($7::int * INTERVAL '1 hour')) RETURNING *`,
      [newPh.id, old.gh_id, newPh.member_id, old.receiver_id, old.system_wallet_profile_id||null, old.amount, timer]
    );
    await audit(client, adminEmail, 'SENDER_SWAP', old.id, { replacementLinkId: inserted.rows[0].id, oldPhId: old.ph_id, newPhId, oldSenderId: old.sender_id, newSenderId: newPh.member_id, blockOldSender, reason: String(reason).slice(0,500) });
    return { success: true, oldLinkId: old.id, newLink: inserted.rows[0] };
  });
}

async function sweepExpiredLinks({ limit = 100, adminEmail = 'system' } = {}) {
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  return withTransaction(async (client) => {
    const expired = await client.query(
      `SELECT l.* FROM help_links l JOIN ph_requests p ON p.id=l.ph_id WHERE l.status IN ('PENDING','SLIP_UPLOADED') AND
         (l.expires_at <= NOW() OR (p.ph_payment_deadline_at IS NOT NULL AND p.ph_payment_deadline_at <= NOW()))
         AND p.payment_sent_at IS NULL
       ORDER BY LEAST(l.expires_at,COALESCE(p.ph_payment_deadline_at,l.expires_at)) ASC
       LIMIT $1 FOR UPDATE OF l SKIP LOCKED`, [safeLimit]
    );
    let processed = 0;
    for (const link of expired.rows) {
      // Lock queue rows in a consistent PH-then-GH order before releasing reservations.
      const ph = await client.query('SELECT id FROM ph_requests WHERE id=$1 FOR UPDATE', [link.ph_id]);
      const gh = await client.query('SELECT id FROM gh_requests WHERE id=$1 FOR UPDATE', [link.gh_id]);
      if (ph.rowCount) { await client.query('UPDATE ph_requests SET unmatched_balance=unmatched_balance+$1::numeric WHERE id=$2', [link.amount, link.ph_id]); await refreshPhStatus(client, link.ph_id); }
      if (gh.rowCount) {
        await client.query(
          `UPDATE gh_requests
           SET unmatched_balance=unmatched_balance+$1::numeric,
               status='OPEN',
               priority=32767,
               metadata=metadata || jsonb_build_object(
                 'requeuedAfter24h',true,
                 'requeuedAt',NOW(),
                 'requeuedFromLinkId',$3::text
               )
           WHERE id=$2`,
          [link.amount, link.gh_id, String(link.id)]
        );
      }
      await client.query("UPDATE help_links SET status='EXPIRED' WHERE id=$1", [link.id]);
      await client.query("UPDATE members SET status='blocked',updated_at=NOW() WHERE id=$1", [link.sender_id]);
      await audit(client, adminEmail, 'LINK_EXPIRED_REQUEUED', link.id, { phId: link.ph_id, ghId: link.gh_id, amount: link.amount, senderBlocked: true });
      processed++;
    }
    return { success: true, processed };
  });
}


async function assignBatch({ phIds, ghIds, adminEmail }) {
  if (!Array.isArray(phIds) || !Array.isArray(ghIds) || phIds.length < 1 || phIds.length !== ghIds.length || phIds.length > 100) {
    throw Object.assign(new Error('Select the same number of PH and GH requests (1–100 each).'), { status: 400 });
  }
  const uniquePh = [...new Set(phIds.map(v => requiredId(v, 'PH request')))];
  const uniqueGh = [...new Set(ghIds.map(v => requiredId(v, 'GH request')))];
  if (uniquePh.length !== phIds.length || uniqueGh.length !== ghIds.length) throw Object.assign(new Error('Duplicate selections are not allowed.'), { status: 400 });
  return withTransaction(async client => {
    const phRows = await client.query('SELECT * FROM ph_requests WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [uniquePh]);
    const ghRows = await client.query('SELECT * FROM gh_requests WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [uniqueGh]);
    if (phRows.rowCount !== uniquePh.length || ghRows.rowCount !== uniqueGh.length) throw Object.assign(new Error('One or more selected requests could not be found.'), { status: 404 });
    const phMap = new Map(phRows.rows.map(r => [r.id,r]));
    const ghMap = new Map(ghRows.rows.map(r => [r.id,r]));
    const created = [];
    for (let i=0;i<uniquePh.length;i++) {
      const ph=phMap.get(uniquePh[i]), gh=ghMap.get(uniqueGh[i]);
      const phBalance = Number(ph.unmatched_balance);
      const ghBalance = Number(gh.unmatched_balance);
      const matchAmount = Math.min(phBalance, ghBalance);
      if (!['Approved','Confirmed','PARTIALLY_MATCHED'].includes(ph.status) || !Number.isFinite(phBalance) || phBalance <= 0) throw Object.assign(new Error(`PH request ${ph.id} has no eligible unmatched balance.`), { status: 409 });
      if (gh.status!=='OPEN' || new Date(gh.eligible_at||0).getTime()>Date.now() || !Number.isFinite(ghBalance) || ghBalance <= 0) throw Object.assign(new Error(`GH request ${gh.id} has no eligible unmatched balance.`), { status: 409 });
      if (!Number.isFinite(matchAmount) || matchAmount <= 0) throw Object.assign(new Error('The selected PH/GH pair has no matchable balance.'), { status: 409 });
      const matchAmountSql = matchAmount.toFixed(6);
      if (!ph.member_id || (gh.member_id && ph.member_id===gh.member_id)) throw Object.assign(new Error('Invalid PH/GH member pairing.'), { status: 409 });
      if (gh.member_id) {
        const members=await client.query("SELECT id,status,wallet_address FROM members WHERE id=ANY($1::uuid[]) FOR UPDATE",[ [ph.member_id,gh.member_id] ]);
        if(members.rowCount!==2 || members.rows.some(m=>m.status!=='active') || !String(members.rows.find(m=>m.id===gh.member_id)?.wallet_address||'').trim()) throw Object.assign(new Error('Both members must be active and the GH user must have a registered wallet.'),{status:409});
      } else {
        if(!gh.system_wallet_profile_id) throw Object.assign(new Error('System GH wallet is missing.'),{status:409});
        const sw=await client.query('SELECT id FROM system_wallet_profiles WHERE id=$1 AND active=TRUE FOR UPDATE',[gh.system_wallet_profile_id]);
        if(!sw.rowCount) throw Object.assign(new Error('System ID wallet is no longer active.'),{status:409});
      }
      await client.query('UPDATE ph_requests SET unmatched_balance=GREATEST(0,unmatched_balance-$1::numeric) WHERE id=$2',[matchAmountSql,ph.id]);
      await client.query("UPDATE gh_requests SET unmatched_balance=GREATEST(0,unmatched_balance-$1::numeric),priority=0,metadata=metadata || jsonb_build_object('requeuedAfter24h',false),status=CASE WHEN unmatched_balance-$1::numeric<=0 THEN 'MATCHED' ELSE 'OPEN' END WHERE id=$2",[matchAmountSql,gh.id]);
      await refreshPhStatus(client,ph.id);
      const link=await client.query(`INSERT INTO help_links(ph_id,gh_id,sender_id,receiver_id,system_wallet_profile_id,amount,status,expires_at)
        VALUES($1,$2,$3,$4,$5,$6::numeric,'PENDING',NOW()+INTERVAL '24 hours') RETURNING *`,
        [ph.id,gh.id,ph.member_id,gh.member_id,gh.system_wallet_profile_id||null,matchAmountSql]);
      const assigned=await client.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM help_links WHERE ph_id=$1 AND status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')`,[ph.id]);
      if(Number(assigned.rows[0].total)>=Number(ph.amount)) await client.query(`UPDATE ph_requests SET recipient_details_visible_at=COALESCE(recipient_details_visible_at,NOW()),ph_payment_deadline_at=COALESCE(ph_payment_deadline_at,NOW()+INTERVAL '24 hours'),status='Awaiting PH Payment' WHERE id=$1 AND payment_sent_at IS NULL AND expired_at IS NULL`,[ph.id]);
      await audit(client,adminEmail,'LINK_BATCH_ASSIGN',link.rows[0].id,{phId:ph.id,ghId:gh.id,amount:matchAmountSql,ghType:gh.gh_type||'PH_USER'});
      created.push(link.rows[0]);
    }
    const totalAmount = created.reduce((sum, link) => sum + Number(link.amount || 0), 0);
    return {success:true,links:created,assignedCount:created.length,totalAmount:Number(totalAmount.toFixed(6))};
  });
}

module.exports = { getQueues, interceptLink, assignBatch, swapReceiver, swapSender, sweepExpiredLinks };
