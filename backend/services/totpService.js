const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

function getEncryptionKey() {
  const raw =
    process.env.DATA_RESET_SECRET_KEY ||
    process.env.JWT_SECRET ||
    (process.env.NODE_ENV !== "production" ? "local-development-only-peergold-jwt-secret-change-me" : "");
  if (!raw || raw.length < 16) {
    const err = new Error("DATA_RESET_SECRET_KEY or JWT_SECRET must be configured on the server.");
    err.status = 503;
    throw err;
  }
  return crypto.createHash("sha256").update(`peerorbit:data-reset:v1:${raw}`).digest();
}

function getUnlockJwtSecret() {
  const raw = process.env.JWT_SECRET ||
    (process.env.NODE_ENV !== "production" ? "local-development-only-peergold-jwt-secret-change-me" : "");
  if (!raw || raw.length < 32) {
    const err = new Error("JWT_SECRET must be configured with at least 32 characters.");
    err.status = 503;
    throw err;
  }
  return raw;
}

function encryptSecret(plainText) {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${encrypted.toString("base64")}`;
}

function decryptSecret(payload) {
  const parts = String(payload || "").split(".");
  if (parts.length !== 3) throw new Error("Stored 2FA secret is malformed.");
  const [ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str) {
  const clean = String(str || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateBase32Secret(byteLength = 20) {
  return base32Encode(crypto.randomBytes(byteLength));
}

function buildOtpauthUrl({ secret, account, issuer = "PeerOrbit Admin" }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS)
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

function computeTotp(secretBase32, counter) {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  let c = Math.floor(counter);
  for (let i = 7; i >= 0; i--) {
    buf[i] = c & 0xff;
    c = Math.floor(c / 256);
  }
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, "0");
}

function timingSafeMatch(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function verifyTotp(secretBase32, token, lastUsedCounter = -1, nowMs = Date.now()) {
  const clean = String(token || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return { valid: false, reason: "Enter a valid 6-digit authenticator code." };
  const currentCounter = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  for (const offset of [0, -1, 1]) {
    const candidateCounter = currentCounter + offset;
    const expected = computeTotp(secretBase32, candidateCounter);
    if (timingSafeMatch(clean, expected)) {
      if (candidateCounter <= Number(lastUsedCounter)) {
        return { valid: false, reason: "This 6-digit code was already used. Wait for the next code in Google Authenticator." };
      }
      return { valid: true, counter: candidateCounter };
    }
  }
  return { valid: false, reason: "Incorrect Google Authenticator code. Check your phone time and try again." };
}

function hashBackupCode(code) {
  const normalized = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return crypto.createHash("sha256").update(`peerorbit:backup:v1:${normalized}`).digest("hex");
}

function generateBackupCodes(count = 10) {
  const plain = [];
  const hashes = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(4).toString("hex").toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plain.push(formatted);
    hashes.push(hashBackupCode(formatted));
  }
  return { plain, hashes };
}

function createUnlockToken({ adminId, adminEmail, ttlSeconds = 300 }) {
  const jti = crypto.randomBytes(12).toString("hex");
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const token = jwt.sign(
    { sub: String(adminId), email: String(adminEmail).toLowerCase(), tokenUse: "data_reset_unlock", jti },
    getUnlockJwtSecret(),
    { expiresIn: ttlSeconds, issuer: "peergold-api", audience: "peergold-app" }
  );
  return { token, jti, expiresAt };
}

function verifyUnlockToken(token, { adminId, adminEmail }) {
  const payload = jwt.verify(String(token || ""), getUnlockJwtSecret(), {
    issuer: "peergold-api",
    audience: "peergold-app"
  });
  if (payload.tokenUse !== "data_reset_unlock") {
    throw Object.assign(new Error("Invalid unlock ticket. Re-enter your Master Admin password."), { status: 403 });
  }
  if (String(payload.sub) !== String(adminId) || String(payload.email).toLowerCase() !== String(adminEmail).toLowerCase()) {
    throw Object.assign(new Error("Unlock ticket does not match this Master Admin session."), { status: 403 });
  }
  return payload;
}

module.exports = {
  encryptSecret,
  decryptSecret,
  generateBase32Secret,
  buildOtpauthUrl,
  computeTotp,
  verifyTotp,
  hashBackupCode,
  generateBackupCodes,
  createUnlockToken,
  verifyUnlockToken
};
