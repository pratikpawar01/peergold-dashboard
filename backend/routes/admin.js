const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { pool, ensureSchema } = require("../db");
const { createToken, requireAuth, requireAdmin } = require("../auth");
const router = express.Router();

const DEPARTMENTS = ["members", "pin_management", "ph_requests", "treasury", "reports", "system_settings", "admin_roles"];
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

router.get("/members", requireDepartment("members"), async (_req, res, next) => {
  try {
    await ensureSchema();
    const result = await pool.query("SELECT id, full_name, email, referral_code, sponsor_code, status, role, created_at FROM members ORDER BY created_at DESC");
    res.json({ success: true, members: result.rows.map((row) => ({ id: row.id, fullName: row.full_name, email: row.email, referralCode: row.referral_code, sponsorCode: row.sponsor_code, status: row.status, role: row.role, createdAt: row.created_at })) });
  } catch (error) { next(error); }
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

router.get("/ph-requests", requireDepartment("ph_requests"), async (_req, res, next) => {
  try {
    await ensureSchema();
    const result = await pool.query("SELECT id, member_id, member_name, amount, status, address, created_at, approved_at, metadata FROM ph_requests ORDER BY created_at DESC");
    res.json({ success: true, requests: result.rows.map((row) => ({ id: row.id, memberId: row.member_id, memberName: row.member_name, amount: Number(row.amount), status: row.status, address: row.address, createdAt: row.created_at, approvedAt: row.approved_at, ...row.metadata })) });
  } catch (error) { next(error); }
});

module.exports = router;
