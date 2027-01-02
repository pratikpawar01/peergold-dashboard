console.log("[AUTH ROUTE LOADED FROM]", __filename);
const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const nodemailer = require("nodemailer");

const { pool } = require("../db");
const { createToken, ensureActiveSessionColumn, generateSessionId, requireAuth } = require("../auth");
const { generateId } = require("../idGenerator");

const router = express.Router();

// Small per-instance limiter. It avoids a runtime dependency during Vercel
// function startup. For multi-instance/global enforcement, move this store to
// Redis/Upstash before production traffic.
function createRateLimiter(limit, message) {
  const buckets = new Map();
  const windowMs = 15 * 60 * 1000;

  return (req, res, next) => {
    const forwarded = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    const key = forwarded || req.ip || "unknown";
    const now = Date.now();
    let bucket = buckets.get(key);

    if (!bucket || now - bucket.startedAt >= windowMs) {
      bucket = { startedAt: now, count: 0 };
      buckets.set(key, bucket);
    }

    bucket.count += 1;

    // Opportunistically remove expired entries to keep the map bounded.
    if (buckets.size > 2000) {
      for (const [entryKey, entry] of buckets) {
        if (now - entry.startedAt >= windowMs) buckets.delete(entryKey);
      }
    }

    if (bucket.count > limit) {
      return res.status(429).json({ success: false, message });
    }

    next();
  };
}

const registrationOtpLimiter = createRateLimiter(
  10,
  "Too many registration attempts. Please try again later."
);
const verifyOtpLimiter = createRateLimiter(
  10,
  "Too many verification attempts. Please try again later."
);
const passwordResetRequestLimiter = createRateLimiter(
  10,
  "Too many password reset requests. Please try again later."
);
const passwordResetVerifyLimiter = createRateLimiter(
  10,
  "Too many password reset verification attempts. Please try again later."
);
const loginLimiter = createRateLimiter(15, "Too many sign-in attempts. Please wait and try again.");

const OTP_TTL_MINUTES = 10;
const MAX_OTP_ATTEMPTS = 5;


// --------------------------------------------------
// PEERORBIT CUSTOM CAPTCHA
// --------------------------------------------------
const captchaLimiter = createRateLimiter(30, "Too many CAPTCHA requests. Please wait and try again.");
const captchaAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CAPTCHA_TTL_SECONDS = 120;

function captchaPepper() {
  const value = String(process.env.CAPTCHA_PEPPER || process.env.OTP_PEPPER || "").trim();
  if (value.length < 32) {
    const error = new Error("CAPTCHA_PEPPER must be configured with at least 32 characters.");
    error.status = 503;
    throw error;
  }
  return value;
}
function captchaSessionHash(req) {
  const key=String(req.headers["x-captcha-session"]||"");
  if(!/^[a-f0-9-]{36}$/i.test(key)) {
    const error=new Error("CAPTCHA session is missing. Refresh the page and try again.");
    error.status=400; throw error;
  }
  return crypto.createHash("sha256").update(key).digest("hex");
}
function captchaDigest(id, answer) {
  return crypto.createHmac("sha256", captchaPepper()).update(`${id}:${String(answer).toUpperCase()}`).digest("hex");
}
function makeCaptchaSvg(answer) {
  const chars = [...answer].map((ch, i) => `<text x="${22+i*31}" y="${42+(i%2?4:0)}" transform="rotate(${crypto.randomInt(-12,13)} ${22+i*31} 35)" font-family="monospace" font-size="27" font-weight="700" fill="${["#F2C66D","#B8A7FF","#8ED9D0","#F4A5C4"][i%4]}">${ch}</text>`).join("");
  const noise = Array.from({length:18},()=>`<path d="M${crypto.randomInt(0,160)} ${crypto.randomInt(0,66)} l${crypto.randomInt(-20,20)} ${crypto.randomInt(-8,8)}" stroke="#8C82B8" opacity=".35"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="170" height="68" viewBox="0 0 170 68"><rect width="170" height="68" rx="12" fill="#211B43"/>${noise}<path d="M5 54 Q80 5 165 48" fill="none" stroke="#725BFF" opacity=".45"/>${chars}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}
async function consumeCaptchaProof(proof, req) {
  const value = String(proof || "");
  if (!/^[a-f0-9]{64}$/i.test(value)) return false;
  const hash = crypto.createHash("sha256").update(value).digest("hex");
  const sessionHash=captchaSessionHash(req);
  const result = await pool.query(`UPDATE auth_captcha_challenges
    SET consumed_at=NOW()
    WHERE proof_hash=$1 AND session_hash=$2 AND verified_at IS NOT NULL AND consumed_at IS NULL
      AND expires_at>NOW() RETURNING id`, [hash,sessionHash]);
  return result.rowCount === 1;
}
router.get("/captcha/new", captchaLimiter, async (req,res,next) => {
  try {
    const id = crypto.randomUUID();
    const sessionHash=captchaSessionHash(req);
    const answer = Array.from({length:5},()=>captchaAlphabet[crypto.randomInt(0,captchaAlphabet.length)]).join("");
    await pool.query(`UPDATE auth_captcha_challenges SET consumed_at=NOW()
      WHERE session_hash=$1 AND consumed_at IS NULL`,[sessionHash]);
    await pool.query(`INSERT INTO auth_captcha_challenges(id,answer_hash,session_hash,expires_at)
      VALUES($1,$2,$3,NOW()+($4::int * INTERVAL '1 second'))`,[id,captchaDigest(id,answer),sessionHash,CAPTCHA_TTL_SECONDS]);
    // Opportunistic expired-row cleanup on ~2% of requests so normal loads stay fast.
    if (crypto.randomInt(0, 50) === 0) {
      pool.query("DELETE FROM auth_captcha_challenges WHERE expires_at < NOW() - INTERVAL '1 day'").catch(() => {});
    }
    res.set("Cache-Control","no-store, no-cache, must-revalidate, private");
    return res.json({success:true,challengeId:id,image:makeCaptchaSvg(answer),expiresIn:CAPTCHA_TTL_SECONDS});
  } catch(error){next(error);}
});
router.post("/captcha/verify", captchaLimiter, async(req,res,next)=>{
  const client=await pool.connect();
  try{
    const id=String(req.body?.challengeId||"");
    const sessionHash=captchaSessionHash(req);
    const answer=String(req.body?.answer||"").trim().toUpperCase();
    if(!/^[0-9a-f-]{36}$/i.test(id)||!/^[A-HJ-NP-Z2-9]{5}$/.test(answer))
      return res.status(400).json({success:false,message:"Enter the five-character CAPTCHA."});
    await client.query("BEGIN");
    const found=await client.query(`SELECT id,answer_hash,expires_at,attempts,consumed_at
      FROM auth_captcha_challenges WHERE id=$1 AND session_hash=$2 FOR UPDATE`,[id,sessionHash]);
    const row=found.rows[0];
    if(!row||row.consumed_at||new Date(row.expires_at)<=new Date()||Number(row.attempts)>=5){
      await client.query("ROLLBACK");
      return res.status(400).json({success:false,refresh:true,message:"CAPTCHA expired. A new challenge is required."});
    }
    const expected=Buffer.from(row.answer_hash,"hex");
    const actual=Buffer.from(captchaDigest(id,answer),"hex");
    const valid=expected.length===actual.length&&crypto.timingSafeEqual(expected,actual);
    if(!valid){
      await client.query("UPDATE auth_captcha_challenges SET consumed_at=NOW(),attempts=attempts+1 WHERE id=$1",[id]);
      await client.query("COMMIT");
      const newId=crypto.randomUUID();
      const newAnswer=Array.from({length:5},()=>captchaAlphabet[crypto.randomInt(0,captchaAlphabet.length)]).join("");
      await client.query(`INSERT INTO auth_captcha_challenges(id,answer_hash,session_hash,expires_at) VALUES($1,$2,$3,NOW()+($4::int * INTERVAL '1 second'))`,[newId,captchaDigest(newId,newAnswer),sessionHash,CAPTCHA_TTL_SECONDS]);
      return res.status(400).json({success:false,refresh:true,challenge:{challengeId:newId,image:makeCaptchaSvg(newAnswer),expiresIn:CAPTCHA_TTL_SECONDS},message:"Incorrect CAPTCHA. A new code has been generated."});
    }
    const proof=crypto.randomBytes(32).toString("hex");
    const proofHash=crypto.createHash("sha256").update(proof).digest("hex");
    await client.query(`UPDATE auth_captcha_challenges SET verified_at=NOW(),proof_hash=$2 WHERE id=$1`,[id,proofHash]);
    await client.query("COMMIT");
    res.set("Cache-Control","no-store");
    return res.json({success:true,proof,message:"CAPTCHA verified."});
  }catch(error){await client.query("ROLLBACK").catch(()=>{});next(error);}
  finally{client.release();}
});

// --------------------------------------------------
// USER HELPERS
// --------------------------------------------------

function cleanUser(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    referralCode: row.referral_code,
    userId: row.user_code || "",
    sponsorCode: row.sponsor_code || "",
    verifiedWalletAddress: row.verified_wallet_address || "",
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

  const isRegistration = purpose === "registration";
  const isPasswordReset = purpose === "password_reset";
  const subject = isRegistration
    ? "PEERORBIT: Confirm your registration"
    : isPasswordReset
      ? "PEERORBIT: Password reset verification"
      : "PEERORBIT security verification";
  const emailHeading = isPasswordReset ? "Reset your password" : "Confirm your registration";
  const emailInstruction = isPasswordReset
    ? "Use the secure verification code below to confirm your email before creating a new password."
    : "Use the secure verification code below to confirm your email and activate your PEERORBIT member account.";

  const label = testAlias
    ? "TEST ACCOUNT — OTP for the synthetic address shown below"
    : "Your PEERORBIT verification code";

  const html = `
  <!doctype html>
  <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <meta name="color-scheme" content="dark">
      <title>${subject}</title>
    </head>
    <body style="margin:0;padding:28px 12px;background-color:#060414;font-family:'Plus Jakarta Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#f3f5ff;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:580px;margin:0 auto;background-color:#0b0920;border:1px solid #3c2f7a;border-radius:22px;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,0.65);">
        <!-- Top accent bar -->
        <tr>
          <td style="height:4px;background:linear-gradient(90deg,#725bff 0%,#ffba2b 50%,#d95c00 100%);font-size:0;line-height:0;">&nbsp;</td>
        </tr>

        <!-- Header with PEERORBIT Logo -->
        <tr>
          <td style="padding:28px 28px 22px;text-align:center;background:radial-gradient(circle at 50% 0%,rgba(114,91,255,0.28),transparent 70%),linear-gradient(180deg,#141036 0%,#0b0920 100%);border-bottom:1px solid rgba(114,91,255,0.25);">
            <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;">
              <tr>
                <td style="vertical-align:middle;">
                  <img src="cid:peerorbit-icon@peerorbit.org" width="44" height="44" alt="PeerOrbit" style="display:block;width:44px;height:44px;border:0;border-radius:11px;" />
                </td>
                <td style="padding-left:12px;vertical-align:middle;">
                  <img src="cid:peerorbit-wordmark@peerorbit.org" width="120" height="34" alt="PeerOrbit" style="display:block;width:120px;height:34px;border:0;" />
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Title & Message -->
        <tr>
          <td style="padding:30px 28px 12px;text-align:center;">
            <div style="display:inline-block;padding:5px 14px;border-radius:999px;background:rgba(114,91,255,0.16);border:1px solid rgba(114,91,255,0.45);color:#c7ceff;font-size:11px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;">
              ${isPasswordReset ? "Password Recovery" : "Email Verification"}
            </div>
            <h2 style="margin:16px 0 10px;color:#ffffff;font-size:23px;font-weight:800;letter-spacing:-0.01em;">
              ${emailHeading}
            </h2>
            <p style="margin:0 auto;max-width:430px;color:#c9d0ec;font-size:14px;line-height:1.65;">
              ${label}. ${emailInstruction}
            </p>
            ${testAlias ? `<p style="margin:12px 0 0;color:#ffba2b;font-size:12px;font-weight:600;">Test account: <b>${escapeHtml(to)}</b></p>` : ""}
          </td>
        </tr>

        <!-- OTP Code Box -->
        <tr>
          <td style="padding:18px 28px 12px;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:linear-gradient(145deg,#120e2e 0%,#08061a 100%);border:1.5px solid #ffba2b;border-radius:18px;box-shadow:0 0 26px rgba(255,186,43,0.16);">
              <tr>
                <td style="padding:24px 16px;text-align:center;">
                  <p style="margin:0 0 10px;color:#ffba2b;font-size:10px;font-weight:800;letter-spacing:2.4px;text-transform:uppercase;">
                    YOUR ONE-TIME PASSCODE
                  </p>
                  <div style="font-family:'JetBrains Mono','Courier New',monospace;color:#ffffff;font-size:38px;font-weight:800;letter-spacing:11px;padding-left:11px;line-height:1.2;">
                    ${code}
                  </div>
                  <div style="margin-top:14px;">
                    <span style="display:inline-block;padding:5px 12px;border-radius:999px;background:rgba(255,186,43,0.12);border:1px solid rgba(255,186,43,0.35);color:#ffe08a;font-size:12px;font-weight:700;">
                      Expires in ${OTP_TTL_MINUTES} minutes
                    </span>
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <!-- Security Notice & Footer -->
        <tr>
          <td style="padding:18px 28px 30px;text-align:center;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:rgba(114,91,255,0.08);border:1px solid rgba(114,91,255,0.22);border-radius:12px;">
              <tr>
                <td style="padding:12px 16px;color:#b8c1e6;font-size:12px;line-height:1.6;">
                  <strong style="color:#ffba2b;">Security reminder:</strong> Never share this code with anyone. PEERORBIT support will never ask for your OTP or wallet recovery phrase.
                </td>
              </tr>
            </table>
            <div style="height:1px;margin:22px 0 18px;background:rgba(148,163,184,0.18);"></div>
            <p style="margin:0 0 8px;color:#b8c1e6;font-size:12px;line-height:1.6;">
              Need help? Contact us at <a href="mailto:support@peerorbit.org" style="color:#ffba2b;text-decoration:none;font-weight:700;">support@peerorbit.org</a>
            </p>
            <p style="margin:0;color:#7e88b2;font-size:11px;line-height:1.6;">
              If you did not request this verification, you can safely ignore this email.<br>
              © ${new Date().getFullYear()} PEERORBIT. All rights reserved.
            </p>
          </td>
        </tr>
      </table>
    </body>
  </html>
  `;

  const { getEmailBrandAttachments } = require("../services/emailBrandAssets");
  await transporter.sendMail({
    from,
    to: recipient,
    subject,
    text: `${subject}\n\n${label}: ${code}\nThis code expires in ${OTP_TTL_MINUTES} minutes.\nNever share this code with anyone.\nNeed help? support@peerorbit.org`,
    html,
    attachments: getEmailBrandAttachments()
  });
}

// --------------------------------------------------
// PUBLIC REFERRAL VALIDATION (DISPLAY ONLY)
// --------------------------------------------------
router.get("/referral/:code", async (req, res, next) => {
  try {
    const code = String(req.params.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,32}$/.test(code)) {
      return res.status(400).json({ success: false, message: "Enter a valid referral code." });
    }
    const result = await pool.query(
      `SELECT full_name, COALESCE(NULLIF(user_code,''), referral_code) AS display_code
       FROM members
       WHERE (UPPER(referral_code)=UPPER($1) OR UPPER(user_code)=UPPER($1)) AND status='active'
       LIMIT 1`,
      [code]
    );
    if (!result.rowCount) {
      return res.status(404).json({ success: false, message: "Referral code not found or inactive." });
    }
    return res.json({
      success: true,
      referral: { code: result.rows[0].display_code, fullName: result.rows[0].full_name }
    });
  } catch (error) {
    next(error);
  }
});

// --------------------------------------------------
// REGISTRATION - SEND OTP
// --------------------------------------------------

router.post("/register", registrationOtpLimiter, async (req, res, next) => {
    console.log("[REGISTER ROUTE VERSION] OTP-FIX-2026-12-13");
  try {
    if (!(await consumeCaptchaProof(req.body?.captchaProof, req))) {
      return res.status(403).json({ success:false, message:"Complete the CAPTCHA verification again before signing up." });
    }
    if (
      process.env.APP_MODE !== "development" &&
      process.env.MEMBER_REGISTRATION_ENABLED !== "true"
    ) {
      return res.status(403).json({
        success: false,
        message: "Member registration is currently disabled."
      });
    }
    const { checkActionMaintenance } = require("../services/systemPersonalisation");
    const regGate = await checkActionMaintenance("registration");
    if (regGate.blocked) {
      return res.status(503).json({
        success: false,
        code: "MAINTENANCE_MODE",
        message: regGate.message
      });
    }

    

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
        "SELECT referral_code FROM members WHERE (UPPER(referral_code)=UPPER($1) OR UPPER(user_code)=UPPER($1)) AND status='active' LIMIT 1",
        [sponsorCode]
      );

      if (!sponsor.rowCount) {
        return res.status(400).json({
          success: false,
          message: "Referral code not found or inactive."
        });
      }
    }

    // Older databases can have members but no root record. Create it the same way
    // the migration does: the first registered member becomes root. No-op otherwise.
    await pool.query(
      `INSERT INTO system_root_identity(root_key,member_id,initialized_by)
       SELECT 1,id,'registration-repair:first-registered-member'
         FROM members ORDER BY created_at ASC,id ASC LIMIT 1
       ON CONFLICT(root_key) DO NOTHING`
    );
    await pool.query(
      `UPDATE members SET role='master_admin', updated_at=NOW()
        WHERE id=(SELECT member_id FROM system_root_identity WHERE root_key=1)
          AND role <> 'master_admin'`
    );

    const rootState = await pool.query(
      `SELECT m.id,m.status,m.referral_code FROM system_root_identity r
       JOIN members m ON m.id=r.member_id WHERE r.root_key=1`
    );
    if (!rootState.rowCount) {
      const count = await pool.query("SELECT COUNT(*)::int AS total FROM members");
      if (Number(count.rows[0]?.total || 0) > 0) {
        return res.status(503).json({ success:false, message:"The existing PEERORBIT members need a one-time root ADMIN setup before registration can continue." });
      }
      if (sponsorCode) {
        return res.status(400).json({ success:false, message:"The first PEERORBIT account does not need a referral code. Leave the sponsor field empty." });
      }
    } else if (rootState.rows[0].status !== "active") {
      return res.status(503).json({ success:false, message:"The PEERORBIT root ADMIN ID is inactive. Registration is temporarily unavailable." });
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

    const passwordHash = await bcrypt.hash(password, 10);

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

      // The permanent root is stored in PostgreSQL, not in hosting environment variables.
      // Serialize first-account creation and root lookup to prevent concurrent root claims.
      await client.query("SELECT pg_advisory_xact_lock($1)", [734921807]);
      const rootResult = await client.query(
        `SELECT m.id,m.referral_code,m.status
           FROM system_root_identity r
           JOIN members m ON m.id=r.member_id
          WHERE r.root_key=1
          FOR UPDATE OF m`
      );

      let userCode = "";
      for (let attempt = 0; attempt < 20; attempt++) {
        const candidate = generateId("UID");
        const exists = await client.query(
          "SELECT 1 FROM members WHERE UPPER(user_code)=UPPER($1) OR UPPER(referral_code)=UPPER($1) LIMIT 1",
          [candidate]
        );
        if (!exists.rowCount) {
          userCode = candidate;
          break;
        }
      }
      if (!userCode) {
        throw Object.assign(new Error("Could not generate a unique User ID. Please retry."), { status: 503 });
      }
      const referralCode = userCode;
      let resolvedSponsorCode = String(payload.sponsorCode || "").trim().toUpperCase();
      let isInitialRoot = false;

      if (!rootResult.rowCount) {
        const memberCount = await client.query("SELECT COUNT(*)::int AS total FROM members");
        if (Number(memberCount.rows[0]?.total || 0) !== 0) {
          throw Object.assign(new Error("The existing PEERORBIT members need a one-time root ADMIN setup before registration can continue."), { status: 503 });
        }
        if (resolvedSponsorCode) {
          throw Object.assign(new Error("The first PEERORBIT account does not need a referral code. Leave the sponsor field empty."), { status: 400 });
        }
        resolvedSponsorCode = "";
        isInitialRoot = true;
      } else {
        const root = rootResult.rows[0];
        if (root.status !== "active") {
          throw Object.assign(new Error("The PEERORBIT root ADMIN ID is inactive. Registration is temporarily unavailable."), { status: 503 });
        }
        if (!resolvedSponsorCode) {
          resolvedSponsorCode = String(root.referral_code).toUpperCase();
        } else {
          const sponsor = await client.query(
            "SELECT referral_code FROM members WHERE (UPPER(referral_code)=UPPER($1) OR UPPER(user_code)=UPPER($1)) AND status='active' LIMIT 1 FOR SHARE",
            [resolvedSponsorCode]
          );
          if (!sponsor.rowCount) {
            throw Object.assign(new Error("Referral code not found or inactive."), { status: 400 });
          }
          resolvedSponsorCode = String(sponsor.rows[0].referral_code).toUpperCase();
        }
      }

      const inserted = await client.query(
        `INSERT INTO members
         (id,full_name,email,password_hash,referral_code,sponsor_code,user_code,role)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         RETURNING id,full_name,email,referral_code,sponsor_code,user_code,status,role,created_at`,
        [id, payload.fullName, challenge.email, payload.passwordHash, referralCode, resolvedSponsorCode, userCode, isInitialRoot ? "master_admin" : "member"]
      );

      if (isInitialRoot) {
        await client.query(
          `INSERT INTO system_root_identity(root_key,member_id,initialized_by,initialized_at)
           VALUES(1,$1,$2,NOW())`,
          [id, challenge.email]
        );
      }

      await client.query(
        "UPDATE otp_challenges SET consumed_at=NOW() WHERE id=$1",
        [challengeId]
      );

      await client.query("COMMIT");

      const user = cleanUser(inserted.rows[0]);
      const sessionId = generateSessionId();
      await ensureActiveSessionColumn();
      await pool.query("UPDATE members SET active_session_id=$1 WHERE id=$2", [sessionId, user.id]);

      return res.status(201).json({
        success: true,
        message: "Email verified. Your account is active.",
        user,
        token: createToken(user, sessionId)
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
// FORGOT PASSWORD - REQUEST EMAIL OTP
// Always return the same public response to prevent account enumeration.
// --------------------------------------------------
router.post("/password-reset/request", passwordResetRequestLimiter, async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ success: false, message: "Enter a valid email address." });
    }

    const genericResponse = {
      success: true,
      message: "If an active account exists for this email, a password reset code has been sent."
    };
    const challengeId = crypto.randomUUID();
    const member = await pool.query(
      "SELECT id FROM members WHERE email=$1 AND status='active' LIMIT 1",
      [email]
    );
    if (!member.rowCount) {
      return res.json({ ...genericResponse, challengeId, expiresIn: OTP_TTL_MINUTES * 60 });
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
    await pool.query(
      `UPDATE otp_challenges SET consumed_at=NOW()
       WHERE email=$1 AND purpose='password_reset' AND consumed_at IS NULL`,
      [email]
    );
    await pool.query(
      `INSERT INTO otp_challenges (id,email,purpose,code_hash,payload,expires_at)
       VALUES ($1,$2,'password_reset',$3,'{}'::jsonb,NOW()+INTERVAL '${OTP_TTL_MINUTES} minutes')`,
      [challengeId, email, otpHash(code)]
    );
    try {
      await sendOtpEmail(email, code, "password_reset", false);
    } catch (mailError) {
      await pool.query("DELETE FROM otp_challenges WHERE id=$1", [challengeId]);
      throw mailError;
    }
    return res.json({ ...genericResponse, challengeId, expiresIn: OTP_TTL_MINUTES * 60 });
  } catch (error) {
    next(error);
  }
});

// --------------------------------------------------
// FORGOT PASSWORD - VERIFY OTP AND ISSUE SHORT-LIVED RESET TOKEN
// --------------------------------------------------
router.post("/password-reset/verify", passwordResetVerifyLimiter, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const challengeId = String(req.body.challengeId || "");
    const code = String(req.body.code || "").trim();
    if (!challengeId || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ success: false, message: "Enter the six-digit verification code." });
    }

    await client.query("BEGIN");
    const found = await client.query(
      `SELECT * FROM otp_challenges
       WHERE id=$1 AND purpose='password_reset' FOR UPDATE`,
      [challengeId]
    );
    const challenge = found.rows[0];
    if (!challenge || challenge.consumed_at || new Date(challenge.expires_at) < new Date()) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, message: "Verification code expired or is invalid. Request a new code." });
    }
    if (challenge.attempts >= MAX_OTP_ATTEMPTS) {
      await client.query("ROLLBACK");
      return res.status(429).json({ success: false, message: "Too many incorrect attempts. Request a new code." });
    }
    if (!safeHashEqual(otpHash(code), challenge.code_hash)) {
      await client.query("UPDATE otp_challenges SET attempts=attempts+1 WHERE id=$1", [challengeId]);
      await client.query("COMMIT");
      return res.status(400).json({ success: false, message: "Incorrect verification code." });
    }

    const resetToken = crypto.randomBytes(32).toString("hex");
    const resetTokenHash = crypto.createHash("sha256").update(resetToken).digest("hex");
    await client.query(
      `UPDATE otp_challenges
       SET consumed_at=NOW(),
           payload = COALESCE(payload,'{}'::jsonb) || $2::jsonb
       WHERE id=$1`,
      [challengeId, JSON.stringify({ resetTokenHash, resetExpiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(), resetUsed: false })]
    );
    await client.query("COMMIT");
    return res.json({ success: true, resetToken, message: "Email verified. You can now create a new password." });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    next(error);
  } finally {
    client.release();
  }
});

// --------------------------------------------------
// FORGOT PASSWORD - SET NEW PASSWORD
// --------------------------------------------------
router.post("/password-reset/complete", passwordResetVerifyLimiter, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const challengeId = String(req.body.challengeId || "");
    const resetToken = String(req.body.resetToken || "");
    const password = String(req.body.password || "");
    if (!challengeId || !/^[a-f0-9]{64}$/i.test(resetToken)) {
      return res.status(400).json({ success: false, message: "Your password reset session is invalid. Verify your email again." });
    }
    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({ success: false, message: "Password must be between 8 and 72 characters." });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const tokenHash = crypto.createHash("sha256").update(resetToken).digest("hex");
    await client.query("BEGIN");
    const found = await client.query(
      `SELECT * FROM otp_challenges
       WHERE id=$1 AND purpose='password_reset' AND consumed_at IS NOT NULL
       FOR UPDATE`,
      [challengeId]
    );
    const challenge = found.rows[0];
    const payload = challenge?.payload || {};
    if (!challenge || payload.resetUsed || !payload.resetTokenHash ||
        !safeHashEqual(payload.resetTokenHash, tokenHash) ||
        !payload.resetExpiresAt || new Date(payload.resetExpiresAt) < new Date()) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, message: "Your password reset session has expired. Verify your email again." });
    }

    const updated = await client.query(
      `UPDATE members SET password_hash=$2, updated_at=NOW()
       WHERE email=$1 AND status='active' RETURNING id`,
      [challenge.email, passwordHash]
    );
    if (!updated.rowCount) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, message: "Unable to reset this account's password." });
    }
    await client.query(
      `UPDATE otp_challenges SET payload=payload || '{"resetUsed":true}'::jsonb WHERE id=$1`,
      [challengeId]
    );
    await client.query("COMMIT");
    return res.json({ success: true, message: "Password changed successfully. Please sign in with your new password." });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    next(error);
  } finally {
    client.release();
  }
});

// --------------------------------------------------
// MEMBER LOGIN
// --------------------------------------------------

router.post("/login", loginLimiter, async (req, res, next) => {
  try {
    // The current frontend sends `identifier`; accept `email` as a legacy
    // fallback so older clients remain compatible during rollout.
    const identifier = String(req.body.identifier ?? req.body.email ?? "").trim();
    const password = String(req.body.password || "");

    if (!identifier || !password) {
      return res.status(400).json({
        success: false,
        message: "Enter your email or User ID and password."
      });
    }

    // CAPTCHA proof must be consumed server-side for every login attempt.
    if (!(await consumeCaptchaProof(req.body?.captchaProof, req))) {
      return res.status(403).json({
        success: false,
        message: "Complete the CAPTCHA verification again before signing in."
      });
    }

    // Email addresses are matched case-insensitively. Non-email identifiers
    // are matched against the member's actual user_code, case-insensitively.
    const isEmail = identifier.includes("@");
    const result = isEmail
      ? await pool.query("SELECT * FROM members WHERE LOWER(email)=LOWER($1) LIMIT 1", [identifier])
      : await pool.query("SELECT * FROM members WHERE UPPER(user_code)=UPPER($1) LIMIT 1", [identifier]);

    const row = result.rows[0];

    if (!row || !(await bcrypt.compare(password, row.password_hash))) {
      return res.status(401).json({
        success: false,
        message: "Incorrect email/User ID or password."
      });
    }

    if (row.status !== "active") {
      return res.status(403).json({
        success: false,
        message: "This account is blocked. Contact support."
      });
    }

    const user = cleanUser(row);
    const sessionId = generateSessionId();
    await ensureActiveSessionColumn();
    await pool.query("UPDATE members SET active_session_id=$1 WHERE id=$2", [sessionId, user.id]);

    return res.json({
      success: true,
      message: "Sign in successful.",
      user,
      token: createToken(user, sessionId)
    });

  } catch (error) {
    next(error);
  }
});

// --------------------------------------------------
// MEMBER LOGOUT — clears active session server-side
// Only clears if it matches this device's sid so an older tab
// cannot accidentally log out a newer active device.
// --------------------------------------------------

router.post("/logout", requireAuth, async (req, res) => {
  try {
    if (req.auth?.sid) {
      await pool.query(
        "UPDATE members SET active_session_id=NULL WHERE id=$1 AND active_session_id=$2",
        [req.auth.sub, req.auth.sid]
      );
    }
  } catch { /* best-effort server cleanup */ }
  return res.json({ success: true, message: "Signed out." });
});

// --------------------------------------------------
// CURRENT MEMBER PROFILE
// --------------------------------------------------

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    

    const result = await pool.query(
      `SELECT id,full_name,email,referral_code,sponsor_code,user_code,verified_wallet_address,status,role,created_at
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

// --------------------------------------------------
// CHANGE PASSWORD (AUTHENTICATED MEMBER)
// --------------------------------------------------

router.post("/change-password", requireAuth, passwordResetVerifyLimiter, async (req, res, next) => {
  try {
    const currentPassword = String(req.body?.currentPassword || "");
    const newPassword = String(req.body?.newPassword || "");
    const confirmPassword = String(req.body?.confirmPassword || "");

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "Fill in current password, new password, and confirm password."
      });
    }
    if (newPassword.length < 8 || newPassword.length > 16) {
      return res.status(400).json({
        success: false,
        message: "New password must be between 8 and 16 characters."
      });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({
        success: false,
        message: "New password and confirm password do not match."
      });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({
        success: false,
        message: "New password must be different from your current password."
      });
    }

    const result = await pool.query(
      `SELECT id, password_hash, status FROM members WHERE id=$1 LIMIT 1`,
      [req.auth.sub]
    );
    const row = result.rows[0];
    if (!row) {
      return res.status(404).json({
        success: false,
        message: "Account not found."
      });
    }
    if (row.status !== "active") {
      return res.status(403).json({
        success: false,
        message: "This account is blocked. Contact support."
      });
    }

    const matches = await bcrypt.compare(currentPassword, row.password_hash);
    if (!matches) {
      return res.status(401).json({
        success: false,
        message: "Current password is incorrect."
      });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    const updated = await pool.query(
      `UPDATE members SET password_hash=$2, updated_at=NOW() WHERE id=$1 RETURNING id`,
      [row.id, newHash]
    );
    if (!updated.rowCount) {
      return res.status(500).json({
        success: false,
        message: "Unable to update password. Please try again."
      });
    }

    return res.json({
      success: true,
      message: "Password changed successfully."
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
