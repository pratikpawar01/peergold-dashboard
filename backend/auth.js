const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { pool } = require("./db");

function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV !== "production") return "local-development-only-peergold-jwt-secret-change-me";
  const error = new Error("JWT_SECRET must be configured with at least 32 characters.");
  error.status = 503;
  throw error;
}

let _sessionColReady = null;
function ensureActiveSessionColumn() {
  if (!_sessionColReady) {
    _sessionColReady = pool
      .query("ALTER TABLE members ADD COLUMN IF NOT EXISTS active_session_id VARCHAR(64)")
      .catch((err) => {
        _sessionColReady = null;
        throw err;
      });
  }
  return _sessionColReady;
}

function generateSessionId() {
  return crypto.randomBytes(24).toString("hex");
}

function isAdminRole(role) {
  return ["admin", "master_admin", "department_admin"].includes(role);
}

function createToken(user, sessionId = null) {
  const admin = isAdminRole(user?.role);
  const payload = { sub: user.id, role: user.role, email: user.email };
  if (!admin && sessionId) payload.sid = String(sessionId);
  return jwt.sign(
    payload,
    getSecret(),
    { expiresIn: admin ? "12h" : "7d", issuer: "peergold-api", audience: "peergold-app" }
  );
}

function createWalletSessionToken(user, walletAddress, sessionId = null) {
  const payload = {
    sub: user.id,
    role: user.role,
    email: user.email,
    walletAddress: String(walletAddress).toLowerCase(),
    tokenUse: "wallet_session"
  };
  if (sessionId) payload.sid = String(sessionId);
  return jwt.sign(
    payload,
    getSecret(),
    { expiresIn: "7d", issuer: "peergold-api", audience: "peergold-app" }
  );
}

function verifyWalletSessionToken(token) {
  const payload = jwt.verify(token, getSecret(), { issuer: "peergold-api", audience: "peergold-app" });
  if (payload.tokenUse !== "wallet_session") throw new Error("Invalid wallet session.");
  return payload;
}

async function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) {
    return res.status(401).json({ success: false, code: "AUTH_REQUIRED", message: "Authentication required." });
  }
  let payload;
  try {
    payload = jwt.verify(token, getSecret(), { issuer: "peergold-api", audience: "peergold-app" });
  } catch (error) {
    return res.status(error.status || 401).json({
      success: false,
      code: error.status ? "AUTH_CONFIG_ERROR" : "SESSION_EXPIRED",
      message: error.status ? error.message : "Your session has expired. Please sign in again."
    });
  }

  // Keep admin authentication unchanged (12h stateless token).
  if (isAdminRole(payload.role)) {
    req.auth = payload;
    return next();
  }

  // Enforce single active 7-day session per member across login and wallet calls.
  try {
    await ensureActiveSessionColumn();
    const result = await pool.query(
      "SELECT active_session_id, status FROM members WHERE id = $1 LIMIT 1",
      [payload.sub]
    );
    const member = result.rows[0];
    if (!member || member.status !== "active") {
      return res.status(401).json({
        success: false,
        code: "ACCOUNT_UNAVAILABLE",
        message: "This account is no longer active. Please contact support."
      });
    }
    if (!payload.sid || !member.active_session_id) {
      return res.status(401).json({
        success: false,
        code: "SESSION_EXPIRED",
        message: "Your session has expired. Please sign in again."
      });
    }
    if (String(payload.sid) !== String(member.active_session_id)) {
      return res.status(401).json({
        success: false,
        code: "SESSION_REPLACED",
        message: "Your account was signed in on another device. You have been logged out."
      });
    }
    req.auth = payload;
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireAdmin(req, res, next) {
  if (!["admin", "master_admin", "department_admin"].includes(req.auth?.role)) return res.status(403).json({ success: false, message: "Administrator access required." });
  next();
}

module.exports = {
  ensureActiveSessionColumn,
  generateSessionId,
  createToken,
  createWalletSessionToken,
  verifyWalletSessionToken,
  requireAuth,
  requireAdmin
};
