const express = require("express");
const crypto = require("crypto");
const { pool, ensureSchema } = require("../db");
const { createToken, requireAuth, requireAdmin } = require("../auth");

const router = express.Router();

function safeEqual(left, right) {
  // Hash both values first so timingSafeEqual always receives fixed-length buffers.
  const a = crypto.createHash("sha256").update(String(left || "")).digest();
  const b = crypto.createHash("sha256").update(String(right || "")).digest();
  return crypto.timingSafeEqual(a, b);
}

router.post("/login", async (req, res, next) => {
  try {
    const email = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    if (!email || !password) {
      return res.status(400).json({ success: false, message: "Enter your admin email and password." });
    }

    let admin;
    if (process.env.APP_MODE === "development") {
      const demoEmail = String(process.env.DEMO_ADMIN_EMAIL || "admin@peergold.test").trim().toLowerCase();
      const demoPassword = process.env.DEMO_ADMIN_PASSWORD || "admin123";
      if (email !== demoEmail || !safeEqual(password, demoPassword)) {
        return res.status(401).json({ success: false, message: "Incorrect development admin credentials." });
      }
      admin = { id: "peergold-demo-admin", name: "PEERGOLD Admin", email, role: "admin" };
    } else {
      // Production admin credentials are server-only Vercel environment variables.
      const productionEmail = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
      const productionPassword = process.env.ADMIN_PASSWORD || "";
      if (!productionEmail || productionPassword.length < 16) {
        return res.status(503).json({
          success: false,
          message: "Production admin is not configured. Set ADMIN_EMAIL and a strong ADMIN_PASSWORD in Vercel, then redeploy."
        });
      }
      if (email !== productionEmail || !safeEqual(password, productionPassword)) {
        return res.status(401).json({ success: false, message: "Incorrect admin email or password." });
      }
      admin = { id: "peergold-production-admin", name: "PEERGOLD Admin", email, role: "admin" };
    }

    return res.json({ success: true, admin, token: createToken(admin) });
  } catch (error) {
    next(error);
  }
});

router.use(requireAuth, requireAdmin);

router.get("/overview", async (_req, res, next) => {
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

router.get("/members", async (_req, res, next) => {
  try {
    await ensureSchema();
    const result = await pool.query("SELECT id, full_name, email, referral_code, sponsor_code, status, role, created_at FROM members ORDER BY created_at DESC");
    res.json({ success: true, members: result.rows.map((row) => ({ id: row.id, fullName: row.full_name, email: row.email, referralCode: row.referral_code, sponsorCode: row.sponsor_code, status: row.status, role: row.role, createdAt: row.created_at })) });
  } catch (error) { next(error); }
});

router.patch("/members/:id/status", async (req, res, next) => {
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

router.get("/ph-requests", async (_req, res, next) => {
  try {
    await ensureSchema();
    const result = await pool.query("SELECT id, member_id, member_name, amount, status, address, created_at, approved_at, metadata FROM ph_requests ORDER BY created_at DESC");
    res.json({ success: true, requests: result.rows.map((row) => ({ id: row.id, memberId: row.member_id, memberName: row.member_name, amount: Number(row.amount), status: row.status, address: row.address, createdAt: row.created_at, approvedAt: row.approved_at, ...row.metadata })) });
  } catch (error) { next(error); }
});

module.exports = router;
