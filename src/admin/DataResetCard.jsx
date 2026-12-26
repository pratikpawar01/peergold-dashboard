import React, { useCallback, useEffect, useState } from "react";
import { ShieldAlert, Lock, Unlock, KeyRound, Copy, CheckCircle2, RefreshCw } from "lucide-react";
import { API } from "../lib/api";

const adminHeaders = () => {
  try {
    const saved = JSON.parse(sessionStorage.getItem("pg-admin-session") || "null");
    return saved?.token ? { Authorization: `Bearer ${saved.token}` } : {};
  } catch {
    return {};
  }
};

const SCOPES = [
  {
    id: "TRANSACTIONS",
    title: "Test Transactions Only",
    desc: "Clears PH, GH, help links, streak cycles, restoration/upgrade intents, income ledger & wallet snapshots. Keeps all members, PINs & settings."
  },
  {
    id: "PINS",
    title: "PIN Orders & Transfers",
    desc: "Clears PIN purchase orders, transfers, wallet ledger & releases assigned system PINs back to AVAILABLE. Keeps members & settings."
  },
  {
    id: "USERS_KEEP_ROOT",
    title: "Non-Root Test Users + All Test Data",
    desc: "Clears transactions, PIN orders, support/Telegram user links & all test members. Always keeps the root ADMIN ID, admin accounts, settings & system wallets."
  }
];

export default function DataResetCard() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // 2FA First-Time Setup state
  const [setupPassword, setSetupPassword] = useState("");
  const [setupData, setSetupData] = useState(null);
  const [setupCode, setSetupCode] = useState("");
  const [newBackupCodes, setNewBackupCodes] = useState([]);

  // Frozen -> Password Unlock -> 2FA Execute state
  const [unlockPassword, setUnlockPassword] = useState("");
  const [unlockToken, setUnlockToken] = useState("");
  const [unlockExpiresAt, setUnlockExpiresAt] = useState(0);
  const [nowMs, setNowMs] = useState(Date.now());
  const [scope, setScope] = useState("TRANSACTIONS");
  const [includeSystemRecords, setIncludeSystemRecords] = useState(true);
  const [includeRootIdentity, setIncludeRootIdentity] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [useBackup, setUseBackup] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [backupCode, setBackupCode] = useState("");
  const [lastResult, setLastResult] = useState(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await fetch(`${API}/admin/data-reset/status`, { headers: adminHeaders() });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.message || "Unable to load Data Reset status.");
      setStatus(d);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (!unlockToken || !unlockExpiresAt) return undefined;
    const id = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (now >= unlockExpiresAt) {
        setUnlockToken("");
        setUnlockExpiresAt(0);
        setTotpCode("");
        setBackupCode("");
        setConfirmation("");
        setNotice("Unlock window expired — Data Reset button automatically re-froze.");
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [unlockToken, unlockExpiresAt]);

  const refreeze = () => {
    setUnlockToken("");
    setUnlockExpiresAt(0);
    setUnlockPassword("");
    setTotpCode("");
    setBackupCode("");
    setConfirmation("");
  };

  async function start2faSetup(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(`${API}/admin/data-reset/2fa/setup`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify({ password: setupPassword })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.message || "Could not start Google Authenticator setup.");
      setSetupData(d);
      setSetupPassword("");
      setSetupCode("");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirm2faSetup(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(`${API}/admin/data-reset/2fa/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify({ code: setupCode })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.message || "Invalid 6-digit code.");
      setNewBackupCodes(d.backupCodes || []);
      setSetupData(null);
      setSetupCode("");
      setNotice("Google Authenticator 2FA is now active! Save your 10 one-time backup codes below before closing.");
      await loadStatus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlock(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    setLastResult(null);
    try {
      const r = await fetch(`${API}/admin/data-reset/unlock`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify({ password: unlockPassword })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.message || "Password unlock failed.");
      setUnlockToken(d.unlockToken);
      setUnlockExpiresAt(new Date(d.expiresAt).getTime());
      setNowMs(Date.now());
      setUnlockPassword("");
      setNotice("Button unfrozen for 5 minutes. Choose scope, type RESET DATA, and enter your 6-digit 2FA code.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleExecuteReset(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(`${API}/admin/data-reset/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify({
          unlockToken,
          scope,
          confirmation,
          totpCode: useBackup ? "" : totpCode,
          backupCode: useBackup ? backupCode : "",
          includeSystemRecords: scope === "USERS_KEEP_ROOT" ? includeSystemRecords : false,
          includeRootIdentity: scope === "USERS_KEEP_ROOT" ? includeRootIdentity : false
        })
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.message || "Data reset failed.");
      setLastResult(d);
      refreeze();
      setNotice(`Reset complete (${d.scope}): ${d.totalDeleted} record(s) cleared. Button automatically re-froze.`);
      await loadStatus();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const secondsLeft = unlockToken && unlockExpiresAt ? Math.max(0, Math.floor((unlockExpiresAt - nowMs) / 1000)) : 0;
  const countdown = `${String(Math.floor(secondsLeft / 60)).padStart(2, "0")}:${String(secondsLeft % 60).padStart(2, "0")}`;
  const isUnlocked = Boolean(unlockToken && secondsLeft > 0);
  const canSubmitReset =
    isUnlocked &&
    !busy &&
    confirmation.trim().toUpperCase() === "RESET DATA" &&
    (useBackup ? backupCode.trim().length >= 8 : /^\d{6}$/.test(totpCode.trim()));

  return (
    <section
      className="pg-admin-panel pg-admin-full-panel pg-bl-section"
      style={{
        marginTop: 22,
        borderColor: isUnlocked ? "rgba(255, 107, 122, 0.65)" : "rgba(255, 186, 43, 0.35)"
      }}
    >
      <div className="pg-admin-panel-head">
        <div>
          <p className="pg-admin-kicker" style={{ color: "#ff8e96" }}>
            MASTER ADMIN ONLY / PROTECTED MAINTENANCE
          </p>
          <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <ShieldAlert size={20} color={isUnlocked ? "#ff8e96" : "#ffba2b"} />
            Database Data Reset (2FA Protected)
          </h2>
          <p>
            Frozen by default. Unlock with Master Admin password first, then confirm with Google Authenticator (6-digit 2FA) and <code>RESET DATA</code>.
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span className={`pg-admin-pill ${!status?.enabled ? "red" : isUnlocked ? "red" : "amber"}`}>
            {!status?.enabled ? "DISABLED BY SERVER" : isUnlocked ? `UNFROZEN · ${countdown}` : "FROZEN / LOCKED"}
          </span>
          <button type="button" className="pg-admin-outline" onClick={loadStatus} disabled={busy || loading}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="pg-admin-alert" role="alert">{error}</div>}
      {notice && <div className="pg-admin-success" role="status">{notice}</div>}

      {loading && !status && <p className="pg-admin-muted">Loading security status…</p>}

      {status && !status.enabled && (
        <div className="pg-admin-note">
          <Lock size={16} /> Data Reset is disabled by server environment variable (<code>ALLOW_ADMIN_DATA_RESET=false</code>). Recommended for live mainnet.
        </div>
      )}

      {status?.counts && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10, margin: "14px 0" }}>
          {[
            ["Non-Root Users", status.counts.nonRootMembers],
            ["PH Requests", status.counts.phRequests],
            ["GH Requests", status.counts.ghRequests],
            ["Active Links", status.counts.helpLinks],
            ["PIN Purchases", status.counts.pinPurchases],
            ["Income Ledger", status.counts.incomeRecords],
            ["System IDs", status.counts.systemWallets],
            ["System PINs", status.counts.systemPins],
            ["Telegram Chats", status.counts.telegramChats]
          ].map(([label, val]) => (
            <div key={label} style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(10, 14, 34, 0.65)", border: "1px solid rgba(148, 163, 210, 0.16)" }}>
              <small style={{ color: "#9ba6c0", fontSize: 10, display: "block" }}>{label}</small>
              <b style={{ color: "#f5f7ff", fontSize: 17 }}>{val ?? 0}</b>
            </div>
          ))}
        </div>
      )}

      {newBackupCodes.length > 0 && (
        <div style={{ padding: 14, margin: "14px 0", borderRadius: 12, background: "rgba(255, 186, 43, 0.1)", border: "1px solid rgba(255, 186, 43, 0.45)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
            <b style={{ color: "#ffe08a" }}>Save Your 10 One-Time Backup Codes (Shown Once Only)</b>
            <button
              type="button"
              className="pg-admin-outline"
              onClick={() => navigator.clipboard?.writeText(newBackupCodes.join("\n"))}
            >
              <Copy size={14} /> Copy All
            </button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 6 }}>
            {newBackupCodes.map(code => (
              <code key={code} style={{ padding: "6px 8px", textAlign: "center", borderRadius: 6, background: "#080c1f", color: "#fff", fontWeight: 700 }}>
                {code}
              </code>
            ))}
          </div>
        </div>
      )}

      {/* FIRST-TIME GOOGLE AUTHENTICATOR SETUP */}
      {status?.enabled && !status.totpConfigured && (
        <div className="pg-bl-sub" style={{ padding: 16, borderRadius: 12, border: "1px solid rgba(139, 92, 246, 0.35)", background: "rgba(13, 18, 43, 0.65)", marginTop: 12 }}>
          <h3 style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 0 }}>
            <KeyRound size={17} /> Step 0: Connect Google Authenticator (One-Time Setup)
          </h3>
          {!setupData ? (
            <form onSubmit={start2faSetup} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
              <label style={{ flex: "1 1 260px", display: "grid", gap: 5 }}>
                <span style={{ fontSize: 12 }}>Confirm Master Admin Password</span>
                <input
                  type="password"
                  required
                  value={setupPassword}
                  onChange={e => setSetupPassword(e.target.value)}
                  placeholder="Enter Master Admin password"
                />
              </label>
              <button type="submit" className="pg-admin-primary" disabled={busy || !setupPassword}>
                {busy ? "Generating…" : "Generate Authenticator Key"}
              </button>
            </form>
          ) : (
            <form onSubmit={confirm2faSetup} style={{ display: "grid", gap: 12 }}>
              <div style={{ padding: 12, borderRadius: 10, background: "#080c1f", border: "1px solid rgba(255, 186, 43, 0.35)" }}>
                <small style={{ color: "#aebbd8", display: "block", marginBottom: 4 }}>
                  Open <b>Google Authenticator</b> → <b>+</b> → <b>Enter a setup key</b> (Time-based):
                </small>
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                  <code style={{ fontSize: 15, letterSpacing: 1.5, color: "#ffe08a", fontWeight: 800 }}>
                    {setupData.manualKey}
                  </code>
                  <button
                    type="button"
                    className="pg-admin-outline"
                    onClick={() => navigator.clipboard?.writeText(setupData.rawSecret)}
                  >
                    <Copy size={13} /> Copy Key
                  </button>
                  <a
                    href={setupData.otpauthUrl}
                    className="pg-admin-outline"
                    style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", padding: "0 12px", minHeight: 36, borderRadius: 8 }}
                  >
                    Open in Authenticator App
                  </a>
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                <label style={{ flex: "1 1 200px", display: "grid", gap: 5 }}>
                  <span style={{ fontSize: 12 }}>Enter 6-digit code to activate 2FA</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={setupCode}
                    onChange={e => setSetupCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456"
                  />
                </label>
                <button type="submit" className="pg-admin-primary" disabled={busy || setupCode.length !== 6}>
                  {busy ? "Verifying…" : "Activate Google Authenticator"}
                </button>
                <button type="button" className="pg-admin-outline" onClick={() => setSetupData(null)} disabled={busy}>
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* LOCKED -> STEP 1: PASSWORD TO UNFREEZE */}
      {status?.enabled && status.totpConfigured && !isUnlocked && (
        <div className="pg-bl-sub" style={{ padding: 16, borderRadius: 12, border: "1px solid rgba(255, 186, 43, 0.35)", background: "rgba(13, 18, 43, 0.65)", marginTop: 12 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
            <b style={{ display: "flex", alignItems: "center", gap: 7, color: "#ffe08a" }}>
              <Lock size={16} /> Step 1: Enter Master Admin Password to Unfreeze Reset Button
            </b>
            <small style={{ color: "#9ba6c0" }}>
              <CheckCircle2 size={13} style={{ verticalAlign: "middle", marginRight: 4 }} color="#42d99a" />
              Google Authenticator active · {status.backupCodesRemaining} backup codes left
            </small>
          </div>
          <form onSubmit={handleUnlock} style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <label style={{ flex: "1 1 260px", display: "grid", gap: 5 }}>
              <span style={{ fontSize: 12 }}>Master Admin Unlock Password</span>
              <input
                type="password"
                required
                value={unlockPassword}
                onChange={e => setUnlockPassword(e.target.value)}
                placeholder="Enter Master Admin password to unfreeze"
              />
            </label>
            <button type="submit" className="pg-admin-primary" disabled={busy || !unlockPassword}>
              <Unlock size={15} /> {busy ? "Checking…" : "Unfreeze Reset Control"}
            </button>
            <button type="button" className="pg-admin-outline" disabled>
              <Lock size={15} /> Reset Data (Frozen)
            </button>
          </form>
        </div>
      )}

      {/* UNLOCKED -> STEP 2 & 3: SCOPE + PHRASE + 2FA EXECUTE */}
      {status?.enabled && status.totpConfigured && isUnlocked && (
        <form
          onSubmit={handleExecuteReset}
          className="pg-bl-sub"
          style={{
            padding: 16,
            borderRadius: 12,
            border: "1.5px solid rgba(255, 107, 122, 0.72)",
            background: "rgba(56, 15, 25, 0.42)",
            marginTop: 12,
            display: "grid",
            gap: 14
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <b style={{ color: "#ffb3ba", display: "flex", alignItems: "center", gap: 7 }}>
              <Unlock size={16} /> Control Unfrozen — Auto-freezes in {countdown}
            </b>
            <button type="button" className="pg-admin-outline" onClick={refreeze} disabled={busy}>
              <Lock size={14} /> Re-Freeze Now
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
            {SCOPES.map(item => (
              <label
                key={item.id}
                style={{
                  display: "flex",
                  gap: 9,
                  alignItems: "flex-start",
                  padding: 12,
                  borderRadius: 10,
                  cursor: "pointer",
                  border: scope === item.id ? "1.5px solid #ff8e96" : "1px solid rgba(255, 255, 255, 0.14)",
                  background: scope === item.id ? "rgba(255, 107, 122, 0.14)" : "rgba(8, 12, 30, 0.55)"
                }}
              >
                <input
                  type="radio"
                  name="data-reset-scope"
                  checked={scope === item.id}
                  onChange={() => setScope(item.id)}
                  style={{ marginTop: 3 }}
                />
                <span>
                  <b style={{ display: "block", fontSize: 13, color: "#fff" }}>{item.title}</b>
                  <small style={{ color: "#cbd5e1", fontSize: 11, lineHeight: 1.4 }}>{item.desc}</small>
                </span>
              </label>
            ))}
          </div>

          {scope === "USERS_KEEP_ROOT" && (
            <div style={{ display: "grid", gap: 8 }}>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "rgba(255, 186, 43, 0.08)",
                  border: "1px solid rgba(255, 186, 43, 0.42)",
                  cursor: "pointer"
                }}
              >
                <input
                  type="checkbox"
                  checked={includeSystemRecords}
                  onChange={e => setIncludeSystemRecords(e.target.checked)}
                />
                <span style={{ fontSize: 12, color: "#ffe08a" }}>
                  <b>Complete Fresh Reset:</b> also wipe System ID wallets (<code>system_wallet_profiles</code>), System PIN inventory (<code>system_pins</code>), and Telegram chat history (<code>telegram_chats</code> / <code>telegram_webhook_updates</code>). Admin logins &amp; 2FA settings remain.
                </span>
              </label>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 9,
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "rgba(255, 107, 122, 0.1)",
                  border: "1px solid rgba(255, 107, 122, 0.45)",
                  cursor: "pointer"
                }}
              >
                <input
                  type="checkbox"
                  checked={includeRootIdentity}
                  onChange={e => setIncludeRootIdentity(e.target.checked)}
                />
                <span style={{ fontSize: 12, color: "#ffb3ba" }}>
                  <b>Also delete 1st Root Member ID:</b> clears <code>system_root_identity</code> and deletes all member accounts (the next user who registers becomes the new 1st Root ID). Admin credentials remain intact.
                </span>
              </label>
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
            <label style={{ display: "grid", gap: 5 }}>
              <span style={{ fontSize: 12 }}>Type <b>RESET DATA</b> to confirm</span>
              <input
                type="text"
                required
                value={confirmation}
                onChange={e => setConfirmation(e.target.value)}
                placeholder="RESET DATA"
              />
            </label>

            {!useBackup ? (
              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 12 }}>Google Authenticator 6-digit 2FA Code</span>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={e => setTotpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="123456"
                />
              </label>
            ) : (
              <label style={{ display: "grid", gap: 5 }}>
                <span style={{ fontSize: 12 }}>One-Time Backup Recovery Code</span>
                <input
                  type="text"
                  required
                  value={backupCode}
                  onChange={e => setBackupCode(e.target.value.toUpperCase())}
                  placeholder="XXXX-XXXX"
                />
              </label>
            )}
          </div>

          {error && <div className="pg-admin-alert" role="alert" style={{ margin: 0 }}>{error}</div>}
          {!canSubmitReset && (
            <small style={{ color: "#fbbf24", fontSize: 11 }}>
              {confirmation.trim().toUpperCase() !== "RESET DATA"
                ? 'Type "RESET DATA" in the confirmation box to enable Execute Verified Reset.'
                : useBackup
                  ? "Enter your 8+ character backup code to enable Execute Verified Reset."
                  : "Enter your 6-digit Google Authenticator code to enable Execute Verified Reset."}
            </small>
          )}

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <button
              type="button"
              className="pg-admin-outline"
              onClick={() => { setUseBackup(v => !v); setTotpCode(""); setBackupCode(""); }}
            >
              {useBackup ? "Use Google Authenticator instead" : "Lost phone? Use Backup Code"}
            </button>
            <button
              type="submit"
              disabled={!canSubmitReset}
              style={{
                padding: "10px 18px",
                borderRadius: 10,
                border: "1px solid rgba(255, 142, 150, 0.75)",
                background: canSubmitReset ? "linear-gradient(120deg, #ff5f6d, #d9263e)" : "rgba(120, 40, 50, 0.35)",
                color: "#fff",
                fontWeight: 800,
                cursor: canSubmitReset ? "pointer" : "not-allowed",
                opacity: canSubmitReset ? 1 : 0.55
              }}
            >
              {busy ? "Resetting…" : "Execute Verified Reset"}
            </button>
          </div>
        </form>
      )}

      {lastResult && (
        <div style={{ marginTop: 12, padding: 12, borderRadius: 10, background: "rgba(16, 62, 46, 0.45)", border: "1px solid rgba(66, 217, 154, 0.45)" }}>
          <b style={{ color: "#8ff0c7" }}>Last Reset Summary ({lastResult.scope}) — {lastResult.totalDeleted} total rows cleared</b>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
            {Object.entries(lastResult.deleted || {}).map(([tbl, cnt]) => (
              <span key={tbl} style={{ fontSize: 11, padding: "2px 8px", borderRadius: 999, background: "rgba(0,0,0,0.35)", color: "#e2e8f0" }}>
                {tbl}: <b>{cnt}</b>
              </span>
            ))}
          </div>
        </div>
      )}

      {status?.lastResetAt && (
        <p className="pg-admin-muted" style={{ marginTop: 12 }}>
          Last reset: <b>{new Date(status.lastResetAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</b> by <b>{status.lastResetBy}</b> ({status.lastResetScope} · {status.lastResetTotalDeleted} rows).
          {" "}Set <code>ALLOW_ADMIN_DATA_RESET=false</code> in Vercel before real mainnet launch to disable this tool completely.
        </p>
      )}
    </section>
  );
}
