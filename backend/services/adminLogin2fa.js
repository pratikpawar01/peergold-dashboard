const jwt = require("jsonwebtoken");
const { pool } = require("../db");
const { createToken } = require("../auth");
const totp = require("./totpService");

let QRCode = null;
try {
  QRCode = require("qrcode");
} catch {
  QRCode = null;
}

const MASTER_2FA_KEY = "admin_login_2fa_master";
const MASTER_2FA_PENDING_KEY = "admin_login_2fa_master_pending";
const PRIMARY_MASTER_ID = "peergold-master-admin";

function isAdmin2faRequired() {
  const raw = String(process.env.ADMIN_2FA_REQUIRED || "").trim().toLowerCase();
  return ["true", "1", "yes", "on"].includes(raw);
}

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV !== "production") return "local-development-only-peergold-jwt-secret-change-me";
  throw Object.assign(new Error("JWT_SECRET must be configured with at least 32 characters."), { status: 503 });
}

function createChallengeToken(admin, mode) {
  const ttl = mode === "admin_2fa_setup" ? "10m" : "5m";
  return jwt.sign(
    {
      sub: String(admin.id),
      email: String(admin.email).toLowerCase(),
      name: admin.name || "Administrator",
      role: admin.role,
      departments: Array.isArray(admin.departments) ? admin.departments : [],
      isPrimaryMaster: admin.id === PRIMARY_MASTER_ID,
      tokenUse: mode
    },
    getJwtSecret(),
    { expiresIn: ttl, issuer: "peergold-api", audience: "peergold-app" }
  );
}

function verifyChallengeToken(token, expectedMode) {
  let payload;
  try {
    payload = jwt.verify(String(token || ""), getJwtSecret(), {
      issuer: "peergold-api",
      audience: "peergold-app"
    });
  } catch {
    throw Object.assign(new Error("Your 2FA verification window expired. Please sign in again."), { status: 401 });
  }
  if (payload.tokenUse !== expectedMode) {
    throw Object.assign(new Error("Invalid 2FA verification token. Please sign in again."), { status: 401 });
  }
  return payload;
}

async function readAppSetting(key) {
  const r = await pool.query("SELECT value FROM app_settings WHERE key=$1", [key]);
  return r.rows[0]?.value || null;
}

async function writeAppSetting(key, value) {
  await pool.query(
    `INSERT INTO app_settings(key, value) VALUES($1, $2::jsonb)
     ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)]
  );
}

async function loadFreshAdmin(payload, allDepartments) {
  if (payload.isPrimaryMaster || payload.sub === PRIMARY_MASTER_ID) {
    return {
      id: PRIMARY_MASTER_ID,
      name: "Administrator",
      email: payload.email,
      role: "admin",
      departments: allDepartments
    };
  }
  const r = await pool.query(
    "SELECT id, name, email, role, departments, status FROM admin_accounts WHERE id=$1",
    [payload.sub]
  );
  const row = r.rows[0];
  if (!row || row.status !== "active") {
    throw Object.assign(new Error("Admin account is disabled or unavailable."), { status: 403 });
  }
  const isCoMaster = row.role === "master_admin";
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: isCoMaster ? "master_admin" : "department_admin",
    departments: isCoMaster ? allDepartments : (Array.isArray(row.departments) ? row.departments : [])
  };
}

async function beginLogin2fa(admin) {
  const isPrimary = admin.id === PRIMARY_MASTER_ID;
  let configured = false;

  if (isPrimary) {
    const cfg = await readAppSetting(MASTER_2FA_KEY);
    configured = Boolean(cfg?.encryptedSecret);
  } else {
    const r = await pool.query("SELECT totp_secret_encrypted, totp_enabled_at FROM admin_accounts WHERE id=$1", [admin.id]);
    configured = Boolean(r.rows[0]?.totp_secret_encrypted && r.rows[0]?.totp_enabled_at);
  }

  if (configured) {
    return {
      success: true,
      requires2fa: true,
      challengeToken: createChallengeToken(admin, "admin_2fa_verify"),
      account: admin.email,
      name: admin.name
    };
  }

  // First-time 2FA enrollment for this admin
  const secret = totp.generateBase32Secret(20);
  const encryptedSecret = totp.encryptSecret(secret);
  const issuer = "PeerOrbit Admin";
  const otpauthUrl = totp.buildOtpauthUrl({ secret, account: admin.email, issuer });
  let qrDataUrl = null;
  if (QRCode) {
    try {
      qrDataUrl = await QRCode.toDataURL(otpauthUrl, {
        width: 220,
        margin: 2,
        errorCorrectionLevel: "M",
        color: { dark: "#0a0e22", light: "#ffffff" }
      });
    } catch {
      qrDataUrl = null;
    }
  }

  if (isPrimary) {
    await writeAppSetting(MASTER_2FA_PENDING_KEY, {
      encryptedSecret,
      account: admin.email,
      createdAt: new Date().toISOString()
    });
  } else {
    await pool.query(
      "UPDATE admin_accounts SET totp_pending_secret_encrypted=$1, updated_at=NOW() WHERE id=$2",
      [encryptedSecret, admin.id]
    );
  }

  return {
    success: true,
    requires2faSetup: true,
    challengeToken: createChallengeToken(admin, "admin_2fa_setup"),
    qrDataUrl,
    manualKey: secret.match(/.{1,4}/g).join(" "),
    rawSecret: secret,
    otpauthUrl,
    account: admin.email,
    name: admin.name,
    issuer
  };
}

async function confirmLogin2faSetup({ challengeToken, code, allDepartments }) {
  const payload = verifyChallengeToken(challengeToken, "admin_2fa_setup");
  const isPrimary = payload.isPrimaryMaster || payload.sub === PRIMARY_MASTER_ID;

  let pendingEncrypted = null;
  if (isPrimary) {
    const pending = await readAppSetting(MASTER_2FA_PENDING_KEY);
    pendingEncrypted = pending?.encryptedSecret || null;
  } else {
    const r = await pool.query("SELECT totp_pending_secret_encrypted, status FROM admin_accounts WHERE id=$1", [payload.sub]);
    if (!r.rows[0] || r.rows[0].status !== "active") {
      throw Object.assign(new Error("Admin account is disabled or unavailable."), { status: 403 });
    }
    pendingEncrypted = r.rows[0].totp_pending_secret_encrypted || null;
  }

  if (!pendingEncrypted) {
    throw Object.assign(new Error("2FA setup session expired. Please sign in again."), { status: 400 });
  }

  const secret = totp.decryptSecret(pendingEncrypted);
  const check = totp.verifyTotp(secret, code, -1);
  if (!check.valid) {
    throw Object.assign(new Error(check.reason || "Invalid 6-digit authenticator code."), { status: 401 });
  }

  const backup = totp.generateBackupCodes(10);
  const activatedAt = new Date().toISOString();

  if (isPrimary) {
    await writeAppSetting(MASTER_2FA_KEY, {
      encryptedSecret: pendingEncrypted,
      backupHashes: backup.hashes,
      lastUsedCounter: check.counter,
      account: payload.email,
      activatedAt
    });
    await pool.query("DELETE FROM app_settings WHERE key=$1", [MASTER_2FA_PENDING_KEY]);
  } else {
    await pool.query(
      `UPDATE admin_accounts
       SET totp_secret_encrypted=$1,
           totp_pending_secret_encrypted=NULL,
           totp_enabled_at=NOW(),
           totp_last_used_counter=$2,
           totp_backup_hashes=$3::jsonb,
           updated_at=NOW()
       WHERE id=$4`,
      [pendingEncrypted, check.counter, JSON.stringify(backup.hashes), payload.sub]
    );
  }

  const admin = await loadFreshAdmin(payload, allDepartments);
  return {
    success: true,
    admin,
    token: createToken(admin),
    backupCodes: backup.plain
  };
}

async function verifyLogin2fa({ challengeToken, code, backupCode, allDepartments }) {
  const payload = verifyChallengeToken(challengeToken, "admin_2fa_verify");
  const isPrimary = payload.isPrimaryMaster || payload.sub === PRIMARY_MASTER_ID;

  let encryptedSecret = null;
  let lastUsedCounter = -1;
  let backupHashes = [];

  if (isPrimary) {
    const cfg = await readAppSetting(MASTER_2FA_KEY);
    if (!cfg?.encryptedSecret) {
      throw Object.assign(new Error("2FA is not configured. Please sign in again to set it up."), { status: 409 });
    }
    encryptedSecret = cfg.encryptedSecret;
    lastUsedCounter = Number(cfg.lastUsedCounter ?? -1);
    backupHashes = Array.isArray(cfg.backupHashes) ? [...cfg.backupHashes] : [];
  } else {
    const r = await pool.query(
      "SELECT totp_secret_encrypted, totp_enabled_at, totp_last_used_counter, totp_backup_hashes, status FROM admin_accounts WHERE id=$1",
      [payload.sub]
    );
    const row = r.rows[0];
    if (!row || row.status !== "active") {
      throw Object.assign(new Error("Admin account is disabled or unavailable."), { status: 403 });
    }
    if (!row.totp_secret_encrypted || !row.totp_enabled_at) {
      throw Object.assign(new Error("2FA was reset for this account. Please sign in again to set it up."), { status: 409 });
    }
    encryptedSecret = row.totp_secret_encrypted;
    lastUsedCounter = Number(row.totp_last_used_counter ?? -1);
    backupHashes = Array.isArray(row.totp_backup_hashes) ? [...row.totp_backup_hashes] : [];
  }

  let usedBackupCode = false;
  let nextCounter = lastUsedCounter;

  if (String(backupCode || "").trim()) {
    const hash = totp.hashBackupCode(backupCode);
    const idx = backupHashes.indexOf(hash);
    if (idx === -1) {
      throw Object.assign(new Error("Invalid or already-used backup recovery code."), { status: 401 });
    }
    backupHashes.splice(idx, 1);
    usedBackupCode = true;
  } else {
    const secret = totp.decryptSecret(encryptedSecret);
    const check = totp.verifyTotp(secret, code, lastUsedCounter);
    if (!check.valid) {
      throw Object.assign(new Error(check.reason || "Invalid 6-digit authenticator code."), { status: 401 });
    }
    nextCounter = check.counter;
  }

  if (isPrimary) {
    const cfg = await readAppSetting(MASTER_2FA_KEY);
    await writeAppSetting(MASTER_2FA_KEY, {
      ...cfg,
      backupHashes,
      lastUsedCounter: nextCounter
    });
  } else {
    await pool.query(
      `UPDATE admin_accounts
       SET totp_last_used_counter=$1,
           totp_backup_hashes=$2::jsonb,
           updated_at=NOW()
       WHERE id=$3`,
      [nextCounter, JSON.stringify(backupHashes), payload.sub]
    );
  }

  const admin = await loadFreshAdmin(payload, allDepartments);
  return {
    success: true,
    admin,
    token: createToken(admin),
    usedBackupCode,
    backupCodesRemaining: backupHashes.length
  };
}

async function resetAccount2fa(accountId) {
  const r = await pool.query(
    `UPDATE admin_accounts
     SET totp_secret_encrypted=NULL,
         totp_pending_secret_encrypted=NULL,
         totp_enabled_at=NULL,
         totp_last_used_counter=-1,
         totp_backup_hashes='[]'::jsonb,
         updated_at=NOW()
     WHERE id=$1
     RETURNING id, name, email, role, departments, status, totp_enabled_at, created_at, updated_at`,
    [accountId]
  );
  return r.rows[0] || null;
}

module.exports = {
  isAdmin2faRequired,
  beginLogin2fa,
  confirmLogin2faSetup,
  verifyLogin2fa,
  resetAccount2fa
};
