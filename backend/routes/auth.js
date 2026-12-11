const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { pool, ensureSchema } = require("../db");
const { createToken, requireAuth } = require("../auth");

const router = express.Router();

function cleanUser(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    referralCode: row.referral_code,
    sponsorCode: row.sponsor_code || "",
    status: row.status,
    role: row.role,
    createdAt: row.created_at,
  };
}

router.post("/register", async (req, res, next) => {
  try {
    if (process.env.APP_MODE !== "development") return res.status(403).json({ success: false, message: "Simulator registration is disabled." });
    await ensureSchema();
    const fullName = String(req.body.fullName || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const sponsorCode = String(req.body.referralCode || "").trim().toUpperCase();

    if (fullName.length < 2 || fullName.length > 120) return res.status(400).json({ success: false, message: "Enter a name between 2 and 120 characters." });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ success: false, message: "Enter a valid email address." });
    if (password.length < 8 || password.length > 72) return res.status(400).json({ success: false, message: "Password must be between 8 and 72 characters." });

    if (sponsorCode) {
      const sponsor = await pool.query("SELECT referral_code FROM members WHERE referral_code = $1 AND status = 'active'", [sponsorCode]);
      if (!sponsor.rowCount) return res.status(400).json({ success: false, message: "Referral code not found or inactive." });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const id = crypto.randomUUID();
    const referralCode = `PG${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
    const result = await pool.query(
      `INSERT INTO members (id, full_name, email, password_hash, referral_code, sponsor_code)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, full_name, email, referral_code, sponsor_code, status, role, created_at`,
      [id, fullName, email, passwordHash, referralCode, sponsorCode]
    );
    const user = cleanUser(result.rows[0]);
    res.status(201).json({ success: true, message: "Account created successfully.", user, token: createToken(user) });
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ success: false, message: "This email is already registered. Please sign in." });
    next(error);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    if (process.env.APP_MODE !== "development") return res.status(403).json({ success: false, message: "Simulator login is disabled." });
    await ensureSchema();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (!email || !password) return res.status(400).json({ success: false, message: "Enter your email and password." });
    const result = await pool.query("SELECT * FROM members WHERE email = $1", [email]);
    const row = result.rows[0];
    if (!row || !(await bcrypt.compare(password, row.password_hash))) {
      return res.status(401).json({ success: false, message: "Incorrect email or password." });
    }
    if (row.status !== "active") return res.status(403).json({ success: false, message: "This account is blocked. Contact support." });
    const user = cleanUser(row);
    res.json({ success: true, message: "Sign in successful.", user, token: createToken(user) });
  } catch (error) { next(error); }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    await ensureSchema();
    const result = await pool.query(
      "SELECT id, full_name, email, referral_code, sponsor_code, status, role, created_at FROM members WHERE id = $1",
      [req.auth.sub]
    );
    if (!result.rowCount) return res.status(404).json({ success: false, message: "Account not found." });
    if (result.rows[0].status !== "active") return res.status(403).json({ success: false, message: "This account is blocked." });
    res.json({ success: true, user: cleanUser(result.rows[0]) });
  } catch (error) { next(error); }
});

module.exports = router;
