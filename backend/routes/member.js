const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { requireAuth } = require('../auth');
const { generateId } = require('../idGenerator');
const { recordCompletedPhIncome } = require('../services/commissionEngine');
const { sweepExpiredLinks } = require('../services/linkSwap');
const blockchain = require('../services/peergoldBlockchain');
const { getActivePinWallet } = require('../services/pinWalletRotation');
const router = express.Router();

router.use(requireAuth);
// Dashboard reads are available without wallet linking. Any member mutation
// (PH/GH, PIN transfers, payment confirmations, etc.) requires the linked wallet.
const { requireVerifiedWallet } = require("../middleware/requireVerifiedWallet");
router.use((req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return next();
  return requireVerifiedWallet(req, res, next);
});
const id = (prefix) => generateId(prefix === 'PGPIN' ? 'PIN' : prefix.startsWith('GH') ? 'GH' : prefix);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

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
const getPlatformSettings = async (db=pool) => { const r=await db.query("SELECT value FROM app_settings WHERE key='platform_settings'"); const v=r.rows[0]?.value||{}; const days=Array.isArray(v.ghInstallmentDays)&&v.ghInstallmentDays.length===2?v.ghInstallmentDays.map(Number):[8,16]; return {pinPrice:Number(v.pinPrice??5),dailyPhLimit:Math.max(1,Math.min(1000,Math.floor(Number(v.dailyPhLimit??10)))),ghInstallmentDays:days,ghDueHours:Math.max(1,Math.min(168,Math.floor(Number(v.ghDueHours??24))))}; };



// Progressive PH streak API. Each upgrade creates an independent qualification group.
router.get('/ph-streak', async (req,res,next) => {
  try {
    const groups = await pool.query(`SELECT id,group_number,ph_quantity,successful_streak_count,qualified_at,created_at
      FROM ph_streak_commitment_groups WHERE member_id=$1 AND status='ACTIVE' ORDER BY group_number`,[req.auth.sub]);
    const total = groups.rows.reduce((n,g)=>n+Number(g.ph_quantity),0);
    // A missed IST cycle enters a separate 24-hour restoration window at midnight.
    if (groups.rowCount) {
      const missed = await pool.query(`INSERT INTO ph_streak_daily_cycles(id,member_id,cycle_date,commitment_total,requested_quantity,status,restoration_deadline_at,restore_available_at,restore_expires_at,break_stage,break_total_ph,break_total_ph_value)
        SELECT gen_random_uuid(),$1::uuid,(NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1,$2,$2,'RESTORATION',
          (((NOW() AT TIME ZONE 'Asia/Kolkata')::date)::timestamp AT TIME ZONE 'Asia/Kolkata') + INTERVAL '24 hours',
          (((NOW() AT TIME ZONE 'Asia/Kolkata')::date)::timestamp AT TIME ZONE 'Asia/Kolkata') + INTERVAL '24 hours',
          (((NOW() AT TIME ZONE 'Asia/Kolkata')::date)::timestamp AT TIME ZONE 'Asia/Kolkata') + INTERVAL '48 hours',
          COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1),0),
          COALESCE((SELECT COUNT(*)::int FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL),0),
          COALESCE((SELECT SUM(amount) FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL),0)
        WHERE EXISTS(SELECT 1 FROM ph_streak_commitment_groups WHERE member_id=$1 AND created_at < ((NOW() AT TIME ZONE 'Asia/Kolkata')::date::timestamp AT TIME ZONE 'Asia/Kolkata'))
          AND NOT EXISTS(SELECT 1 FROM ph_streak_daily_cycles WHERE member_id=$1 AND cycle_date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1)
        ON CONFLICT(member_id,cycle_date) DO NOTHING RETURNING id,break_stage,break_total_ph,break_total_ph_value`,[req.auth.sub,total]);
      if (missed.rowCount) for (const group of groups.rows) await pool.query(`INSERT INTO ph_streak_cycle_groups(cycle_id,group_id) VALUES($1::uuid,$2::uuid) ON CONFLICT DO NOTHING`,[missed.rows[0].id,group.id]);
      await pool.query(`UPDATE ph_streak_daily_cycles SET status='RESTORATION',
        restoration_deadline_at=COALESCE(restoration_deadline_at,(((cycle_date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata') + INTERVAL '24 hours'),
        restore_available_at=COALESCE(restore_available_at,(((cycle_date + 1)::timestamp) AT TIME ZONE 'Asia/Kolkata') + INTERVAL '24 hours'),
        restore_expires_at=COALESCE(restore_expires_at,(((cycle_date + 2)::timestamp) AT TIME ZONE 'Asia/Kolkata') + INTERVAL '24 hours'),
        break_stage=CASE WHEN break_stage=0 THEN COALESCE((SELECT overall_successful_streak_count FROM ph_streak_member_state WHERE member_id=$1),0) ELSE break_stage END,
        break_total_ph=CASE WHEN break_total_ph=0 THEN COALESCE((SELECT COUNT(*)::int FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL),0) ELSE break_total_ph END,
        break_total_ph_value=CASE WHEN break_total_ph_value=0 THEN COALESCE((SELECT SUM(amount) FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL),0) ELSE break_total_ph_value END
        WHERE member_id=$1 AND status='PENDING' AND cycle_date < (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,[req.auth.sub]);
      const restoreState=await pool.query(`SELECT restoration_attempts FROM ph_streak_member_state WHERE member_id=$1::uuid`,[req.auth.sub]);
      const thirdBreakCycle=await pool.query(`SELECT id,break_stage,break_total_ph,break_total_ph_value FROM ph_streak_daily_cycles
        WHERE member_id=$1::uuid AND status='RESTORATION' AND restored_at IS NULL ORDER BY cycle_date DESC LIMIT 1 FOR UPDATE`,[req.auth.sub]);
      if(Number(restoreState.rows[0]?.restoration_attempts||0)>=2 && thirdBreakCycle.rowCount){
        const broken=thirdBreakCycle.rows[0];
        await pool.query(`UPDATE ph_streak_commitment_groups SET status='ARCHIVED' WHERE member_id=$1 AND status='ACTIVE'`,[req.auth.sub]);
        await pool.query(`UPDATE gh_requests SET status='CANCELLED',unmatched_balance=0,metadata=metadata || jsonb_build_object('lapsedByStreakReset',true,'lapsedAt',NOW())
          WHERE member_id=$1 AND gh_type='PH_USER' AND metadata->>'source'='PH_STREAK' AND status NOT IN ('COMPLETED','CANCELLED')`,[req.auth.sub]);
        await pool.query(`UPDATE pin_purchases pp SET status='AVAILABLE' FROM ph_requests p
          WHERE p.member_id=$1 AND p.payment_sent_at IS NULL AND p.payment_tx_hash IS NULL AND p.status NOT IN ('Completed','COMPLETED','EXPIRED')
            AND p.metadata->>'streakCycleId' IS NOT NULL AND p.metadata->>'pinId'=pp.id AND pp.member_id=$1 AND pp.status='REQUESTED'`,[req.auth.sub]);
        await pool.query(`UPDATE ph_requests SET status='EXPIRED',expired_at=COALESCE(expired_at,NOW()),unmatched_balance=0,
          metadata=metadata || jsonb_build_object('lapsedByStreakReset',true,'lapsedAt',NOW())
          WHERE member_id=$1 AND payment_sent_at IS NULL AND payment_tx_hash IS NULL AND status NOT IN ('Completed','COMPLETED','EXPIRED') AND metadata->>'streakCycleId' IS NOT NULL`,[req.auth.sub]);
        await pool.query(`UPDATE ph_streak_member_state SET overall_successful_streak_count=0,last_successful_cycle_date=NULL,streak_active=FALSE,
          last_break_stage=$2,updated_at=NOW() WHERE member_id=$1::uuid`,[req.auth.sub,broken.break_stage]);
        await pool.query(`UPDATE ph_streak_daily_cycles SET status='MISSED' WHERE id=$1::uuid`,[broken.id]);
        await pool.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,event_key,event_type,streak_number,ph_quantity,ph_value,status,details)
          VALUES($1::uuid,$2::uuid,$3,'STREAK_RESET',$4,$5,$6,'RESET',$7::jsonb) ON CONFLICT(event_key) DO NOTHING`,
          [req.auth.sub,broken.id,`streak-reset:${broken.id}`,broken.break_stage,broken.break_total_ph,broken.break_total_ph_value,
            JSON.stringify({reason:'THIRD_BREAK_NO_RESTORATION',historyPreserved:true,unreceivedGhLapsed:true})]);
        groups.rows=[]; groups.rowCount=0;
      }
      // Once the extra 24-hour restoration window expires, the streak is reset.
      // Event, PH, GH and payment rows remain as permanent history.
      const expiredRestore = await pool.query(`SELECT id,break_stage,break_total_ph,break_total_ph_value FROM ph_streak_daily_cycles
        WHERE member_id=$1 AND status='RESTORATION' AND restored_at IS NULL
          AND restore_expires_at IS NOT NULL AND restore_expires_at<=NOW()
        ORDER BY cycle_date DESC LIMIT 1 FOR UPDATE`,[req.auth.sub]);
      if (expiredRestore.rowCount) {
        await pool.query(`UPDATE ph_streak_commitment_groups SET status='ARCHIVED' WHERE member_id=$1 AND status='ACTIVE'`,[req.auth.sub]);
        await pool.query(`UPDATE gh_requests SET status='CANCELLED',unmatched_balance=0,
          metadata=metadata || jsonb_build_object('lapsedByStreakReset',true,'lapsedAt',NOW())
          WHERE member_id=$1 AND gh_type='PH_USER' AND metadata->>'source'='PH_STREAK'
            AND status NOT IN ('COMPLETED','CANCELLED')`,[req.auth.sub]);
        await pool.query(`UPDATE pin_purchases pp SET status='AVAILABLE' FROM ph_requests p
          WHERE p.member_id=$1 AND p.payment_sent_at IS NULL AND p.payment_tx_hash IS NULL AND p.status NOT IN ('Completed','COMPLETED','EXPIRED')
            AND p.metadata->>'streakCycleId' IS NOT NULL AND p.metadata->>'pinId'=pp.id AND pp.member_id=$1 AND pp.status='REQUESTED'`,[req.auth.sub]);
        await pool.query(`UPDATE ph_requests SET status='EXPIRED',expired_at=COALESCE(expired_at,NOW()),unmatched_balance=0,
          metadata=metadata || jsonb_build_object('lapsedByStreakReset',true,'lapsedAt',NOW())
          WHERE member_id=$1 AND payment_sent_at IS NULL AND payment_tx_hash IS NULL AND status NOT IN ('Completed','COMPLETED','EXPIRED') AND metadata->>'streakCycleId' IS NOT NULL`,[req.auth.sub]);
        await pool.query(`UPDATE ph_streak_member_state SET overall_successful_streak_count=0,last_successful_cycle_date=NULL,
          streak_active=FALSE,last_break_stage=$2,updated_at=NOW() WHERE member_id=$1`,[req.auth.sub,expiredRestore.rows[0].break_stage]);
        await pool.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,event_key,event_type,streak_number,ph_quantity,ph_value,status,details)
          VALUES($1::uuid,$2::uuid,$3,'STREAK_RESET',$4,$5,$6,'RESET',$7::jsonb) ON CONFLICT(event_key) DO NOTHING`,
          [req.auth.sub,expiredRestore.rows[0].id,`streak-reset:${expiredRestore.rows[0].id}`,expiredRestore.rows[0].break_stage,expiredRestore.rows[0].break_total_ph,expiredRestore.rows[0].break_total_ph_value,JSON.stringify({reason:'RESTORATION_WINDOW_EXPIRED',historyPreserved:true,unreceivedGhLapsed:true})]);
        await pool.query(`UPDATE ph_streak_daily_cycles SET status='MISSED' WHERE id=$1::uuid`,[expiredRestore.rows[0].id]);
        groups.rows=[]; groups.rowCount=0;
      }
    }
    const current = await pool.query(`SELECT id,cycle_date,commitment_total,completed_quantity,status,restoration_deadline_at,restore_available_at,restore_expires_at,restored_at,break_stage,break_total_ph,break_total_ph_value
      FROM ph_streak_daily_cycles WHERE member_id=$1 ORDER BY cycle_date DESC LIMIT 1`,[req.auth.sub]);
    const memberState=await pool.query(`SELECT overall_successful_streak_count,restoration_attempts,streak_active,last_break_stage FROM ph_streak_member_state WHERE member_id=$1`,[req.auth.sub]);
    const history = await pool.query(`SELECT id,event_type,streak_number,ph_quantity,ph_value,status,transaction_hash,details,created_at
      FROM ph_streak_event_history WHERE member_id=$1
      ORDER BY created_at DESC LIMIT 100`,[req.auth.sub]);
    const timer = await pool.query(`SELECT NOW() AS server_now,
      (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kolkata') + INTERVAL '1 day') AT TIME ZONE 'Asia/Kolkata' AS regular_deadline_at`);
    const totals=await pool.query(`SELECT COUNT(*)::int AS total_ph,COALESCE(SUM(amount),0)::numeric AS total_ph_value FROM ph_requests WHERE member_id=$1 AND payment_sent_at IS NOT NULL`,[req.auth.sub]);
    const restorationWalletResult=await getActivePinWallet(pool).catch(()=>null);
    const activeCycle=current.rows[0]||null;
    const restorationAttempts=Number(memberState.rows[0]?.restoration_attempts||0);
    const restorationFee=restorationAttempts===0?5:10;
    const restoreWindowOpen=Boolean(activeCycle?.restore_available_at && activeCycle?.restore_expires_at && new Date(activeCycle.restore_available_at).getTime()<=Date.now() && new Date(activeCycle.restore_expires_at).getTime()>Date.now() && !activeCycle.restored_at && memberState.rows[0]?.streak_active!==false);
    res.json({success:true,streak:(groups.rows.length||memberState.rowCount)?{
      daily_ph_commitment:memberState.rows[0]?.streak_active===false?0:total,successful_streak_count:Number(memberState.rows[0]?.overall_successful_streak_count||0),
      restoration_attempts:restorationAttempts,streak_active:memberState.rows[0]?.streak_active!==false,
      total_ph_count:Number(totals.rows[0]?.total_ph||0),total_ph_usdt:Number(totals.rows[0]?.total_ph_value||0),
      last_break_stage:Number(activeCycle?.break_stage||memberState.rows[0]?.last_break_stage||0),
      completed_ph_count:Number(current.rows[0]?.completed_quantity||0),status:current.rows[0]?.status||'ACTIVE',restoration_deadline_at:current.rows[0]?.restoration_deadline_at||null
    }:null,groups:groups.rows.map(g=>({...g,ph_quantity:Number(g.ph_quantity),successful_streak_count:Number(g.successful_streak_count)})),
    streakStarted:groups.rows.length>0,lockedDailyPhCommitment:total||null,history:history.rows.reverse(),cycle:current.rows[0]||null,
    timer:{...timer.rows[0],buffer_deadline_at:current.rows[0]?.restoration_deadline_at||null},
    restoration:{walletAddress:restorationWalletResult?.address||null,attempts:restorationAttempts,fee:restorationFee,availableAt:activeCycle?.restore_available_at||null,expiresAt:activeCycle?.restore_expires_at||null,available:restoreWindowOpen,breakStage:Number(activeCycle?.break_stage||0),totalStreak:Number(activeCycle?.break_stage||0),totalPH:Number(activeCycle?.break_total_ph||0),totalPHUsdt:Number(activeCycle?.break_total_ph_value||0)}});
  } catch(error) { next(error); }
});

router.post('/ph-streak/commit', async (req,res,next) => {
  const requested=Number(req.body?.dailyPhCommitment);
  if(!Number.isInteger(requested)||requested<1||requested>10)
    return res.status(400).json({success:false,message:'Choose a daily PH commitment between 1 and 10.'});
  const client=await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM members WHERE id=$1 FOR UPDATE',[req.auth.sub]);
    const pendingRestore=await client.query(`SELECT id FROM ph_streak_daily_cycles WHERE member_id=$1::uuid AND status='RESTORATION' AND restored_at IS NULL LIMIT 1 FOR UPDATE`,[req.auth.sub]);
    if(pendingRestore.rowCount) throw fail('Restore your streak before changing your daily PH commitment.',409);
    const existing=await client.query(`SELECT COALESCE(SUM(ph_quantity),0)::int AS total,COUNT(*)::int AS groups
      FROM ph_streak_commitment_groups WHERE member_id=$1 AND status='ACTIVE'`,[req.auth.sub]);
    const total=Number(existing.rows[0].total||0);
    if(requested<total) throw fail(`Your current commitment is ${total} PH. Downgrades are not allowed.`,409);
    if(requested===total && total>0){await client.query('COMMIT');return res.json({success:true,dailyPhCommitment:total,alreadyCommitted:true,message:'Your current PH commitment is already active.'});}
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
    await client.query(`INSERT INTO ph_streak_commitment_groups(id,member_id,group_number,ph_quantity)
      VALUES($1::uuid,$2::uuid,$3,$4)`,[groupId,req.auth.sub,groupNumber,increase]);
    await client.query(`INSERT INTO ph_streak_event_history(member_id,group_id,event_key,event_type,ph_quantity,status,details)
      VALUES($1::uuid,$2::uuid,$3,'STREAK_STARTED',$4,'ACTIVE',$5::jsonb) ON CONFLICT(event_key) DO NOTHING`,
      [req.auth.sub,groupId,`streak-group-started:${groupId}`,increase,JSON.stringify({groupNumber,dailyCommitment:requested,startsNewGeneration:total===0})]);
    await client.query('COMMIT');
    res.status(total?200:201).json({success:true,groupId,dailyPhCommitment:requested,addedPH:increase,
      message:total?`Commitment increased to ${requested} PH. Your additional ${increase} PH qualification group starts its own 7-success track.`:`Your initial commitment of ${requested} PH per day is active.`});
  } catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);} finally{client.release();}
});

// Prepare a restoration payment against the same rotating PIN receiving wallet.
router.post('/ph-streak/restore/prepare', async(req,res,next)=>{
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
  const txHash=String(req.body?.txHash||'').trim();
  const intentId=String(req.body?.intentId||'').trim();
  if(!/^0x[0-9a-fA-F]{64}$/.test(txHash)||!intentId) return res.status(400).json({success:false,message:'A valid payment intent and BNB Testnet transaction hash are required.'});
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
    if(String(intent.token_address).toLowerCase()!==cfg.tokenAddress.toLowerCase()||Number(intent.chain_id)!==97) throw fail('The payment intent token/network configuration is invalid.',409);
    const cycleResult=await client.query(`SELECT id,restore_available_at,restore_expires_at,restored_at,break_stage,break_total_ph,break_total_ph_value
      FROM ph_streak_daily_cycles WHERE id=$1::uuid AND member_id=$2::uuid FOR UPDATE`,[intent.cycle_id,req.auth.sub]);
    const cycle=cycleResult.rows[0];
    if(!cycle||cycle.restored_at||new Date(cycle.restore_expires_at).getTime()<=Date.now()) throw fail('The restoration window has closed.',409);
    await client.query(`INSERT INTO ph_streak_restoration_payments(member_id,cycle_id,attempt_number,streak_generation,amount,transaction_hash,sender_wallet,system_wallet,recipient_wallet,block_number)
      VALUES($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8,$8,$9)`,
      [req.auth.sub,cycle.id,intent.attempt_number,intent.streak_generation,intent.amount,verified.transactionHash,verified.senderAddress,verified.recipientAddress,verified.blockNumber]);
    await client.query(`UPDATE ph_streak_restoration_intents SET status='COMPLETED' WHERE id=$1`,[intentId]);
    await client.query(`UPDATE ph_streak_member_state SET restoration_attempts=$2,streak_active=TRUE,
      last_successful_cycle_date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date - 1,updated_at=NOW() WHERE member_id=$1::uuid`,[req.auth.sub,intent.attempt_number]);
    await client.query(`UPDATE ph_streak_daily_cycles SET restored_at=NOW() WHERE id=$1::uuid`,[cycle.id]);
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
      phRequestsRemaining: Math.max(0, settings.dailyPhLimit - phRequestsToday),
      ghInstallmentDays: settings.ghInstallmentDays,
      ghDueHours: settings.ghDueHours
    });
  } catch (error) {
    next(error);
  }
});


router.get('/team-overview', async (req,res,next)=>{
  try {
    
    const memberId=req.auth.sub;
    const settingsResult=await pool.query("SELECT value FROM app_settings WHERE key='compensation'");
    const settings=settingsResult.rows[0]?.value || {};
    const [team, income] = await Promise.all([
      pool.query(`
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
          WHERE parent.level < 10 AND child.id <> ALL(parent.path)
        )
        SELECT d.id,d.full_name,d.email,COALESCE(d.wallet_address,'') AS wallet_address,
               COALESCE(NULLIF(d.user_code,''),d.referral_code) AS user_id,
               d.status,d.created_at,d.level,
               COALESCE(inv.total_investment,0)::numeric AS total_investment,
               COALESCE(ph.total_ph,0)::numeric AS total_ph,
               COALESCE(ph.ph_qty,0)::integer AS ph_qty,
               COALESCE(ph.latest_ph_status,'No PH') AS ph_status,
               COALESCE(li.level_income,0)::numeric AS level_income,
               COALESCE(pins.pin_holding,0)::integer AS pin_holding
        FROM downline d
        LEFT JOIN LATERAL (
          SELECT SUM(amount) AS total_investment FROM ph_requests
          WHERE member_id=d.id AND status NOT IN ('Not Requested','REJECTED','Rejected','CANCELLED','Cancelled','EXPIRED')
        ) inv ON TRUE
        LEFT JOIN LATERAL (
          SELECT
            SUM(amount) FILTER (WHERE payment_sent_at IS NOT NULL OR status IN ('Completed','COMPLETED','Payment Sent','SUCCESSFUL')) AS total_ph,
            COUNT(*) FILTER (WHERE payment_sent_at IS NOT NULL OR status IN ('Completed','COMPLETED','Payment Sent','SUCCESSFUL')) AS ph_qty,
            (ARRAY_AGG(status ORDER BY created_at DESC))[1] AS latest_ph_status
          FROM ph_requests WHERE member_id=d.id
        ) ph ON TRUE
        LEFT JOIN LATERAL (
          SELECT SUM(amount) AS level_income FROM member_income_ledger
          WHERE member_id=d.id AND source_type='LEVEL_INCOME'
            AND metadata->>'sourceMemberId'=d.id::text AND status<>'reversed'
        ) li ON TRUE
        LEFT JOIN LATERAL (
          SELECT COUNT(*)::integer AS pin_holding
          FROM (
            SELECT DISTINCT ON (pin_id) pin_id,event_type
            FROM pin_wallet_ledger
            WHERE member_id=d.id
            ORDER BY pin_id,created_at DESC,id DESC
          ) current_pins
          WHERE event_type IN ('PURCHASED','TRANSFER_IN')
        ) pins ON TRUE
        ORDER BY d.level,d.created_at DESC
      `,[memberId]),
      pool.query(`
        SELECT
          COALESCE(SUM(amount),0)::numeric AS total_income,
          COALESCE(SUM(amount) FILTER (WHERE (earned_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date),0)::numeric AS today_income,
          COALESCE(SUM(amount),0)::numeric AS level_income
        FROM member_income_ledger
        WHERE member_id=$1 AND source_type='LEVEL_INCOME' AND status<>'reversed'
      `,[memberId])
    ]);
    const members=team.rows.map(r=>({...r,level:Number(r.level),total_investment:Number(r.total_investment),total_ph:Number(r.total_ph),ph_qty:Number(r.ph_qty),level_income:Number(r.level_income),pin_holding:Number(r.pin_holding)}));
    const levels=Array.from({length:10},(_,i)=>{
      const level=i+1, rows=members.filter(m=>m.level===level);
      const required=1;
      const directCount=members.filter(m=>m.level===1 && m.status==='active' && Number(m.total_ph)>0).length;
      const unlocked=directCount>=required;
      return {level,requiredActiveDirects:required,unlocked,memberCount:rows.length,activeMembers:rows.filter(m=>m.status==='active').length,totalInvestment:rows.reduce((s,m)=>s+m.total_investment,0),totalPHQty:rows.reduce((s,m)=>s+m.ph_qty,0),totalPH:rows.reduce((s,m)=>s+m.total_ph,0),levelIncome:rows.reduce((s,m)=>s+m.level_income,0),members:rows};
    });
    const totals=income.rows[0]||{};
    const working=await pool.query(`SELECT
      COALESCE((SELECT SUM(amount) FROM member_income_ledger WHERE member_id=$1 AND source_type='WORKING_INCOME' AND status='unclaimed'),0)::numeric AS earned,
      COALESCE((SELECT SUM(requested_amount) FROM gh_requests WHERE member_id=$1 AND gh_type='WORKING_INCOME' AND status<>'CANCELLED'),0)::numeric AS requested`,[memberId]);
    const workingIncome={earned:Number(working.rows[0].earned),used:Number(working.rows[0].requested),available:Math.max(0,Number(working.rows[0].earned)-Number(working.rows[0].requested))};
    workingIncome.eligibleRequests=Math.floor((workingIncome.available+0.000001)/20);
    const workingHistory = await pool.query(`SELECT id,requested_amount,status,created_at,metadata,
      NULLIF(metadata->>'receiverConfirmedAt','') AS received_at,
      COALESCE(NULLIF(metadata->>'transactionHash',''),NULLIF(metadata->>'txHash',''),NULLIF(metadata->>'tx_hash','')) AS tx_hash
      FROM gh_requests WHERE member_id=$1 AND gh_type='WORKING_INCOME' ORDER BY created_at DESC,id DESC LIMIT 500`,[memberId]);
    const workingGroups = new Map();
    for (const row of workingHistory.rows) {
      const groupId = String(row.metadata?.memberRequestId || row.id);
      const group = workingGroups.get(groupId) || {id:groupId,requested_amount:0,status:'COMPLETED',created_at:row.created_at,received_at:null,tx_hash:row.tx_hash||null,childGhIds:[]};
      group.requested_amount += Number(row.requested_amount||0);
      group.childGhIds.push(row.id);
      if (row.status !== 'COMPLETED') group.status = row.status;
      if (row.received_at && (!group.received_at || new Date(row.received_at)>new Date(group.received_at))) group.received_at=row.received_at;
      if (!group.tx_hash && row.tx_hash) group.tx_hash=row.tx_hash;
      if (new Date(row.created_at)<new Date(group.created_at)) group.created_at=row.created_at;
      workingGroups.set(groupId,group);
    }
    workingIncome.history = [...workingGroups.values()].sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    res.json({success:true,workingIncome,team:{members,levels,totalMembers:members.length,directMembers:members.filter(m=>m.level===1).length,activeDirectMembers:members.filter(m=>m.level===1 && m.status==='active' && Number(m.total_ph)>0).length,activeMembers:members.filter(m=>m.status==='active').length,unlockedLevels:levels.filter(l=>l.unlocked).length},income:Object.fromEntries(Object.entries(totals).map(([k,v])=>[k,Number(v||0)])),levelUnlockDirects:Array(10).fill(1)});
  } catch(error){next(error);}
});

router.get('/income-history', async(req,res,next)=>{
  try{
    const result=await pool.query(`SELECT id,source_type,source_reference,amount,status,earned_at,claimed_at,metadata
      FROM member_income_ledger
      WHERE member_id=$1 AND source_type='LEVEL_INCOME' AND status<>'reversed'
      ORDER BY earned_at DESC,id DESC LIMIT 1000`,[req.auth.sub]);
    const rows=result.rows.map(row=>({...row,amount:Number(row.amount),incomeType:'LEVEL_INCOME'}));
    const summary={LEVEL_INCOME:rows.reduce((acc,row)=>acc+row.amount,0)};
    res.json({success:true,history:rows,summary});
  }catch(error){next(error);}
});

router.get('/activity', async (req, res, next) => {
  try {
    
    const memberId = req.auth.sub;
    const platformSettings=await getPlatformSettings();
    const historyPage=Math.max(1,Math.min(10000,Number.parseInt(req.query.historyPage,10)||1));
    const historyPageSize=Math.min(100,Math.max(10,Number.parseInt(req.query.historyPageSize,10)||50));
    const historyOffset=(historyPage-1)*historyPageSize;
    const historySort=String(req.query.historySort||'desc').toLowerCase()==='asc'?'ASC':'DESC';
    // Run the shared, transaction-safe expiry worker before returning live
    // member activity. This keeps member-side expiry from marking links EXPIRED
    // before their GH reservations have been released and re-queued.
    await sweepExpiredLinks({ limit: 500, adminEmail: 'member-activity-expiry' });
    // Legacy PH-linked Day 8 / Day 16 records remain historical; new PH streaks
    // create one 12–24h GH entitlement after the full committed PH count is verified.
    // Release this member's scheduled PH-user entitlements when their own due time arrives.
    await pool.query("UPDATE gh_requests SET status='OPEN' WHERE member_id=$1::uuid AND gh_type='PH_USER' AND status='SCHEDULED' AND eligible_at<=NOW()",[memberId]);
    const [pins, ph, gh, counts, wallet, matchedLinks, pinTransfers, availablePins] = await Promise.all([
      pool.query('SELECT id,quantity,amount,status,created_at,metadata FROM pin_purchases WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 100', [memberId]),
      pool.query('SELECT id,member_id,member_name,amount,status,created_at,approved_at,rejected_at,payment_sent_at,metadata,unmatched_balance,recipient_details_visible_at,ph_payment_deadline_at,expired_at,payment_tx_hash FROM ph_requests WHERE member_id=$1::uuid ORDER BY created_at DESC LIMIT 100', [memberId]),
      pool.query(`SELECT g.id,g.requested_amount,g.unmatched_balance,g.status,g.created_at,g.eligible_at,g.gh_type,g.source_ph_id,g.source_installment,g.metadata,
          COALESCE(linked.gh_user_id,'') AS gh_user_id, COALESCE(linked.gh_username,'') AS gh_username,
          COALESCE(linked.gh_wallet_address,'') AS gh_wallet_address,
          linked.completed_at,
          CASE
            WHEN g.status='COMPLETED' THEN 'COMPLETED'
            WHEN NOW() < g.eligible_at THEN 'UPCOMING'
            WHEN linked.has_match THEN 'MATCHED'
            WHEN NOW() > g.eligible_at + make_interval(hours => $2::int) THEN 'OVERDUE'
            ELSE 'DUE'
          END AS activity_status
        FROM gh_requests g
        LEFT JOIN LATERAL (
          SELECT
            STRING_AGG(DISTINCT COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),l.sender_id::text), ', ' ORDER BY COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),l.sender_id::text)) AS gh_user_id,
            STRING_AGG(DISTINCT COALESCE(NULLIF(m.full_name,''),'Member'), ', ' ORDER BY COALESCE(NULLIF(m.full_name,''),'Member')) AS gh_username,
            STRING_AGG(DISTINCT COALESCE(NULLIF(m.wallet_address,''),''), ', ') AS gh_wallet_address,
            BOOL_OR(l.id IS NOT NULL) AS has_match,
            MAX(p.payment_sent_at) FILTER (WHERE p.payment_sent_at IS NOT NULL) AS completed_at
          FROM help_links l
          LEFT JOIN members m ON m.id=l.sender_id
          LEFT JOIN ph_requests p ON p.id=l.ph_id
          WHERE l.gh_id=g.id AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')
        ) linked ON TRUE
        WHERE g.member_id=$1::uuid
        ORDER BY g.eligible_at ASC,g.created_at ASC LIMIT 200`, [memberId, platformSettings.ghDueHours]),
      pool.query(`SELECT COUNT(*)::int AS today FROM ph_requests
        WHERE member_id=$1::uuid AND metadata->>'memberSubmitted'='true'
          AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date`, [memberId]),
      pool.query('SELECT wallet_address FROM members WHERE id=$1::uuid',[memberId]),
      pool.query(`SELECT l.id,l.ph_id,l.gh_id,l.amount,l.status,l.expires_at,l.created_at,
                         g.gh_type,g.member_name AS gh_member_name,
                         CASE WHEN sw.id IS NOT NULL THEN CASE WHEN COALESCE(sw.full_name,'') ~* '^System ID:' THEN 'PEERGOLD Receiver' ELSE COALESCE(NULLIF(sw.full_name,''),'PEERGOLD Receiver') END ELSE COALESCE(NULLIF(m.full_name,''),NULLIF(g.member_name,''),'Member') END AS receiver_name,
                         COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),NULLIF(sw.public_uid,''),g.system_id,'—') AS receiver_user_id,
                         COALESCE(NULLIF(m.wallet_address,''),m.verified_wallet_address,NULLIF(g.wallet_address,''),sw.wallet_address,'') AS receiver_wallet
                  FROM help_links l
                  LEFT JOIN gh_requests g ON g.id=l.gh_id
                  LEFT JOIN members m ON m.id=l.receiver_id
                  LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
                  WHERE l.sender_id=$1::uuid AND l.status NOT IN ('SWAPPED','EXPIRED')
                  ORDER BY l.created_at DESC`, [memberId]),
      pool.query(`SELECT b.transfer_id AS id,b.transfer_id,b.quantity,b.transferred_at,b.status,
          CASE WHEN b.sender_member_id=$1::uuid THEN rm.user_code ELSE sm.user_code END AS counterparty_user_id,
          CASE WHEN b.sender_member_id=$1::uuid THEN rm.full_name ELSE sm.full_name END AS counterparty_name,
          CASE WHEN b.sender_member_id=$1::uuid THEN 'SENT' ELSE 'RECEIVED' END AS direction
        FROM pin_transfer_batches b
        JOIN members sm ON sm.id=b.sender_member_id
        JOIN members rm ON rm.id=b.receiver_member_id
        WHERE b.sender_member_id=$1::uuid OR b.receiver_member_id=$1::uuid
        ORDER BY b.transferred_at ${historySort} LIMIT $2::int OFFSET $3::int`,[memberId,historyPageSize,historyOffset]),
      pool.query(`SELECT COUNT(*)::int AS available FROM pin_purchases WHERE member_id=$1::uuid AND status='AVAILABLE'`,[memberId])
    ]);
    // Keep PH_USER streak-linked GH separate from WORKING_INCOME GH requests.
    const timeBasedGhRows = gh.rows.filter(row => row.gh_type === 'PH_USER' && row.metadata?.source === 'PH_STREAK');
    const workingIncomeGhRowsRaw = gh.rows.filter(row => row.gh_type === 'WORKING_INCOME');
    // Members see one logical 20 USDT request; Admin/Link Swap still receives
    // the two underlying 10 USDT gh_requests as independent matchable rows.
    const workingIncomeGroups = new Map();
    for (const row of workingIncomeGhRowsRaw) {
      const groupId=String(row.metadata?.memberRequestId||row.id);
      const group=workingIncomeGroups.get(groupId)||{id:groupId,requested_amount:0,unmatched_balance:0,status:'OPEN',created_at:row.created_at,gh_type:'WORKING_INCOME',childGhIds:[]};
      group.requested_amount+=Number(row.requested_amount||0);
      group.unmatched_balance+=Number(row.unmatched_balance||0);
      group.childGhIds.push(row.id);
      if(row.status==='COMPLETED') group.status='COMPLETED';
      else if(row.status==='MATCHED' && group.status!=='COMPLETED') group.status='MATCHED';
      else if(row.status!=='OPEN' && group.status==='OPEN') group.status=row.status;
      workingIncomeGroups.set(groupId,group);
    }
    const workingIncomeGhRows=[...workingIncomeGroups.values()];
    const ghActivity = timeBasedGhRows.filter(row => row.status !== 'COMPLETED' && row.status !== 'CANCELLED').map(row => ({
      id: row.id, phId: row.source_ph_id || '—', sequence: Number(row.source_installment || 0),
      streakBased: row.metadata?.source === 'PH_STREAK',
      sourceStreakNumber: Number(row.metadata?.sourceStreakNumber || 0),
      releasedAtStreak: Number(row.metadata?.releasedAtStreak || 0),
      amount: Number(row.requested_amount || 0), ghUserId: new Date(row.eligible_at).getTime() <= Date.now() ? (row.gh_user_id || '') : '', ghUsername: new Date(row.eligible_at).getTime() <= Date.now() ? (row.gh_username || '') : '', ghWallet: new Date(row.eligible_at).getTime() <= Date.now() ? (row.gh_wallet_address || '') : '',
      dueAt: row.eligible_at, deadlineAt: new Date(new Date(row.eligible_at).getTime() + platformSettings.ghDueHours*60*60*1000).toISOString(),
      status: row.activity_status
    }));
    const ghHistory = timeBasedGhRows.filter(row => row.status === 'COMPLETED').map(row => ({
      id: row.id, phId: row.source_ph_id || '—', sequence: Number(row.source_installment || 0),
      streakBased: row.metadata?.source === 'PH_STREAK',
      sourceStreakNumber: Number(row.metadata?.sourceStreakNumber || 0),
      releasedAtStreak: Number(row.metadata?.releasedAtStreak || 0),
      amount: Number(row.requested_amount || 0), ghUserId: row.gh_user_id || '', ghUsername: row.gh_username || '', ghWallet: row.gh_wallet_address || '',
      completedAt: row.metadata?.receiverConfirmedAt || row.completed_at || row.metadata?.simulatedCompletedAt || null
    }));
    const [purchaseHistory, pinUseHistory, phHistory, pinWalletSummary] = await Promise.all([
      pool.query(`SELECT id AS tx_id,quantity,total_amount,status,transaction_hash,practice_reference,created_at,metadata
        FROM pin_purchase_orders WHERE member_id=$1::uuid AND status IN ('COMPLETED','SUCCESS','PRACTICE_CREATED')
        ORDER BY created_at ${historySort},id ${historySort} LIMIT $2::int OFFSET $3::int`,[memberId,historyPageSize,historyOffset]),
      pool.query(`SELECT pp.id AS pin_id,pr.id AS ph_id,pp.status,COALESCE(pl.created_at,pr.payment_sent_at,pr.expired_at,pr.approved_at,pr.created_at) AS event_at,
          CASE WHEN pp.status='CONSUMED' THEN 'USED' WHEN pp.status='BURNED' THEN 'BURNED' ELSE pp.status END AS display_status
        FROM pin_purchases pp LEFT JOIN ph_requests pr ON pr.metadata->>'pinId'=pp.id
        LEFT JOIN pin_wallet_ledger pl ON pl.pin_id=pp.id AND pl.event_type='PH_ALLOCATED'
        WHERE pp.member_id=$1::uuid AND pp.status IN ('REQUESTED','CONSUMED','BURNED')
        ORDER BY COALESCE(pl.created_at,pr.payment_sent_at,pr.expired_at,pr.approved_at,pr.created_at,pp.created_at) ${historySort} LIMIT $2::int OFFSET $3::int`,[memberId,historyPageSize,historyOffset]),
      pool.query(`SELECT p.id AS ph_id,p.amount,p.payment_sent_at,p.payment_tx_hash,p.created_at,p.metadata,
          COALESCE(jsonb_agg(DISTINCT jsonb_build_object(
            'ghUserId',COALESCE(NULLIF(gm.user_code,''),NULLIF(gm.referral_code,''),NULLIF(sw.public_uid,''),g.system_id,'—'),
            'ghFullName',CASE WHEN sw.id IS NOT NULL THEN CASE WHEN COALESCE(sw.full_name,'') ~* '^System ID:' THEN 'PEERGOLD Receiver' ELSE COALESCE(NULLIF(sw.full_name,''),'PEERGOLD Receiver') END ELSE COALESCE(NULLIF(gm.full_name,''),NULLIF(g.member_name,''),'Member') END,
            'walletAddress',COALESCE(NULLIF(gm.wallet_address,''),gm.verified_wallet_address,NULLIF(g.wallet_address,''),sw.wallet_address,'')
          )) FILTER (WHERE l.id IS NOT NULL),'[]'::jsonb) AS gh_recipients
        FROM ph_requests p
        LEFT JOIN help_links l ON l.ph_id=p.id
        LEFT JOIN gh_requests g ON g.id=l.gh_id
        LEFT JOIN members gm ON gm.id=l.receiver_id
        LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
        WHERE p.member_id=$1::uuid AND p.payment_sent_at IS NOT NULL
        GROUP BY p.id ORDER BY p.payment_sent_at ${historySort} LIMIT $2::int OFFSET $3::int`,[memberId,historyPageSize,historyOffset]),
      pool.query(`SELECT
        (SELECT COALESCE(SUM(quantity),0)::int FROM pin_purchase_orders WHERE member_id=$1::uuid AND status IN ('COMPLETED','SUCCESS','PRACTICE_CREATED')) AS purchased,
        (SELECT COALESCE(SUM(quantity),0)::int FROM pin_transfer_batches WHERE sender_member_id=$1::uuid AND status='SUCCESS') AS transferred,
        (SELECT COUNT(*)::int FROM pin_purchases WHERE member_id=$1::uuid AND status='AVAILABLE') AS available,
        (SELECT COUNT(*)::int FROM pin_purchases WHERE member_id=$1::uuid AND status IN ('CONSUMED','BURNED')) AS used_burned`,[memberId])
    ]);
    res.json({
      success:true,
      pins:pins.rows,
      phRequests:ph.rows,
      phHistory:ph.rows.filter(row => row.payment_sent_at && ['Completed','COMPLETED','Payment Sent','SUCCESSFUL'].includes(row.status)),
      ghRequests:workingIncomeGhRows,
      timeBasedGhRequests:timeBasedGhRows,
      ghActivity,
      ghHistory,
      matchedLinks:matchedLinks.rows,
      pinTransfers:pinTransfers.rows,
      purchaseHistory:purchaseHistory.rows,
      pinUseHistory:pinUseHistory.rows,
      phHistory:phHistory.rows,
      pinWalletSummary:pinWalletSummary.rows[0]||{available:0,purchased:0,transferred:0,used_burned:0},
      historyPagination:{page:historyPage,pageSize:historyPageSize,sort:historySort.toLowerCase(),purchaseHasMore:purchaseHistory.rows.length===historyPageSize,transferHasMore:pinTransfers.rows.length===historyPageSize,pinUseHasMore:pinUseHistory.rows.length===historyPageSize,phHasMore:phHistory.rows.length===historyPageSize},
      phRequestsToday:counts.rows[0].today,
      phRequestsRemaining:Math.max(0,platformSettings.dailyPhLimit-counts.rows[0].today),
      dailyPhLimit:platformSettings.dailyPhLimit,pinPrice:platformSettings.pinPrice,
      availablePinCount:availablePins.rows[0].available,
      pinCountToday:counts.rows[0].today,
      walletAddress:wallet.rows[0]?.wallet_address||''
    });
  } catch (error) { next(error); }
});

// Prepare a real BNB Testnet USDT PIN purchase. The receiving address is
// snapshotted on the order so the four-hour rotation cannot change its destination.
router.post('/pins/prepare', async (req,res,next) => {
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
    const receiving=await getActivePinWallet(client);
    const unitPrice=(await getPlatformSettings(client)).pinPrice;
    if(!Number.isFinite(unitPrice)||unitPrice<=0) throw fail('PIN price is not configured correctly.',503);
    const totalAmount=Number((quantity*unitPrice).toFixed(6));
    const orderId=`PIN-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    const expiresAt=new Date(Date.now()+30*60*1000).toISOString();
    await client.query(`INSERT INTO pin_purchase_orders(id,member_id,quantity,total_amount,status,recipient_wallet,token_address,chain_id,expires_at,metadata)
      VALUES($1,$2,$3,$4,'PENDING',$5,$6,$7,$8,$9::jsonb)`,
      [orderId,req.auth.sub,quantity,totalAmount,receiving.address,cfg.tokenAddress,cfg.chainId,expiresAt,
       JSON.stringify({unitPrice,recipientSlot:receiving.slot,rotationNextAt:receiving.nextRotationAt,paymentMethod:'BNB_TESTNET_USDT'})]);
    await client.query('COMMIT');
    res.status(201).json({success:true,orderId,quantity,unitPrice,totalAmount,recipientAddress:receiving.address,
      tokenAddress:cfg.tokenAddress,chainId:cfg.chainId,expiresAt,message:'Payment details prepared. Complete the USDT transfer from your connected wallet.'});
  } catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}
  finally{client.release();}
});

router.post('/pins/confirm', async(req,res,next)=>{
  const orderId=String(req.body?.orderId||'').trim();
  const txHash=String(req.body?.txHash||'').trim();
  if(!orderId||!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return res.status(400).json({success:false,message:'A valid order ID and BNB Testnet transaction hash are required.'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT id FROM members WHERE id=$1::uuid FOR UPDATE',[req.auth.sub]);
    const orderResult=await client.query(`SELECT * FROM pin_purchase_orders WHERE id=$1 AND member_id=$2::uuid FOR UPDATE`,[orderId,req.auth.sub]);
    if(!orderResult.rowCount) throw fail('PIN purchase order was not found.',404);
    const order=orderResult.rows[0];
    if(order.status==='COMPLETED'||order.status==='SUCCESS') {
      if(String(order.transaction_hash||'').toLowerCase()===txHash.toLowerCase()){await client.query('COMMIT');return res.json({success:true,alreadyCompleted:true,quantity:order.quantity,totalAmount:Number(order.total_amount),orderId,message:'This PIN purchase has already been completed.'});}
      throw fail('This purchase order has already been completed.',409);
    }
    if(order.status!=='PENDING') throw fail('This purchase order is not awaiting payment.',409);
    if(order.expires_at&&new Date(order.expires_at).getTime()<Date.now()) { await client.query("UPDATE pin_purchase_orders SET status='EXPIRED' WHERE id=$1",[orderId]); await client.query('COMMIT'); throw fail('This payment order expired. Create a new order; do not pay to the old address.',410); }
    const member=await client.query("SELECT verified_wallet_address FROM members WHERE id=$1::uuid AND status='active'",[req.auth.sub]);
    const sender=String(member.rows[0]?.verified_wallet_address||'');
    if(!sender||sender.toLowerCase()!==String(req.verifiedWalletAddress||'').toLowerCase()) throw fail('Your connected wallet does not match your verified member wallet.',403);
    const verified=await blockchain.verifySystemFeeTransfer({txHash,senderAddress:sender,recipientAddress:order.recipient_wallet,amount:Number(order.total_amount)});
    const cfg=blockchain.config();
    if(String(order.token_address).toLowerCase()!==cfg.tokenAddress.toLowerCase()||Number(order.chain_id)!==97) throw fail('The payment order token/network configuration is no longer valid.',409);
    const txUpdate=await client.query(`UPDATE pin_purchase_orders SET status='COMPLETED',transaction_hash=$2,metadata=metadata || $3::jsonb
      WHERE id=$1 AND status='PENDING' RETURNING id`,[orderId,verified.transactionHash,JSON.stringify({verifiedAt:new Date().toISOString(),blockNumber:verified.blockNumber,senderWallet:verified.senderAddress})]);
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
    await client.query('COMMIT');
    res.json({success:true,orderId,transactionHash:verified.transactionHash,quantity:Number(order.quantity),totalAmount:Number(order.total_amount),created,availablePinCount:created.length,message:`Payment verified. ${created.length} PIN(s) have been added to your PIN Wallet.`});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} if(error.code==='23505') return res.status(409).json({success:false,message:'This transaction has already been used for another purchase.'}); next(error);}
  finally{client.release();}
});

// Legacy practice endpoint is intentionally disabled so no PIN can be credited without on-chain verification.
router.post('/pins', async (_req,res)=>res.status(410).json({success:false,message:'Practice PIN orders are disabled. Use the secure PIN purchase checkout.'}));

router.post('/wallet', async (req,res,next)=>{
  try{const address=String(req.body?.address||'').trim();if(!/^0x[a-fA-F0-9]{40}$/.test(address))return res.status(400).json({success:false,message:'Enter a valid EVM wallet address.'});const r=await pool.query("UPDATE members SET wallet_address=$1,updated_at=NOW() WHERE id=$2 AND status='active' RETURNING wallet_address",[address,req.auth.sub]);if(!r.rowCount)return res.status(404).json({success:false,message:'Active member account not found.'});res.json({success:true,walletAddress:r.rows[0].wallet_address});}catch(error){next(error);}
});


// Request multiple PIN-backed PH records in one action. The daily quota is
// 10 PH requests per Asia/Kolkata calendar day; PIN purchases are unlimited.
router.post('/ph-requests/request-batch', async (req,res,next)=>{
  const quantity=Number(req.body?.quantity);
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>1000) return res.status(400).json({success:false,message:'Choose a valid PH request quantity.'});
  
  const client=await pool.connect();
  try{ await client.query('BEGIN');
    const platformSettings=await getPlatformSettings(client);
    if(quantity>platformSettings.dailyPhLimit) throw fail(`The current system-wide daily PH limit is ${platformSettings.dailyPhLimit}.`,400);
    const member=await client.query("SELECT id,status FROM members WHERE id=$1 FOR UPDATE",[req.auth.sub]);
    if(!member.rowCount||member.rows[0].status!=='active') throw fail('Active member account required.',403);
    const streakState=await client.query(`SELECT streak_active FROM ph_streak_member_state WHERE member_id=$1 FOR UPDATE`,[req.auth.sub]);
    if(streakState.rowCount && streakState.rows[0].streak_active===false) throw fail('Your previous streak has ended. Start a new streak before requesting PH again.',409);
    const pendingRestore=await client.query(`SELECT id FROM ph_streak_daily_cycles WHERE member_id=$1::uuid AND status='RESTORATION' AND restored_at IS NULL LIMIT 1`,[req.auth.sub]);
    if(pendingRestore.rowCount) throw fail('Your streak is awaiting restoration. Wait for the restoration window and complete restoration before requesting PH again.',409);
    const groups=await client.query(`SELECT id,ph_quantity,group_number FROM ph_streak_commitment_groups
      WHERE member_id=$1 AND status='ACTIVE' ORDER BY group_number FOR UPDATE`,[req.auth.sub]);
    const commitmentTotal=groups.rows.reduce((sum,g)=>sum+Number(g.ph_quantity),0);
    if(!commitmentTotal) throw fail('Commit your daily PH count before submitting PH requests.',409);
    if(quantity!==commitmentTotal) throw fail(`Your current daily commitment is ${commitmentTotal} PH. Submit exactly that count.`,409);
    const istCycle=await client.query(`SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::date AS cycle_date,
      (date_trunc('day',NOW() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS cycle_start`);
    const cycleDate=istCycle.rows[0].cycle_date;
    const existingCycle=await client.query(`SELECT id FROM ph_streak_daily_cycles WHERE member_id=$1 AND cycle_date=$2 FOR UPDATE`,[req.auth.sub,cycleDate]);
    if(existingCycle.rowCount) throw fail('You have already submitted today’s PH commitment. Complete the current cycle before starting another.',409);
    const cycleId=crypto.randomUUID();
    await client.query(`INSERT INTO ph_streak_daily_cycles(id,member_id,cycle_date,commitment_total,requested_quantity)
      VALUES($1::uuid,$2::uuid,$3,$4,$4)`,[cycleId,req.auth.sub,cycleDate,commitmentTotal]);
    for(const group of groups.rows) await client.query(`INSERT INTO ph_streak_cycle_groups(cycle_id,group_id)
      VALUES($1::uuid,$2::uuid)`,[cycleId,group.id]);
    const used=await client.query(`SELECT COUNT(*)::int AS total FROM ph_requests
      WHERE member_id=$1 AND metadata->>'memberSubmitted'='true'
        AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date`,[req.auth.sub]);
    const remaining=Math.max(0,platformSettings.dailyPhLimit-used.rows[0].total);
    if(quantity>remaining) throw fail(`Daily PH request limit reached. You can submit ${remaining} more PH request(s) before 12:00 AM IST.`,409);
    const available=await client.query(`SELECT pp.id AS pin_id,pr.id AS ph_id
      FROM pin_purchases pp
      JOIN ph_requests pr ON pr.metadata->>'pinId'=pp.id
      WHERE pp.member_id=$1 AND pp.status='AVAILABLE' AND pr.member_id=$1 AND pr.status='Not Requested'
      ORDER BY pp.created_at ASC,pp.id ASC
      FOR UPDATE OF pp,pr LIMIT $2`,[req.auth.sub,quantity]);
    if(available.rowCount<quantity) throw fail(`Only ${available.rowCount} unused PIN(s) are available for PH.`,409);
    const requests=[];
    const groupAllocation=groups.rows.flatMap(group=>Array.from({length:Number(group.ph_quantity)},()=>group.id));
    for(let requestIndex=0;requestIndex<available.rows.length;requestIndex++){
      const item=available.rows[requestIndex];
      const pin=await client.query(`UPDATE pin_purchases SET status='REQUESTED' WHERE id=$1 AND member_id=$2 AND status='AVAILABLE' RETURNING id`,[item.pin_id,req.auth.sub]);
      if(!pin.rowCount) throw fail('A selected PIN is no longer available. Refresh and try again.',409);
      await client.query(`INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id) VALUES($1,$2,'PH_ALLOCATED',$3)`,[item.pin_id,req.auth.sub,item.ph_id]);
      const request=await client.query(`UPDATE ph_requests
        SET status='Approved',approved_at=NOW(),unmatched_balance=amount,created_at=NOW(),
            metadata=metadata || jsonb_build_object('memberSubmitted',true,'practiceMode',false,'blockchainMode',true,'submittedAt',NOW(),'autoConfirmed',true,'queueReleasedAt',NOW(),'streakCycleId',$3::text,'streakCycleStart',$4::text)
        WHERE id=$1 AND member_id=$2 AND status='Not Requested'
        RETURNING id,status,amount,created_at,metadata`,[item.ph_id,req.auth.sub,cycleId,istCycle.rows[0].cycle_start]);
      await client.query(`INSERT INTO ph_streak_cycle_requests(cycle_id,ph_id) VALUES($1::uuid,$2)`,[cycleId,item.ph_id]);
      await client.query(`INSERT INTO ph_streak_cycle_group_requests(cycle_id,group_id,ph_id) VALUES($1::uuid,$2::uuid,$3)`,[cycleId,groupAllocation[requestIndex],item.ph_id]);
      if(!request.rowCount) throw fail('A selected PH record is no longer available. Refresh and try again.',409);
      requests.push(request.rows[0]);
    }
    await client.query('COMMIT');
    res.status(201).json({success:true,requests,requested:requests.length,phRequestsToday:used.rows[0].total+requests.length,phRequestsRemaining:Math.max(0,platformSettings.dailyPhLimit-used.rows[0].total-requests.length),message:`${requests.length} PH request(s) confirmed automatically and released to Link Swap assignment.`});
  }catch(error){try{await client.query('ROLLBACK')}catch(_){} next(error);}finally{client.release();}
});

// Backward-compatible one-PIN request endpoint; it uses the same daily quota.
router.post('/ph-requests/:id/request', async (_req,res)=>res.status(410).json({success:false,message:'Single PH requests are retired. Submit your complete daily PH commitment using the batch request.'}));

// Legacy simulator endpoint is intentionally disabled. PH completion now requires
// a real BNB Testnet receipt verified by the blockchain service below.
router.post('/ph-requests/:id/payment-sent', async (_req,res)=>{
  return res.status(410).json({success:false,code:'BLOCKCHAIN_PAYMENT_REQUIRED',message:'Simulated PH completion is disabled. Use the on-chain Send 20 USDT flow.'});
});

// Prepare a short-lived EIP-712 authorization for the exact two 10 mUSDT recipients.
router.post('/ph-requests/:id/prepare-payment', async (req,res,next)=>{
  try {
    const phResult = await pool.query(`SELECT id,member_id,amount,status,metadata,ph_payment_deadline_at,payment_sent_at
      FROM ph_requests WHERE id=$1 AND member_id=$2`, [req.params.id, req.auth.sub]);
    const ph = phResult.rows[0];
    if (!ph) throw fail('PH request not found.',404);
    if (ph.status==='EXPIRED' || ph.metadata?.lapsedByStreakReset) throw fail('This PH request lapsed when your streak was reset. Start a new streak to submit new PH.',409);
    if (ph.payment_sent_at) throw fail('This PH request has already been paid.',409);
    await assertPhPinAllocated(pool, { phId: ph.id, memberId: req.auth.sub, pinId: ph.metadata?.pinId });
    if (Math.abs(Number(ph.amount)-20) > 0.000001) throw fail('This PH request is not a 20 USDT PH record. Refresh and contact support.',409);
    if (!ph.ph_payment_deadline_at || new Date(ph.ph_payment_deadline_at).getTime() <= Date.now()) throw fail('PH payment window is missing or expired.',409);

    const member = await pool.query(`SELECT verified_wallet_address,peergold_account_address
      FROM members WHERE id=$1 AND status='active'`, [req.auth.sub]);
    const ownerAddress = String(member.rows[0]?.verified_wallet_address || '').trim();
    const accountAddress = String(member.rows[0]?.peergold_account_address || '').trim();
    if (!ownerAddress || ownerAddress.toLowerCase() !== String(req.verifiedWalletAddress).toLowerCase()) throw fail('Verified wallet does not match the PH account owner.',403);
    if (!accountAddress) throw fail('Your individual PEERGOLD smart account has not been created yet.',409);

    const links = await pool.query(`SELECT l.id,l.amount,l.status,
        COALESCE(NULLIF(m.wallet_address,''),m.verified_wallet_address,NULLIF(g.wallet_address,''),sw.wallet_address,'') AS recipient_wallet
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
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw fail('A valid BNB Testnet transaction hash is required.');
    await client.query('BEGIN');
    const locked = await client.query(
      `SELECT id,member_id,amount,status,payment_sent_at,payment_tx_hash
       FROM ph_requests WHERE id=$1 AND member_id=$2 FOR UPDATE`,
      [req.params.id,req.auth.sub]
    );
    const ph = locked.rows[0];
    if (!ph) throw fail('PH request not found.',404);
    if (ph.status==='EXPIRED') throw fail('This PH request lapsed when your streak was reset. Start a new streak to submit new PH.',409);
    if (ph.payment_sent_at) throw fail('This PH request has already been completed.',409);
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
    if (!transaction) throw fail('The transaction is not visible on BNB Testnet yet. Wait briefly and submit the same hash again.',409);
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
    await client.query(
      `UPDATE ph_requests SET payment_tx_hash=$2
       WHERE id=$1 AND payment_sent_at IS NULL`,
      [ph.id,txHash]
    );
    await client.query('COMMIT');
    res.json({success:true,txHash,recorded:true,message:'Submitted PH transaction recorded. The assignment will be held until blockchain reconciliation.'});
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>{});
    next(error);
  } finally { client.release(); }
});

// Verify the actual transaction on-chain before updating PEERGOLD's PH ledger.
router.post('/ph-requests/:id/confirm-payment', async (req,res,next)=>{
  const client = await pool.connect();
  try {
    const txHash = String(req.body?.txHash || '').trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw fail('A valid BNB Testnet transaction hash is required.');
    await client.query('BEGIN');
    const locked = await client.query(`SELECT id,member_id,member_name,amount,status,metadata,created_at,ph_payment_deadline_at,payment_sent_at,payment_tx_hash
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
    if (ph.payment_tx_hash && String(ph.payment_tx_hash).toLowerCase() !== txHash.toLowerCase()) {
      throw fail('This PH request has a different submitted transaction awaiting reconciliation. Do not send again.',409);
    }
    const allocatedPin = await assertPhPinAllocated(client, { phId: ph.id, memberId: req.auth.sub, pinId: ph.metadata?.pinId, lock: true });
    if (Math.abs(Number(ph.amount)-20)>0.000001) throw fail('Only 20 USDT PH requests can be confirmed through this flow.',409);
    // Do not reject delayed backend reconciliation solely because the off-chain payment window has elapsed.
    // verifyPHTransaction below independently verifies the successful on-chain execution and signed PH reference.
    const member = await client.query('SELECT verified_wallet_address,peergold_account_address FROM members WHERE id=$1::uuid AND status=\'active\'', [req.auth.sub]);
    const ownerAddress = member.rows[0]?.verified_wallet_address;
    const accountAddress = member.rows[0]?.peergold_account_address;
    if (!ownerAddress || ownerAddress.toLowerCase()!==String(req.verifiedWalletAddress).toLowerCase() || !accountAddress) throw fail('Verified wallet or individual smart account is missing.',403);
    const links = await client.query(`SELECT l.amount,COALESCE(NULLIF(m.wallet_address,''),m.verified_wallet_address,NULLIF(g.wallet_address,''),sw.wallet_address,'') AS recipient_wallet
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
    const sent = await client.query(`UPDATE ph_requests SET payment_sent_at=NOW(),status='Completed',payment_tx_hash=$2,
      metadata=metadata || jsonb_build_object('blockchainMode',true,'practiceMode',false,'paymentSubmittedByMember',true,'verifiedChainId',97,'verifiedBlockNumber',$3::bigint)
      WHERE id=$1::varchar(80) AND payment_sent_at IS NULL RETURNING payment_sent_at,amount`,[ph.id,verified.transactionHash,verified.blockNumber]);
    if(!sent.rowCount) throw fail('PH payment status changed during verification. Refresh and check history.',409);
    await client.query(`UPDATE help_links SET status='CONFIRMED',updated_at=NOW() WHERE ph_id=$1::varchar(80) AND status IN ('PENDING','SLIP_UPLOADED')`,[ph.id]);
    await client.query(`INSERT INTO link_swap_logs(actor_email,action,link_id,details)
      SELECT $1::varchar(254),'ONCHAIN_PH_PAYMENT_VERIFIED',l.id,jsonb_build_object('phId',$2::varchar(80),'txHash',$3::text,'chainId',97,'amount',20)
      FROM help_links l WHERE l.ph_id=$2::varchar(80) AND l.status='CONFIRMED'`,[req.auth.email||'member',ph.id,verified.transactionHash]);
    await require('../services/commissionEngine').recordCompletedPhIncome(client,{phId:ph.id,memberId:ph.member_id,phAmount:sent.rows[0].amount,memberName:ph.member_name||''});
    const consumedPin = await client.query(`UPDATE pin_purchases SET status='CONSUMED'
      WHERE id=$1::varchar(80) AND member_id=$2::uuid AND status='REQUESTED' RETURNING id`,[allocatedPin.id,req.auth.sub]);
    if (!consumedPin.rowCount) throw fail('The reserved PIN changed before PH completion. Payment has been verified but PIN reconciliation needs review.',409);
    await client.query(`INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id)
      SELECT $1::varchar(80),$2::uuid,'USED',$3::varchar(80)
      WHERE NOT EXISTS(SELECT 1 FROM pin_wallet_ledger WHERE pin_id=$1::varchar(80) AND event_type='USED' AND reference_id=$3::varchar(80))`,[allocatedPin.id,req.auth.sub,ph.id]);
    // New progressive streak engine: daily completion is idempotent and each PH row
    // releases its own three GH installments after the relevant group's six-success lag.
    await require('../services/phStreakEngine').recordVerifiedPH(client,{ph,memberId:req.auth.sub,transactionHash:verified.transactionHash});
    await client.query('COMMIT');
    // Matching runs after the verified PH transaction commits. A matching/RPC
    // failure must never roll back or misreport the already verified PH payment.
    try {
      await require('../services/linkAssignment').processAutomaticAssignments({ limit: 40, actor: 'post-ph-confirmation' });
    } catch (assignmentError) {
      console.error('[LINK ASSIGNMENT] Post-PH matching deferred:', assignmentError.message);
    }
    res.json({success:true,blockchainVerified:true,txHash:verified.transactionHash,blockNumber:verified.blockNumber,amount:20,message:'Two 10 mUSDT transfers were verified on BNB Testnet. PH is completed.'});
  } catch(error) { try{await client.query('ROLLBACK');}catch(_){} next(error); }
  finally { client.release(); }
});

// Member confirms receipt of an eligible, fully matched incoming GH in practice mode.
// A sent PH slip is not treated as received GH until the receiver confirms it.
router.post('/gh-requests/:id/received', async(req,res,next)=>{
  try{
    const result=await pool.query(`UPDATE gh_requests g SET status='COMPLETED',metadata=g.metadata || jsonb_build_object('practiceMode',true,'receiverConfirmedAt',NOW(),'receiverConfirmedBy',g.member_id::text)
      WHERE g.id=$1 AND g.member_id=$2 AND g.gh_type='PH_USER' AND g.status='MATCHED' AND g.unmatched_balance<=0 AND g.eligible_at<=NOW()
        AND EXISTS (SELECT 1 FROM help_links l WHERE l.gh_id=g.id AND l.status IN ('SLIP_UPLOADED','CONFIRMED'))
        AND NOT EXISTS (SELECT 1 FROM help_links l WHERE l.gh_id=g.id AND l.status NOT IN ('SLIP_UPLOADED','CONFIRMED','SWAPPED'))
      RETURNING id,source_ph_id,source_installment,requested_amount,metadata`,[req.params.id,req.auth.sub]);
    if(!result.rowCount) return res.status(409).json({success:false,message:'GH is not yet eligible, fully matched, or ready for receipt confirmation.'});
    res.json({success:true,practiceMode:true,message:'GH receipt confirmed and saved to GH History. This is a practice confirmation, not blockchain verification.'});
  }catch(error){next(error);}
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
  
  const client=await pool.connect();
  try { await client.query('BEGIN');
    const quantity=Number(req.body?.quantity ?? 1);
    if(!Number.isInteger(quantity)||quantity<1||quantity>100) throw fail('Choose between 1 and 100 GH requests.');
    const member=await client.query('SELECT full_name,status FROM members WHERE id=$1 FOR UPDATE',[req.auth.sub]);
    if(!member.rowCount||member.rows[0].status!=='active') throw fail('Active member account required.',403);
    const earned=await client.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM member_income_ledger WHERE member_id=$1 AND source_type='WORKING_INCOME' AND status='unclaimed'`,[req.auth.sub]);
    const reserved=await client.query(`SELECT COALESCE(SUM(requested_amount),0)::numeric AS total FROM gh_requests WHERE member_id=$1 AND gh_type='WORKING_INCOME' AND status<>'CANCELLED'`,[req.auth.sub]);
    const available=Number(earned.rows[0].total)-Number(reserved.rows[0].total);
    const eligible=Math.floor((available+0.000001)/20);
    if(quantity>eligible) throw fail(`You can currently request ${eligible} Working Income GH request(s). Available Working Income: ${Math.max(0,available).toFixed(2)} USDT. Each request requires 20 USDT.`,409);
    const created=[];
    for(let i=0;i<quantity;i++){
      const memberRequestId=id('GH');
      const childRows=[];
      for(let part=1;part<=2;part++){
        const requestId=id('GH');
        const result=await client.query(`INSERT INTO gh_requests(id,member_id,member_name,requested_amount,unmatched_balance,status,metadata,gh_type,eligible_at)
          VALUES($1,$2,$3,10,10,'OPEN',$4::jsonb,'WORKING_INCOME',NOW())
          RETURNING id,requested_amount,unmatched_balance,status,created_at,eligible_at,gh_type`,
          [requestId,req.auth.sub,member.rows[0].full_name,JSON.stringify({practiceMode:true,memberSubmitted:true,source:'WORKING_INCOME',memberRequestId,memberRequestAmount:20,splitPart:part,splitTotal:2})]);
        childRows.push(result.rows[0]);
      }
      created.push({id:memberRequestId,requested_amount:20,parts:childRows});
    }
    await client.query('COMMIT');
    res.status(201).json({success:true,requests:created,requestCount:created.length,adminGhRecordCount:created.length*2,message:`${created.length} Working Income GH request(s) created. Each member request is represented by two separate 10 USDT GH records in Admin Link Swap.`});
  } catch(error){try{await client.query('ROLLBACK');}catch(_){} next(error);} finally{client.release();}
});

module.exports=router;
