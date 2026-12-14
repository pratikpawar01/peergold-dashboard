const express = require('express');
const crypto = require('crypto');
const { pool, ensureSchema } = require('../db');
const { requireAuth } = require('../auth');
const router = express.Router();

router.use(requireAuth);
const id = (prefix) => `${prefix}-${crypto.randomUUID()}`;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

router.get('/activity', async (req, res, next) => {
  try {
    await ensureSchema();
    const memberId = req.auth.sub;
    const [pins, ph, gh, counts] = await Promise.all([
      pool.query('SELECT id,quantity,amount,status,created_at,metadata FROM pin_purchases WHERE member_id=$1 ORDER BY created_at DESC LIMIT 100', [memberId]),
      pool.query('SELECT id,member_id,member_name,amount,status,address,created_at,approved_at,rejected_at,metadata,unmatched_balance FROM ph_requests WHERE member_id=$1 ORDER BY created_at DESC LIMIT 100', [memberId]),
      pool.query('SELECT id,requested_amount,unmatched_balance,status,created_at,metadata FROM gh_requests WHERE member_id=$1 ORDER BY created_at DESC LIMIT 100', [memberId]),
      pool.query("SELECT COUNT(*)::int AS today FROM pin_purchases WHERE member_id=$1 AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date", [memberId])
    ]);
    res.json({ success:true, pins:pins.rows, phRequests:ph.rows, ghRequests:gh.rows, pinCountToday:counts.rows[0].today });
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

router.post('/ph-requests/:id/request', async (req,res,next) => {
  try {
    await ensureSchema();
    const result = await pool.query(`UPDATE ph_requests SET status='Pending Approval',created_at=NOW(),metadata=metadata || '{"memberSubmitted":true,"practiceMode":true}'::jsonb WHERE id=$1 AND member_id=$2 AND status='Not Requested' RETURNING id,status,amount,created_at`, [req.params.id,req.auth.sub]);
    if (!result.rowCount) return res.status(404).json({success:false,message:'Eligible PH request not found or already submitted.'});
    res.json({success:true,request:result.rows[0],message:'Practice PH request submitted for admin review.'});
  } catch(error){next(error);}
});

router.post('/gh-requests', async (req,res,next) => {
  try {
    await ensureSchema();
    const amount = String(req.body?.amount ?? '').trim();
    if (!/^\d+(?:\.\d{1,6})?$/.test(amount) || Number(amount)<=0 || Number(amount)>1000000) return res.status(400).json({success:false,message:'Enter a valid GH amount.'});
    const member = await pool.query('SELECT full_name,status FROM members WHERE id=$1',[req.auth.sub]);
    if (!member.rowCount || member.rows[0].status!=='active') return res.status(403).json({success:false,message:'Active member account required.'});
    const requestId=id('GH');
    const result=await pool.query(`INSERT INTO gh_requests(id,member_id,member_name,requested_amount,unmatched_balance,status,metadata) VALUES($1,$2,$3,$4::numeric,$4::numeric,'OPEN',$5::jsonb) RETURNING id,requested_amount,unmatched_balance,status,created_at`,[requestId,req.auth.sub,member.rows[0].full_name,amount,JSON.stringify({practiceMode:true,memberSubmitted:true})]);
    res.status(201).json({success:true,practiceMode:true,request:result.rows[0],message:'Practice GH request created.'});
  } catch(error){next(error);}
});

module.exports=router;
