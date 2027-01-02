require("dotenv").config({
  path: require("path").join(__dirname, ".env"),
  // In local development, make backend/.env authoritative over stale shell values.
  // In production, keep platform-provided environment variables authoritative.
  override: process.env.NODE_ENV !== "production"
});

// Normalize whitespace and report only the length (never print the secret).
const otpPepper = String(process.env.OTP_PEPPER || "").trim();
if (otpPepper) process.env.OTP_PEPPER = otpPepper;
console.log(`[OTP CONFIG] OTP_PEPPER length: ${otpPepper.length}`);

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { pool } = require("./db");
const authRoutes = require("./routes/auth");
const adminRoutes = require("./routes/admin");
const memberRoutes = require("./routes/member");
const walletRoutes = require("./routes/wallet");
const supportRoutes = require("./routes/support");
const telegramRoutes = require("./routes/telegram");
const telegramAdminRoutes = require("./routes/telegramAdmin");
const { requireAuth } = require("./auth");

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",").map((item) => item.trim()) : true,
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Connected-Wallet", "X-Wallet-Session", "X-Captcha-Session"],
}));
const jsonSmall = express.json({ limit: "1mb" });
const jsonBroadcast = express.json({ limit: "6mb" });
app.use((req, res, next) => {
  if (req.path === "/api/admin/telegram/broadcasts" && req.method === "POST") {
    return jsonBroadcast(req, res, next);
  }
  return jsonSmall(req, res, next);
});

// Low-latency background Telegram pulse (throttled to once every 60s per warm
// instance, non-blocking) so pending/hourly reminders drain within ~1-2 min.
app.use("/api", (req, _res, next) => {
  if (!req.path.startsWith("/cron/") && req.path !== "/health") {
    require("./services/telegram/notificationService").maybePulseTelegramQueue();
  }
  next();
});

app.get("/", (_req, res) => res.json({ success: true, message: "PEERORBIT backend is running." }));
app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ success: true, status: "Healthy", database: "Connected", mode: process.env.APP_MODE || "development" });
  } catch (error) {
    console.error("Database health check failed:", error.message);
    res.status(503).json({ success: false, status: "Degraded", database: "Disconnected", message: "Database connection failed." });
  }
});

// Public stateless HD streak card download/preview endpoint so mobile wallet
// WebViews (TokenPocket/Trust/MetaMask) can download via real HTTPS URLs.
app.get("/api/streak-card/:dayParam", async (req, res) => {
  try {
    const raw = String(req.params.dayParam || "").trim();
    const match = raw.match(/^(\d{1,4})(?:\.png)?$/i);
    if (!match) {
      return res.status(400).json({ success: false, message: "Invalid streak day." });
    }
    const day = Number(match[1]);
    if (!Number.isInteger(day) || day < 1 || day > 9999) {
      return res.status(400).json({ success: false, message: "Streak day must be between 1 and 9999." });
    }
    const { generateStreakCardBuffer } = require("./services/streakCardGenerator");
    const pngBuffer = await generateStreakCardBuffer(day, { format: "png" });
    const disposition = req.query.download === "1" ? "attachment" : "inline";
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Content-Disposition", `${disposition}; filename="PeerOrbit-Day-${day}-Streak.png"`);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Content-Length", String(pngBuffer.length));
    return res.status(200).send(pngBuffer);
  } catch (error) {
    console.error("[STREAK CARD] Render failed:", error?.message || error);
    return res.status(error?.status || 500).json({ success: false, message: "Could not render streak card." });
  }
});

// Public site/tab personalisation & maintenance config (never leaks bypass UIDs).
app.get("/api/system-personalisation", async (req, res) => {
  try {
    const sp = require("./services/systemPersonalisation");
    const cfg = await sp.getSystemPersonalisation();
    let memberCodes = [];
    const authHeader = String(req.headers.authorization || "");
    if (authHeader.startsWith("Bearer ")) {
      const token = authHeader.slice(7).trim();
      if (token) {
        try {
          const jwt = require("jsonwebtoken");
          const decoded = jwt.verify(token, process.env.JWT_SECRET, {
            issuer: "peergold-api",
            audience: "peergold-app"
          });
          if (decoded?.sub) {
            const mr = await pool.query(
              "SELECT user_code, referral_code FROM members WHERE id=$1::uuid LIMIT 1",
              [decoded.sub]
            );
            if (mr.rowCount) {
              memberCodes = [mr.rows[0].user_code, mr.rows[0].referral_code].filter(Boolean);
            }
          }
        } catch {
          // Optional token check: invalid/expired tokens simply see public visitor view.
        }
      }
    }
    res.setHeader("Cache-Control", "no-store");
    return res.json({
      success: true,
      personalisation: sp.buildPublicPersonalisation(cfg, memberCodes)
    });
  } catch (error) {
    console.error("[SYSTEM PERSONALISATION] Public endpoint failed:", error?.message || error);
    const sp = require("./services/systemPersonalisation");
    return res.json({
      success: true,
      personalisation: sp.buildPublicPersonalisation(sp.buildDefaultPersonalisation(), [])
    });
  }
});
// Vercel Cron invokes this protected Express route. Keep the expiry logic in
// the existing service and centralized API gateway; no separate Vercel function.
app.get("/api/cron/link-swap-expiry", async (req, res) => {
  const crypto = require("crypto");
  const configuredSecret = String(process.env.CRON_SECRET || "").trim();
  if (!configuredSecret) {
    return res.status(503).json({ success: false, message: "Scheduled expiry is not configured." });
  }
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  const expectedHash = crypto.createHash("sha256").update(configuredSecret).digest();
  const suppliedHash = crypto.createHash("sha256").update(supplied).digest();
  if (!supplied || !crypto.timingSafeEqual(expectedHash, suppliedHash)) {
    return res.status(401).json({ success: false, message: "Unauthorized scheduled request." });
  }
  try {
    const linkSwap = require("./services/linkSwap");
    const linkAssignment = require("./services/linkAssignment");
    const { reconcilePendingPhTransactions } = require("./services/phReconciliation");
    const reconciliation = await reconcilePendingPhTransactions({ limit: 25, actor: "vercel-cron" }).catch((err) => ({ error: err.message }));
    const upgradeExpiry = await require("./services/phStreakUpgradeExpiry").expireUnrequestedPostCompletionUpgrades({ limit: 500 });
    const expiry = await linkSwap.sweepExpiredLinks({ limit: 500, adminEmail: "vercel-cron" });
    const assignment = expiry.automaticAssignment || await linkAssignment.processAutomaticAssignments({ limit: 100, actor: "vercel-cron" });
    res.json({ success: true, reconciliation, upgradeExpiry, expiry, assignment });
  } catch (error) {
    console.error("Scheduled link expiry failed:", error.message);
    res.status(500).json({ success: false, message: "Scheduled link expiry failed." });
  }
});

// Protected scheduler endpoint: accepts both GET (Vercel Cron) and POST (external schedulers).
app.all("/api/cron/telegram-notifications", async (req, res) => {
  if (!["GET", "POST"].includes(req.method)) {
    return res.status(405).json({ success: false, message: "Method not allowed." });
  }
  const crypto = require("crypto");
  const configuredSecret = String(process.env.CRON_SECRET || "").trim();
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (!configuredSecret) return res.status(503).json({ success:false, message:"Scheduled notifications are not configured." });
  const expectedHash = crypto.createHash("sha256").update(configuredSecret).digest();
  const suppliedHash = crypto.createHash("sha256").update(supplied).digest();
  if (!supplied || !crypto.timingSafeEqual(expectedHash, suppliedHash)) {
    return res.status(401).json({ success:false, message:"Unauthorized scheduled request." });
  }
  try {
    const service = require("./services/telegram/notificationService");
    const remindersQueued = await service.enqueueReminders();
    const delivery = await service.processNotificationQueue({ limit: 500, concurrency: 20 });
    res.json({ success:true, remindersQueued, delivery });
  } catch (error) {
    console.error("[TELEGRAM SCHEDULER] Failed:", error.message);
    res.status(500).json({ success:false, message:"Telegram notification scheduler failed." });
  }
});

// Protected scheduler endpoint to remove expired support media (7-day retention) and stale temp chunks.
app.all("/api/cron/support-media-cleanup", async (req, res) => {
  if (!["GET", "POST"].includes(req.method)) {
    return res.status(405).json({ success: false, message: "Method not allowed." });
  }
  const crypto = require("crypto");
  const configuredSecret = String(process.env.CRON_SECRET || "").trim();
  const supplied = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
  if (!configuredSecret) return res.status(503).json({ success: false, message: "Scheduled cleanup is not configured." });
  const expectedHash = crypto.createHash("sha256").update(configuredSecret).digest();
  const suppliedHash = crypto.createHash("sha256").update(supplied).digest();
  if (!supplied || !crypto.timingSafeEqual(expectedHash, suppliedHash)) {
    return res.status(401).json({ success: false, message: "Unauthorized scheduled request." });
  }
  try {
    const cleanup = await require("./services/supportStorage").cleanupExpiredLocalMedia({ maxAgeDays: 7, maxTempAgeHours: 2 });
    res.json({ success: true, cleanup });
  } catch (error) {
    console.error("[SUPPORT MEDIA CLEANUP] Failed:", error.message);
    res.status(500).json({ success: false, message: "Support media cleanup failed." });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/admin/telegram", telegramAdminRoutes);
app.use("/api/telegram", telegramRoutes);
// Wallet linking must remain accessible before the member dashboard is unlocked.
app.use("/api/wallet", walletRoutes);
app.use("/api/support/storage", supportRoutes.storage);
app.use("/api/support", supportRoutes.member);
app.use("/api/admin/support", supportRoutes.admin);
app.use("/api/member", memberRoutes);
app.get("/api/member/me", requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query("SELECT id, full_name, email, referral_code, sponsor_code, status, role, created_at FROM members WHERE id = $1", [req.auth.sub]);
    if (!result.rowCount) return res.status(404).json({ success: false, message: "Member not found." });
    const row = result.rows[0];
    if (row.status !== "active") return res.status(403).json({ success: false, message: "This account is blocked." });
    res.json({ success: true, user: { id: row.id, fullName: row.full_name, email: row.email, referralCode: row.referral_code, sponsorCode: row.sponsor_code, status: row.status, role: row.role, createdAt: row.created_at } });
  } catch (error) { next(error); }
});


// Always return JSON for unknown API paths. This prevents admin/member clients
// from trying to parse a hosting-platform HTML 404 page as JSON.
app.use("/api", (req, res) => {
  res.status(404).json({
    success: false,
    message: "API endpoint not found.",
    path: req.originalUrl
  });
});


app.use((err, req, res, _next) => {
  console.error("PEERORBIT API ERROR:", {
    path: req.originalUrl,
    message: err.message,
    code: err.code,
    status: err.status,
    responseCode: err.responseCode
  });

  // Gmail authentication failure
  if (
    err.code === "EAUTH" ||
    [535, 534].includes(Number(err.responseCode))
  ) {
    return res.status(503).json({
      success: false,
      message: "Email service authentication failed. Please check the Gmail SMTP credentials."
    });
  }

  // Email connection failure
  if (
    (err.code === "ETIMEDOUT" || err.code === "ECONNECTION" || err.code === "ESOCKET" || err.code === "EDNS") &&
    (err.command || err.responseCode || /smtp|email|mailbox/i.test(String(err.message || "")))
  ) {
    return res.status(503).json({
      success: false,
      message: "Email service is temporarily unavailable. Please try again."
    });
  }

  // Blockchain RPC failures must remain retryable and must never be described as SMTP errors.
  const blockchainRoute = /\/(pins\/(prepare|claim|submit|confirm|fail)|ph-requests\/(batch|[^/]+\/(prepare-payment|submit-tx|confirm-payment))|wallet\/contract-account)/.test(String(req.originalUrl || ""));
  if (blockchainRoute && (err.code === "BLOCKCHAIN_RPC_UNAVAILABLE" || err.code === "TIMEOUT" || /request timeout|rpc endpoint.*unavailable|fetch failed/i.test(String(err.message || "")))) {
    return res.status(503).json({
      success: false,
      code: "BLOCKCHAIN_RPC_UNAVAILABLE",
      message: `${Number(process.env.PEERGOLD_CHAIN_ID || 97) === 56 ? "BNB Smart Chain" : "BNB Testnet"} RPC is temporarily unavailable. The submitted payment has not been marked failed. Retry verification with the same transaction hash; do not send another payment.`
    });
  }

  // Database connection / cold-start timeout failure
  const isDbConnectionError =
    !blockchainRoute && (
      err.code === "ECONNREFUSED" ||
      err.code === "ENOTFOUND" ||
      err.code === "ETIMEDOUT" ||
      err.code === "57P01" ||
      err.code === "53300" ||
      /connection terminated due to connection timeout|connection terminated unexpectedly|timeout exceeded when trying to connect/i.test(String(err.message || ""))
    );
  if (isDbConnectionError) {
    return res.status(503).json({
      success: false,
      code: "DB_CONNECTION_RETRY",
      message: "Unable to complete the request right now. Please try again."
    });
  }

  return res.status(err.status || 500).json({
    success: false,
    message: err.status
      ? err.message
      : "Internal server error. Please contact support."
  });
});


module.exports = app;
