const express = require('express');
const crypto = require('crypto');
const { pool, ensureSchema } = require('../db');
const { requireAuth } = require('../auth');
const { generateId } = require('../idGenerator');
const router = express.Router();

router.use(requireAuth);
const id = (prefix) => generateId(prefix === 'PGPIN' ? 'PIN' : prefix.startsWith('GH') ? 'GH' : prefix);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

router.get('/activity', async (req, res, next) => {
  try {
    await ensureSchema();
    const memberId = req.auth.sub;
    await pool.query("UPDATE gh_requests SET status='OPEN' WHERE member_id=$1 AND status='SCHEDULED' AND eligible_at<=NOW()",[memberId]);
    const [pins, ph, gh, counts, wallet, matchedLinks] = await Promise.all([
      pool.query('SELECT id,quantity,amount,status,created_at,metadata FROM pin_purchases WHERE member_id=$1 ORDER BY created_at DESC LIMIT 100', [memberId]),
      pool.query('SELECT id,member_id,member_name,amount,status,created_at,approved_at,rejected_at,payment_sent_at,metadata,unmatched_balance FROM ph_requests WHERE member_id=$1 ORDER BY created_at DESC LIMIT 100', [memberId]),
      pool.query('SELECT id,requested_amount,unmatched_balance,status,created_at,eligible_at,gh_type,source_ph_id,source_installment,metadata FROM gh_requests WHERE member_id=$1 ORDER BY created_at DESC LIMIT 100', [memberId]),
      pool.query("SELECT COUNT(*)::int AS today FROM pin_purchases WHERE member_id=$1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date", [memberId]),
      pool.query('SELECT wallet_address FROM members WHERE id=$1',[memberId]),
      pool.query(`SELECT l.id,l.ph_id,l.gh_id,l.amount,l.status,l.expires_at,l.created_at,
                         g.gh_type,g.member_name AS gh_member_name,
                         COALESCE(NULLIF(m.full_name,''),NULLIF(g.member_name,''),sw.system_id,'System Receiver') AS receiver_name,
                         COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),sw.system_id,g.system_id,'—') AS receiver_user_id,
                         COALESCE(NULLIF(m.wallet_address,''),NULLIF(g.wallet_address,''),sw.wallet_address,'') AS receiver_wallet
                  FROM help_links l
                  LEFT JOIN gh_requests g ON g.id=l.gh_id
                  LEFT JOIN members m ON m.id=l.receiver_id
                  LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
                  WHERE l.sender_id=$1 AND l.status NOT IN ('SWAPPED','EXPIRED')
                  ORDER BY l.created_at DESC`, [memberId])
    ]);
    res.json({ success:true, pins:pins.rows, phRequests:ph.rows, ghRequests:gh.rows, matchedLinks:matchedLinks.rows, pinCountToday:counts.rows[0].today, walletAddress:wallet.rows[0]?.wallet_address||'' });
  } catch (error) { next(error); }
});

// Practice-mode purchase: creates a pending simulation order only. It never claims payment or activates value.
router.post('/pins', async (req, res, next) => {
  const quantity = Number(req.body?.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) return res.status(400).json({ success:false, message:'Select between 1 and 10 PINs.' });
  const client = await pool.connect();
  try {
    await ensureSchema();
    await client.query('BEGIN');
    const member = await client.query('SELECT id,status FROM members WHERE id=$1 FOR UPDATE', [req.auth.sub]);
    if (!member.rowCount || member.rows[0].status !== 'active') throw fail('Active member account required.', 403);
    const daily = await client.query("SELECT COALESCE(SUM(quantity),0)::int AS total FROM pin_purchases WHERE member_id=$1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date", [req.auth.sub]);
    if (daily.rows[0].total + quantity > 10) throw fail(`Daily limit reached. You have ${10-daily.rows[0].total} PIN(s) remaining.`, 409);
    const created = [];
    for (let i=0;i<quantity;i++) {
      const pinId = id('PGPIN');
      const phId = id('PH');
      await client.query(`INSERT INTO pin_purchases(id,member_id,quantity,amount,status,metadata) VALUES($1,$2,1,5,'SIMULATED_PENDING_PAYMENT',$3::jsonb)`, [pinId,req.auth.sub,JSON.stringify({practiceMode:true,unitPrice:5})]);
      await client.query(`INSERT INTO ph_requests(id,member_id,member_name,amount,status,metadata) SELECT $1,id,full_name,100,'Not Requested',$3::jsonb FROM members WHERE id=$2`, [phId,req.auth.sub,JSON.stringify({practiceMode:true,pinId})]);
      created.push({id:pinId,phId,status:'SIMULATED_PENDING_PAYMENT'});
    }
    await client.query('COMMIT');
    res.status(201).json({success:true,practiceMode:true,created,pinCountToday:daily.rows[0].total+quantity,message:'Practice PIN order saved. No payment was processed.'});
  } catch(error) { try{await client.query('ROLLBACK');}catch(_){} next(error); }
  finally { client.release(); }
});

router.post('/wallet', async (req,res,next)=>{
  try{await ensureSchema();const address=String(req.body?.address||'').trim();if(!/^0x[a-fA-F0-9]{40}$/.test(address))return res.status(400).json({success:false,message:'Enter a valid EVM wallet address.'});const r=await pool.query("UPDATE members SET wallet_address=$1,updated_at=NOW() WHERE id=$2 AND status='active' RETURNING wallet_address",[address,req.auth.sub]);if(!r.rowCount)return res.status(404).json({success:false,message:'Active member account not found.'});res.json({success:true,walletAddress:r.rows[0].wallet_address});}catch(error){next(error);}
});

router.post('/ph-requests/:id/request', async (req,res,next) => {
  try {
    await ensureSchema();
    const result = await pool.query(`UPDATE ph_requests SET status='Pending Approval',created_at=NOW(),metadata=metadata || '{"memberSubmitted":true,"practiceMode":true}'::jsonb WHERE id=$1 AND member_id=$2 AND status='Not Requested' RETURNING id,status,amount,created_at`, [req.params.id,req.auth.sub]);
    if (!result.rowCount) return res.status(404).json({success:false,message:'Eligible PH request not found or already submitted.'});
    res.json({success:true,request:result.rows[0],message:'Practice PH request submitted for admin review.'});
  } catch(error){next(error);}
});

router.post('/gh-requests', async (req,res,next) => {
  const client=await pool.connect();
  try {
    await ensureSchema(); await client.query('BEGIN');
    const member=await client.query('SELECT full_name,status FROM members WHERE id=$1 FOR UPDATE',[req.auth.sub]);
    if(!member.rowCount||member.rows[0].status!=='active')throw fail('Active member account required.',403);
    const earned=await client.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM member_income_ledger WHERE member_id=$1 AND status='unclaimed'`,[req.auth.sub]);
    const reserved=await client.query(`SELECT COALESCE(SUM(requested_amount),0)::numeric AS total FROM gh_requests WHERE member_id=$1 AND gh_type='WORKING_INCOME' AND status<>'CANCELLED'`,[req.auth.sub]);
    const available=Number(earned.rows[0].total)-Number(reserved.rows[0].total);
    if(available<100){await client.query('ROLLBACK');return res.status(409).json({success:false,message:`You need 100 USDT of eligible unclaimed income. Current available income: ${Math.max(0,available).toFixed(2)} USDT.`});}
    const requestId=id('GH');
    const result=await client.query(`INSERT INTO gh_requests(id,member_id,member_name,requested_amount,unmatched_balance,status,metadata,gh_type,eligible_at) VALUES($1,$2,$3,100,100,'OPEN',$4::jsonb,'WORKING_INCOME',NOW()) RETURNING id,requested_amount,unmatched_balance,status,created_at,eligible_at,gh_type`,[requestId,req.auth.sub,member.rows[0].full_name,JSON.stringify({practiceMode:true,memberSubmitted:true,source:'WORKING_INCOME'})]);
    await client.query('COMMIT'); res.status(201).json({success:true,request:result.rows[0],message:'100 USDT Working Income GH request created.'});
  } catch(error){try{await client.query('ROLLBACK');}catch(_){} next(error);} finally{client.release();}
});

module.exports=router;
