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
const { requireAuth } = require("./auth");

const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",").map((item) => item.trim()) : true,
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "X-Connected-Wallet", "X-Wallet-Session"],
}));
app.use(express.json({ limit: "1mb" }));

app.get("/", (_req, res) => res.json({ success: true, message: "PEERGOLD backend is running." }));
app.get("/api/health", async (_req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ success: true, status: "Healthy", database: "Connected", mode: process.env.APP_MODE || "development" });
  } catch (error) {
    console.error("Database health check failed:", error.message);
    res.status(503).json({ success: false, status: "Degraded", database: "Disconnected", message: "Database connection failed." });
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
    const result = await linkSwap.sweepExpiredLinks({ limit: 500, adminEmail: "vercel-cron" });
    res.json({ success: true, ...result });
  } catch (error) {
    console.error("Scheduled link expiry failed:", error.message);
    res.status(500).json({ success: false, message: "Scheduled link expiry failed." });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
// Wallet linking must remain accessible before the member dashboard is unlocked.
app.use("/api/wallet", walletRoutes);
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
  // Correlate the browser's failed API request with its Vercel Runtime Log.
  // Never return stack traces, SQL text, or secrets to the client.
  const errorId = require("crypto").randomUUID();
  const safePath = String(req.originalUrl || "").split("?")[0];
  console.error("PEERGOLD_API_ERROR", JSON.stringify({
    errorId,
    method: req.method,
    path: safePath,
    message: err.message,
    name: err.name,
    code: err.code,
    status: err.status,
    responseCode: err.responseCode,
    constraint: err.constraint,
    table: err.table,
    column: err.column,
    stack: err.stack
  }));
  res.setHeader("X-PEERGOLD-ERROR-ID", errorId);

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
    err.code === "ETIMEDOUT" ||
    err.code === "ECONNECTION" ||
    err.code === "ESOCKET" ||
    err.code === "EDNS"
  ) {
    return res.status(503).json({
      success: false,
      message: "Email service is temporarily unavailable. Please try again."
    });
  }

  // Database connection failure
  if (
    err.code === "ECONNREFUSED" ||
    err.code === "ENOTFOUND"
  ) {
    return res.status(503).json({
      success: false,
      message: "Database connection failed. Please try again."
    });
  }

  return res.status(err.status || 500).json({
    success: false,
    message: err.status
      ? err.message
      : "Internal server error. Please contact support.",
    ...(!err.status ? { errorId } : {})
  });
});


module.exports = app;
