const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { pool } = require("../db");
const { createToken, requireAuth, requireAdmin } = require("../auth");
const { generateId } = require("../idGenerator");
const { recordCompletedPhIncome } = require("../services/commissionEngine");
const { readPinWalletSettings } = require("../services/pinWalletRotation");
const adminDataReset = require("../services/adminDataReset");
const adminLogin2fa = require("../services/adminLogin2fa");
const router = express.Router();

const dataResetLimiter = require("express-rate-limit").rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many Data Reset security attempts. Please wait 15 minutes and try again." }
});

const DEPARTMENTS = [
  "reports",
  "members",
  "pin_management",
  "system_wallet",
  "ph_requests",
  "link_swap",
  "support",
  "treasury",
  "admin_roles",
  "system_settings",
  "telegram_management"
];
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

// Admin logins are separate from member accounts. The first member stays the
// default sponsor but has no admin access.
const adminLoginLimiter = require("express-rate-limit").rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true,
  standardHeaders: true, legacyHeaders: false,
  message: { success: false, message: "Too many sign-in attempts. Please wait and try again." }
});

router.post("/login", adminLoginLimiter, async (req,res,next)=>{
  try {
    const email=String(req.body?.email||"").trim().toLowerCase();
    const password=String(req.body?.password||"");
    if(!email||!password) return res.status(400).json({success:false,message:"Enter your admin email and password."});
    // Main admin: ADMIN_EMAIL and ADMIN_PASSWORD from the server environment.
    const adminEmail=String(process.env.ADMIN_EMAIL||"").trim().toLowerCase();
    const adminPassword=String(process.env.ADMIN_PASSWORD||"");
    if(adminEmail && adminPassword.length>=12 && email===adminEmail && safeEqual(password,adminPassword)){
      const admin={id:"peergold-master-admin",name:"Administrator",email,role:"admin",departments:DEPARTMENTS};
      if(adminLogin2fa.isAdmin2faRequired()){
        return res.json(await adminLogin2fa.beginLogin2fa(admin));
      }
      return res.json({success:true,admin,token:createToken(admin)});
    }
    const result=await pool.query("SELECT * FROM admin_accounts WHERE email=$1",[email]);
    const row=result.rows[0];
    if(!row || row.status!=="active" || !(await bcrypt.compare(password,row.password_hash))){
      return res.status(401).json({success:false,message:"Incorrect admin email or password."});
    }
    const isCoMaster = row.role==="master_admin" || (Array.isArray(row.departments) && row.departments.includes("admin_roles"));
    const admin={
      id:row.id,
      name:row.name,
      email:row.email,
      role:isCoMaster?"master_admin":"department_admin",
      departments:isCoMaster?DEPARTMENTS:row.departments
    };
    if(adminLogin2fa.isAdmin2faRequired()){
      return res.json(await adminLogin2fa.beginLogin2fa(admin));
    }
    return res.json({success:true,admin,token:createToken(admin)});
  } catch(error){next(error);}
});

router.post("/login/2fa/confirm-setup", adminLoginLimiter, async (req,res,next)=>{
  try {
    const challengeToken=String(req.body?.challengeToken||"");
    const code=String(req.body?.code||"");
    const result=await adminLogin2fa.confirmLogin2faSetup({challengeToken,code,allDepartments:DEPARTMENTS});
    await audit(result.admin.email,"admin_2fa_enabled",result.admin.email,{role:result.admin.role}).catch(()=>{});
    return res.json(result);
  } catch(error){next(error);}
});

router.post("/login/2fa/verify", adminLoginLimiter, async (req,res,next)=>{
  try {
    const challengeToken=String(req.body?.challengeToken||"");
    const code=String(req.body?.code||"");
    const backupCode=String(req.body?.backupCode||"");
    const result=await adminLogin2fa.verifyLogin2fa({challengeToken,code,backupCode,allDepartments:DEPARTMENTS});
    if(result.usedBackupCode){
      await audit(result.admin.email,"admin_2fa_backup_used",result.admin.email,{backupCodesRemaining:result.backupCodesRemaining}).catch(()=>{});
    }
    return res.json(result);
  } catch(error){next(error);}
});

router.use(requireAuth,requireAdmin);
router.get("/roles",requireMaster,async(_req,res,next)=>{
  try{
    const r=await pool.query("SELECT id,name,email,role,departments,status,totp_enabled_at,created_at,updated_at FROM admin_accounts ORDER BY created_at DESC");
    res.json({success:true,admins:r.rows,twoFactorRequired:adminLogin2fa.isAdmin2faRequired()});
  }catch(e){next(e);}
});
router.post("/roles",requireMaster,async(req,res,next)=>{
  try{
    const name=String(req.body.name||"").trim(),email=String(req.body.email||"").trim().toLowerCase(),password=String(req.body.password||"");
    const requestedMaster = req.body.role==="master_admin" || req.body.fullMasterAccess===true;
    let departments=[...new Set(Array.isArray(req.body.departments)?req.body.departments:[])];
    const isCoMaster = requestedMaster || departments.includes("admin_roles") || DEPARTMENTS.every(d=>departments.includes(d));
    if(isCoMaster) departments=[...DEPARTMENTS];
    const role = isCoMaster ? "master_admin" : "department_admin";
    if(name.length<2||!/^\S+@\S+\.\S+$/.test(email)||password.length<12||departments.length===0||departments.some(d=>!DEPARTMENTS.includes(d))) return res.status(400).json({success:false,message:"Enter a valid name, email, password (12+ characters) and at least one valid department."});
    const hash=await bcrypt.hash(password,12),id=crypto.randomUUID();
    const r=await pool.query("INSERT INTO admin_accounts(id,name,email,password_hash,role,departments) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,email,role,departments,status,totp_enabled_at,created_at,updated_at",[id,name,email,hash,role,departments]);
    await audit(req.auth.email,"admin_created",email,{role,departments});
    res.status(201).json({success:true,admin:r.rows[0]});
  }catch(e){if(e.code==="23505")return res.status(409).json({success:false,message:"An admin already exists with this email."});next(e);}
});
router.put("/roles/:id",requireMaster,async(req,res,next)=>{
  try{
    const requestedMaster = req.body.role==="master_admin" || req.body.fullMasterAccess===true;
    let departments=[...new Set(Array.isArray(req.body.departments)?req.body.departments:[])];
    const isCoMaster = requestedMaster || departments.includes("admin_roles") || DEPARTMENTS.every(d=>departments.includes(d));
    if(isCoMaster) departments=[...DEPARTMENTS];
    const role = isCoMaster ? "master_admin" : "department_admin";
    const status=req.body.status||"active";
    const newPassword=String(req.body.password||"");
    if(String(req.body.name||"").trim().length<2||!departments.length||departments.some(d=>!DEPARTMENTS.includes(d))||!["active","disabled"].includes(status))return res.status(400).json({success:false,message:"Select valid departments and status."});
    if(newPassword && newPassword.length<12) return res.status(400).json({success:false,message:"New password must be at least 12 characters."});
    let r;
    if(newPassword){
      const hash=await bcrypt.hash(newPassword,12);
      r=await pool.query("UPDATE admin_accounts SET name=$1,role=$2,departments=$3,status=$4,password_hash=$5,updated_at=NOW() WHERE id=$6 RETURNING id,name,email,role,departments,status,totp_enabled_at,created_at,updated_at",[String(req.body.name||"").trim(),role,departments,status,hash,req.params.id]);
    } else {
      r=await pool.query("UPDATE admin_accounts SET name=$1,role=$2,departments=$3,status=$4,updated_at=NOW() WHERE id=$5 RETURNING id,name,email,role,departments,status,totp_enabled_at,created_at,updated_at",[String(req.body.name||"").trim(),role,departments,status,req.params.id]);
    }
    if(!r.rowCount)return res.status(404).json({success:false,message:"Admin not found."});
    await audit(req.auth.email,"admin_permissions_updated",r.rows[0].email,{role,departments,status,passwordChanged:Boolean(newPassword)});
    res.json({success:true,admin:r.rows[0]});
  }catch(e){next(e);}
});
router.post("/roles/:id/reset-2fa",requireMaster,async(req,res,next)=>{
  try{
    const updated=await adminLogin2fa.resetAccount2fa(req.params.id);
    if(!updated)return res.status(404).json({success:false,message:"Admin not found."});
    await audit(req.auth.email,"admin_2fa_reset",updated.email,{});
    res.json({success:true,admin:updated,message:`2FA reset for ${updated.email}. They will scan a new Google Authenticator QR code on their next login.`});
  }catch(e){next(e);}
});
function adminDateRange(req) {
  const from = String(req.query.from || "").trim();
  const to = String(req.query.to || "").trim();
  const valid = value => !value || /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!valid(from) || !valid(to)) throw Object.assign(new Error("Use valid From and To dates (YYYY-MM-DD)."), { status: 400 });
  if (from && to && from > to) throw Object.assign(new Error("From date must be on or before To date."), { status: 400 });
  return { from: from || null, to: to || null };
}
function reportDateWhere(column, range, values) {
  const clauses = [];
  if (range.from) { values.push(range.from); clauses.push(`${column} >= $${values.length}::date`); }
  if (range.to) { values.push(range.to); clauses.push(`${column} < ($${values.length}::date + INTERVAL '1 day')`); }
  return clauses.length ? ` AND ${clauses.join(" AND ")}` : "";
}
router.get("/treasury",requireDepartment("treasury"),async(req,res,next)=>{
  try {
    
    const range=adminDateRange(req);
    const txValues=[],phValues=[],pinValues=[],ghValues=[];
    const txDate=reportDateWhere("t.created_at",range,txValues);
    const phDate=reportDateWhere("p.payment_sent_at",range,phValues);
    const pinDate=reportDateWhere("o.created_at",range,pinValues);
    const ghDate=reportDateWhere("COALESCE(NULLIF(g.metadata->>'receiverConfirmedAt','')::timestamptz,g.created_at)",range,ghValues);
    const [flow,ph,pins,gh,reserved]=await Promise.all([
      pool.query(`SELECT
        COALESCE(SUM(amount) FILTER(WHERE UPPER(type) IN ('DEPOSIT','INFLOW','PIN_PURCHASE') AND UPPER(status) IN ('COMPLETED','SUCCESS','PRACTICE_CREATED')),0)::numeric AS total_inflow,
        COALESCE(SUM(amount) FILTER(WHERE UPPER(type) IN ('DEPOSIT','INFLOW','PIN_PURCHASE') AND UPPER(status) IN ('COMPLETED','SUCCESS','PRACTICE_CREATED') AND (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date),0)::numeric AS inflow_24h
        FROM transactions t WHERE 1=1${txDate}`,txValues),
      pool.query(`SELECT COUNT(*)::int AS quantity,COALESCE(SUM(amount),0)::numeric AS total,
        COALESCE(SUM(amount) FILTER(WHERE (payment_sent_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date),0)::numeric AS total_24h
        FROM ph_requests p WHERE payment_sent_at IS NOT NULL${phDate}`,phValues),
      pool.query(`SELECT COUNT(*)::int AS quantity,COALESCE(SUM(total_amount),0)::numeric AS total,
        COALESCE(SUM(total_amount) FILTER(WHERE (created_at AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date),0)::numeric AS total_24h
        FROM pin_purchase_orders o WHERE status IN ('COMPLETED','SUCCESS','PRACTICE_CREATED')${pinDate}`,pinValues),
      pool.query(`SELECT
        COUNT(*) FILTER(WHERE status='COMPLETED')::int AS paid_quantity,
        COALESCE(SUM(requested_amount) FILTER(WHERE status='COMPLETED'),0)::numeric AS paid_amount,
        COALESCE(SUM(requested_amount) FILTER(WHERE status='COMPLETED' AND (COALESCE(NULLIF(metadata->>'receiverConfirmedAt','')::timestamptz,created_at) AT TIME ZONE 'Asia/Kolkata')::date=(NOW() AT TIME ZONE 'Asia/Kolkata')::date),0)::numeric AS paid_24h,
        COALESCE(SUM(requested_amount) FILTER(WHERE status NOT IN ('COMPLETED','CANCELLED')),0)::numeric AS liability,
        COUNT(*) FILTER(WHERE status NOT IN ('COMPLETED','CANCELLED'))::int AS pending_quantity
        FROM gh_requests g WHERE 1=1${ghDate}`,ghValues),
      pool.query(`SELECT COALESCE(SUM(amount),0)::numeric AS total FROM transactions t WHERE UPPER(status) IN ('PENDING','RESERVED')${txDate}`,txValues)
    ]);
    const totalPHInflow=Number(ph.rows[0].total||0), phInflow24h=Number(ph.rows[0].total_24h||0);
    const totalInflow=Number(flow.rows[0].total_inflow||0)+totalPHInflow, inflow24h=Number(flow.rows[0].inflow_24h||0)+phInflow24h;
    const totalOutflow=Number(gh.rows[0].paid_amount||0);
    const reservedAmount=Number(reserved.rows[0].total||0), ghLiability=Number(gh.rows[0].liability||0);
    res.json({success:true,treasury:{
      totalInflow,inflow24h,
      totalPHInflow,phInflow24h,totalPHQuantity:Number(ph.rows[0].quantity||0),
      totalPinPurchaseInflow:Number(pins.rows[0].total||0),pinPurchaseInflow24h:Number(pins.rows[0].total_24h||0),totalPinPurchaseQuantity:Number(pins.rows[0].quantity||0),
      totalOutflow,totalOutflow24h:Number(gh.rows[0].paid_24h||0),ghPaidQuantity:Number(gh.rows[0].paid_quantity||0),
      reserved:reservedAmount,ghLiability,ghPendingQuantity:Number(gh.rows[0].pending_quantity||0),
      fundsAvailableForGH:Math.max(0,totalInflow-totalOutflow-reservedAmount),
      dateRange:range,timezone:"Asia/Kolkata",
      notice:"Practice ledger metrics. Total inflow combines recorded member PH volume and PIN purchase transactions; these are not platform-owned cash receipts. Funds available is an estimated recorded inflow less GH paid and reserved transactions, not a verified bank or blockchain balance."
    }});
  } catch(e){next(e);}
});
router.get("/treasury/export.csv",requireDepartment("treasury"),async(req,res,next)=>{
  try {
    const range=adminDateRange(req);
    const q=await pool.query(`SELECT 'PIN_PURCHASE' AS category,o.id AS reference,o.total_amount AS amount,o.quantity,o.status,o.created_at AS event_at
      FROM pin_purchase_orders o WHERE o.status IN ('COMPLETED','SUCCESS','PRACTICE_CREATED')
      UNION ALL
      SELECT 'PH_INFLOW',p.id,p.amount,1,p.status,p.payment_sent_at FROM ph_requests p WHERE p.payment_sent_at IS NOT NULL
      UNION ALL
      SELECT 'GH_OUTFLOW',g.id,g.requested_amount,1,g.status,COALESCE(NULLIF(g.metadata->>'receiverConfirmedAt','')::timestamptz,g.created_at) FROM gh_requests g WHERE g.status='COMPLETED'
      ORDER BY event_at DESC`,[]);
    const rows=q.rows.filter(r=>(!range.from||new Date(r.event_at)>=new Date(`${range.from}T00:00:00+05:30`))&&(!range.to||new Date(r.event_at)<new Date(`${range.to}T00:00:00+05:30`)));
    sendCsv(res,"peerorbit-treasury-ledger.csv",["Category","Reference","Amount USDT","Quantity","Status","Date Time IST"],rows.map(r=>[r.category,r.reference,r.amount,r.quantity,r.status,new Date(r.event_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})]));
  }catch(e){next(e);}
});
router.get("/gh-management",requireDepartment("treasury"),async(req,res,next)=>{
  try {
    
    const range=adminDateRange(req);
    const values=[];
    const dateFilter=reportDateWhere("COALESCE(NULLIF(g.metadata->>'receiverConfirmedAt','')::timestamptz,g.created_at)",range,values);
    const q=await pool.query(`SELECT g.id,g.gh_type,g.requested_amount,g.unmatched_balance,g.status,g.eligible_at,g.created_at,
      g.system_wallet_profile_id,g.system_id,g.metadata,
      COALESCE(NULLIF(g.member_name,''),m.full_name,'Member') AS member_name,
      COALESCE(NULLIF(g.wallet_address,''),NULLIF(m.wallet_address,''),sw.wallet_address,'') AS wallet_address,
      COALESCE(m.user_code,m.referral_code,g.system_id,'—') AS member_uid,
      COALESCE(ph.ph_user_uid,'') AS ph_user_uid,
      COALESCE(ph.ph_user_name,'') AS ph_user_name,
      COALESCE(NULLIF(g.metadata->>'receiverConfirmedAt','')::timestamptz,g.created_at) AS paid_at
      FROM gh_requests g
      LEFT JOIN members m ON m.id=g.member_id
      LEFT JOIN system_wallet_profiles sw ON sw.id=g.system_wallet_profile_id
      LEFT JOIN LATERAL (
        SELECT
          string_agg(DISTINCT COALESCE(NULLIF(pm.user_code,''),pm.referral_code,'—'), ', ') AS ph_user_uid,
          string_agg(DISTINCT COALESCE(NULLIF(pm.full_name,''),'Member'), ', ') AS ph_user_name
        FROM help_links hl
        JOIN members pm ON pm.id=hl.sender_id
        WHERE hl.gh_id=g.id AND hl.status NOT IN ('EXPIRED','SWAPPED')
      ) ph ON TRUE
      WHERE 1=1${dateFilter} ORDER BY COALESCE(NULLIF(g.metadata->>'receiverConfirmedAt','')::timestamptz,g.created_at) DESC LIMIT 5000`,values);
    const rows=q.rows;
    const paid=rows.filter(r=>r.status==='COMPLETED');
    const pending=rows.filter(r=>!['COMPLETED','CANCELLED'].includes(r.status));
    const upcoming=rows.filter(r=>!['COMPLETED','CANCELLED'].includes(r.status)&&r.eligible_at&&new Date(r.eligible_at)>=new Date()&&new Date(r.eligible_at)<=new Date(Date.now()+24*60*60*1000));
    const paid24=paid.filter(r=>new Date(r.paid_at)>=new Date(new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'})+'T00:00:00+05:30'));
    const isSystem=r=>Boolean(r.system_wallet_profile_id||r.system_id||r.metadata?.source==='SYSTEM');
    const sum=items=>items.reduce((n,r)=>n+Number(r.requested_amount||0),0);
    const bucket=(items)=>({quantity:items.length,amount:sum(items)});
    const working=paid.filter(r=>r.gh_type==='WORKING_INCOME');
    const system=paid.filter(isSystem);
    const phUser=paid.filter(r=>r.gh_type==='PH_USER'&&!isSystem(r));
    res.json({success:true,summary:{
      totalPaid:bucket(paid),totalPending:bucket(pending),upcoming24h:bucket(upcoming),paid24h:bucket(paid24),
      workingIncomePaid:bucket(working),systemGHPaid:bucket(system),phUserGHPaid:bucket(phUser)
    },records:rows.map(r=>({id:r.id,ghType:r.gh_type,amount:Number(r.requested_amount||0),remaining:Number(r.unmatched_balance||0),status:r.status,eligibleAt:r.eligible_at,createdAt:r.created_at,paidAt:r.status==='COMPLETED'?r.paid_at:null,memberName:r.member_name,memberUid:r.member_uid,phUserName:r.ph_user_name||'',phUserUid:r.ph_user_uid||'',walletAddress:r.wallet_address||'',metadata:r.metadata||{},system:isSystem(r)})),dateRange:range,timezone:"Asia/Kolkata"});
  }catch(e){next(e);}
});
router.get("/gh-management/export.csv",requireDepartment("treasury"),async(req,res,next)=>{
  try{
    const range=adminDateRange(req),values=[],dateFilter=reportDateWhere("COALESCE(NULLIF(g.metadata->>'receiverConfirmedAt','')::timestamptz,g.created_at)",range,values);
    const q=await pool.query(`SELECT g.id,g.gh_type,g.requested_amount,g.unmatched_balance,g.status,g.eligible_at,g.created_at,
      COALESCE(NULLIF(g.metadata->>'receiverConfirmedAt','')::timestamptz,g.created_at) AS paid_at,
      COALESCE(NULLIF(g.member_name,''),m.full_name,'Member') AS member_name,
      COALESCE(NULLIF(g.wallet_address,''),NULLIF(m.wallet_address,''),sw.wallet_address,'') AS wallet_address,
      COALESCE(m.user_code,m.referral_code,g.system_id,'—') AS member_uid,
      COALESCE(ph.ph_user_uid,'') AS ph_user_uid,
      COALESCE(ph.ph_user_name,'') AS ph_user_name
      FROM gh_requests g LEFT JOIN members m ON m.id=g.member_id LEFT JOIN system_wallet_profiles sw ON sw.id=g.system_wallet_profile_id
      LEFT JOIN LATERAL (
        SELECT
          string_agg(DISTINCT COALESCE(NULLIF(pm.user_code,''),pm.referral_code,'—'), ', ') AS ph_user_uid,
          string_agg(DISTINCT COALESCE(NULLIF(pm.full_name,''),'Member'), ', ') AS ph_user_name
        FROM help_links hl
        JOIN members pm ON pm.id=hl.sender_id
        WHERE hl.gh_id=g.id AND hl.status NOT IN ('EXPIRED','SWAPPED')
      ) ph ON TRUE
      WHERE 1=1${dateFilter} ORDER BY g.created_at DESC`,values);
    sendCsv(res,"peerorbit-gh-management.csv",["GH ID","GH Type","Member UID","Member Name","PH User ID","PH User Name","Wallet Address","Amount USDT","Remaining USDT","Status","Eligible At","Paid At"],q.rows.map(r=>[r.id,r.gh_type,r.member_uid,r.member_name,r.ph_user_uid,r.ph_user_name,r.wallet_address,r.requested_amount,r.unmatched_balance,r.status,r.eligible_at?new Date(r.eligible_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"",r.status==="COMPLETED"?new Date(r.paid_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):""]));
  }catch(e){next(e);}
});
router.get("/audit",requireDepartment("admin_roles"),async(_req,res,next)=>{try{const r=await pool.query("SELECT id,actor_email,action,target_email,details,created_at FROM admin_audit_log ORDER BY created_at DESC LIMIT 200");res.json({success:true,events:r.rows});}catch(e){next(e);}});
router.get("/overview", requireDepartment("reports"), async (_req, res, next) => {
  try {
    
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
    
    const values=[]; const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(m.full_name ILIKE $${values.length} OR m.email ILIKE $${values.length} OR m.referral_code ILIKE $${values.length} OR m.user_code ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`m.created_at >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`m.created_at < ($${values.length}::date + INTERVAL '1 day')`);}
    const q=await pool.query(`SELECT m.user_code,m.full_name,m.email,m.referral_code,m.sponsor_code,s.full_name AS sponsor_name,m.status,m.created_at FROM members m LEFT JOIN members s ON s.referral_code=m.sponsor_code ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY m.created_at DESC`,values);
    sendCsv(res,'peerorbit-user-report.csv',['SP User ID','Username','Email','Sponsor Name','Sponsor ID','Joining Date','Status'],q.rows.map(x=>[x.user_code||x.referral_code,x.full_name,x.email,x.sponsor_name,x.sponsor_code,x.created_at?.toISOString?.()||x.created_at,x.status]));
  }catch(e){next(e);}
});
router.get("/members", requireDepartment("members"), async (req, res, next) => {
  try {
    
    const values=[]; const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(m.full_name ILIKE $${values.length} OR m.email ILIKE $${values.length} OR m.referral_code ILIKE $${values.length} OR m.user_code ILIKE $${values.length} OR m.sponsor_code ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`m.created_at >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`m.created_at < ($${values.length}::date + INTERVAL '1 day')`);}
    if(req.query.status && ['active','blocked'].includes(req.query.status)){values.push(req.query.status);where.push(`m.status=$${values.length}`);}
    const result = await pool.query(`SELECT m.id,m.user_code,m.full_name,m.email,m.verified_wallet_address,m.referral_code,m.sponsor_code,s.full_name AS sponsor_name,m.status,m.role,m.created_at,(r.member_id IS NOT NULL) AS is_system_root FROM members m LEFT JOIN members s ON s.referral_code=m.sponsor_code LEFT JOIN system_root_identity r ON r.member_id=m.id ${where.length?'WHERE '+where.join(' AND '):''} ORDER BY m.created_at DESC LIMIT 1000`, values);
    res.json({ success: true, members: result.rows.map((row) => ({ id: row.id, userId:row.user_code||row.referral_code, fullName: row.full_name, email: row.email, walletAddress: row.verified_wallet_address || "", referralCode: row.referral_code, sponsorCode: row.sponsor_code, sponsorName:row.sponsor_name||'', status: row.status, role: row.role, isSystemRoot: Boolean(row.is_system_root), createdAt: row.created_at })) });
  } catch (error) { next(error); }
});

router.get("/income", requireDepartment("reports"), async (req,res,next)=>{
  try{
    
    const values=[];const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(m.user_code ILIKE $${values.length} OR m.referral_code ILIKE $${values.length} OR m.full_name ILIKE $${values.length} OR m.sponsor_code ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`COALESCE(l.claimed_at,l.earned_at) >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`COALESCE(l.claimed_at,l.earned_at) < ($${values.length}::date + INTERVAL '1 day')`);}
    const q=await pool.query(`SELECT m.id,m.user_code,m.referral_code,m.full_name,m.sponsor_code,s.full_name AS sponsor_name,COALESCE(p.total_pins,0)::int AS total_pins,
      COALESCE(dir.total_directs,0)::int AS total_directs,
      LEAST(10,COALESCE(qd.qualified_directs,0))::int AS unlocked_levels,
      (COALESCE(SUM(l.amount) FILTER(WHERE l.status='claimed'),0)+COALESCE(gh.claimed_amount,0))::numeric AS claimed_income,
      GREATEST(0,COALESCE(SUM(l.amount) FILTER(WHERE l.status='unclaimed'),0)-COALESCE(gh.claimed_amount,0))::numeric AS unclaimed_income,
      COALESCE(SUM(l.amount),0)::numeric AS level_income,
      GREATEST(MAX(l.claimed_at),gh.last_claimed_at) AS last_claimed_at,
      CASE
        WHEN COALESCE(SUM(l.amount),0)<=0 THEN 'No income'
        WHEN GREATEST(0,COALESCE(SUM(l.amount) FILTER(WHERE l.status='unclaimed'),0)-COALESCE(gh.claimed_amount,0))<=0 THEN 'Claimed'
        WHEN (COALESCE(SUM(l.amount) FILTER(WHERE l.status='claimed'),0)+COALESCE(gh.claimed_amount,0))<=0 THEN 'Unclaimed'
        ELSE 'Partially claimed'
      END AS income_status
      FROM members m
      LEFT JOIN members s ON s.referral_code=m.sponsor_code
      LEFT JOIN (SELECT sponsor_code,COUNT(*)::int AS total_directs FROM members WHERE sponsor_code IS NOT NULL AND BTRIM(sponsor_code)<>'' GROUP BY sponsor_code) dir ON dir.sponsor_code=m.referral_code
      LEFT JOIN (SELECT sponsor_member_id,COUNT(*)::int AS qualified_directs FROM member_direct_qualifications GROUP BY sponsor_member_id) qd ON qd.sponsor_member_id=m.id
      LEFT JOIN (SELECT member_id,SUM(quantity) AS total_pins FROM pin_purchases WHERE status IN ('AVAILABLE','REQUESTED','CONSUMED','BURNED','Paid','paid','Completed','completed','Success','success') GROUP BY member_id) p ON p.member_id=m.id
      LEFT JOIN member_income_ledger l ON l.member_id=m.id AND l.source_type='LEVEL_INCOME' AND l.status<>'reversed'
      LEFT JOIN (SELECT member_id,COALESCE(SUM(requested_amount),0)::numeric AS claimed_amount,MAX(created_at) AS last_claimed_at FROM gh_requests WHERE gh_type='WORKING_INCOME' AND status<>'CANCELLED' GROUP BY member_id) gh ON gh.member_id=m.id
      ${where.length?'WHERE '+where.join(' AND '):''}
      GROUP BY m.id,s.full_name,p.total_pins,dir.total_directs,qd.qualified_directs,gh.claimed_amount,gh.last_claimed_at
      ORDER BY m.created_at DESC LIMIT 1000`,values);
    res.json({success:true,incomes:q.rows.map(r=>({userId:r.user_code||r.referral_code,userName:r.full_name,sponsorId:r.sponsor_code,sponsorName:r.sponsor_name||'',totalPins:Number(r.total_pins),totalDirects:Number(r.total_directs||0),unlockedLevels:Number(r.unlocked_levels||0),claimedIncome:Number(r.claimed_income),unclaimedIncome:Number(r.unclaimed_income),levelIncome:Number(r.level_income),claimedAt:r.last_claimed_at,status:r.income_status}))});
  }catch(e){next(e);}
});
router.get("/income/:userId/history", requireDepartment("reports"), async(req,res,next)=>{
  try{
    const member=await pool.query("SELECT id FROM members WHERE user_code=$1 OR referral_code=$1 LIMIT 1",[req.params.userId]);
    if(!member.rowCount)return res.status(404).json({success:false,message:"Member not found."});
    const history=await pool.query(`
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
                        || ':ST:' || COALESCE(l.status,'')
                 ELSE 'ROW:' || l.id::text
               END AS group_key
        FROM member_income_ledger l
        LEFT JOIN members src ON src.id = CASE
          WHEN (l.metadata->>'sourceMemberId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            THEN (l.metadata->>'sourceMemberId')::uuid
          ELSE NULL
        END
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
      SELECT *
      FROM grouped
      ORDER BY earned_at DESC, id DESC
      LIMIT 1000
    `,[member.rows[0].id]);
    res.json({
      success:true,
      history:history.rows.map(r=>({
        id:r.id,
        sourceType:r.source_type,
        sourceReference:r.source_reference,
        sourceMemberUserId:r.source_member_user_id || '',
        sourceMemberName:r.source_member_name || 'Member',
        phQuantity:Number(r.ph_quantity || 1),
        phValue:Number(r.ph_value || 0),
        groupedPhCount:Number(r.grouped_ph_count || 1),
        txHash:r.tx_hash || '',
        amount:Number(r.amount),
        status:r.status,
        earnedAt:r.earned_at,
        claimedAt:r.claimed_at,
        metadata:r.metadata
      }))
    });
  }catch(e){next(e);}
});

router.get("/income/export.csv", requireDepartment("reports"), async(req,res,next)=>{
  try{
    
    const values=[];const where=[];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(m.user_code ILIKE $${values.length} OR m.referral_code ILIKE $${values.length} OR m.full_name ILIKE $${values.length} OR m.sponsor_code ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`COALESCE(l.claimed_at,l.earned_at) >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`COALESCE(l.claimed_at,l.earned_at) < ($${values.length}::date + INTERVAL '1 day')`);}
    const q=await pool.query(`SELECT m.user_code,m.referral_code,m.full_name,m.sponsor_code,s.full_name AS sponsor_name,COALESCE(p.total_pins,0)::int AS total_pins,
      COALESCE(dir.total_directs,0)::int AS total_directs,
      LEAST(10,COALESCE(qd.qualified_directs,0))::int AS unlocked_levels,
      (COALESCE(SUM(l.amount) FILTER(WHERE l.status='claimed'),0)+COALESCE(gh.claimed_amount,0))::numeric AS claimed_income,
      GREATEST(0,COALESCE(SUM(l.amount) FILTER(WHERE l.status='unclaimed'),0)-COALESCE(gh.claimed_amount,0))::numeric AS unclaimed_income,
      GREATEST(MAX(l.claimed_at),gh.last_claimed_at) AS claimed_at
      FROM members m
      LEFT JOIN members s ON s.referral_code=m.sponsor_code
      LEFT JOIN (SELECT sponsor_code,COUNT(*)::int AS total_directs FROM members WHERE sponsor_code IS NOT NULL AND BTRIM(sponsor_code)<>'' GROUP BY sponsor_code) dir ON dir.sponsor_code=m.referral_code
      LEFT JOIN (SELECT sponsor_member_id,COUNT(*)::int AS qualified_directs FROM member_direct_qualifications GROUP BY sponsor_member_id) qd ON qd.sponsor_member_id=m.id
      LEFT JOIN (SELECT member_id,SUM(quantity) AS total_pins FROM pin_purchases WHERE status IN ('AVAILABLE','REQUESTED','CONSUMED','BURNED','Paid','paid','Completed','completed','Success','success') GROUP BY member_id) p ON p.member_id=m.id
      LEFT JOIN member_income_ledger l ON l.member_id=m.id AND l.source_type='LEVEL_INCOME' AND l.status<>'reversed'
      LEFT JOIN (SELECT member_id,COALESCE(SUM(requested_amount),0)::numeric AS claimed_amount,MAX(created_at) AS last_claimed_at FROM gh_requests WHERE gh_type='WORKING_INCOME' AND status<>'CANCELLED' GROUP BY member_id) gh ON gh.member_id=m.id
      ${where.length?'WHERE '+where.join(' AND '):''}
      GROUP BY m.id,s.full_name,p.total_pins,dir.total_directs,qd.qualified_directs,gh.claimed_amount,gh.last_claimed_at
      ORDER BY m.created_at DESC`,values);
    sendCsv(res,'peerorbit-income-report.csv',['User ID','User Name','Sponsor ID','Sponsor Name','Total Pins','Total Direct','Unlocked Levels','Claimed Income','Unclaimed Income','Last Claimed At'],q.rows.map(r=>[r.user_code||r.referral_code,r.full_name,r.sponsor_code,r.sponsor_name,r.total_pins,r.total_directs,r.unlocked_levels,r.claimed_income,r.unclaimed_income,r.claimed_at]));
  }catch(e){next(e);}
});

router.patch("/members/:id/status", requireDepartment("members"), async (req, res, next) => {
  try {
    
    const nextStatus = req.body.status;
    if (!["active", "blocked"].includes(nextStatus)) return res.status(400).json({ success: false, message: "Invalid member status." });
    const result = await pool.query(
      `UPDATE members SET status = $1, updated_at = NOW()
        WHERE id = $2
          AND NOT EXISTS (SELECT 1 FROM system_root_identity r WHERE r.member_id=members.id)
       RETURNING id, full_name, email, referral_code, sponsor_code, status, role, created_at`,
      [nextStatus, req.params.id]
    );
    if (!result.rowCount) {
      const exists = await pool.query("SELECT 1 FROM members WHERE id=$1",[req.params.id]);
      if (!exists.rowCount) return res.status(404).json({ success: false, message: "Member not found." });
      return res.status(409).json({ success:false, message:"The permanent ADMIN ID / root account cannot be blocked or deactivated." });
    }
    const row = result.rows[0];
    res.json({ success: true, member: { id: row.id, fullName: row.full_name, email: row.email, referralCode: row.referral_code, sponsorCode: row.sponsor_code, status: row.status, role: row.role, createdAt: row.created_at } });
  } catch (error) { next(error); }
});

router.get("/ph-requests/export.csv", requireDepartment("ph_requests"), async(req,res,next)=>{
  try{
    
    const values=[];const where=[`p.status IN ('Approved','Payment Sent','COMPLETED','Completed')`];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(p.id ILIKE $${values.length} OR p.member_name ILIKE $${values.length} OR p.member_id::text ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`p.created_at >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`p.created_at < ($${values.length}::date + INTERVAL '1 day')`);}
    const q=await pool.query(`SELECT p.id,p.member_id,p.member_name,p.amount,p.status,p.created_at,p.approved_at,p.payment_sent_at
      FROM ph_requests p WHERE ${where.join(' AND ')} ORDER BY p.created_at DESC`,values);
    sendCsv(res,'peerorbit-ph-history.csv',['PH ID','User ID','User Name','Requested At','Approved At','Payment Sent At','Amount','Status'],q.rows.map(r=>[r.id,r.member_id,r.member_name,r.created_at,r.approved_at,r.payment_sent_at,r.amount,r.status]));
  }catch(e){next(e);}
});
router.get("/ph-requests", requireDepartment("ph_requests"), async (req, res, next) => {
  try {
    
    const values=[];const where=[`p.status IN ('Approved','Payment Sent','COMPLETED','Completed')`];
    if(req.query.search){values.push(`%${String(req.query.search).slice(0,100)}%`);where.push(`(p.id ILIKE $${values.length} OR p.member_name ILIKE $${values.length} OR p.member_id::text ILIKE $${values.length})`);}
    if(req.query.from){values.push(req.query.from);where.push(`p.created_at >= $${values.length}::date`);}
    if(req.query.to){values.push(req.query.to);where.push(`p.created_at < ($${values.length}::date + INTERVAL '1 day')`);}
    const sortMap={newest:"p.created_at DESC",oldest:"p.created_at ASC",qty_desc:"member_ph_qty DESC,p.created_at DESC",qty_asc:"member_ph_qty ASC,p.created_at DESC"};
    const sort=sortMap[String(req.query.sort||"newest")]||sortMap.newest;
    const result = await pool.query(`SELECT p.id,p.member_id,p.member_name,p.amount,p.status,p.created_at,p.approved_at,p.payment_sent_at,
      COUNT(*) OVER (PARTITION BY p.member_id) AS member_ph_qty,
      COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),p.member_id::text) AS member_user_id,
      COALESCE(recipients.gh_recipients,'[]'::jsonb) AS gh_recipients
      FROM ph_requests p
      LEFT JOIN members m ON m.id=p.member_id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
          'userId',COALESCE(NULLIF(gm.user_code,''),NULLIF(gm.referral_code,''),NULLIF(sw.public_uid,''),g.system_id,'—'),
          'fullName',CASE WHEN sw.id IS NOT NULL THEN COALESCE(NULLIF(sw.full_name,''),'PEERORBIT Receiver') ELSE COALESCE(NULLIF(gm.full_name,''),NULLIF(g.member_name,''),'Member') END,
          'walletAddress',COALESCE(NULLIF(gm.wallet_address,''),gm.verified_wallet_address,NULLIF(g.wallet_address,''),sw.wallet_address,'')
        ) ORDER BY l.created_at) AS gh_recipients
        FROM help_links l
        LEFT JOIN gh_requests g ON g.id=l.gh_id
        LEFT JOIN members gm ON gm.id=l.receiver_id
        LEFT JOIN system_wallet_profiles sw ON sw.id=l.system_wallet_profile_id
        WHERE l.ph_id=p.id AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED','COMPLETED')
      ) recipients ON TRUE
      WHERE ${where.join(' AND ')}
      ORDER BY ${sort},p.id DESC LIMIT 10000`, values);
    const rows=result.rows.map(row=>({id:row.id,memberId:row.member_user_id,memberName:row.member_name,amount:Number(row.amount),status:row.status,createdAt:row.created_at,approvedAt:row.approved_at,paymentSentAt:row.payment_sent_at,ghRecipients:row.gh_recipients||[]}));
    const totals=rows.reduce((acc,row)=>{acc.quantity+=1;acc.value+=row.amount;return acc;},{quantity:0,value:0});
    res.json({success:true,requests:rows,totals});
  } catch (error) { next(error); }
});

// PH approval no longer assigns a recipient or asks the admin to enter a wallet address.
router.post('/ph-requests/:id/confirm', requireDepartment('ph_requests'), async (req,res,next) => {
  
  const client = await pool.connect();
  try { await client.query('BEGIN');
    const locked = await client.query(`SELECT id,member_id,amount,status FROM ph_requests WHERE id=$1 FOR UPDATE`, [req.params.id]);
    const ph = locked.rows[0];
    if (!ph) { await client.query('ROLLBACK'); return res.status(404).json({success:false,message:'PH request not found.'}); }
    if (ph.status !== 'Pending Approval') { await client.query('ROLLBACK'); return res.status(409).json({success:false,message:`Only pending PH requests can be confirmed. Current status: ${ph.status}.`}); }
    if (!ph.member_id || Number(ph.amount) <= 0) throw Object.assign(new Error('PH request has no valid member or amount.'),{status:409});
    const updated = await client.query(`UPDATE ph_requests SET status='Approved', approved_at=NOW(), address='', recipient_member_id=NULL, recipient_name=NULL, unmatched_balance=amount, metadata=metadata || jsonb_build_object('adminConfirmedBy',$2::text,'queueReleasedAt',NOW()) WHERE id=$1 RETURNING id,status,amount,created_at,approved_at,unmatched_balance`, [ph.id, req.auth.email]);
    await client.query(`INSERT INTO admin_audit_log(actor_email,action,target_email,details) SELECT $1,'PH_CONFIRMED_LINK_SWAP_QUEUE',m.email,jsonb_build_object('phId',$2::text,'amount',$3::numeric) FROM members m WHERE m.id=$4`, [req.auth.email,ph.id,ph.amount,ph.member_id]);
    await client.query('COMMIT');
    try {
      await require('../services/linkAssignment').processAutomaticAssignments({ limit: 40, actor: 'post-ph-approval' });
    } catch (assignmentError) {
      console.error('[LINK ASSIGNMENT] Post-approval matching deferred:', assignmentError.message);
    }
    await require('../services/telegram/notificationService').flushQueueSafely({ limit: 12 });
    res.json({success:true,request:updated.rows[0],message:'PH confirmed. The sender is now available in Link Swap Management.'});
  } catch(error) { try{await client.query('ROLLBACK');}catch(_){} next(error); } finally { client.release(); }
});
router.post('/ph-requests/:id/reject', requireDepartment('ph_requests'), async (req,res,next) => {
  try {  const reason=String(req.body?.reason||'').trim().slice(0,500);
    const result=await pool.query(`UPDATE ph_requests SET status='Rejected By Admin',rejected_at=NOW(),rejection_reason=$2,unmatched_balance=0 WHERE id=$1 AND status='Pending Approval' RETURNING id,status,rejected_at,rejection_reason`,[req.params.id,reason]);
    if(!result.rowCount)return res.status(409).json({success:false,message:'Only pending PH requests can be rejected.'});
    await audit(req.auth.email,'PH_REJECTED',null,{phId:req.params.id,reason});
    res.json({success:true,request:result.rows[0],message:'PH request rejected.'});
  } catch(error){next(error);}
});



// STREAK DATA — read-only reporting for progressive PH commitment groups.
router.get('/streak-data', requireDepartment('reports'), async(req,res,next)=>{
  try{
    const search=String(req.query.search||'').trim().slice(0,100);
    const page=Math.max(1,Math.min(100000,Number.parseInt(req.query.page,10)||1));
    const pageSize=Math.max(10,Math.min(100,Number.parseInt(req.query.pageSize,10)||25));
    const offset=(page-1)*pageSize;
    const values=[];
    let where='';
    if(search){values.push(`%${search}%`);where=`WHERE COALESCE(NULLIF(m.user_code,''),m.referral_code) ILIKE $1 OR m.full_name ILIKE $1 OR m.email ILIKE $1`;}
    const count=await pool.query(`SELECT COUNT(*)::int AS total FROM members m ${where}`,values);
    const rows=await pool.query(`SELECT m.id AS member_id,COALESCE(NULLIF(m.user_code,''),m.referral_code) AS user_id,
      m.full_name,m.email,m.status AS member_status,m.created_at AS joined_at,
      NULL::uuid AS streak_id,COALESCE(g.daily_ph_commitment,0)::int AS daily_ph_commitment,
      COALESCE(g.successful_streak_count,0)::int AS successful_streak_count,
      COALESCE(c.completed_ph_count,0)::int AS completed_ph_count,COALESCE(c.streak_status,'NOT_STARTED') AS streak_status,
      g.started_at,g.updated_at,NULL::timestamptz AS ended_at,COALESCE(ms.restoration_attempts,0)::int AS restoration_lives_used,
      NULL::timestamptz AS restoration_started_at,c.restoration_deadline_at,NULL::timestamptz AS restoration_fee_paid_at,
      NULL::timestamptz AS post_restore_ph_deadline_at,
      COALESCE(ev.total_ph_events,0)::int AS total_ph_events,COALESCE(ev.total_ph_value,0)::numeric AS total_ph_value,
      COALESCE(ev.gh_eligible_count,0)::int AS gh_eligible_count,COALESCE(ev.gh_eligible_value,0)::numeric AS gh_eligible_value,
      ev.last_event_type,ev.last_event_at,COALESCE(g.groups,'[]'::json) AS commitment_groups,
      COALESCE(g.active_group_count,0)::int AS active_group_count,
      COALESCE(g.completed_group_count,0)::int AS completed_group_count
      FROM members m
      LEFT JOIN ph_streak_member_state ms ON ms.member_id=m.id
      LEFT JOIN LATERAL (SELECT
        COALESCE(SUM(ph_quantity) FILTER (WHERE status='ACTIVE'), 0) AS daily_ph_commitment,
        COALESCE(MIN(successful_streak_count) FILTER (WHERE status='ACTIVE'), MAX(successful_streak_count), 0) AS successful_streak_count,
        COUNT(*) FILTER (WHERE status='ACTIVE')::int AS active_group_count,
        COUNT(*) FILTER (WHERE status='COMPLETED')::int AS completed_group_count,
        MIN(created_at) AS started_at,MAX(COALESCE(completed_at, created_at)) AS updated_at,
        json_agg(json_build_object(
          'groupNumber',group_number,
          'phQuantity',ph_quantity,
          'successfulStreakCount',successful_streak_count,
          'maxStreakDays',COALESCE(max_streak_days,45),
          'status',status,
          'qualifiedAt',qualified_at,
          'completedAt',completed_at
        ) ORDER BY group_number) AS groups
        FROM ph_streak_commitment_groups WHERE member_id=m.id) g ON TRUE
      LEFT JOIN LATERAL (SELECT completed_quantity AS completed_ph_count,status AS streak_status,restoration_deadline_at
        FROM ph_streak_daily_cycles WHERE member_id=m.id ORDER BY cycle_date DESC LIMIT 1) c ON TRUE
      LEFT JOIN LATERAL (SELECT COUNT(*) FILTER(WHERE event_type='PH_COMPLETED') AS total_ph_events,
        COALESCE(SUM(ph_value) FILTER(WHERE event_type='PH_COMPLETED'),0) AS total_ph_value,
        COUNT(*) FILTER(WHERE event_type='GH_ELIGIBLE') AS gh_eligible_count,
        COALESCE(SUM(ph_value) FILTER(WHERE event_type='GH_ELIGIBLE'),0) AS gh_eligible_value,
        (ARRAY_AGG(event_type ORDER BY created_at DESC,id DESC))[1] AS last_event_type,MAX(created_at) AS last_event_at
        FROM ph_streak_event_history WHERE member_id=m.id) ev ON TRUE
      ${where} ORDER BY COALESCE(g.updated_at,m.created_at) DESC,m.created_at DESC
      LIMIT $${values.length+1} OFFSET $${values.length+2}`,[...values,pageSize,offset]);
    res.json({success:true,streaks:rows.rows.map(r=>({...r,daily_ph_commitment:Number(r.daily_ph_commitment||0),
      successful_streak_count:Number(r.successful_streak_count||0),completed_ph_count:Number(r.completed_ph_count||0),
      restoration_lives_used:Number(r.restoration_lives_used||0),total_ph_events:Number(r.total_ph_events||0),total_ph_value:Number(r.total_ph_value||0),
      gh_eligible_count:Number(r.gh_eligible_count||0),gh_eligible_value:Number(r.gh_eligible_value||0)})),
      total:Number(count.rows[0]?.total||0),page,pageSize});
  }catch(error){next(error);}
});

// LINK SWAP MANAGEMENT — all financial queue changes run inside PostgreSQL transactions.
const linkSwap = require('../services/linkSwap');
const linkAssignment = require('../services/linkAssignment');
router.get('/link-swap/automation', requireDepartment('link_swap'), async (_req,res,next) => {
  try { res.json({success:true,automation:await linkAssignment.getAutomationSettings()}); }
  catch(error) { next(error); }
});
router.put('/link-swap/automation', requireDepartment('link_swap'), async (req,res,next) => {
  try {
    const automation = await linkAssignment.setAutomationSettings({
      enabled: req.body?.enabled,
      actor: req.auth.email,
      reason: req.body?.reason
    });
    res.json({success:true,automation,message:automation.enabled?'Automatic link assignment enabled.':'Automatic link assignment paused.'});
  } catch(error) { next(error); }
});
router.post('/link-swap/automation/run', requireDepartment('link_swap'), async (req,res,next) => {
  try {
    const result = await linkAssignment.processAutomaticAssignments({limit:req.body?.limit,actor:req.auth.email});
    res.json({success:true,...result});
  } catch(error) { next(error); }
});
router.get('/link-swap/queues', requireDepartment('link_swap'), async (req, res, next) => {
  try {
    const data = await linkSwap.getQueues({ phLimit: req.query.phLimit, ghLimit: req.query.ghLimit });
    res.json({ success: true, ...data });
  } catch (error) { next(error); }
});
router.post('/link-swap/assign-batch', requireDepartment('link_swap'), async (req,res,next)=>{
  try {
    const result=await linkSwap.assignBatch({
      phIds:req.body?.phIds,
      ghIds:req.body?.ghIds,
      pairs:req.body?.pairs,
      adminEmail:req.auth.email,
      reason:req.body?.reason
    });
    res.status(201).json({...result,message:`${result.assignedCount} link(s) assigned for ${Number(result.totalAmount || 0).toFixed(6).replace(/\.?0+$/, "")} USDT total.`});
  } catch(error){next(error);}
});
router.post('/link-swap/intercept', requireDepartment('link_swap'), async (req, res, next) => {
  try {
    const result = await linkSwap.interceptLink({
      phId: req.body?.phId, ghId: req.body?.ghId, amount: req.body?.amount,
      adminEmail: req.auth.email, reason: req.body?.reason, extendHours: req.body?.extendHours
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
router.post('/link-swap/reconcile', requireDepartment('link_swap'), async (req, res, next) => {
  try {
    const { reconcilePendingPhTransactions } = require('../services/phReconciliation');
    const result = await reconcilePendingPhTransactions({ limit: req.body?.limit || 30, actor: req.auth.email });
    if (result.completed > 0) {
      await require('../services/telegram/notificationService').flushQueueSafely({ limit: 20, timeoutMs: 3500 }).catch(() => {});
    }
    res.json({ success: true, ...result });
  } catch (error) { next(error); }
});
router.get('/platform-settings', requireDepartment('system_settings'), async(_req,res,next)=>{
  try {
    const r=await pool.query("SELECT value FROM app_settings WHERE key='platform_settings'");
    const v=r.rows[0]?.value||{};
    res.json({success:true,settings:{pinPrice:Number(v.pinPrice??1),ghDueHours:Number(v.ghDueHours??24),maxGroupStreakDays:Number(v.maxGroupStreakDays??45)}});
  } catch(e){next(e);}
});
router.put('/platform-settings', requireDepartment('system_settings'), async(req,res,next)=>{
  try {
    const body=req.body||{}, updates={};
    if(Object.prototype.hasOwnProperty.call(body,'pinPrice')){const n=Number(body.pinPrice);if(!Number.isFinite(n)||n<=0||n>100000)return res.status(400).json({success:false,message:'PIN price must be greater than 0 and no more than 100,000 USDT.'});updates.pinPrice=n;}
    if(Object.prototype.hasOwnProperty.call(body,'ghDueHours')){const n=Number(body.ghDueHours);if(!Number.isInteger(n)||n<1||n>720)return res.status(400).json({success:false,message:'GH action window must be a whole number from 1 to 720 hours.'});updates.ghDueHours=n;}
    if(Object.prototype.hasOwnProperty.call(body,'maxGroupStreakDays')){const n=Number(body.maxGroupStreakDays);if(!Number.isInteger(n)||n<7||n>365)return res.status(400).json({success:false,message:'Max group streak days must be a whole number from 7 to 365.'});updates.maxGroupStreakDays=n;}
    if(!Object.keys(updates).length)return res.status(400).json({success:false,message:'No supported platform settings were supplied.'});
    // Merge supplied keys atomically; do not replace unrelated settings.
    await pool.query("INSERT INTO app_settings(key,value) VALUES('platform_settings',$1::jsonb) ON CONFLICT(key) DO UPDATE SET value=COALESCE(app_settings.value,'{}'::jsonb) || EXCLUDED.value",[JSON.stringify(updates)]);
    const r=await pool.query("SELECT value FROM app_settings WHERE key='platform_settings'");const v=r.rows[0]?.value||{};
    const settings={pinPrice:Number(v.pinPrice??1),ghDueHours:Number(v.ghDueHours??24),maxGroupStreakDays:Number(v.maxGroupStreakDays??45)};
    await audit(req.auth.email,'platform_settings_updated',null,{updated:updates,settings});
    res.json({success:true,settings});
  } catch(e){next(e);}
});

// SYSTEM PERSONALISATION — Site Gate, Per-Page Maintenance, Action Safety Switches & UI Toggles.
router.get('/system-personalisation', requireDepartment('system_settings'), async(_req,res,next)=>{
  try {
    const sp = require('../services/systemPersonalisation');
    const personalisation = await sp.getSystemPersonalisation({ forceRefresh: true });
    res.json({
      success: true,
      personalisation,
      summary: sp.summarizePersonalisation(personalisation)
    });
  } catch(e){ next(e); }
});

router.put('/system-personalisation', requireDepartment('system_settings'), async(req,res,next)=>{
  try {
    const sp = require('../services/systemPersonalisation');
    const actorEmail = req.auth?.email || 'admin';
    const personalisation = await sp.saveSystemPersonalisation(req.body || {}, actorEmail);
    const summary = sp.summarizePersonalisation(personalisation);
    await audit(actorEmail, 'UPDATE_SYSTEM_PERSONALISATION', null, {
      siteMode: summary.siteMode,
      pausedPages: summary.pausedPages,
      pausedActions: summary.pausedActions,
      announcementEnabled: summary.announcementEnabled,
      streakCelebrationPopup: summary.streakCelebrationPopup
    });
    res.json({ success: true, personalisation, summary });
  } catch(e){ next(e); }
});

router.post('/system-personalisation/resume-all', requireDepartment('system_settings'), async(req,res,next)=>{
  try {
    const sp = require('../services/systemPersonalisation');
    const actorEmail = req.auth?.email || 'admin';
    const personalisation = await sp.resumeAllSystemPersonalisation(actorEmail);
    const summary = sp.summarizePersonalisation(personalisation);
    await audit(actorEmail, 'RESUME_ALL_SYSTEM_PERSONALISATION', null, { summary });
    res.json({ success: true, personalisation, summary });
  } catch(e){ next(e); }
});

router.get('/compensation-settings', requireDepartment('system_settings'), async(_req,res,next)=>{
  try{
    const r=await pool.query("SELECT value FROM app_settings WHERE key='compensation'");
    const saved=r.rows[0]?.value||{};
    const levelAmounts=Array.isArray(saved.levelAmounts)&&saved.levelAmounts.length===10
      ? saved.levelAmounts.map(Number) : Array(10).fill(0.5);
    res.json({success:true,settings:{levelAmounts,levelUnlockDirects:Array.from({length:10},(_,i)=>i+1),enabled:saved.enabled!==false,distributionTotal:levelAmounts.reduce((sum,n)=>sum+n,0)}});
  }catch(e){next(e);}
});
router.put('/compensation-settings', requireDepartment('system_settings'), async(req,res,next)=>{
  try{
    const s=req.body||{};
    const validAmount=v=>Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=5;
    if(!Array.isArray(s.levelAmounts)||s.levelAmounts.length!==10||!s.levelAmounts.every(validAmount))
      return res.status(400).json({success:false,message:'Provide exactly 10 Level Income amounts between 0 and 5 USDT.'});
    const levelAmounts=s.levelAmounts.map(v=>Math.round(Number(v)*1e6)/1e6);
    const total=levelAmounts.reduce((sum,n)=>sum+n,0);
    if(Math.abs(total-5)>0.000001)
      return res.status(400).json({success:false,message:`The ten generation amounts must total exactly 5.00 USDT. Current total: ${total.toFixed(6)} USDT.`});
    const existing=await pool.query("SELECT value FROM app_settings WHERE key='compensation'");
    const previous=existing.rows[0]?.value||{};
    const settings={...previous,levelAmounts,levelUnlockDirects:Array.from({length:10},(_,i)=>i+1),enabled:true};
    await pool.query("INSERT INTO app_settings(key,value) VALUES('compensation',$1::jsonb) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[JSON.stringify(settings)]);
    await audit(req.auth.email,'level_income_settings_updated',null,{settings:{levelAmounts,levelUnlockDirects:settings.levelUnlockDirects,enabled:settings.enabled}});
    res.json({success:true,settings:{levelAmounts,levelUnlockDirects:settings.levelUnlockDirects,enabled:settings.enabled,distributionTotal:total}});
  }catch(e){next(e);}
});


// PIN WALLET MANAGEMENT — shared receiving address pool for testnet PIN and restoration payments.
const PIN_WALLET_SETTINGS_KEY = 'pin_wallet_management';
async function buildPinWalletReport(db, settings) {
  const [rawRes, pinAggRes, restoreAggRes] = await Promise.all([
    db.query("SELECT value FROM app_settings WHERE key=$1", [PIN_WALLET_SETTINGS_KEY]),
    db.query(`SELECT LOWER(BTRIM(recipient_wallet)) AS wallet,
      COUNT(*)::int AS pin_orders,
      COALESCE(SUM(quantity),0)::int AS pin_qty,
      COALESCE(SUM(total_amount),0)::numeric AS pin_amount
      FROM pin_purchase_orders
      WHERE recipient_wallet IS NOT NULL AND BTRIM(recipient_wallet)<>'' AND status ~* '^(paid|completed|success)$'
      GROUP BY LOWER(BTRIM(recipient_wallet))`),
    db.query(`SELECT LOWER(BTRIM(COALESCE(NULLIF(recipient_wallet,''), system_wallet))) AS wallet,
      COUNT(*)::int AS restore_count,
      COALESCE(SUM(amount),0)::numeric AS restore_amount
      FROM ph_streak_restoration_payments
      WHERE COALESCE(NULLIF(recipient_wallet,''), system_wallet) IS NOT NULL
        AND BTRIM(COALESCE(NULLIF(recipient_wallet,''), system_wallet))<>''
      GROUP BY LOWER(BTRIM(COALESCE(NULLIF(recipient_wallet,''), system_wallet)))`)
  ]);
  const pinMap = new Map(pinAggRes.rows.map(r => [r.wallet, r]));
  const restoreMap = new Map(restoreAggRes.rows.map(r => [r.wallet, r]));
  const saved = rawRes.rows[0]?.value || {};
  const history = Array.isArray(saved.walletHistory) ? saved.walletHistory.map(h => ({ ...h })) : [];
  for (const s of (settings.slots || [])) {
    const addr = String(s.address || '').trim();
    if (!addr) continue;
    const hasOpen = history.some(h => Number(h.slot) === Number(s.slot) && String(h.address || '').toLowerCase() === addr.toLowerCase() && !h.removedAt);
    if (!hasOpen) {
      history.push({ slot: s.slot, address: addr, addedAt: s.updatedAt || null, removedAt: null });
    }
  }
  return history
    .sort((a, b) => new Date(b.addedAt || 0).getTime() - new Date(a.addedAt || 0).getTime())
    .map((item, idx) => {
      const key = String(item.address || '').trim().toLowerCase();
      const pin = pinMap.get(key);
      const res = restoreMap.get(key);
      const pinFund = Number(pin?.pin_amount || 0);
      const restoreFund = Number(res?.restore_amount || 0);
      const currentSlot = (settings.slots || []).find(s => Number(s.slot) === Number(item.slot));
      const isCurrent = !item.removedAt && currentSlot && String(currentSlot.address || '').toLowerCase() === key;
      return {
        id: `${item.slot}-${key}-${item.addedAt || idx}`,
        slot: Number(item.slot),
        address: item.address,
        status: isCurrent ? (settings.activeSlot === Number(item.slot) ? 'ACTIVE' : 'CONFIGURED') : 'REPLACED',
        addedAt: item.addedAt || null,
        removedAt: item.removedAt || null,
        pinOrders: Number(pin?.pin_orders || 0),
        pinQty: Number(pin?.pin_qty || 0),
        pinFundUsdt: pinFund,
        restoreCount: Number(res?.restore_count || 0),
        restoreFundUsdt: restoreFund,
        totalFundUsdt: pinFund + restoreFund
      };
    });
}
router.get('/pin-wallet-management', requireDepartment('pin_management'), async (_req,res,next)=>{
  try{
    const settings=await readPinWalletSettings(pool);
    const walletReport=await buildPinWalletReport(pool,settings);
    res.json({success:true,settings,walletReport});
  }catch(error){next(error);}
});
async function savePinWalletSlot(req,res,next) {
  try{
    
    const slot=Number(req.params.slot ?? req.body?.slot);
    const address=String(req.body?.address||'').trim();
    if(!Number.isInteger(slot)||slot<1||slot>10)return res.status(400).json({success:false,message:'Choose a wallet slot from 1 to 10.'});
    if(address&&!/^0x[a-fA-F0-9]{40}$/.test(address))return res.status(400).json({success:false,message:'Enter a valid EVM wallet address or leave the slot empty.'});
    const client=await pool.connect();
    let updated;
    try{
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[PIN_WALLET_SETTINGS_KEY]);
      const rawRes=await client.query("SELECT value FROM app_settings WHERE key=$1",[PIN_WALLET_SETTINGS_KEY]);
      const raw=rawRes.rows[0]?.value||{};
      const current=await readPinWalletSettings(client);
      const nowIso=new Date().toISOString();
      const prevSlot=current.slots.find(item=>item.slot===slot);
      const prevAddr=String(prevSlot?.address||'').trim();
      const walletHistory=Array.isArray(raw.walletHistory)?raw.walletHistory.map(h=>({...h})):[];
      if(prevAddr && prevAddr.toLowerCase()!==address.toLowerCase()){
        const openIdx=walletHistory.findIndex(h=>Number(h.slot)===slot && String(h.address||'').toLowerCase()===prevAddr.toLowerCase() && !h.removedAt);
        if(openIdx>=0){ walletHistory[openIdx].removedAt=nowIso; }
        else { walletHistory.push({slot,address:prevAddr,addedAt:prevSlot?.updatedAt||null,removedAt:nowIso}); }
      }
      if(address && prevAddr.toLowerCase()!==address.toLowerCase()){
        walletHistory.push({slot,address,addedAt:nowIso,removedAt:null});
      }
      const slots=current.slots.map(item=>item.slot===slot?{...item,address,updatedAt:nowIso}:item);
      const value={slots,rotationStartedAt:current.rotationStartedAt,walletHistory};
      await client.query("INSERT INTO app_settings(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[PIN_WALLET_SETTINGS_KEY,JSON.stringify(value)]);
      await client.query('COMMIT');
      updated=await readPinWalletSettings(pool);
    }catch(error){try{await client.query('ROLLBACK')}catch(_){}throw error;}finally{client.release();}
    await audit(req.auth.email,'pin_wallet_slot_updated',null,{slot,addressConfigured:Boolean(address)});
    const walletReport=await buildPinWalletReport(pool,updated);
    res.json({success:true,settings:updated,walletReport,message:`Pin Wallet ${slot} saved successfully.`});
  }catch(error){next(error);}
}
// Keep both URL forms during the Vercel-to-VPS transition. The root form
// accepts { slot, address }; the slot-specific form accepts { address }.
router.put('/pin-wallet-management', requireDepartment('pin_management'), savePinWalletSlot);
router.put('/pin-wallet-management/:slot', requireDepartment('pin_management'), savePinWalletSlot);

// SYSTEM FALLBACK WALLETS — multiple internal receiver accounts with member-format UIDs.
router.get('/system-wallet', requireDepartment('system_wallet'), async (_req, res, next) => {
  try {
    const [profilesRes, auditRes] = await Promise.all([
      pool.query(`SELECT sw.id,sw.system_id,COALESCE(sw.public_uid,sw.system_id) AS public_uid,sw.full_name,sw.wallet_address,sw.active,sw.created_at,sw.updated_at,
        COALESCE(gh.gh_received_count,0)::int AS gh_received_count,
        COALESCE(gh.gh_received_usdt,0)::numeric AS gh_received_usdt
        FROM system_wallet_profiles sw
        LEFT JOIN LATERAL (
          SELECT
            COUNT(*) FILTER (WHERE g.status='COMPLETED')::int AS gh_received_count,
            COALESCE(SUM(g.requested_amount) FILTER (WHERE g.status='COMPLETED'),0)::numeric AS gh_received_usdt
          FROM gh_requests g
          WHERE g.system_wallet_profile_id=sw.id
             OR (g.system_id IS NOT NULL AND g.system_id IN (sw.system_id, sw.public_uid))
        ) gh ON TRUE
        ORDER BY sw.created_at DESC, sw.id DESC`),
      pool.query(`SELECT id,actor_email,details,created_at
        FROM admin_audit_log
        WHERE action='system_wallet_address_updated'
        ORDER BY created_at DESC, id DESC
        LIMIT 1000`)
    ]);
    const audits = auditRes.rows;
    const profiles = profilesRes.rows.map(row => {
      const uids = new Set([String(row.id), String(row.public_uid || ''), String(row.system_id || '')].filter(Boolean));
      const addressAudit = audits
        .filter(a => uids.has(String(a.details?.profileId || '')) || uids.has(String(a.details?.systemId || '')))
        .map(a => ({
          id: a.id,
          oldAddress: a.details?.oldAddress || '',
          newAddress: a.details?.newAddress || '',
          updatedBy: a.actor_email || 'Admin',
          updatedAt: a.created_at
        }));
      return {
        ...row,
        gh_received_count: Number(row.gh_received_count || 0),
        gh_received_usdt: Number(row.gh_received_usdt || 0),
        addressAudit
      };
    });
    res.json({ success:true, profiles, profile:profiles.find(row=>row.active) || null });
  } catch (error) { next(error); }
});
router.post('/system-wallet/generate', requireDepartment('system_wallet'), async (req, res, next) => {
  try {
    
    const quantity=Number(req.body?.quantity ?? 1);
    const fullName=String(req.body?.fullName||'').trim();
    if(!fullName || fullName.length>120) return res.status(400).json({success:false,message:'Enter the full name for this System ID.'});
    if(!Number.isInteger(quantity)||quantity<1||quantity>100) return res.status(400).json({success:false,message:'Generate between 1 and 100 System IDs at a time.'});
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const generated=[];
      for(let i=0;i<quantity;i++){
        let saved=null;
        for(let attempt=0;attempt<8&&!saved;attempt++){
          const uid=generateId('UID');
          try {
            const result=await client.query("INSERT INTO system_wallet_profiles(system_id,public_uid,full_name) VALUES($1,$1,$2) RETURNING id,system_id,public_uid,full_name,wallet_address,active,created_at,updated_at",[uid,fullName]);
            saved=result.rows[0];
          } catch(error){if(error.code!=='23505') throw error;}
        }
        if(!saved) throw new Error('Could not generate a unique System UID. Please retry.');
        generated.push(saved);
      }
      await client.query('COMMIT');
      await audit(req.auth.email,'system_wallet_ids_generated',null,{quantity,systemIds:generated.map(x=>x.public_uid)});
      res.status(201).json({success:true,generatedCount:generated.length,profiles:generated,profile:generated[0]||null});
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  } catch (error) { next(error); }
});
router.put('/system-wallet/:id/address', requireDepartment('system_wallet'), async (req,res,next)=>{
  try{
    
    const address=String(req.body?.walletAddress||'').trim();
    if(!/^0x[a-fA-F0-9]{40}$/.test(address)) return res.status(400).json({success:false,message:'Enter a valid BEP-20 wallet address (0x followed by 40 hexadecimal characters).'});
    const prev=await pool.query("SELECT id,wallet_address,COALESCE(public_uid,system_id) AS public_uid FROM system_wallet_profiles WHERE id=$1",[req.params.id]);
    if(!prev.rowCount)return res.status(404).json({success:false,message:'System ID not found.'});
    const oldAddress=String(prev.rows[0].wallet_address||'').trim();
    const result=await pool.query("UPDATE system_wallet_profiles SET wallet_address=$1,updated_at=NOW() WHERE id=$2 RETURNING id,system_id,COALESCE(public_uid,system_id) AS public_uid,full_name,wallet_address,active,created_at,updated_at",[address,req.params.id]);
    if(oldAddress.toLowerCase()!==address.toLowerCase()){
      await audit(req.auth.email,'system_wallet_address_updated',null,{profileId:String(result.rows[0].id),systemId:result.rows[0].public_uid,oldAddress:oldAddress||null,newAddress:address});
    }
    res.json({success:true,profile:result.rows[0]});
  }catch(error){next(error);}
});
router.patch('/system-wallet/:id/status', requireDepartment('system_wallet'), async(req,res,next)=>{
  try{
    
    if(typeof req.body?.active!=='boolean')return res.status(400).json({success:false,message:'Active must be true or false.'});
    const result=await pool.query("UPDATE system_wallet_profiles SET active=$1,updated_at=NOW() WHERE id=$2 RETURNING id,system_id,COALESCE(public_uid,system_id) AS public_uid,full_name,wallet_address,active,created_at,updated_at",[req.body.active,req.params.id]);
    if(!result.rowCount)return res.status(404).json({success:false,message:'System ID not found.'});
    await audit(req.auth.email,'system_wallet_status_updated',null,{systemId:result.rows[0].public_uid,active:req.body.active});
    res.json({success:true,profile:result.rows[0]});
  }catch(error){next(error);}
});
// Backward-compatible endpoint for older admin clients; updates the newest active profile.
router.put('/system-wallet/address', requireDepartment('system_wallet'), async(req,res,next)=>{
  try{
    
    const latest=await pool.query("SELECT id,wallet_address FROM system_wallet_profiles WHERE active=TRUE ORDER BY id DESC LIMIT 1");
    if(!latest.rowCount)return res.status(404).json({success:false,message:'Generate a System ID first.'});
    const address=String(req.body?.walletAddress||'').trim();
    if(!/^0x[a-fA-F0-9]{40}$/.test(address))return res.status(400).json({success:false,message:'Enter a valid BEP-20 wallet address (0x followed by 40 hexadecimal characters).'});
    const oldAddress=String(latest.rows[0].wallet_address||'').trim();
    const result=await pool.query("UPDATE system_wallet_profiles SET wallet_address=$1,updated_at=NOW() WHERE id=$2 RETURNING id,system_id,COALESCE(public_uid,system_id) AS public_uid,full_name,wallet_address,active,created_at,updated_at",[address,latest.rows[0].id]);
    if(oldAddress.toLowerCase()!==address.toLowerCase()){
      await audit(req.auth.email,'system_wallet_address_updated',null,{profileId:String(result.rows[0].id),systemId:result.rows[0].public_uid,oldAddress:oldAddress||null,newAddress:address});
    }
    return res.json({success:true,profile:result.rows[0]});
  }catch(error){next(error);}
});

// ADMIN PIN PURCHASE HISTORY — separate from PH request history.
router.get('/pin-purchases', requireDepartment('pin_management'), async (req, res, next) => {
  try {
    
    const [orders,transfers,usage,usageByMember] = await Promise.all([
      pool.query(`SELECT po.id,po.member_id,po.quantity,po.total_amount,po.status,po.transaction_hash,po.practice_reference,po.created_at,
        COALESCE(NULLIF(m.full_name,''),'Member') AS member_name,
        COALESCE(NULLIF(m.user_code,''),NULLIF(m.referral_code,''),'—') AS public_member_id
        FROM pin_purchase_orders po LEFT JOIN members m ON m.id=po.member_id
        ORDER BY po.created_at DESC LIMIT 500`),
      pool.query(`SELECT b.transfer_id,b.quantity,b.transferred_at,b.status,
        CASE WHEN b.metadata->>'source'='ADMIN_SYSTEM_PIN' THEN 'SYSTEM' ELSE COALESCE(sm.user_code,sm.referral_code,'—') END AS sender_user_id,
        CASE WHEN b.metadata->>'source'='ADMIN_SYSTEM_PIN' THEN 'PeerOrbit' ELSE COALESCE(sm.full_name,'Member') END AS sender_name,
        COALESCE(rm.user_code,rm.referral_code,'—') AS receiver_user_id,COALESCE(rm.full_name,'Member') AS receiver_name
        FROM pin_transfer_batches b LEFT JOIN members sm ON sm.id=b.sender_member_id
        LEFT JOIN members rm ON rm.id=b.receiver_member_id ORDER BY b.transferred_at DESC LIMIT 500`),
      pool.query(`SELECT pp.id AS pin_id,pr.id AS ph_id,pp.status,pp.member_id,
        COALESCE(m.user_code,m.referral_code,'—') AS member_user_id,COALESCE(m.full_name,'Member') AS member_name,
        COALESCE(pl.created_at,pr.payment_sent_at,pr.expired_at,pr.approved_at,pr.created_at) AS event_at
        FROM pin_purchases pp LEFT JOIN ph_requests pr ON pr.metadata->>'pinId'=pp.id
        LEFT JOIN members m ON m.id=pp.member_id
        LEFT JOIN pin_wallet_ledger pl ON pl.pin_id=pp.id AND pl.event_type='PH_ALLOCATED'
        WHERE pp.status IN ('REQUESTED','CONSUMED','BURNED') ORDER BY event_at DESC NULLS LAST LIMIT 500`),
      pool.query(`SELECT m.id AS member_id,
        COALESCE(NULLIF(m.user_code,''),m.referral_code,'—') AS member_user_id,
        COALESCE(NULLIF(m.full_name,''),'Member') AS member_name,
        COUNT(*)::int AS total_pins_used,
        COALESCE(inv.inventory_pins,0)::int AS inventory_pins,
        MAX(COALESCE(pl.created_at,pr.payment_sent_at,pr.expired_at,pr.approved_at,pr.created_at)) AS latest_event_at,
        json_agg(
          json_build_object(
            'pin_id',pp.id,
            'ph_id',pr.id,
            'event_at',COALESCE(pl.created_at,pr.payment_sent_at,pr.expired_at,pr.approved_at,pr.created_at),
            'status',pp.status
          )
          ORDER BY COALESCE(pl.created_at,pr.payment_sent_at,pr.expired_at,pr.approved_at,pr.created_at) DESC NULLS LAST, pp.id DESC
        ) AS pins
        FROM pin_purchases pp
        JOIN members m ON m.id=pp.member_id
        LEFT JOIN ph_requests pr ON pr.metadata->>'pinId'=pp.id
        LEFT JOIN LATERAL (
          SELECT created_at FROM pin_wallet_ledger
          WHERE pin_id=pp.id AND event_type='PH_ALLOCATED'
          ORDER BY created_at DESC LIMIT 1
        ) pl ON TRUE
        LEFT JOIN (
          SELECT member_id,COUNT(*)::int AS inventory_pins
          FROM pin_purchases WHERE status='AVAILABLE'
          GROUP BY member_id
        ) inv ON inv.member_id=pp.member_id
        WHERE pp.status IN ('REQUESTED','CONSUMED','BURNED')
        GROUP BY m.id,m.user_code,m.referral_code,m.full_name,inv.inventory_pins
        ORDER BY latest_event_at DESC NULLS LAST LIMIT 500`)
    ]);
    res.json({success:true,
      purchases:orders.rows.map(row=>({id:row.id,memberId:row.public_member_id,memberName:row.member_name,quantity:Number(row.quantity||0),amount:Number(row.total_amount||0),status:row.status,createdAt:row.created_at,transactionHash:row.transaction_hash,practiceReference:row.practice_reference})),
      transfers:transfers.rows,
      pinUsage:usage.rows,
      pinUsageByMember:usageByMember.rows
    });
  } catch (error) { next(error); }
});

// Verify a member identity before the admin enables PIN assignment in the UI.
router.post('/system-pins/verify-user', requireDepartment('pin_management'), async (req, res, next) => {
  try {
    
    const userId = String(req.body?.userId || '').trim();
    if (!userId) return res.status(400).json({ success:false, message:'Enter a User ID to verify.' });
    const result = await pool.query(
      `SELECT id, COALESCE(NULLIF(user_code,''), referral_code) AS user_id,
              full_name, email, status
       FROM members WHERE UPPER(user_code)=UPPER($1) OR UPPER(referral_code)=UPPER($1) LIMIT 1`, [userId]
    );
    if (!result.rowCount) return res.status(404).json({ success:false, message:'No member was found for that User ID.' });
    const member = result.rows[0];
    if (member.status !== 'active') return res.status(403).json({ success:false, message:'This member account is not active. PINs cannot be assigned.' });
    res.json({ success:true, verified:true, user:{ userId:member.user_id, name:member.full_name, email:member.email, status:member.status } });
  } catch (error) { next(error); }
});

// ADMIN PIN INVENTORY — generated pins are assignable to a member by their public User ID.
router.get('/system-pins', requireDepartment('pin_management'), async (req, res, next) => {
  try {
    
    const [counts, pins, generateReport] = await Promise.all([
      pool.query("SELECT COUNT(*) FILTER(WHERE status='AVAILABLE')::int AS available, COUNT(*) FILTER(WHERE status='ASSIGNED')::int AS assigned, COUNT(*) FILTER(WHERE status='REDEEMED')::int AS redeemed, COUNT(*)::int AS total FROM system_pins"),
      pool.query("SELECT p.id,p.pin_code,p.status,p.generated_at,p.assigned_at,COALESCE(m.user_code,m.referral_code) AS assigned_user_id,m.full_name AS assigned_user_name FROM system_pins p LEFT JOIN members m ON m.id=p.assigned_member_id ORDER BY p.generated_at DESC LIMIT 300"),
      pool.query(`SELECT
        date_trunc('minute', generated_at)::text || '|' || COALESCE(NULLIF(generated_by,''),'Admin') AS batch_key,
        COALESCE(NULLIF(generated_by,''),'Admin') AS generated_by,
        COUNT(*)::int AS total_pins,
        COUNT(*) FILTER(WHERE status='AVAILABLE')::int AS available_pins,
        COUNT(*) FILTER(WHERE status='ASSIGNED')::int AS assigned_pins,
        COUNT(*) FILTER(WHERE status='REDEEMED')::int AS redeemed_pins,
        MIN(generated_at) AS generated_at
        FROM system_pins
        GROUP BY date_trunc('minute', generated_at), COALESCE(NULLIF(generated_by,''),'Admin')
        ORDER BY MIN(generated_at) DESC LIMIT 500`)
    ]);
    res.json({ success:true, counts:counts.rows[0], pins:pins.rows, generateReport:generateReport.rows });
  } catch (error) { next(error); }
});
router.post('/system-pins/generate', requireDepartment('pin_management'), async (req, res, next) => {
  const quantity = Number(req.body?.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) return res.status(400).json({ success:false, message:"Quantity must be a whole number from 1 to 10,000." });
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const generated = [];
    for (let i=0; i<quantity; i++) {
      const pinCode = generateId('PIN');
      const id = crypto.randomUUID();
      await client.query("INSERT INTO system_pins(id,pin_code,generated_by) VALUES($1,$2,$3)", [id,pinCode,req.auth.email]);
      generated.push({ id, pinCode });
    }
    await client.query('COMMIT');
    await audit(req.auth.email, 'system_pins_generated', null, { quantity });
    res.status(201).json({ success:true, generatedCount:generated.length, pins:generated });
  } catch (error) { await client.query('ROLLBACK').catch(()=>{}); next(error); }
  finally { client.release(); }
});
router.post('/system-pins/assign', requireDepartment('pin_management'), async (req, res, next) => {
  const userId = String(req.body?.userId || '').trim();
  const quantity = Number(req.body?.quantity);
  if (!userId || !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) return res.status(400).json({ success:false, message:"Enter a User ID and a whole-number quantity from 1 to 10,000." });
  
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const member = await client.query(
      "SELECT id,user_code,referral_code,full_name,status FROM members WHERE UPPER(user_code)=UPPER($1) OR UPPER(referral_code)=UPPER($1) LIMIT 1 FOR UPDATE",
      [userId]
    );
    if (!member.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ success:false, message:"No member was found for that User ID." }); }
    if (member.rows[0].status !== 'active') { await client.query('ROLLBACK'); return res.status(403).json({ success:false, message:"This member account is not active. PINs cannot be assigned." }); }
    const available = await client.query("SELECT id,pin_code FROM system_pins WHERE status='AVAILABLE' ORDER BY generated_at ASC LIMIT $1 FOR UPDATE SKIP LOCKED", [quantity]);
    if (available.rowCount < quantity) { await client.query('ROLLBACK'); return res.status(409).json({ success:false, message:`Only ${available.rowCount} unassigned pins are available.` }); }

    const targetMember = member.rows[0];
    const ids = available.rows.map(row => row.id);
    const pinCodes = available.rows.map(row => row.pin_code);
    const phIds = available.rows.map(() => generateId('PH'));
    const refIds = ids.map(v => `SYS-${String(v).slice(0, 12)}`);
    const pinMetas = available.rows.map(row => JSON.stringify({
      source: 'ADMIN_SYSTEM_PIN',
      systemPinId: row.id,
      assignedBy: req.auth.email,
      freeReward: true,
      unitPrice: 0
    }));
    const phMetas = available.rows.map(row => JSON.stringify({
      pinId: row.pin_code,
      source: 'ADMIN_SYSTEM_PIN',
      systemPinId: row.id,
      freeReward: true
    }));

    // 1. Mark system_pins as ASSIGNED.
    await client.query(
      "UPDATE system_pins SET status='ASSIGNED',assigned_member_id=$1,assigned_by=$2,assigned_at=NOW() WHERE id=ANY($3::uuid[])",
      [targetMember.id, req.auth.email, ids]
    );

    // 2. Credit each free PIN straight into the member's real PIN inventory (pin_purchases).
    //    No pin_purchase_orders / transactions row is added so treasury sales stay accurate.
    await client.query(`
      INSERT INTO pin_purchases(id,member_id,quantity,amount,status,purchase_order_id,metadata)
      SELECT u.pin_id,$1::uuid,1,0,'AVAILABLE',NULL,u.meta::jsonb
      FROM UNNEST($2::varchar[], $3::text[]) AS u(pin_id, meta)
      ON CONFLICT(id) DO NOTHING
    `, [targetMember.id, pinCodes, pinMetas]);

    // 3. Create the paired 'Not Requested' 20 USDT PH slot required to Request PH & P2P transfer.
    await client.query(`
      INSERT INTO ph_requests(id,member_id,member_name,amount,status,metadata)
      SELECT u.ph_id,$1::uuid,$2::varchar,20,'Not Requested',u.meta::jsonb
      FROM UNNEST($3::varchar[], $4::text[]) AS u(ph_id, meta)
      ON CONFLICT(id) DO NOTHING
    `, [targetMember.id, targetMember.full_name, phIds, phMetas]);

    // 4. Record in pin_wallet_ledger using allowed event_type 'TRANSFER_IN'.
    await client.query(`
      INSERT INTO pin_wallet_ledger(pin_id,member_id,event_type,reference_id,metadata)
      SELECT u.pin_id,$1::uuid,'TRANSFER_IN',u.ref_id,u.meta::jsonb
      FROM UNNEST($2::varchar[], $3::varchar[], $4::text[]) AS u(pin_id, ref_id, meta)
      ON CONFLICT DO NOTHING
    `, [targetMember.id, pinCodes, refIds, pinMetas]);

    // 5. Record in pin_transfer_batches so it appears in the user's Pin Wallet -> PIN Received History (Sender: PeerOrbit).
    const transferId = `TRN-${crypto.randomBytes(4).toString('hex').slice(0, 7).toUpperCase()}`;
    await client.query(`
      INSERT INTO pin_transfer_batches(transfer_id,sender_member_id,receiver_member_id,quantity,status,metadata)
      VALUES($1,$2::uuid,$2::uuid,$3,'SUCCESS',$4::jsonb)
    `, [transferId, targetMember.id, available.rowCount, JSON.stringify({
      source: 'ADMIN_SYSTEM_PIN',
      senderLabel: 'PeerOrbit',
      senderUserId: 'SYSTEM',
      assignedBy: req.auth.email,
      freeReward: true,
      pinCodes
    })]);

    await client.query('COMMIT');
    await audit(req.auth.email, 'system_pins_assigned', targetMember.user_code || targetMember.referral_code, { quantity, transferId, pinIds: ids, pinCodes, creditedToInventory: true });
    res.json({
      success:true,
      transferId,
      user:{ userId:targetMember.user_code||targetMember.referral_code, name:targetMember.full_name },
      assignedCount:available.rowCount,
      creditedToInventory:true,
      pins:pinCodes,
      message:`${available.rowCount} free PIN(s) assigned and credited to ${targetMember.full_name}'s PIN inventory (Ref: ${transferId}).`
    });
  } catch (error) { await client.query('ROLLBACK').catch(()=>{}); next(error); }
  finally { client.release(); }
});

router.get('/link-swap/audit', requireDepartment('link_swap'), async (_req, res, next) => {
  try {
    const result = await pool.query('SELECT id,actor_email,action,link_id,details,created_at FROM link_swap_logs ORDER BY created_at DESC LIMIT 300');
    res.json({ success: true, events: result.rows });
  } catch (error) { next(error); }
});
router.post('/link-swap/:linkId/mark-payment-sent', requireDepartment('link_swap'), async (_req,res) => {
  return res.status(410).json({success:false,code:'BLOCKCHAIN_PAYMENT_REQUIRED',message:'Manual/simulated PH completion is disabled. The member Send 20 USDT transaction must be verified on BNB Testnet.'});
});

router.get('/link-swap/system-gh-options', requireDepartment('link_swap'), async (_req,res,next) => {
  try {
    const result = await pool.query(`
      SELECT sw.id,sw.system_id,COALESCE(sw.public_uid,sw.system_id) AS public_uid,
             sw.full_name,sw.wallet_address,sw.active,sw.created_at,
             COALESCE(received.received_gh_count,0)::int AS received_gh_count,
             COALESCE(received.received_gh_amount,0)::numeric AS received_gh_amount,
             COALESCE(received.awaiting_confirmation_count,0)::int AS awaiting_confirmation_count,
             COALESCE(received.awaiting_confirmation_amount,0)::numeric AS awaiting_confirmation_amount,
             COALESCE(pending.pending_gh_count,0)::int AS pending_gh_count,
             COALESCE(pending.pending_gh_amount,0)::numeric AS pending_gh_amount
      FROM system_wallet_profiles sw
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*) FILTER (WHERE l.status='CONFIRMED')::int AS received_gh_count,
          COALESCE(SUM(l.amount) FILTER (WHERE l.status='CONFIRMED'),0)::numeric AS received_gh_amount,
          COUNT(*) FILTER (WHERE l.status='SLIP_UPLOADED')::int AS awaiting_confirmation_count,
          COALESCE(SUM(l.amount) FILTER (WHERE l.status='SLIP_UPLOADED'),0)::numeric AS awaiting_confirmation_amount
        FROM help_links l
        WHERE l.system_wallet_profile_id=sw.id AND l.status IN ('SLIP_UPLOADED','CONFIRMED')
      ) received ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS pending_gh_count,COALESCE(SUM(g.unmatched_balance),0)::numeric AS pending_gh_amount
        FROM gh_requests g
        WHERE g.system_wallet_profile_id=sw.id AND g.status NOT IN ('COMPLETED','CANCELLED')
      ) pending ON TRUE
      ORDER BY sw.created_at ASC,sw.id ASC
    `);
    res.json({success:true,profiles:result.rows});
  } catch(error) { next(error); }
});

router.post('/link-swap/system-gh', requireDepartment('link_swap'), async (req,res,next) => {
  
  const client=await pool.connect();
  try {
    const amount='10.000000';
    const profileId=String(req.body?.systemWalletProfileId??'').trim();
    const rawCount=req.body?.count===undefined||req.body?.count===null||req.body?.count==='' ? 1 : Number(req.body.count);
    if(!Number.isInteger(rawCount)||rawCount<1||rawCount>100)
      return res.status(400).json({success:false,message:'Enter a valid GH count between 1 and 100.'});
    if(!/^\d+$/.test(profileId))
      return res.status(400).json({success:false,message:'Select a System ID receiver before creating GH.'});
    await client.query('BEGIN');
    const profile=await client.query(`SELECT id,system_id,COALESCE(public_uid,system_id) AS public_uid,full_name,wallet_address,active
      FROM system_wallet_profiles WHERE id=$1 FOR UPDATE`,[profileId]);
    const selected=profile.rows[0];
    if(!selected || !selected.active || !/^0x[a-fA-F0-9]{40}$/.test(String(selected.wallet_address||''))) {
      await client.query('ROLLBACK');
      return res.status(409).json({success:false,message:'Selected System ID is inactive or does not have a valid wallet address.'});
    }
    const createdRows=[];
    for(let i=0;i<rawCount;i++){
      const masterGhId=generateId('GH');
      let requestId='';
      for(let attempt=0;attempt<10;attempt++){
        const candidate=generateId('GHO');
        const exists=await client.query('SELECT 1 FROM gh_requests WHERE id=$1 LIMIT 1',[candidate]);
        if(!exists.rowCount){requestId=candidate;break;}
      }
      if(!requestId){await client.query('ROLLBACK');return res.status(503).json({success:false,message:'Could not generate a unique System GH ID. Please retry.'});}
      const result=await client.query(`INSERT INTO gh_requests(
          id,member_id,member_name,requested_amount,unmatched_balance,status,priority,metadata,
          gh_type,eligible_at,system_wallet_profile_id,system_id,wallet_address
        ) VALUES($1,NULL,$2,$3::numeric,$3::numeric,'OPEN',-1,$4::jsonb,'SYSTEM_ID',NOW(),$5,$6,$7)
        RETURNING *`,[
          requestId,
          `System ID: ${selected.public_uid}`,
          amount,
          JSON.stringify({source:'SYSTEM_ID',adminCreatedBy:req.auth.email,systemUid:selected.public_uid,masterGhId,batchCount:rawCount}),
          selected.id,
          selected.public_uid,
          selected.wallet_address
        ]);
      createdRows.push(result.rows[0]);
    }
    await client.query('COMMIT');
    await audit(req.auth.email,'SYSTEM_ID_GH_CREATED',null,{count:rawCount,ghIds:createdRows.map(r=>r.id),ghId:createdRows[0].id,systemId:selected.public_uid,systemWalletProfileId:selected.id,amount,totalAmount:(rawCount*10).toFixed(6)});
    res.status(201).json({
      success:true,
      count:rawCount,
      requests:createdRows,
      request:createdRows[0],
      message:rawCount===1
        ? `Green-tagged System ID GH created for ${selected.public_uid}.`
        : `${rawCount} green-tagged System ID GH requests (${(rawCount*10).toFixed(2)} USDT total) created for ${selected.public_uid}.`
    });
  } catch(error) {
    await client.query('ROLLBACK').catch(()=>{});
    next(error);
  } finally { client.release(); }
});


router.get("/data-reset/status", requireMaster, async (_req, res, next) => {
  try {
    const status = await adminDataReset.getStatus();
    res.json({ success: true, ...status });
  } catch (error) { next(error); }
});

router.post("/data-reset/2fa/setup", requireMaster, dataResetLimiter, async (req, res, next) => {
  try {
    const result = await adminDataReset.startTotpSetup({ auth: req.auth, password: req.body?.password });
    res.json({ success: true, ...result });
  } catch (error) { next(error); }
});

router.post("/data-reset/2fa/confirm", requireMaster, dataResetLimiter, async (req, res, next) => {
  try {
    const result = await adminDataReset.confirmTotpSetup({ auth: req.auth, code: req.body?.code });
    await audit(req.auth.email, "data_reset_2fa_enabled", null, { backupCodesIssued: result.backupCodes.length });
    res.json({ success: true, ...result });
  } catch (error) { next(error); }
});

router.post("/data-reset/unlock", requireMaster, dataResetLimiter, async (req, res, next) => {
  try {
    const result = await adminDataReset.unlockDataReset({ auth: req.auth, password: req.body?.password });
    res.json({ success: true, ...result });
  } catch (error) { next(error); }
});

router.post("/data-reset/execute", requireMaster, dataResetLimiter, async (req, res, next) => {
  try {
    const result = await adminDataReset.executeDataReset({
      auth: req.auth,
      unlockToken: req.body?.unlockToken,
      scope: req.body?.scope,
      confirmation: req.body?.confirmation,
      totpCode: req.body?.totpCode,
      backupCode: req.body?.backupCode,
      includeSystemRecords: req.body?.includeSystemRecords === true,
      includeRootIdentity: req.body?.includeRootIdentity === true
    });
    res.json(result);
  } catch (error) { next(error); }
});

module.exports = router;
