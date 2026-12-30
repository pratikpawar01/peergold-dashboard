const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { pool } = require("../db");
const totp = require("./totpService");

const TOTP_SETTINGS_KEY = "data_reset_2fa";
const PENDING_TOTP_KEY = "data_reset_2fa_pending";
const META_SETTINGS_KEY = "data_reset_meta";
const USED_UNLOCKS_KEY = "data_reset_used_unlocks";

const TRANSACTION_TABLES = [
  "link_swap_logs",
  "gh_assignment_exclusions",
  "help_links",
  "ph_streak_gh_releases",
  "ph_streak_cycle_group_requests",
  "ph_streak_cycle_requests",
  "ph_streak_cycle_groups",
  "ph_streak_restoration_payments",
  "ph_streak_restoration_intents",
  "ph_streak_upgrade_intents",
  "ph_streak_event_history",
  "ph_streak_daily_cycles",
  "ph_streak_commitment_groups",
  "ph_streak_member_state",
  "member_ph_streak_history",
  "member_ph_streaks",
  "member_direct_qualifications",
  "member_income_ledger",
  "gh_requests",
  "ph_payment_tx_claims",
  "ph_requests",
  "ph_payment_batch_intents",
  "link_assignment_wallet_snapshots",
  "transactions"
];

const PIN_TABLES = [
  "pin_wallet_ledger",
  "pin_transfer_logs",
  "pin_transfer_batches",
  "pin_purchases",
  "pin_purchase_orders"
];

const USER_CHILD_TABLES = [
  "wallet_migration_audit",
  "wallet_change_events",
  "support_attachments",
  "support_upload_intents",
  "support_messages",
  "support_wallet_change_challenges",
  "support_tickets",
  "wallet_link_challenges",
  "telegram_notification_logs",
  "telegram_notification_queue",
  "telegram_notification_preferences",
  "telegram_account_links",
  "telegram_link_tokens",
  "telegram_broadcasts",
  "otp_challenges",
  "auth_captcha_challenges"
];

const SYSTEM_RESET_TABLES = [
  "system_pins",
  "system_wallet_profiles",
  "telegram_webhook_updates",
  "telegram_chats"
];

const VALID_SCOPES = new Set(["TRANSACTIONS", "PINS", "USERS_KEEP_ROOT"]);

function isResetEnabled() {
  const raw = String(process.env.ALLOW_ADMIN_DATA_RESET || "").trim().toLowerCase();
  // Explicitly disabled when set to "false" / "0" / "no" / "off" (recommended for live mainnet).
  if (["false", "0", "no", "off"].includes(raw)) return false;
  return true;
}

function assertResetEnabled() {
  if (!isResetEnabled()) {
    throw Object.assign(
      new Error("Data Reset is disabled by server policy (ALLOW_ADMIN_DATA_RESET=false)."),
      { status: 403, code: "DATA_RESET_DISABLED" }
    );
  }
}

function safeEqualPassword(left, right) {
  const a = crypto.createHash("sha256").update(String(left || "")).digest();
  const b = crypto.createHash("sha256").update(String(right || "")).digest();
  return String(left || "").length > 0 && String(right || "").length > 0 && crypto.timingSafeEqual(a, b);
}

async function verifyMasterAdminPassword(auth, password) {
  const isPrimaryMaster = !auth?.sub || auth.sub === "peergold-master-admin" || auth.role === "admin";
  if (isPrimaryMaster) {
    const adminPassword = String(process.env.ADMIN_PASSWORD || "");
    if (!adminPassword || adminPassword.length < 12) {
      throw Object.assign(new Error("Master ADMIN_PASSWORD is not configured on the server."), { status: 503 });
    }
    if (!safeEqualPassword(password, adminPassword)) {
      throw Object.assign(new Error("Incorrect Master Admin password."), { status: 401, code: "INVALID_PASSWORD" });
    }
    return true;
  }
  const r = await pool.query("SELECT password_hash, role, status FROM admin_accounts WHERE id=$1", [auth.sub]);
  const row = r.rows[0];
  if (!row || row.status !== "active" || row.role !== "master_admin") {
    throw Object.assign(new Error("Master Admin access required."), { status: 403 });
  }
  if (!(await bcrypt.compare(String(password || ""), row.password_hash))) {
    throw Object.assign(new Error("Incorrect Master Admin password."), { status: 401, code: "INVALID_PASSWORD" });
  }
  return true;
}

async function readSetting(client, key) {
  const r = await client.query("SELECT value FROM app_settings WHERE key=$1", [key]);
  return r.rows[0]?.value || null;
}

async function writeSetting(client, key, value) {
  await client.query(
    `INSERT INTO app_settings(key, value) VALUES($1, $2::jsonb)
     ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
    [key, JSON.stringify(value)]
  );
}

async function tableExists(client, tableName) {
  const r = await client.query("SELECT to_regclass($1) IS NOT NULL AS exists", [`public.${tableName}`]);
  return Boolean(r.rows[0]?.exists);
}

async function safeCount(client, tableName, whereSql = "") {
  if (!(await tableExists(client, tableName))) return 0;
  const sql = `SELECT COUNT(*)::int AS c FROM ${tableName} ${whereSql}`;
  const r = await client.query(sql);
  return Number(r.rows[0]?.c || 0);
}

async function deleteTableIfExists(client, tableName) {
  if (!(await tableExists(client, tableName))) return 0;
  const r = await client.query(`DELETE FROM ${tableName}`);
  return Number(r.rowCount || 0);
}

async function getStatus() {
  const enabled = isResetEnabled();
  const [totpCfg, meta, membersTotal, nonRootMembers, phCount, ghCount, linksCount, pinPurchasesCount, incomeCount, supportCount, systemWalletsCount, systemPinsCount, telegramChatsCount] =
    await Promise.all([
      readSetting(pool, TOTP_SETTINGS_KEY),
      readSetting(pool, META_SETTINGS_KEY),
      safeCount(pool, "members"),
      safeCount(pool, "members", "WHERE NOT EXISTS (SELECT 1 FROM system_root_identity r WHERE r.member_id = members.id)"),
      safeCount(pool, "ph_requests"),
      safeCount(pool, "gh_requests"),
      safeCount(pool, "help_links"),
      safeCount(pool, "pin_purchases"),
      safeCount(pool, "member_income_ledger"),
      safeCount(pool, "support_tickets"),
      safeCount(pool, "system_wallet_profiles"),
      safeCount(pool, "system_pins"),
      safeCount(pool, "telegram_chats")
    ]);

  return {
    enabled,
    totpConfigured: Boolean(totpCfg?.encryptedSecret),
    totpActivatedAt: totpCfg?.activatedAt || null,
    backupCodesRemaining: Array.isArray(totpCfg?.backupHashes) ? totpCfg.backupHashes.length : 0,
    lastResetAt: meta?.lastResetAt || null,
    lastResetBy: meta?.lastResetBy || null,
    lastResetScope: meta?.lastResetScope || null,
    lastResetTotalDeleted: Number(meta?.totalDeleted || 0),
    counts: {
      membersTotal,
      nonRootMembers,
      phRequests: phCount,
      ghRequests: ghCount,
      helpLinks: linksCount,
      pinPurchases: pinPurchasesCount,
      incomeRecords: incomeCount,
      supportTickets: supportCount,
      systemWallets: systemWalletsCount,
      systemPins: systemPinsCount,
      telegramChats: telegramChatsCount
    }
  };
}

async function startTotpSetup({ auth, password }) {
  assertResetEnabled();
  await verifyMasterAdminPassword(auth, password);

  const secret = totp.generateBase32Secret(20);
  const encryptedSecret = totp.encryptSecret(secret);
  const account = String(auth.email || "admin@peerorbit").trim();
  const otpauthUrl = totp.buildOtpauthUrl({ secret, account, issuer: "PeerOrbit Admin" });

  await writeSetting(pool, PENDING_TOTP_KEY, {
    encryptedSecret,
    createdBy: account,
    createdAt: new Date().toISOString()
  });

  return {
    manualKey: secret.match(/.{1,4}/g).join(" "),
    rawSecret: secret,
    otpauthUrl,
    issuer: "PeerOrbit Admin",
    account
  };
}

async function confirmTotpSetup({ auth, code }) {
  assertResetEnabled();
  const pending = await readSetting(pool, PENDING_TOTP_KEY);
  if (!pending?.encryptedSecret) {
    throw Object.assign(new Error("Start Google Authenticator setup first."), { status: 400 });
  }
  const secret = totp.decryptSecret(pending.encryptedSecret);
  const check = totp.verifyTotp(secret, code, -1);
  if (!check.valid) {
    throw Object.assign(new Error(check.reason || "Invalid 6-digit code."), { status: 401, code: "INVALID_TOTP" });
  }

  const backup = totp.generateBackupCodes(10);
  const activatedAt = new Date().toISOString();
  await writeSetting(pool, TOTP_SETTINGS_KEY, {
    encryptedSecret: pending.encryptedSecret,
    backupHashes: backup.hashes,
    lastUsedCounter: check.counter,
    activatedBy: String(auth.email || "admin"),
    activatedAt
  });
  await pool.query("DELETE FROM app_settings WHERE key=$1", [PENDING_TOTP_KEY]);

  return {
    totpConfigured: true,
    activatedAt,
    backupCodes: backup.plain
  };
}

async function unlockDataReset({ auth, password }) {
  assertResetEnabled();
  const cfg = await readSetting(pool, TOTP_SETTINGS_KEY);
  if (!cfg?.encryptedSecret) {
    throw Object.assign(
      new Error("Set up Google Authenticator 2FA first before unlocking Data Reset."),
      { status: 409, code: "TOTP_NOT_CONFIGURED" }
    );
  }
  await verifyMasterAdminPassword(auth, password);
  const unlock = totp.createUnlockToken({
    adminId: auth.sub || auth.id || "peergold-master-admin",
    adminEmail: auth.email,
    ttlSeconds: 300
  });
  return {
    unlocked: true,
    unlockToken: unlock.token,
    expiresAt: unlock.expiresAt,
    ttlSeconds: 300
  };
}

async function verifySecondFactor(client, cfg, { totpCode, backupCode }) {
  const mode = backupCode ? "backup" : "totp";
  if (mode === "backup") {
    const hash = totp.hashBackupCode(backupCode);
    const list = Array.isArray(cfg.backupHashes) ? cfg.backupHashes : [];
    const idx = list.indexOf(hash);
    if (idx === -1) {
      throw Object.assign(new Error("Invalid or already-used backup recovery code."), { status: 401, code: "INVALID_BACKUP_CODE" });
    }
    const remaining = list.filter((_, i) => i !== idx);
    await writeSetting(client, TOTP_SETTINGS_KEY, { ...cfg, backupHashes: remaining });
    return { method: "BACKUP_CODE", backupCodesRemaining: remaining.length };
  }

  const secret = totp.decryptSecret(cfg.encryptedSecret);
  const check = totp.verifyTotp(secret, totpCode, cfg.lastUsedCounter ?? -1);
  if (!check.valid) {
    throw Object.assign(new Error(check.reason || "Invalid 6-digit Google Authenticator code."), { status: 401, code: "INVALID_TOTP" });
  }
  await writeSetting(client, TOTP_SETTINGS_KEY, { ...cfg, lastUsedCounter: check.counter });
  return { method: "GOOGLE_AUTH_TOTP", backupCodesRemaining: Array.isArray(cfg.backupHashes) ? cfg.backupHashes.length : 0 };
}

async function executeDataReset({ auth, unlockToken, scope, confirmation, totpCode, backupCode, includeSystemRecords = false, includeRootIdentity = false }) {
  assertResetEnabled();
  const normalizedScope = String(scope || "").trim().toUpperCase();
  if (!VALID_SCOPES.has(normalizedScope)) {
    throw Object.assign(new Error("Choose a valid reset scope."), { status: 400 });
  }
  if (String(confirmation || "").trim().toUpperCase() !== "RESET DATA") {
    throw Object.assign(new Error('Type "RESET DATA" exactly to confirm.'), { status: 400, code: "CONFIRMATION_MISMATCH" });
  }

  let unlockPayload;
  try {
    unlockPayload = totp.verifyUnlockToken(unlockToken, {
      adminId: auth.sub || auth.id || "peergold-master-admin",
      adminEmail: auth.email
    });
  } catch (err) {
    throw Object.assign(new Error(err.message || "Unlock ticket expired. Re-enter your password to unfreeze."), { status: err.status || 401, code: "UNLOCK_REQUIRED" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Prevent unlock-ticket replay within its 5-minute lifetime.
    const usedRow = await client.query("SELECT value FROM app_settings WHERE key=$1 FOR UPDATE", [USED_UNLOCKS_KEY]);
    const now = Date.now();
    const usedList = Array.isArray(usedRow.rows[0]?.value?.items)
      ? usedRow.rows[0].value.items.filter(x => x && Number(x.exp) > now)
      : [];
    if (usedList.some(x => x.jti === unlockPayload.jti)) {
      throw Object.assign(new Error("This unlock ticket was already used. Re-enter your password to unfreeze again."), { status: 409, code: "UNLOCK_REPLAYED" });
    }

    const cfgRow = await client.query("SELECT value FROM app_settings WHERE key=$1 FOR UPDATE", [TOTP_SETTINGS_KEY]);
    const cfg = cfgRow.rows[0]?.value || null;
    if (!cfg?.encryptedSecret) {
      throw Object.assign(new Error("Google Authenticator 2FA is not configured."), { status: 409, code: "TOTP_NOT_CONFIGURED" });
    }

    const secondFactor = await verifySecondFactor(client, cfg, { totpCode, backupCode });

    const deleted = {};
    let totalDeleted = 0;
    const clearList = async (tables) => {
      for (const table of tables) {
        const count = await deleteTableIfExists(client, table);
        if (count > 0) deleted[table] = count;
        totalDeleted += count;
      }
    };

    if (normalizedScope === "TRANSACTIONS") {
      await clearList(TRANSACTION_TABLES);
    } else if (normalizedScope === "PINS") {
      await clearList(PIN_TABLES);
      if (await tableExists(client, "system_pins")) {
        const r = await client.query(
          "UPDATE system_pins SET status='AVAILABLE', assigned_member_id=NULL, assigned_at=NULL WHERE status <> 'AVAILABLE'"
        );
        if (r.rowCount) deleted.system_pins_released = r.rowCount;
      }
    } else if (normalizedScope === "USERS_KEEP_ROOT") {
      await clearList(TRANSACTION_TABLES);
      await clearList(PIN_TABLES);
      await clearList(USER_CHILD_TABLES);
      if (includeSystemRecords) {
        await clearList(SYSTEM_RESET_TABLES);
      } else if (await tableExists(client, "system_pins")) {
        const r = await client.query(
          "UPDATE system_pins SET status='AVAILABLE', assigned_member_id=NULL, assigned_at=NULL WHERE status <> 'AVAILABLE'"
        );
        if (r.rowCount) deleted.system_pins_released = r.rowCount;
      }
      if (includeRootIdentity && (await tableExists(client, "system_root_identity"))) {
        const rDel = await client.query("DELETE FROM system_root_identity");
        if (rDel.rowCount) deleted.system_root_identity = rDel.rowCount;
        totalDeleted += Number(rDel.rowCount || 0);
      }
      if (await tableExists(client, "members")) {
        const mDel = includeRootIdentity
          ? await client.query("DELETE FROM members")
          : await client.query(
              `DELETE FROM members m
               WHERE NOT EXISTS (SELECT 1 FROM system_root_identity r WHERE r.member_id = m.id)`
            );
        if (mDel.rowCount) deleted.members = mDel.rowCount;
        totalDeleted += Number(mDel.rowCount || 0);
      }
    }

    // Mark unlock token jti consumed immediately so button stays re-frozen server-side.
    usedList.push({ jti: unlockPayload.jti, exp: now + 10 * 60 * 1000 });
    await writeSetting(client, USED_UNLOCKS_KEY, { items: usedList.slice(-100) });

    const resetAt = new Date().toISOString();
    await writeSetting(client, META_SETTINGS_KEY, {
      lastResetAt: resetAt,
      lastResetBy: String(auth.email || "admin"),
      lastResetScope: normalizedScope,
      totalDeleted,
      deleted
    });

    await client.query(
      `INSERT INTO admin_audit_log(actor_email, action, target_email, details)
       VALUES($1, 'data_reset_executed', $2, $3::jsonb)`,
      [
        String(auth.email || "admin"),
        normalizedScope,
        JSON.stringify({ scope: normalizedScope, includeSystemRecords: Boolean(includeSystemRecords && normalizedScope === "USERS_KEEP_ROOT"), totalDeleted, deleted, method: secondFactor.method })
      ]
    );

    await client.query("COMMIT");
    return {
      success: true,
      scope: normalizedScope,
      totalDeleted,
      deleted,
      resetAt,
      authMethod: secondFactor.method,
      backupCodesRemaining: secondFactor.backupCodesRemaining
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  isResetEnabled,
  getStatus,
  startTotpSetup,
  confirmTotpSetup,
  unlockDataReset,
  executeDataReset
};
