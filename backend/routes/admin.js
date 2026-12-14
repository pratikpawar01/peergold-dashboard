const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { pool, ensureSchema } = require("../db");
const { createToken, requireAuth, requireAdmin } = require("../auth");
const router = express.Router();

const DEPARTMENTS = ["members", "pin_management", "ph_requests", "treasury", "reports", "system_settings", "admin_roles", "link_swap"];
function safeEqual(left, right) {
  const a = crypto.createHash("sha256").update(String(left || "")).digest();
  const b = crypto.createHash("sha256").update(String(right || "")).digest();
  return crypto.timingSafeEqual(a, b);
}
function requireDepartment(department) {
  return async (req, res, next) => {
    try {
      if (req.auth?.role === "master_admin" || req.auth?.role === "admin") return next();
      const result = await pool.query("SELECT departments,status FROM admin_accounts WHERE id=$1", [req.auth.sub]);
      const account = result.rows[0];
      if (!account || account.status !== "active") return res.status(403).json({ success:false, message:"Admin account is disabled or unavailable." });
      if (!account.departments.includes(department)) return res.status(403).json({ success:false, message:"You do not have access to this department." });
      next();
    } catch (error) { next(error); }
  };
}
function requireMaster(req,res,next) {
  if (req.auth?.role !== "master_admin" && req.auth?.role !== "admin") return res.status(403).json({success:false,message:"Master Admin access required."});
  next();
}
function audit(actor, action, target, details={}) {
  return pool.query("INSERT INTO admin_audit_log(actor_email,action,target_email,details) VALUES($1,$2,$3,$4)",[actor,action,target||null,JSON.stringify(details)]);
}

function dateFilters(query, startIndex=1) {
  const clauses=[]; const values=[];
  if(query.from){ values.push(query.from); clauses.push(`created_at >= $${startIndex+values.length-1}::date`); }
  if(query.to){ values.push(query.to); clauses.push(`created_at < ($${startIndex+values.length-1}::date + INTERVAL '1 day')`); }
  return {clauses,values};
}
function csvCell(value){ const s=value==null?"":String(value); return `"${s.replace(/"/g,'""')}"`; }
function sendCsv(res, filename, headers, rows){
  res.setHeader('Content-Type','text/csv; charset=utf-8');
  res.setHeader('Content-Disposition',`attachment; filename="${filename}"`);
  res.send([headers, ...rows].map(row=>row.map(csvCell).join(',')).join('\r\n'));
}

router.post("/login", async (req,res,next)=>{
  try {
    await ensureSchema();
    const email=String(req.body?.email||"").trim().toLowerCase();
    const password=String(req.body?.password||"");
    if(!email||!password) return res.status(400).json({success:false,message:"Enter your admin email and password."});
    if (process.env.APP_MODE === "development") {
      const demoEmail=String(process.env.DEMO_ADMIN_EMAIL||"admin@peergold.test").trim().toLowerCase();
      const demoPassword=process.env.DEMO_ADMIN_PASSWORD||"admin123";
      if(email===demoEmail && safeEqual(password,demoPassword)){
        const admin={id:"peergold-demo-admin",name:"Development Admin",email,role:"admin",departments:DEPARTMENTS};
        return res.json({success:true,admin,token:createToken(admin)});
      }
    }
    const masterEmail=String(process.env.ADMIN_EMAIL||"").trim().toLowerCase();
    const masterPassword=process.env.ADMIN_PASSWORD||"";
    if(masterEmail && masterPassword.length>=16 && email===masterEmail && safeEqual(password,masterPassword)){
      const admin={id:"peergold-master-admin",name:"Master Admin",email,role:"master_admin",departments:DEPARTMENTS};
      return res.json({success:true,admin,token:createToken(admin)});
    }
    const result=await pool.query("SELECT * FROM admin_accounts WHERE email=$1",[email]);
    const row=result.rows[0];
    if(!row || row.status!=="active" || !(await bcrypt.compare(password,row.password_hash))){
      return res.status(401).json({success:false,message:"Incorrect admin email or password."});
    }
    const admin={id:row.id,name:row.name,email:row.email,role:"department_admin",departments:row.departments};
    return res.json({success:true,admin,token:createToken(admin)});
  } catch(error){next(error);}
});

router.use(requireAuth,requireAdmin);
router.get("/roles",requireMaster,async(_req,res,next)=>{
  try{await ensureSchema();const r=await pool.query("SELECT id,name,email,departments,status,created_at,updated_at FROM admin_accounts ORDER BY created_at DESC");res.json({success:true,admins:r.rows});}catch(e){next(e);}
});
router.post("/roles",requireMaster,async(req,res,next)=>{
  try{
    await ensureSchema();
    const name=String(req.body.name||"").trim(),email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||"");
    const departments=[...new Set(Array.isArray(req.body.departments)?req.body.departments:[])];
    if(name.length<2||!/^\S+@\S+\.\S+$/.test(email)||password.length<12||departments.length===0||departments.some(d=>!DEPARTMENTS.includes(d))) return res.status(400).json({success:false,message:"Enter a valid name, email, password (12+ characters) and at least one valid department."});
    const hash=await bcrypt.hash(password,12),id=crypto.randomUUID();
    const r=await pool.query("INSERT INTO admin_accounts(id,name,email,password_hash,departments) VALUES($1,$2,$3,$4,$5) RETURNING id,name,email,departments,status,created_at,updated_at",[id,name,email,hash,departments]);
    await audit(req.auth.email,"admin_created",email,{departments});
    res.status(201).json({success:true,admin:r.rows[0]});
  }catch(e){if(e.code==="23505")return res.status(409).json({success:false,message:"An admin already exists with this email."});next(e);}
});
router.put("/roles/:id",requireMaster,async(req,res,next)=>{
  try{
    const departments=[...new Set(Array.isArray(req.body.departments)?req.body.departments:[])];
    const status=req.body.status||"active";
    if(String(req.body.name||"").trim().length<2||!departments.length||departments.some(d=>!DEPARTMENTS.includes(d))||!["active","disabled"].includes(status))return res.status(400).json({success:false,message:"Select valid departments and status."});
    const r=await pool.query("UPDATE admin_accounts SET name=$1,departments=$2,status=$3,updated_at=NOW() WHERE id=$4 RETURNING id,name,email,departments,status,created_at,updated_at",[String(req.body.name||"").trim(),departments,status,req.params.id]);
    if(!r.rowCount)return res.status(404).json({success:false,message:"Admin not found."});
    await audit(req.auth.email,"admin_permissions_updated",r.rows[0].email,{departments,status});
    res.json({success:true,admin:r.rows[0]});
  }catch(e){next(e);}
});
router.get("/treasury",requireDepartment("treasury"),async(_req,res,next)=>{
  try{await ensureSchema();const [inflow,outflow,reserved]=await Promise.all([
    pool.query("SELECT COALESCE(SUM(amount),0)::numeric AS total FROM transactions WHERE type IN ('deposit','inflow') AND status IN ('Completed','completed','Success','success')"),
    pool.query("SELECT COALESCE(SUM(amount),0)::numeric AS total FROM transactions WHERE type IN ('withdrawal','outflow') AND status IN ('Completed','completed','Success','success')"),
    pool.query("SELECT COALESCE(SUM(amount),0)::numeric AS total FROM transactions WHERE status IN ('Pending','pending','Reserved','reserved')")
  ]);res.json({success:true,treasury:{totalInflow:Number(inflow.rows[0].total),totalOutflow:Number(outflow.rows[0].total),reserved:Number(reserved.rows[0].total),available:null,notice:"Treasury totals reflect recorded transaction rows; available balance requires a reconciled ledger."}});}catch(e){next(e);}
});
router.get("/audit",requireDepartment("admin_roles"),async(_req,res,next)=>{try{const r=await pool.query("SELECT id,actor_email,action,target_email,details,created_at FROM admin_audit_log ORDER BY created_at DESC LIMIT 200");res.json({success:true,events:r.rows});}catch(e){next(e);}});
router.get("/overview", requireDepartment("reports"), async (_req, res, next) => {
  try {
    await ensureSchema();
    const [members, pins, ph, withdrawals] = await Promise.all([
      pool.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'active')::int AS active, COUNT(*) FILTER (WHERE status = 'blocked')::int AS blocked FROM members`),
      pool.query("SELECT COALESCE(SUM(quantity), 0)::int AS total FROM pin_purchases"),
      pool.query("SELECT COUNT(*)::int AS total FROM ph_requests WHERE status = 'Pending Approval'"),
      pool.query("SELECT COUNT(*)::int AS total FROM transactions WHERE type = 'withdrawal' AND status = 'Pending'")
    ]);
    const recent = await pool.query("SELECT id, full_name, email, referral_code, sponsor_code, status, role, created_at FROM members ORDER BY created_at DESC LIMIT 5");
    res.json({ success: true, stats: {
      totalMembers: members.rows[0].total,
      activeMembers: members.rows[0].active,
      blockedMembers: members.rows[0].blocked,
      totalPins: pins.rows[0].total,
      pendingPH: ph.rows[0].total,
      pendingWithdrawals: withdrawals.rows[0].total,
      recentMembers: recent.rows.map((row) => ({ id: row.id, fullName: row.full_name, email: row.email, referralCode: row.referral_code, sponsorCode: row.sponsor_code, status: row.status, role: row.role, createdAt: row.created_at }))
    }});
  } catch (error) { next(error); }
});

router.get("/members/export.csv", requireDepartment("members"), async (req,res,next)=>{
  try{
    await ensureSchema();
    const values=[]; const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(m.full_name ILIKE $${values.length} OR m.email ILIKE $${values.length} OR m.referral_code ILIKE $${values.length} OR m.user_code ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`m.created_at >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`m.created_at < ($${values.length}::date + INTERVAL '1 day')`);}
    const q=await pool.query(`SELECT m.user_code,m.full_name,m.email,m.referral_code,m.sponsor_code,s.full_name AS sponsor_name,m.status,m.created_at FROM members m LEFT JOIN members s ON s.referral_code=m.sponsor_code ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY m.created_at DESC`,values);
    sendCsv(res,'peergold-user-report.csv',['SP User ID','Username','Email','Sponsor Name','Sponsor ID','Joining Date','Status'],q.rows.map(x=>[x.user_code||x.referral_code,x.full_name,x.email,x.sponsor_name,x.sponsor_code,x.created_at?.toISOString?.()||x.created_at,x.status]));
  }catch(e){next(e);}
});
router.get("/members", requireDepartment("members"), async (req, res, next) => {
  try {
    await ensureSchema();
    const values=[]; const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(m.full_name ILIKE $${values.length} OR m.email ILIKE $${values.length} OR m.referral_code ILIKE $${values.length} OR m.user_code ILIKE $${values.length} OR m.sponsor_code ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`m.created_at >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`m.created_at < ($${values.length}::date + INTERVAL '1 day')`);}
    if(req.query.status && ['active','blocked'].includes(req.query.status)){values.push(req.query.status);where.push(`m.status=$${values.length}`);}
    const result = await pool.query(`SELECT m.id,m.user_code,m.full_name,m.email,m.referral_code,m.sponsor_code,s.full_name AS sponsor_name,m.status,m.role,m.created_at FROM members m LEFT JOIN members s ON s.referral_code=m.sponsor_code ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY m.created_at DESC LIMIT 1000`, values);
    res.json({ success: true, members: result.rows.map((row) => ({ id: row.id, userId:row.user_code||row.referral_code, fullName: row.full_name, email: row.email, referralCode: row.referral_code, sponsorCode: row.sponsor_code, sponsorName:row.sponsor_name||'', status: row.status, role: row.role, createdAt: row.created_at })) });
  } catch (error) { next(error); }
});

router.get("/income", requireDepartment("reports"), async (req,res,next)=>{
  try{
    await ensureSchema();
    const values=[];const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(m.user_code ILIKE $${values.length} OR m.referral_code ILIKE $${values.length} OR m.full_name ILIKE $${values.length} OR m.sponsor_code ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`COALESCE(l.claimed_at,l.earned_at) >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`COALESCE(l.claimed_at,l.earned_at) < ($${values.length}::date + INTERVAL '1 day')`);}
    const q=await pool.query(`SELECT m.id,m.user_code,m.referral_code,m.full_name,m.sponsor_code,s.full_name AS sponsor_name,COALESCE(p.total_pins,0)::int AS total_pins,COALESCE(SUM(l.amount) FILTER(WHERE l.status='claimed'),0)::numeric AS claimed_income,COALESCE(SUM(l.amount) FILTER(WHERE l.status='unclaimed'),0)::numeric AS unclaimed_income,MAX(l.claimed_at) AS last_claimed_at,CASE WHEN COUNT(l.id)=0 THEN 'No income' WHEN BOOL_AND(l.status='claimed') THEN 'Claimed' WHEN BOOL_AND(l.status='unclaimed') THEN 'Unclaimed' ELSE 'Partially claimed' END AS income_status FROM members m LEFT JOIN members s ON s.referral_code=m.sponsor_code LEFT JOIN (SELECT member_id,SUM(quantity) AS total_pins FROM pin_purchases WHERE status IN ('Paid','paid','Completed','completed','Success','success') GROUP BY member_id) p ON p.member_id=m.id LEFT JOIN member_income_ledger l ON l.member_id=m.id ${where.length?'WHERE '+where.join(' AND '):''} GROUP BY m.id,s.full_name,p.total_pins ORDER BY m.created_at DESC LIMIT 1000`,values);
    res.json({success:true,incomes:q.rows.map(r=>({userId:r.user_code||r.referral_code,userName:r.full_name,sponsorId:r.sponsor_code,sponsorName:r.sponsor_name||'',totalPins:Number(r.total_pins),claimedIncome:Number(r.claimed_income),unclaimedIncome:Number(r.unclaimed_income),claimedAt:r.last_claimed_at,status:r.income_status}))});
  }catch(e){next(e);}
});
router.get("/income/:userId/history", requireDepartment("reports"), async(req,res,next)=>{
  try{
    await ensureSchema();
    const member=await pool.query("SELECT id FROM members WHERE user_code=$1 OR referral_code=$1 LIMIT 1",[req.params.userId]);
    if(!member.rowCount)return res.status(404).json({success:false,message:"Member not found."});
    const history=await pool.query("SELECT id,source_type,source_reference,amount,status,earned_at,claimed_at,metadata FROM member_income_ledger WHERE member_id=$1 ORDER BY earned_at DESC LIMIT 500",[member.rows[0].id]);
    res.json({success:true,history:history.rows.map(r=>({id:r.id,sourceType:r.source_type,sourceReference:r.source_reference,amount:Number(r.amount),status:r.status,earnedAt:r.earned_at,claimedAt:r.claimed_at,metadata:r.metadata}))});
  }catch(e){next(e);}
});

router.get("/income/export.csv", requireDepartment("reports"), async(req,res,next)=>{
  try{
    await ensureSchema();
    const values=[];const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(m.user_code ILIKE $${values.length} OR m.referral_code ILIKE $${values.length} OR m.full_name ILIKE $${values.length} OR m.sponsor_code ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`COALESCE(l.claimed_at,l.earned_at) >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`COALESCE(l.claimed_at,l.earned_at) < ($${values.length}::date + INTERVAL '1 day')`);}
    const q=await pool.query(`SELECT m.user_code,m.referral_code,m.full_name,m.sponsor_code,s.full_name AS sponsor_name,COALESCE(p.total_pins,0)::int AS total_pins,COALESCE(SUM(l.amount) FILTER(WHERE l.status='claimed'),0)::numeric AS claimed_income,COALESCE(SUM(l.amount) FILTER(WHERE l.status='unclaimed'),0)::numeric AS unclaimed_income,MAX(l.claimed_at) AS claimed_at FROM members m LEFT JOIN members s ON s.referral_code=m.sponsor_code LEFT JOIN (SELECT member_id,SUM(quantity) AS total_pins FROM pin_purchases WHERE status IN ('Paid','paid','Completed','completed','Success','success') GROUP BY member_id) p ON p.member_id=m.id LEFT JOIN member_income_ledger l ON l.member_id=m.id ${where.length?'WHERE '+where.join(' AND '):''} GROUP BY m.id,s.full_name,p.total_pins ORDER BY m.created_at DESC`,values);
    sendCsv(res,'peergold-income-report.csv',['User ID','User Name','Sponsor ID','Sponsor Name','Total Pins','Claimed Income','Unclaimed Income','Last Claimed At'],q.rows.map(r=>[r.user_code||r.referral_code,r.full_name,r.sponsor_code,r.sponsor_name,r.total_pins,r.claimed_income,r.unclaimed_income,r.claimed_at]));
  }catch(e){next(e);}
});

router.patch("/members/:id/status", requireDepartment("members"), async (req, res, next) => {
  try {
    await ensureSchema();
    const nextStatus = req.body.status;
    if (!["active", "blocked"].includes(nextStatus)) return res.status(400).json({ success: false, message: "Invalid member status." });
    const result = await pool.query(
      `UPDATE members SET status = $1, updated_at = NOW() WHERE id = $2
       RETURNING id, full_name, email, referral_code, sponsor_code, status, role, created_at`,
      [nextStatus, req.params.id]
    );
    if (!result.rowCount) return res.status(404).json({ success: false, message: "Member not found." });
    const row = result.rows[0];
    res.json({ success: true, member: { id: row.id, fullName: row.full_name, email: row.email, referralCode: row.referral_code, sponsorCode: row.sponsor_code, status: row.status, role: row.role, createdAt: row.created_at } });
  } catch (error) { next(error); }
});

router.get("/ph-requests/export.csv", requireDepartment("ph_requests"), async(req,res,next)=>{
  try{
    await ensureSchema();
    const values=[];const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(p.id ILIKE $${values.length} OR p.member_name ILIKE $${values.length} OR p.member_id::text ILIKE $${values.length} OR COALESCE(p.recipient_name,'') ILIKE $${values.length} OR COALESCE(rm.full_name,'') ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`p.created_at >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`p.created_at < ($${values.length}::date + INTERVAL '1 day')`);}
    if(req.query.status){
      if(req.query.status==='Pending'){where.push(`p.status IN ('Pending','Pending Approval')`);}
      else if(req.query.status==='Confirmed'){where.push(`p.status IN ('Confirmed','Approved')`);}
      else {values.push(req.query.status);where.push(`p.status=$${values.length}`);}
    }
    const q=await pool.query(`SELECT p.id,p.member_id,p.member_name,p.amount,p.status,p.created_at,p.approved_at,p.recipient_member_id,p.recipient_name,rm.full_name AS recipient_full_name FROM ph_requests p LEFT JOIN members rm ON rm.id=p.recipient_member_id ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY p.created_at DESC`,values);
    sendCsv(res,'peergold-ph-history.csv',['PH ID','User ID','User Name','Created At','Approved At','Sent To User ID','Sent To User Name','Amount','Status'],q.rows.map(r=>[r.id,r.member_id,r.member_name,r.created_at,r.approved_at,r.recipient_member_id,r.recipient_name||r.recipient_full_name,r.amount,r.status]));
  }catch(e){next(e);}
});
router.get("/ph-requests", requireDepartment("ph_requests"), async (req, res, next) => {
  try {
    await ensureSchema();
    const values=[];const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(p.id ILIKE $${values.length} OR p.member_name ILIKE $${values.length} OR p.member_id::text ILIKE $${values.length} OR COALESCE(p.recipient_name,'') ILIKE $${values.length} OR COALESCE(rm.full_name,'') ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`p.created_at >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`p.created_at < ($${values.length}::date + INTERVAL '1 day')`);}
    if(req.query.status){
      if(req.query.status==='Pending'){where.push(`p.status IN ('Pending','Pending Approval')`);}
      else if(req.query.status==='Confirmed'){where.push(`p.status IN ('Confirmed','Approved')`);}
      else {values.push(req.query.status);where.push(`p.status=$${values.length}`);}
    }
    const result = await pool.query(`SELECT p.id,p.member_id,p.member_name,p.amount,p.status,p.address,p.created_at,p.approved_at,p.rejected_at,p.rejection_reason,p.recipient_member_id,p.recipient_name,rm.full_name AS recipient_full_name,rm.referral_code AS recipient_user_code,m.user_code,m.referral_code FROM ph_requests p LEFT JOIN members m ON m.id=p.member_id LEFT JOIN members rm ON rm.id=p.recipient_member_id ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY p.created_at DESC LIMIT 1000`, values);
    res.json({ success: true, requests: result.rows.map((row) => ({ id: row.id, memberId: row.user_code||row.referral_code||row.member_id, memberName: row.member_name, amount: Number(row.amount), status: row.status, address: row.address, createdAt: row.created_at, approvedAt: row.approved_at, rejectedAt:row.rejected_at, rejectionReason:row.rejection_reason, recipientUserId:row.recipient_user_code||row.recipient_member_id, recipientName:row.recipient_name||row.recipient_full_name||'' })) });
  } catch (error) { next(error); }
});



router.get('/pins', requireDepartment('pin_management'), async (req,res,next) => {
  try {
    await ensureSchema();
    const r=await pool.query(`SELECT p.id,p.member_id,m.full_name,m.email,p.quantity,p.amount,p.status,p.created_at,p.metadata FROM pin_purchases p LEFT JOIN members m ON m.id=p.member_id ORDER BY p.created_at DESC LIMIT 1000`);
    res.json({success:true,pins:r.rows.map(x=>({id:x.id,memberId:x.member_id,memberName:x.full_name||'Member',email:x.email||'',quantity:x.quantity,amount:Number(x.amount),status:x.status,createdAt:x.created_at,practiceMode:Boolean(x.metadata?.practiceMode)}))});
  } catch(e){next(e);}
});

router.patch('/ph-requests/:id/decision', requireDepartment('ph_requests'), async (req,res,next) => {
  try {
    await ensureSchema();
    const decision=String(req.body?.decision||'').toLowerCase();
    if(!['approve','reject'].includes(decision)) return res.status(400).json({success:false,message:'Choose approve or reject.'});
    const address=String(req.body?.address||'').trim();
    const reason=String(req.body?.reason||'').trim().slice(0,500);
    if(decision==='approve' && !address) return res.status(400).json({success:false,message:'Enter a practice recipient address before approval.'});
    const status=decision==='approve'?'Approved':'Rejected By Admin';
    const q=await pool.query(`UPDATE ph_requests SET status=$1,address=$2,approved_at=CASE WHEN $1='Approved' THEN NOW() ELSE approved_at END,rejected_at=CASE WHEN $1='Rejected By Admin' THEN NOW() ELSE rejected_at END,rejection_reason=$3 WHERE id=$4 AND status IN ('Pending Approval','Pending') RETURNING id,member_id,status,address,approved_at,rejected_at`,[status,decision==='approve'?address:'',reason,req.params.id]);
    if(!q.rowCount) return res.status(409).json({success:false,message:'PH request not found or no longer pending.'});
    await audit(req.auth.email,`ph_${decision}`,null,{phId:req.params.id,reason,practiceMode:true});
    res.json({success:true,request:q.rows[0],practiceMode:true});
  }catch(e){next(e);}
});

// LINK SWAP MANAGEMENT — all financial queue changes run inside PostgreSQL transactions.
const linkSwap = require('../services/linkSwap');
router.get('/link-swap/queues', requireDepartment('link_swap'), async (req, res, next) => {
  try {
    const data = await linkSwap.getQueues({ phLimit: req.query.phLimit, ghLimit: req.query.ghLimit });
    res.json({ success: true, ...data });
  } catch (error) { next(error); }
});
router.post('/link-swap/intercept', requireDepartment('link_swap'), async (req, res, next) => {
  try {
    const result = await linkSwap.interceptLink({
      phId: req.body?.phId, ghId: req.body?.ghId, amount: req.body?.amount,
      adminEmail: req.auth.email, extendHours: req.body?.extendHours
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});
router.post('/link-swap/:linkId/swap-receiver', requireDepartment('link_swap'), async (req, res, next) => {
  try {
    const result = await linkSwap.swapReceiver({
      linkId: req.params.linkId, newGhId: req.body?.newGhId, adminEmail: req.auth.email,
      reason: req.body?.reason, extendHours: req.body?.extendHours
    });
    res.json(result);
  } catch (error) { next(error); }
});
router.post('/link-swap/:linkId/swap-sender', requireDepartment('link_swap'), async (req, res, next) => {
  try {
    const result = await linkSwap.swapSender({
      linkId: req.params.linkId, newPhId: req.body?.newPhId, adminEmail: req.auth.email,
      blockOldSender: req.body?.blockOldSender === true, reason: req.body?.reason,
      extendHours: req.body?.extendHours
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});
router.post('/link-swap/expiry-sweep', requireDepartment('link_swap'), async (req, res, next) => {
  try {
    const result = await linkSwap.sweepExpiredLinks({ limit: req.body?.limit, adminEmail: req.auth.email });
    res.json(result);
  } catch (error) { next(error); }
});
router.get('/link-swap/audit', requireDepartment('link_swap'), async (_req, res, next) => {
  try {
    await ensureSchema();
    const result = await pool.query('SELECT id,actor_email,action,link_id,details,created_at FROM link_swap_logs ORDER BY created_at DESC LIMIT 300');
    res.json({ success: true, events: result.rows });
  } catch (error) { next(error); }
});

module.exports = router;
