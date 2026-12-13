console.log("[AUTH ROUTE LOADED FROM]", __filename);
const express = require("express");
const { rateLimit } = require("express-rate-limit");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const nodemailer = require("nodemailer");

const { pool, ensureSchema } = require("../db");
const { createToken, requireAuth } = require("../auth");

const router = express.Router();

const registrationOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many registration attempts. Please try again later."
  }
});

const verifyOtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many verification attempts. Please try again later."
  }
});

const OTP_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;

// --------------------------------------------------
// USER HELPERS
// --------------------------------------------------

function cleanUser(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    referralCode: row.referral_code,
    sponsorCode: row.sponsor_code || "",
    status: row.status,
    role: row.role,
    createdAt: row.created_at
  };
}

// --------------------------------------------------
// OTP SECURITY
// --------------------------------------------------

function otpHash(code) {
  // Use the configured secret only. Do not silently fall back to a short,
  // hard-coded development value; it cannot satisfy the 32-character policy.
  const pepper = String(process.env.OTP_PEPPER || "").trim();

  if (pepper.length < 32) {
    const error = new Error(
      "OTP_PEPPER is missing or too short. Set at least 32 characters in backend/.env and restart the backend."
    );
    error.status = 503;
    throw error;
  }

  return crypto
    .createHmac("sha256", pepper)
    .update(String(code))
    .digest("hex");
}

function safeHashEqual(left, right) {
  const a = Buffer.from(String(left || ""), "hex");
  const b = Buffer.from(String(right || ""), "hex");

  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isSyntheticTestEmail(email) {
  const domain = (email.split("@")[1] || "").toLowerCase();

  return [
    "example.com",
    "example.net",
    "example.org",
    "test.invalid",
    "example.test"
  ].includes(domain);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

// --------------------------------------------------
// GMAIL SMTP EMAIL DELIVERY
// --------------------------------------------------

async function sendOtpEmail(to, code, purpose, testAlias = false) {
  const host = process.env.EMAIL_HOST;
  const port = Number(process.env.EMAIL_PORT || 587);
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASS;
  const from = process.env.EMAIL_FROM;

  if (!host || !user || !pass || !from) {
    const error = new Error(
      "Gmail SMTP is not configured. Check backend/.env."
    );
    error.status = 503;
    throw error;
  }

  if (![465, 587].includes(port)) {
    const error = new Error("Invalid Gmail SMTP port.");
    error.status = 503;
    throw error;
  }

  const testMode = process.env.OTP_TEST_MODE === "true";

  if (testMode && process.env.APP_MODE !== "development") {
    const error = new Error(
      "OTP test mode is only permitted in development."
    );
    error.status = 503;
    throw error;
  }

  const recipient =
    testMode && testAlias
      ? process.env.MASTER_TEST_EMAIL
      : to;

  if (!recipient) {
    const error = new Error(
      "OTP email recipient is not configured."
    );
    error.status = 503;
    throw error;
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: {
      user,
      pass
    }
  });

  const subject =
    purpose === "registration"
      ? "PEERGOLD: Confirm your registration"
      : "PEERGOLD security verification";

  const label = testAlias
    ? "TEST ACCOUNT — OTP for the synthetic address shown below"
    : "Your PEERGOLD verification code";

  const html = `
    <div style="font-family:Arial,sans-serif;background:#11131b;color:#eef2ff;padding:32px;border-radius:16px;max-width:560px;margin:auto">
      <h2 style="color:#e7c45c">PEERGOLD Security Verification</h2>

      <p>${label}</p>

      ${
        testAlias
          ? `<p>Test account: <b>${escapeHtml(to)}</b></p>`
          : ""
      }

      <div style="padding:24px;text-align:center;border:1px dashed #c99d32;border-radius:12px;font-size:34px;letter-spacing:10px;color:#f4c542">
        ${code}
      </div>

      <p>This code expires in ${OTP_TTL_MINUTES} minutes.</p>
      <p>Never share your verification code with anyone.</p>
    </div>
  `;

  await transporter.sendMail({
    from,
    to: recipient,
    subject,
    html
  });
}

// --------------------------------------------------
// REGISTRATION - SEND OTP
// --------------------------------------------------

router.post("/register", registrationOtpLimiter, async (req, res, next) => {
    console.log("[REGISTER ROUTE VERSION] OTP-FIX-2026-12-13");
  try {
    if (
      process.env.APP_MODE !== "development" &&
      process.env.MEMBER_REGISTRATION_ENABLED !== "true"
    ) {
      return res.status(403).json({
        success: false,
        message: "Member registration is currently disabled."
      });
    }

    await ensureSchema();

    const fullName = String(req.body.fullName || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    const sponsorCode = String(
      req.body.referralCode || ""
    ).trim().toUpperCase();

    if (fullName.length < 2 || fullName.length > 120) {
      return res.status(400).json({
        success: false,
        message: "Enter a name between 2 and 120 characters."
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        success: false,
        message: "Enter a valid email address."
      });
    }

    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({
        success: false,
        message: "Password must be between 8 and 72 characters."
      });
    }

    const testMode = process.env.OTP_TEST_MODE === "true";
    const syntheticEmail = isSyntheticTestEmail(email);

    if (syntheticEmail && !testMode) {
      return res.status(400).json({
        success: false,
        message: "Synthetic test email addresses are not accepted."
      });
    }

    if (testMode && process.env.APP_MODE !== "development") {
      return res.status(503).json({
        success: false,
        message: "OTP test mode is only available in development."
      });
    }

    const existingMember = await pool.query(
      "SELECT 1 FROM members WHERE email=$1",
      [email]
    );

    if (existingMember.rowCount) {
      return res.status(409).json({
        success: false,
        message: "This email is already registered. Please sign in."
      });
    }

    if (sponsorCode) {
      const sponsor = await pool.query(
        "SELECT referral_code FROM members WHERE referral_code=$1 AND status='active'",
        [sponsorCode]
      );

      if (!sponsor.rowCount) {
        return res.status(400).json({
          success: false,
          message: "Referral code not found or inactive."
        });
      }
    }

    const testAlias = testMode && syntheticEmail;

    if (testAlias && !process.env.MASTER_TEST_EMAIL) {
      return res.status(503).json({
        success: false,
        message: "MASTER_TEST_EMAIL is required when OTP_TEST_MODE is enabled."
      });
    }

    const code = String(
      crypto.randomInt(0, 1000000)
    ).padStart(6, "0");

    const passwordHash = await bcrypt.hash(password, 12);

    const payload = {
      fullName,
      passwordHash,
      sponsorCode
    };

    const id = crypto.randomUUID();

    await pool.query(
      `UPDATE otp_challenges
       SET consumed_at=NOW()
       WHERE email=$1
       AND purpose='registration'
       AND consumed_at IS NULL`,
      [email]
    );

    await pool.query(
      `INSERT INTO otp_challenges
       (id,email,purpose,code_hash,payload,expires_at)
       VALUES
       ($1,$2,'registration',$3,$4,NOW()+INTERVAL '${OTP_TTL_MINUTES} minutes')`,
      [
        id,
        email,
        otpHash(code),
        JSON.stringify(payload)
      ]
    );

    try {
      await sendOtpEmail(
        email,
        code,
        "registration",
        testAlias
      );
    } catch (mailError) {
      await pool.query(
        "DELETE FROM otp_challenges WHERE id=$1",
        [id]
      );

      throw mailError;
    }

    return res.status(202).json({
      success: true,
      pendingVerification: true,
      challengeId: id,
      message: testAlias
        ? "Test OTP sent to the configured master test inbox."
        : "Verification code sent to your email.",
      expiresIn: OTP_TTL_MINUTES * 60
    });

   } catch (error) {
    console.error("[REGISTER ROUTE ERROR]", {
      message: error.message,
      status: error.status,
      stack: error.stack
    });
    next(error);
  }
});

// --------------------------------------------------
// REGISTRATION - VERIFY OTP AND CREATE ACCOUNT
// --------------------------------------------------

router.post(
  "/verify-registration",
  verifyOtpLimiter,
  async (req, res, next) => {
    const client = await pool.connect();

    try {
      await ensureSchema();

      const challengeId = String(req.body.challengeId || "");
      const code = String(req.body.code || "").trim();

      if (!challengeId || !/^\d{6}$/.test(code)) {
        return res.status(400).json({
          success: false,
          message: "Enter the six-digit verification code."
        });
      }

      await client.query("BEGIN");

      const found = await client.query(
        `SELECT *
         FROM otp_challenges
         WHERE id=$1
         AND purpose='registration'
         FOR UPDATE`,
        [challengeId]
      );

      const challenge = found.rows[0];

      if (
        !challenge ||
        challenge.consumed_at ||
        new Date(challenge.expires_at) < new Date()
      ) {
        await client.query("ROLLBACK");

        return res.status(400).json({
          success: false,
          message: "Verification code expired or is invalid. Please register again."
        });
      }

      if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
        await client.query("ROLLBACK");

        return res.status(429).json({
          success: false,
          message: "Too many incorrect attempts. Please request a new code."
        });
      }

      if (!safeHashEqual(otpHash(code), challenge.code_hash)) {
        await client.query(
          "UPDATE otp_challenges SET attempts=attempts+1 WHERE id=$1",
          [challengeId]
        );

        await client.query("COMMIT");

        return res.status(400).json({
          success: false,
          message: "Incorrect verification code."
        });
      }

      const payload = challenge.payload;
      const id = crypto.randomUUID();

      const referralCode =
        `PG${crypto.randomBytes(5).toString("hex").toUpperCase()}`;

      const inserted = await client.query(
        `INSERT INTO members
         (id,full_name,email,password_hash,referral_code,sponsor_code)
         VALUES($1,$2,$3,$4,$5,$6)
         RETURNING id,full_name,email,referral_code,sponsor_code,status,role,created_at`,
        [
          id,
          payload.fullName,
          challenge.email,
          payload.passwordHash,
          referralCode,
          payload.sponsorCode || ""
        ]
      );

      await client.query(
        "UPDATE otp_challenges SET consumed_at=NOW() WHERE id=$1",
        [challengeId]
      );

      await client.query("COMMIT");

      const user = cleanUser(inserted.rows[0]);

      return res.status(201).json({
        success: true,
        message: "Email verified. Your account is active.",
        user,
        token: createToken(user)
      });

    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});

      if (error.code === "23505") {
        return res.status(409).json({
          success: false,
          message: "This email is already registered. Please sign in."
        });
      }

      next(error);

    } finally {
      client.release();
    }
  }
);

// --------------------------------------------------
// MEMBER LOGIN
// --------------------------------------------------

router.post("/login", async (req, res, next) => {
  try {
    await ensureSchema();

    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Enter your email and password."
      });
    }

    const result = await pool.query(
      "SELECT * FROM members WHERE email=$1",
      [email]
    );

    const row = result.rows[0];

    if (!row || !(await bcrypt.compare(password, row.password_hash))) {
      return res.status(401).json({
        success: false,
        message: "Incorrect email or password."
      });
    }

    if (row.status !== "active") {
      return res.status(403).json({
        success: false,
        message: "This account is blocked. Contact support."
      });
    }

    const user = cleanUser(row);

    return res.json({
      success: true,
      message: "Sign in successful.",
      user,
      token: createToken(user)
    });

  } catch (error) {
    next(error);
  }
});

// --------------------------------------------------
// CURRENT MEMBER PROFILE
// --------------------------------------------------

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    await ensureSchema();

    const result = await pool.query(
      `SELECT id,full_name,email,referral_code,sponsor_code,status,role,created_at
       FROM members
       WHERE id=$1`,
      [req.auth.sub]
    );

    if (!result.rowCount) {
      return res.status(404).json({
        success: false,
        message: "Account not found."
      });
    }

    if (result.rows[0].status !== "active") {
      return res.status(403).json({
        success: false,
        message: "This account is blocked."
      });
    }

    return res.json({
      success: true,
      user: cleanUser(result.rows[0])
    });

  } catch (error) {
    next(error);
  }
});

module.exports = router;
