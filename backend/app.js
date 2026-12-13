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
const { pool, ensureSchema } = require("./db");
const authRoutes = require("./routes/auth");
const adminRoutes = require("./routes/admin");
const { requireAuth } = require("./auth");

const app = express();
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",").map((item) => item.trim()) : true,
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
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
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.get("/api/member/me", requireAuth, async (req, res, next) => {
  try {
    await ensureSchema();
    const result = await pool.query("SELECT id, full_name, email, referral_code, sponsor_code, status, role, created_at FROM members WHERE id = $1", [req.auth.sub]);
    if (!result.rowCount) return res.status(404).json({ success: false, message: "Member not found." });
    const row = result.rows[0];
    if (row.status !== "active") return res.status(403).json({ success: false, message: "This account is blocked." });
    res.json({ success: true, user: { id: row.id, fullName: row.full_name, email: row.email, referralCode: row.referral_code, sponsorCode: row.sponsor_code, status: row.status, role: row.role, createdAt: row.created_at } });
  } catch (error) { next(error); }
});

app.use((req, res) => res.status(404).json({ success: false, message: "API route not found." }));
app.use((err, _req, res, _next) => {
  console.error("PEERGOLD API Error:", err);
  if (err.code === "ECONNREFUSED" || err.code === "ETIMEDOUT" || err.code === "ENOTFOUND") {
    return res.status(503).json({ success: false, message: "Database is temporarily unavailable." });
  }
  res.status(err.status || 500).json({ success: false, message: err.status ? err.message : "Internal server error." });
});

module.exports = app;
