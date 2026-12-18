const jwt = require("jsonwebtoken");

function getSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV !== "production") return "local-development-only-peergold-jwt-secret-change-me";
  const error = new Error("JWT_SECRET must be configured with at least 32 characters.");
  error.status = 503;
  throw error;
}

function createToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, email: user.email },
    getSecret(),
    { expiresIn: "12h", issuer: "peergold-api", audience: "peergold-app" }
  );
}

function createWalletSessionToken(user, walletAddress) {
  return jwt.sign(
    { sub: user.id, role: user.role, email: user.email, walletAddress: String(walletAddress).toLowerCase(), tokenUse: "wallet_session" },
    getSecret(),
    { expiresIn: "12h", issuer: "peergold-api", audience: "peergold-app" }
  );
}

function verifyWalletSessionToken(token) {
  const payload = jwt.verify(token, getSecret(), { issuer: "peergold-api", audience: "peergold-app" });
  if (payload.tokenUse !== "wallet_session") throw new Error("Invalid wallet session.");
  return payload;
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ success: false, message: "Authentication required." });
  try {
    req.auth = jwt.verify(token, getSecret(), { issuer: "peergold-api", audience: "peergold-app" });
    next();
  } catch (error) {
    return res.status(error.status || 401).json({ success: false, message: error.status ? error.message : "Session expired. Please sign in again." });
  }
}

function requireAdmin(req, res, next) {
  if (!["admin", "master_admin", "department_admin"].includes(req.auth?.role)) return res.status(403).json({ success: false, message: "Administrator access required." });
  next();
}

module.exports = { createToken, createWalletSessionToken, verifyWalletSessionToken, requireAuth, requireAdmin };
