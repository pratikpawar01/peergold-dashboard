import { API } from "../lib/api";
const EXPLORER_BASE_URL = Number(import.meta.env.VITE_PEERGOLD_CHAIN_ID || 97) === 56 ? "https://bscscan.com" : "https://testnet.bscscan.com";
import React, { useEffect, useMemo, useState } from "react";
import { Activity, ArrowDownRight, ArrowUpRight, Bell, CheckCircle2, ChevronDown, CircleDollarSign, Clock3, LayoutDashboard, LogOut, Menu, Search, ShieldCheck, Users, Wallet, X, Ban, UserCheck, Landmark, Settings, UserPlus, Download, CalendarDays, TrendingUp, ArrowLeftRight, SlidersHorizontal } from "lucide-react";
import "./AdminPanel.css";
import "./AdminPanel.system-tools.css";
import LinkSwapWorkspace from "./LinkSwapWorkspace";
import SupportWorkspace from "./SupportWorkspace";
import UserWalletChangeWorkspace from "./UserWalletChangeWorkspace";
import TelegramBotWorkspace from "./TelegramBotWorkspace";
import SystemPersonalisationWorkspace from "./SystemPersonalisationWorkspace";
import DataResetCard from "./DataResetCard";
import { AdminPagination, ADMIN_PAGE_SIZE, usePagination } from "./AdminPagination";
import { readAdminSession, saveAdminSession, clearAdminSession, getAdminAuthHeaders as adminHeaders } from "./adminSession";

const IS_DEV = import.meta.env.DEV;
const DEMO_EMAIL = "admin@peergold.test";
const DEMO_PASSWORD = "admin123";

export default function AdminPanel() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem("pg-admin-sidebar-collapsed") === "true"; } catch { return false; }
  });
  const [admin, setAdmin] = useState(() => readAdminSession());
  const [email, setEmail] = useState(IS_DEV ? DEMO_EMAIL : "");
  const [password, setPassword] = useState(IS_DEV ? DEMO_PASSWORD : "");
  const [error, setError] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [twoFaStage, setTwoFaStage] = useState(null); // null | 'setup' | 'verify' | 'backup_codes'
  const [twoFaData, setTwoFaData] = useState(null);
  const [twoFaCode, setTwoFaCode] = useState("");
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [backupCodeInput, setBackupCodeInput] = useState("");
  const [pendingSession, setPendingSession] = useState(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const adminPageStorageKey = `pg-admin-active-page:${admin?.id || admin?.adminId || admin?.email || "session"}`;
  const adminPageAllowed = (candidate, currentAdmin) => {
    if (!currentAdmin) return candidate === "Overview";
    const master = currentAdmin.role === "master_admin" || currentAdmin.role === "admin";
    const access = {
      "Overview": "reports", "User Management": "members", "User Income Details": "reports", "Streak Data": "reports",
      "PIN Management": "pin_management", "Pin Wallet Management": "pin_management",
      "System ID & Wallet": "system_wallet", "PH History": "ph_requests",
      "Link Swap Management": "link_swap", "User Wallet Change System": "support", "Treasury": "treasury", "GH Management": "treasury",
      "Admin Roles Workspace": "admin_roles", "System Settings": "system_settings", "Support Center": "support", "Telegram Bot Management": "telegram_management", "System Personalisation": "system_settings"
    };
    return Boolean(access[candidate] && (master || currentAdmin.departments?.includes(access[candidate])));
  };
  const [page, setPage] = useState(() => {
    try {
      const savedPage = localStorage.getItem(adminPageStorageKey) || sessionStorage.getItem(adminPageStorageKey);
      return adminPageAllowed(savedPage, admin) ? savedPage : "Overview";
    } catch { return "Overview"; }
  });
  const changePage = (nextPage) => {
    if (!adminPageAllowed(nextPage, admin)) return;
    try { localStorage.setItem(adminPageStorageKey, nextPage); } catch { /* Storage may be unavailable. */ }
    setPage(nextPage);
  };
  const [stats, setStats] = useState(null);
  const [members, setMembers] = useState([]);
  const [requests, setRequests] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [treasury, setTreasury] = useState(null);

  async function loadData() {
    setLoading(true);
    try {
      const master = admin?.role === "master_admin" || admin?.role === "admin";
      const departments = admin?.departments || [];
      const tasks = [];
      if (master || departments.includes("reports")) tasks.push(["overview", `${API}/admin/overview`]);
      if (master || departments.includes("members")) tasks.push(["members", `${API}/admin/members`]);
      if (master || departments.includes("ph_requests")) tasks.push(["ph", `${API}/admin/ph-requests`]);
      const results = await Promise.all(tasks.map(async ([key, url]) => {
        const response = await fetch(url, { headers: adminHeaders() });
        const data = await response.json().catch(() => ({}));
        if (response.status === 401) {
          clearAdminSession();
          setAdmin(null);
          throw new Error(data.message || "Admin session expired. Please sign in again.");
        }
        if (!response.ok || !data.success) throw new Error(data.message || `Admin API request failed (${response.status}).`);
        return [key, data];
      }));
      for (const [key, data] of results) {
        if (key === "overview") setStats(data.stats);
        if (key === "members") setMembers(data.members);
        if (key === "ph") setRequests(data.requests);
      }
    } catch (e) {
      setError(e?.message || "Backend unavailable. Check the API connection.");
    } finally { setLoading(false); }
  }

  useEffect(() => {
    if (!admin) return;
    loadData();
    // Keep a restored workspace when it is still permitted; otherwise select the
    // first workspace available to this administrator.
    if (!adminPageAllowed(page, admin)) {
      const order = [
        ["reports", "Overview"], ["members", "User Management"], ["pin_management", "PIN Management"],
        ["ph_requests", "PH History"], ["link_swap", "Link Swap Management"], ["support", "Support Center"],
        ["system_wallet", "System ID & Wallet"], ["treasury", "Treasury"], ["telegram_management", "Telegram Bot Management"], ["system_settings", "System Settings"]
      ];
      const first = order.find(([key]) => admin.departments?.includes(key));
      const nextPage = (admin.role === "master_admin" || admin.role === "admin") ? "Overview" : (first?.[1] || "Overview");
      try { localStorage.setItem(adminPageStorageKey, nextPage); } catch { /* Ignore unavailable storage. */ }
      setPage(nextPage);
    }
  }, [admin]);

  useEffect(() => {
    // Keep browser reloads from restoring a stale scroll offset in another workspace.
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  }, []);
  useEffect(() => {
    // Admin content uses the document scroll; reset it whenever the workspace changes.
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const main = document.querySelector(".pg-admin-main");
    if (main) main.scrollTop = 0;
  }, [page]);

  useEffect(() => {
    if (admin && (admin.role === "master_admin" || admin.role === "admin" || admin.departments?.includes("treasury"))) {
      fetch(`${API}/admin/treasury`, { headers: adminHeaders() }).then(r => r.json()).then(d => { if (d.success) setTreasury(d.treasury); }).catch(() => {});
    }
  }, [admin]);

  function finishAdminLogin(adminData, token) {
    const adminSession = saveAdminSession({ ...adminData, token }) || { ...adminData, token };
    setTwoFaStage(null);
    setTwoFaData(null);
    setTwoFaCode("");
    setBackupCodeInput("");
    setUseBackupCode(false);
    setPendingSession(null);
    setAdmin(adminSession);
  }

  function resetTwoFaLogin() {
    setTwoFaStage(null);
    setTwoFaData(null);
    setTwoFaCode("");
    setBackupCodeInput("");
    setUseBackupCode(false);
    setPendingSession(null);
    setError("");
  }

  async function handleLogin(event) {
    event.preventDefault();
    setError("");
    setLoginBusy(true);
    try {
      const response = await fetch(`${API}/admin/login`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      const responseText = await response.text();
      let data = {};
      try { data = responseText ? JSON.parse(responseText) : {}; } catch {
        throw new Error(`Admin API returned a non-JSON response (HTTP ${response.status}).`);
      }
      if (!response.ok || !data.success) {
        setError(data.message || `Admin sign in failed (HTTP ${response.status}).`);
        return;
      }
      if (data.requires2faSetup) {
        setTwoFaData(data);
        setTwoFaCode("");
        setTwoFaStage("setup");
        return;
      }
      if (data.requires2fa) {
        setTwoFaData(data);
        setTwoFaCode("");
        setBackupCodeInput("");
        setUseBackupCode(false);
        setTwoFaStage("verify");
        return;
      }
      if (!data.token) {
        setError("Admin sign in did not return a session token.");
        return;
      }
      finishAdminLogin(data.admin, data.token);
    } catch (loginError) {
      setError(loginError?.message || "Unable to reach the admin API. Check the deployed /api/admin/login route.");
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleConfirm2faSetup(event) {
    event.preventDefault();
    setError("");
    setLoginBusy(true);
    try {
      const response = await fetch(`${API}/admin/login/2fa/confirm-setup`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challengeToken: twoFaData?.challengeToken, code: twoFaCode })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success || !data.token) {
        setError(data.message || "Invalid 6-digit authenticator code.");
        return;
      }
      if (Array.isArray(data.backupCodes) && data.backupCodes.length > 0) {
        setPendingSession({ admin: data.admin, token: data.token, backupCodes: data.backupCodes });
        setTwoFaStage("backup_codes");
      } else {
        finishAdminLogin(data.admin, data.token);
      }
    } catch (err) {
      setError(err?.message || "Could not verify Google Authenticator setup.");
    } finally {
      setLoginBusy(false);
    }
  }

  async function handleVerify2faLogin(event) {
    event.preventDefault();
    setError("");
    setLoginBusy(true);
    try {
      const response = await fetch(`${API}/admin/login/2fa/verify`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeToken: twoFaData?.challengeToken,
          code: useBackupCode ? "" : twoFaCode,
          backupCode: useBackupCode ? backupCodeInput : ""
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success || !data.token) {
        setError(data.message || "Invalid verification code.");
        return;
      }
      finishAdminLogin(data.admin, data.token);
    } catch (err) {
      setError(err?.message || "Could not verify 2FA code.");
    } finally {
      setLoginBusy(false);
    }
  }

  async function updateMemberStatus(member, status) {
    try {
      const response = await fetch(`${API}/admin/members/${member.id}/status`, {
        method: "PATCH", headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify({ status })
      });
      const data = await response.json();
      if (!response.ok || !data.success) { setError(data.message || "Could not update member."); return; }
      setMembers(current => current.map(item => item.id === member.id ? data.member : item));
      loadData();
    } catch { setError("Backend unavailable."); }
  }

  function logout() {
    clearAdminSession();
    try { localStorage.removeItem(adminPageStorageKey); } catch { /* ignore */ }
    try { sessionStorage.removeItem(adminPageStorageKey); } catch { /* ignore */ }
    setAdmin(null);
    setPassword(IS_DEV ? DEMO_PASSWORD : "");
    setError("");
    setTwoFaStage(null);
    setTwoFaData(null);
    setTwoFaCode("");
    setUseBackupCode(false);
    setBackupCodeInput("");
    setPendingSession(null);
    setPage("Overview");
    if (window.location.pathname !== "/admin") {
      window.history.replaceState(null, "", "/admin");
    }
  }

  const filteredMembers = useMemo(() => members.filter(member =>
    `${member.fullName} ${member.email} ${member.referralCode} ${member.sponsorCode} ${member.sponsorName} ${member.userId}`.toLowerCase().includes(search.toLowerCase())
  ), [members, search]);

  if (!admin) return (
    <main className="pg-admin-login" data-theme="midnight-indigo" data-border="antique-bronze">
      {twoFaStage === "backup_codes" && pendingSession ? (
        <div className="pg-admin-login-card pg-bl-section pg-bl-accent" style={{ maxWidth: 460 }}>
          <div className="pg-admin-logo"><CheckCircle2 size={25}/></div>
          <p className="pg-admin-kicker">2FA ACTIVATED — SAVE RECOVERY CODES</p>
          <h1>Backup Recovery Codes</h1>
          <p className="pg-admin-muted">Save these 10 one-time backup codes somewhere safe (shown once only). You can use them if you ever lose your phone.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, margin: "14px 0" }}>
            {pendingSession.backupCodes.map(code => (
              <code key={code} style={{ padding: "8px 10px", textAlign: "center", borderRadius: 8, background: "rgba(8, 12, 31, 0.9)", border: "1px solid rgba(255, 186, 43, 0.35)", color: "#ffe08a", fontWeight: 700, letterSpacing: 1 }}>
                {code}
              </code>
            ))}
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 10 }}>
            <button type="button" className="pg-admin-outline" style={{ flex: "1 1 140px" }} onClick={() => { navigator.clipboard?.writeText(pendingSession.backupCodes.join("\n")); setCopiedKey(true); setTimeout(() => setCopiedKey(false), 2000); }}>
              {copiedKey ? "Copied!" : "Copy All Codes"}
            </button>
            <button type="button" className="pg-admin-primary" style={{ flex: "2 1 200px" }} onClick={() => finishAdminLogin(pendingSession.admin, pendingSession.token)}>
              I Saved Them — Enter Admin <ArrowUpRight size={17}/>
            </button>
          </div>
        </div>
      ) : twoFaStage === "setup" && twoFaData ? (
        <form className="pg-admin-login-card pg-bl-section pg-bl-accent" style={{ maxWidth: 460 }} onSubmit={handleConfirm2faSetup}>
          <div className="pg-admin-logo"><ShieldCheck size={25}/></div>
          <p className="pg-admin-kicker">ONE-TIME 2FA SETUP</p>
          <h1>Connect Google Authenticator</h1>
          <p className="pg-admin-muted">Scan this QR code in Google Authenticator on your phone for <b>{twoFaData.account}</b>, then enter the 6-digit code below.</p>
          {twoFaData.qrDataUrl && (
            <div style={{ display: "flex", justifyContent: "center", margin: "14px 0" }}>
              <div style={{ background: "#ffffff", padding: 10, borderRadius: 12, boxShadow: "0 8px 24px rgba(0,0,0,0.35)" }}>
                <img src={twoFaData.qrDataUrl} alt="Google Authenticator QR Code" width={200} height={200} style={{ display: "block" }} />
              </div>
            </div>
          )}
          <div style={{ padding: 10, borderRadius: 10, background: "rgba(8, 12, 31, 0.85)", border: "1px solid rgba(255, 186, 43, 0.3)", marginBottom: 12 }}>
            <small style={{ color: "#aebbd8", display: "block", marginBottom: 4 }}>Or enter setup key manually:</small>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <code style={{ fontSize: 13, letterSpacing: 1.2, color: "#ffe08a", fontWeight: 700 }}>{twoFaData.manualKey}</code>
              <button type="button" className="pg-admin-outline" style={{ padding: "4px 10px", fontSize: 12 }} onClick={() => { navigator.clipboard?.writeText(twoFaData.rawSecret); setCopiedKey(true); setTimeout(() => setCopiedKey(false), 2000); }}>
                {copiedKey ? "Copied" : "Copy Key"}
              </button>
            </div>
          </div>
          <label>6-Digit Authenticator Code</label>
          <input value={twoFaCode} onChange={e => setTwoFaCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" maxLength={6} required autoFocus/>
          {error && <div className="pg-admin-error">{error}</div>}
          <button className="pg-admin-primary" type="submit" disabled={loginBusy || twoFaCode.length !== 6}>
            {loginBusy ? "Verifying..." : "Activate 2FA & Sign In"} <ArrowUpRight size={17}/>
          </button>
          <button type="button" className="pg-admin-back" style={{ background: "none", border: 0, cursor: "pointer" }} onClick={resetTwoFaLogin}>← Cancel & Back to Sign In</button>
        </form>
      ) : twoFaStage === "verify" && twoFaData ? (
        <form className="pg-admin-login-card pg-bl-section pg-bl-accent" onSubmit={handleVerify2faLogin}>
          <div className="pg-admin-logo"><ShieldCheck size={25}/></div>
          <p className="pg-admin-kicker">TWO-FACTOR VERIFICATION</p>
          <h1>Enter Authenticator Code</h1>
          <p className="pg-admin-muted">Open Google Authenticator for <b>{twoFaData.account}</b> and enter your 6-digit code.</p>
          {!useBackupCode ? (
            <>
              <label>6-Digit Google Authenticator Code</label>
              <input value={twoFaCode} onChange={e => setTwoFaCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" maxLength={6} required autoFocus/>
            </>
          ) : (
            <>
              <label>One-Time Backup Recovery Code</label>
              <input value={backupCodeInput} onChange={e => setBackupCodeInput(e.target.value.toUpperCase().slice(0, 12))} placeholder="ABCD-1234" required autoFocus/>
            </>
          )}
          {error && <div className="pg-admin-error">{error}</div>}
          <button className="pg-admin-primary" type="submit" disabled={loginBusy || (!useBackupCode && twoFaCode.length !== 6) || (useBackupCode && backupCodeInput.trim().length < 6)}>
            {loginBusy ? "Verifying..." : "Verify & Enter Admin"} <ArrowUpRight size={17}/>
          </button>
          <button type="button" className="pg-admin-back" style={{ background: "none", border: 0, cursor: "pointer" }} onClick={() => { setUseBackupCode(v => !v); setError(""); }}>
            {useBackupCode ? "Use 6-digit Google Authenticator code instead" : "Lost phone? Use a Backup Recovery Code"}
          </button>
          <button type="button" className="pg-admin-back" style={{ background: "none", border: 0, cursor: "pointer", marginTop: 4 }} onClick={resetTwoFaLogin}>← Back to Sign In</button>
        </form>
      ) : (
        <form className="pg-admin-login-card pg-bl-section pg-bl-accent" onSubmit={handleLogin}>
          <div className="pg-admin-logo"><ShieldCheck size={25}/></div>
          <p className="pg-admin-kicker">PEERORBIT CONTROL CENTRE</p>
          <h1>Admin Portal</h1>
          <p className="pg-admin-muted">Sign in with your authorized administrator credentials.</p>
          <label>Email address</label>
          <input value={email} onChange={e => setEmail(e.target.value)} type="email" required/>
          <label>Password</label>
          <input value={password} onChange={e => setPassword(e.target.value)} type="password" required/>
          {error && <div className="pg-admin-error">{error}</div>}
          <button className="pg-admin-primary" type="submit" disabled={loginBusy}>{loginBusy ? "Signing in..." : "Enter Admin Panel"} <ArrowUpRight size={17}/></button>
          {IS_DEV && <div className="pg-admin-demo"><b>Development demo access</b><span>{DEMO_EMAIL}</span><span>{DEMO_PASSWORD}</span></div>}
          <a className="pg-admin-back" href="/">← Back to Member Portal</a>
        </form>
      )}
    </main>
  );

  const allNavItems = [
    { name: "Overview", icon: LayoutDashboard, department: "reports" },
    { name: "User Management", icon: Users, department: "members" },
    { name: "User Income Details", icon: TrendingUp, department: "reports" },
    { name: "Streak Data", icon: Activity, department: "reports" },
    { name: "PIN Management", icon: ShieldCheck, department: "pin_management" },
    { name: "Pin Wallet Management", icon: Wallet, department: "pin_management" },
    { name: "System ID & Wallet", icon: Wallet, department: "system_wallet" },
    { name: "PH History", icon: Activity, department: "ph_requests" },
    { name: "Link Swap Management", icon: ArrowLeftRight, department: "link_swap" },
    { name: "Support Center", icon: Bell, department: "support" },
    { name: "User Wallet Change System", icon: ShieldCheck, department: "support" },
    { name: "Treasury", icon: Landmark, department: "treasury" },
    { name: "GH Management", icon: ArrowLeftRight, department: "treasury" },
    { name: "Admin Roles Workspace", icon: UserPlus, department: "admin_roles", masterOnly: true },
    { name: "System Settings", icon: Settings, department: "system_settings" },
    { name: "Telegram Bot Management", icon: Bell, department: "telegram_management" },
    { name: "System Personalisation", icon: SlidersHorizontal, department: "system_settings" }
  ];
  const isMaster = admin.role === "master_admin" || admin.role === "admin";
  const navItems = allNavItems.filter(item => item.masterOnly ? isMaster : (isMaster || admin.departments?.includes(item.department)));

  return (
    <div className={`pg-admin-shell ${sidebarCollapsed ? "is-sidebar-collapsed" : ""}`} data-theme="midnight-indigo" data-border="antique-bronze">
      <aside className="pg-admin-sidebar pg-bl-sidebar" aria-label="Admin workspace navigation">
        <div className="pg-admin-brand"><span className="pg-admin-brand-mark">P</span><div><b>PEER<span>ORBIT</span></b><small>ADMIN CONSOLE</small></div></div>
        <div className="pg-admin-nav-label">WORKSPACE</div>
        <nav>{navItems.map(item => {
          const ItemIcon = item.icon;
          return <button key={item.name} type="button" title={item.name} aria-label={item.name} className={page === item.name ? "active" : ""} onClick={() => changePage(item.name)}><ItemIcon size={18}/>{item.name}{item.name === "PH History" && requests.length > 0 && <em>{requests.length}</em>}</button>;
        })}</nav>
        <div className="pg-admin-sidebar-bottom"><div className="pg-admin-status"><i/> Neon database connected</div><button onClick={logout}><LogOut size={17}/> Sign out</button></div>
      </aside>

      <main className="pg-admin-main">
        <header className="pg-admin-topbar pg-bl-topbar">
          <div className="pg-admin-topbar-title">
            <button type="button" className="pg-admin-sidebar-toggle" aria-label={sidebarCollapsed ? "Expand workspace sidebar" : "Minimize workspace sidebar"} aria-expanded={!sidebarCollapsed}
              onClick={() => setSidebarCollapsed(current => {
                const next=!current;
                try { localStorage.setItem("pg-admin-sidebar-collapsed",String(next)); } catch { /* Storage is optional. */ }
                return next;
              })}><Menu size={20}/></button>
            <div><span className="pg-admin-mobile-brand">PEERORBIT / </span><b>{page}</b><small>Manage your platform operations</small></div>
          </div>
          <div className="pg-admin-top-right"><span className="pg-admin-mode">{Number(import.meta.env.VITE_PEERGOLD_CHAIN_ID || 97) === 56 ? "LIVE MAINNET" : "DEVELOPMENT MODE"}</span><button className="pg-admin-icon"><Bell size={18}/></button><div className="pg-admin-avatar">PA</div><div className="pg-admin-admin-name"><b>{admin.name || "Administrator"}</b><small>{isMaster ? "Master administrator" : "Department administrator"}</small></div><button className="pg-admin-icon" onClick={logout}><LogOut size={17}/></button></div>
        </header>

        {error && <div className="pg-admin-alert">{error}<button onClick={() => setError("")}><X size={15}/></button></div>}

        {page === "Overview" && <>
          <section className="pg-admin-welcome pg-bl-header-band"><div><p className="pg-admin-kicker">OVERVIEW / DASHBOARD</p><h1>Good to see you, Admin.</h1><p>Here's what's happening across your PEERORBIT network today.</p></div><button onClick={loadData} className="pg-admin-outline">↻ Refresh data</button></section>
          <section className="pg-admin-stat-grid">
            <Stat icon={Users} label="Total Members" value={stats?.totalMembers ?? "—"} note="Registered PeerOrbit members"/>
            <Stat icon={UserCheck} label="Active Members" value={stats?.activeMembers ?? "—"} note="Accounts currently active" trend="positive"/>
            <Stat icon={ShieldCheck} label="PINs Purchased" value={stats?.totalPins ?? "0"} note="Total PINs purchased"/>
            <Stat icon={Clock3} label="Pending PH" value={stats?.pendingPH ?? "0"} note="Awaiting admin action" accent/>
          </section>
          <section className="pg-admin-panel-grid">
            <div className="pg-admin-panel pg-bl-section"><div className="pg-admin-panel-head"><div><h3>Recent Members</h3><p>Latest registered member accounts</p></div><button onClick={() => changePage("User Management")}>View all <ArrowUpRight size={15}/></button></div>
              <MemberTable members={(stats?.recentMembers || []).slice(0, 5)} compact onToggle={updateMemberStatus}/></div>
            <div className="pg-admin-panel pg-admin-quick pg-bl-section pg-bl-accent-indigo"><div className="pg-admin-panel-head"><div><h3>Platform Snapshot</h3><p>Live platform status</p></div></div>
              <div className="pg-admin-snapshot"><span>System mode</span><b className="pg-admin-green">LIVE</b></div>
              <div className="pg-admin-snapshot"><span>Data storage</span><b>PostgreSQL</b></div>
              <div className="pg-admin-snapshot"><span>Pending withdrawals</span><b>{stats?.pendingWithdrawals ?? 0}</b></div>
              <div className="pg-admin-snapshot"><span>Blocked members</span><b>{stats?.blockedMembers ?? 0}</b></div>
              <div className="pg-admin-note"><ShieldCheck size={17}/> All on-chain BEP-20 USDT transactions are verified automatically.</div>
            </div>
          </section>
        </>}

        {page === "User Management" && <UserManagementWorkspace members={filteredMembers} search={search} setSearch={setSearch} onToggle={updateMemberStatus} onRefresh={loadData}/>}
        {page === "User Income Details" && <IncomeWorkspace/>}
        {page === "PIN Management" && <SystemPinWorkspace/>}
        {page === "Pin Wallet Management" && <PinWalletManagementWorkspace/>}
        {page === "System ID & Wallet" && <SystemWalletWorkspace/>}
        {page === "PH History" && <PHHistoryWorkspace/>}
        {page === "Link Swap Management" && <LinkSwapWorkspace/>}
        {page === "Support Center" && <SupportWorkspace/>}
        {page === "User Wallet Change System" && <UserWalletChangeWorkspace/>}
        {page === "Streak Data" && <StreakDataWorkspace/>}
        {page === "Treasury" && <TreasuryWorkspace/>}
        {page === "GH Management" && <GHManagementWorkspace/>}
        {page === "Admin Roles Workspace" && <AdminRolesWorkspace/>}
        {page === "System Settings" && <><PlatformSettingsWorkspace/><CompensationSettingsWorkspace/>{isMaster && <DataResetCard/>}</>}
        {page === "Telegram Bot Management" && <TelegramBotWorkspace/>}
        {page === "System Personalisation" && <SystemPersonalisationWorkspace/>}
        <footer className="pg-admin-footer">PEERORBIT Admin Console <span>Control Centre</span></footer>
      </main>
    </div>
  );
}

function downloadReport(path, filename) {
  return fetch(`${API}${path}`, { headers: adminHeaders() }).then(async response => {
    if (!response.ok) { const d = await response.json().catch(() => ({})); throw new Error(d.message || "Report download failed."); }
    const blob = await response.blob(); const url = window.URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = filename; a.click(); window.URL.revokeObjectURL(url);
  });
}

function DateSearchBar({ search, setSearch, from, setFrom, to, setTo, onRefresh, onDownload, placeholder }) {
  return <div className="pg-admin-toolbar pg-admin-report-toolbar"><div className="pg-admin-search"><Search size={17}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder={placeholder}/></div><label className="pg-admin-date"><CalendarDays size={15}/><input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label="From date"/></label><label className="pg-admin-date"><CalendarDays size={15}/><input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="To date"/></label><button className="pg-admin-outline" onClick={onRefresh}>Refresh</button><button className="pg-admin-download" onClick={onDownload}><Download size={15}/> Download CSV</button></div>;
}

function UserManagementWorkspace({ members, search, setSearch, onToggle, onRefresh }) {
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const visible = members.filter(m => (!from || new Date(m.createdAt) >= new Date(`${from}T00:00:00`)) && (!to || new Date(m.createdAt) < new Date(`${to}T23:59:59`)));
  const paged = usePagination(visible, ADMIN_PAGE_SIZE, `${search}|${from}|${to}`);
  return <section className="pg-admin-panel pg-admin-full-panel pg-admin-glow-blue pg-bl-section pg-bl-accent-indigo"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">USER MANAGEMENT / DIRECTORY</p><h2>Member Directory</h2><p>SP User ID, sponsor relationship, joining details and account controls.</p></div><span className="pg-admin-count">{visible.length} members</span></div><DateSearchBar search={search} setSearch={setSearch} from={from} setFrom={setFrom} to={to} setTo={setTo} onRefresh={onRefresh} onDownload={() => downloadReport(`/admin/members/export.csv?search=${encodeURIComponent(search)}&from=${from}&to=${to}`, "peerorbit-user-report.csv").catch(() => {})} placeholder="Search username, SP ID, sponsor..."/><div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>Username / Email</th><th>SP User ID</th><th>Sponsor Name / ID</th><th>Joining Date & Time</th><th>Status</th><th>Actions</th></tr></thead><tbody>{paged.pageRows.map((m, i) => <tr key={m.id}><td>{paged.start + i + 1}</td><td><div className="pg-admin-member-cell"><span>{(m.fullName || "M").slice(0, 1).toUpperCase()}</span><div><b>{m.fullName}</b><small>{m.email}</small><small className="pg-admin-wallet-subline">{m.walletAddress ? `Wallet: ${m.walletAddress}` : "Wallet: Not linked"}</small></div></div></td><td><code>{m.userId || m.referralCode}</code></td><td><div><b>{m.sponsorName || "—"}</b><small>{m.sponsorCode || "No sponsor"}</small></div></td><td>{m.createdAt ? new Date(m.createdAt).toLocaleString() : "—"}</td><td><span className={`pg-admin-pill ${m.status === "active" ? "green" : "red"}`}>{m.status}</span></td><td><button className={`pg-admin-action ${m.status === "active" ? "block" : "unblock"}`} onClick={() => onToggle(m, m.status === "active" ? "blocked" : "active")}>{m.status === "active" ? <><Ban size={14}/> Block</> : <><CheckCircle2 size={14}/> Activate</>}</button></td></tr>)}</tbody></table>{!visible.length && <EmptyState text="No users match these filters."/>}</div><AdminPagination {...paged} onChange={paged.setPage} label="members"/></section>;
}

function IncomeWorkspace() {
  const [rows, setRows] = useState([]), [search, setSearch] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [historyUser, setHistoryUser] = useState(""), [history, setHistory] = useState([]);
  async function load() { setBusy(true); setError(""); try { const q = new URLSearchParams({ search, from, to }); const r = await fetch(`${API}/admin/income?${q}`, { headers: adminHeaders() }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Unable to load income report."); setRows(d.incomes || []); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  async function openHistory(userId) { setHistoryUser(userId); try { const r = await fetch(`${API}/admin/income/${encodeURIComponent(userId)}/history`, { headers: adminHeaders() }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Unable to load income history."); setHistory(d.history || []); } catch (e) { setError(e.message); setHistory([]); } }
  useEffect(() => { load(); }, [search, from, to]);
  const pagedUsers = usePagination(rows, ADMIN_PAGE_SIZE, `${search}|${from}|${to}`);
  const pagedHistory = usePagination(history, ADMIN_PAGE_SIZE, historyUser);
  return <section className="pg-admin-panel pg-admin-full-panel pg-admin-glow-green pg-bl-section pg-bl-accent-emerald"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">USER FINANCE / INCOME LEDGER</p><h2>User Level Income Details</h2><p>Level Income totals and claim status calculated from the income ledger.</p></div><span className="pg-admin-count">{rows.length} users</span></div><DateSearchBar search={search} setSearch={setSearch} from={from} setFrom={setFrom} to={to} setTo={setTo} onRefresh={load} onDownload={() => downloadReport(`/admin/income/export.csv?search=${encodeURIComponent(search)}&from=${from}&to=${to}`, "peerorbit-income-report.csv").catch(e => setError(e.message))} placeholder="Search user ID, name or sponsor..."/>{error && <div className="pg-admin-alert">{error}</div>}<div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>User ID / Name</th><th>Sponsor ID / Name</th><th>Total Pins</th><th>Total Direct</th><th>Unlocked Levels</th><th>Level Income</th><th>Claimed</th><th>Unclaimed</th><th>Claimed Date & Time</th><th>Status</th><th>Actions</th></tr></thead><tbody>{pagedUsers.pageRows.map((r, i) => <tr key={`${r.userId}-${i}`}><td>{pagedUsers.start + i + 1}</td><td><b>{r.userName}</b><small className="pg-admin-subline">{r.userId}</small></td><td><b>{r.sponsorName || "—"}</b><small className="pg-admin-subline">{r.sponsorId || "—"}</small></td><td>{r.totalPins}</td><td>{Number(r.totalDirects || 0)}</td><td>{Number(r.unlockedLevels || 0)} / 10</td><td>{Number(r.levelIncome || 0).toFixed(2)} USDT</td><td className="pg-admin-money-green">{r.claimedIncome.toFixed(2)} USDT</td><td className="pg-admin-money-gold">{r.unclaimedIncome.toFixed(2)} USDT</td><td>{r.claimedAt ? new Date(r.claimedAt).toLocaleString() : "—"}</td><td><span className="pg-admin-pill green">{r.status}</span></td><td><button className="pg-admin-action unblock" onClick={() => openHistory(r.userId)}>View History</button></td></tr>)}</tbody></table>{busy && <EmptyState text="Loading income records..."/>}{!busy && !rows.length && <EmptyState text="No income ledger records found. Totals remain zero until real income entries are recorded."/>}</div><AdminPagination {...pagedUsers} onChange={pagedUsers.setPage} label="users"/>{historyUser && <div className="pg-admin-income-history pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>Income history · {historyUser}</h3><p>Grouped collective Level Income records (multiple PH in one batch show total quantity).</p></div><button className="pg-admin-outline" onClick={() => setHistoryUser("")}>Close</button></div><div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>Member Name / UID</th><th>Level</th><th>PH Qty</th><th>PH Value</th><th>Earned Date &amp; Time</th><th>Commission</th><th>Status</th></tr></thead><tbody>{pagedHistory.pageRows.map((h, i) => { const qty = Number(h.phQuantity || h.groupedPhCount || 1); const phVal = Number(h.phValue || (h.metadata?.baseAmount != null ? Number(h.metadata.baseAmount) * qty : 0)); return <tr key={h.id}><td>{pagedHistory.start + i + 1}</td><td><b>{h.sourceMemberName || h.metadata?.sourceMemberName || "Member"}</b><small className="pg-admin-subline">{h.sourceMemberUserId || h.metadata?.sourceMemberId || h.sourceReference || "—"}</small></td><td>{h.metadata?.level ? `Level ${h.metadata.level}` : h.metadata?.generation ? `Generation ${h.metadata.generation}` : "—"}</td><td><b>{qty}</b></td><td>{phVal > 0 ? `${phVal.toFixed(2)} USDT` : "—"}</td><td>{new Date(h.earnedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</td><td className="pg-admin-money-gold">{Number(h.amount || 0).toFixed(2)} USDT</td><td><span className={`pg-admin-pill ${h.status === "claimed" ? "green" : "amber"}`}>{h.status}</span></td></tr>; })}</tbody></table>{!history.length && <EmptyState text="No Level Income history entries exist for this user."/>}</div><AdminPagination {...pagedHistory} onChange={pagedHistory.setPage} label="history records"/></div>}</section>;
}


async function readPinWalletApiResponse(response) {
  const raw = await response.text();
  try { return raw ? JSON.parse(raw) : {}; }
  catch { throw new Error(`Pin Wallet API returned a non-JSON response (HTTP ${response.status}). Check the deployed API route.`); }
}

function PinWalletManagementWorkspace() {
  const [settings,setSettings]=useState({slots:Array.from({length:10},(_,i)=>({slot:i+1,address:''})),activeSlot:null,activeAddress:'',nextRotationAt:null,rotationHours:4});
  const [walletReport,setWalletReport]=useState([]);
  const [drafts,setDrafts]=useState({});
  const [busySlot,setBusySlot]=useState(null);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [now,setNow]=useState(Date.now());
  const [history,setHistory]=useState([]);
  const [historySearch,setHistorySearch]=useState('');
  const [historyFrom,setHistoryFrom]=useState('');
  const [historyTo,setHistoryTo]=useState('');
  const [historySort,setHistorySort]=useState('desc');
  async function load(){
    setLoading(true);setError('');
    try{const [r,hr]=await Promise.all([fetch(`${API}/admin/pin-wallet-management`,{headers:adminHeaders()}),fetch(`${API}/admin/pin-purchases`,{headers:adminHeaders()})]);const d=await readPinWalletApiResponse(r);const hd=await readPinWalletApiResponse(hr);if(!r.ok||!d.success)throw new Error(d.message||'Unable to load Pin Wallet settings.');if(!hr.ok||!hd.success)throw new Error(hd.message||'Unable to load PIN transaction history.');setSettings(d.settings);setWalletReport(d.walletReport||[]);setDrafts(Object.fromEntries(d.settings.slots.map(x=>[x.slot,x.address])));setHistory(hd.purchases||[]);}
    catch(e){setError(e.message||'Unable to load wallet slots.');}finally{setLoading(false);}
  }
  useEffect(()=>{load();const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
  async function save(slot){
    setBusySlot(slot);setError('');setNotice('');
    try{const r=await fetch(`${API}/admin/pin-wallet-management/${slot}`,{method:'PUT',headers:{'Content-Type':'application/json',...adminHeaders()},body:JSON.stringify({slot:Number(slot),address:drafts[slot]||''})});const d=await readPinWalletApiResponse(r);if(!r.ok||!d.success)throw new Error(d.message||`Unable to save wallet ${slot}.`);setSettings(d.settings);setWalletReport(d.walletReport||[]);setDrafts(Object.fromEntries(d.settings.slots.map(x=>[x.slot,x.address])));setNotice(d.message);}
    catch(e){setError(e.message||'Unable to save wallet address.');}finally{setBusySlot(null);}
  }
  const pagedWalletReport = usePagination(walletReport, ADMIN_PAGE_SIZE, walletReport.length);
  const remaining=settings.nextRotationAt?Math.max(0,new Date(settings.nextRotationAt).getTime()-now):0;
  const countdown=`${String(Math.floor(remaining/3600000)).padStart(2,'0')}:${String(Math.floor(remaining%3600000/60000)).padStart(2,'0')}:${String(Math.floor(remaining%60000/1000)).padStart(2,'0')}`;
  const filteredHistory=history.filter(row=>{
    const hay=`${row.memberId||''} ${row.memberName||''} ${row.id||''} ${row.status||''}`.toLowerCase();
    const date=row.createdAt?new Date(row.createdAt):null;
    return (!historySearch||hay.includes(historySearch.toLowerCase()))&&(!historyFrom||(date&&date>=new Date(historyFrom+'T00:00:00')))&&(!historyTo||(date&&date<new Date(historyTo+'T23:59:59.999')));
  }).sort((a,b)=>historySort==='asc'?new Date(a.createdAt)-new Date(b.createdAt):new Date(b.createdAt)-new Date(a.createdAt));
  const pagedPinHistory = usePagination(filteredHistory, ADMIN_PAGE_SIZE, `${historySearch}|${historyFrom}|${historyTo}|${historySort}`);
  function downloadPinHistory(){const rows=[['Sr No','PIN Quantity','Value USDT','User ID','User Name','Date Time','Transaction Hash','Status'],...filteredHistory.map((r,i)=>[i+1,r.quantity,r.amount,r.memberId,r.memberName,r.createdAt,r.transactionHash||'Recorded — No hash',r.status])];const csv=rows.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='peerorbit-pin-wallet-history.csv';a.click();URL.revokeObjectURL(url);}
  return <section className="pg-admin-panel pg-admin-full-panel pg-pin-wallet-admin">
    <div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">PIN SHOP / RECEIVING CONFIGURATION</p><h2>Pin Wallet Management</h2><p className="pg-admin-muted">Manage ten independent wallet slots. Each slot saves separately.</p></div><button className="pg-admin-secondary" onClick={load} disabled={loading}>Refresh</button></div>
    <div className="pg-pin-wallet-rotation">
      <div><small>ACTIVE ROTATION SLOT</small><strong>{settings.activeSlot?`Wallet ${settings.activeSlot}`:'No valid wallet configured'}</strong><span>{settings.activeAddress?`${settings.activeAddress.slice(0,8)}…${settings.activeAddress.slice(-6)}`:'Add a valid address to enable a slot.'}</span></div>
      <div><small>NEXT ROTATION IN</small><strong>{countdown}</strong><span>Automatic rotation every 4 hours</span></div>
      <div><small>PAYMENT MODE</small><strong>On-chain USDT</strong><span>Verified BEP-20 USDT transfers to active slot</span></div>
    </div>
    {error&&<div className="pg-admin-error">{error}</div>}{notice&&<div className="pg-admin-success">{notice}</div>}
    <div className="pg-pin-wallet-slots">{settings.slots.map(item=><div className={`pg-pin-wallet-slot ${settings.activeSlot===item.slot?'is-active':''}`} key={item.slot}>
      <div className="pg-pin-wallet-slot-title"><b>Pin Wallet {item.slot}</b>{settings.activeSlot===item.slot&&<span>ACTIVE SLOT</span>}</div>
      <div className="pg-pin-wallet-slot-controls"><input aria-label={`Pin Wallet ${item.slot} address`} value={drafts[item.slot]??item.address} onChange={e=>setDrafts(old=>({...old,[item.slot]:e.target.value}))} placeholder="0x wallet address"/><button className="pg-admin-primary" onClick={()=>save(item.slot)} disabled={busySlot!==null||loading}>{busySlot===item.slot?'Saving…':'Save'}</button></div>
      <small>{item.address?'Saved address configured':'No address saved'}{item.updatedAt?` · Updated ${new Date(item.updatedAt).toLocaleString()}`:''}</small>
    </div>)}</div>
    <p className="pg-admin-muted">Wallet rotation is stored centrally and calculated from the persisted rotation start time. Empty or invalid slots are skipped.</p>
    <div className="pg-admin-pin-inventory pg-bl-sub pg-pin-wallet-history"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">PIN WALLET / COLLECTION REPORT</p><h3>Wallet Report</h3><p>Added/removed timestamps and total PIN Shop &amp; Streak Restoration funds collected per wallet.</p></div><button className="pg-admin-outline" onClick={()=>exportCsvFile('peerorbit-pin-wallet-report.csv',['Sr No','Slot','Wallet Address','Status','Wallet Added (IST)','Removed / Replaced (IST)','PINs Sold','PIN Fund (USDT)','Restores','Restore Fund (USDT)','Total Collected (USDT)'],walletReport.map((w,i)=>[i+1,w.slot,w.address,w.status,w.addedAt?new Date(w.addedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'',w.removedAt?new Date(w.removedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'',w.pinQty,Number(w.pinFundUsdt||0).toFixed(2),w.restoreCount,Number(w.restoreFundUsdt||0).toFixed(2),Number(w.totalFundUsdt||0).toFixed(2)]))}>Download Report</button></div>
      <div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>Slot</th><th>Wallet Address</th><th>Status</th><th>Added Date &amp; Time (IST)</th><th>Removed / Replaced (IST)</th><th>PIN Fund Collected</th><th>Streak Restore Fund</th><th>Total Collected</th></tr></thead><tbody>{pagedWalletReport.pageRows.map((w,idx)=><tr key={w.id}><td>{pagedWalletReport.start+idx+1}</td><td>Wallet {w.slot}</td><td><code>{w.address}</code></td><td><span className={`pg-admin-pill ${w.status==='ACTIVE'?'green':w.status==='CONFIGURED'?'blue':'amber'}`}>{w.status}</span></td><td>{w.addedAt?new Date(w.addedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'—'}</td><td>{w.removedAt?new Date(w.removedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'—'}</td><td><b>{Number(w.pinFundUsdt||0).toFixed(2)} USDT</b><small className="pg-admin-subline">{w.pinQty||0} PINs ({w.pinOrders||0} orders)</small></td><td><b>{Number(w.restoreFundUsdt||0).toFixed(2)} USDT</b><small className="pg-admin-subline">{w.restoreCount||0} restores</small></td><td className="pg-admin-money-green"><b>{Number(w.totalFundUsdt||0).toFixed(2)} USDT</b></td></tr>)}</tbody></table>{!walletReport.length&&<EmptyState text="No wallet slot history recorded yet."/>}</div>
      <AdminPagination {...pagedWalletReport} onChange={pagedWalletReport.setPage} label="wallets"/>
    </div>
    <div className="pg-admin-pin-inventory pg-bl-sub pg-pin-wallet-history"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">PIN SHOP / AUDIT LEDGER</p><h3>Pin Wallet Transaction History</h3><p>On-chain and recorded PIN purchase transactions.</p></div><button className="pg-admin-outline" onClick={downloadPinHistory}>Download Report</button></div>
      <div className="pg-pin-wallet-history-tools"><input value={historySearch} onChange={e=>setHistorySearch(e.target.value)} placeholder="Filter user ID, name, order or status"/><label>From <input type="date" value={historyFrom} onChange={e=>setHistoryFrom(e.target.value)}/></label><label>To <input type="date" value={historyTo} onChange={e=>setHistoryTo(e.target.value)}/></label><label>Sort by <select value={historySort} onChange={e=>setHistorySort(e.target.value)}><option value="desc">New to Old</option><option value="asc">Old to New</option></select></label></div>
      <div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>PIN Quantity</th><th>Value (USDT)</th><th>User ID &amp; Name</th><th>Date &amp; Time</th><th>Transaction Hash</th><th>Status</th></tr></thead><tbody>{pagedPinHistory.pageRows.map((row,index)=><tr key={row.id}><td>{pagedPinHistory.start+index+1}</td><td>{row.quantity}</td><td>{Number(row.amount||0).toFixed(2)} USDT</td><td><b>{row.memberName||'Member'}</b><small className="pg-admin-subline">{row.memberId||'—'}</small></td><td>{row.createdAt?new Date(row.createdAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'—'}</td><td>{row.transactionHash&&/^0x[a-fA-F0-9]{64}$/.test(row.transactionHash)?<a href={`${EXPLORER_BASE_URL}/tx/${row.transactionHash}`} target="_blank" rel="noopener noreferrer">{row.transactionHash.slice(0,10)}…</a>:'Recorded — No hash'}</td><td><span className="pg-admin-pill green">{row.status}</span></td></tr>)}</tbody></table>{!filteredHistory.length&&<EmptyState text="No PIN purchase records match these filters."/>}</div>
      <AdminPagination {...pagedPinHistory} onChange={pagedPinHistory.setPage} label="transactions"/>
    </div>
  </section>;
}

function PlatformSettingsWorkspace() {
  const defaults={pinPrice:1,ghDueHours:24,maxGroupStreakDays:45};
  const [settings,setSettings]=useState(defaults),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  async function load(){setBusy(true);setError("");try{const r=await fetch(`${API}/admin/platform-settings`,{headers:adminHeaders()});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||"Unable to load platform settings.");setSettings({...defaults,...d.settings});}catch(e){setError(e.message||"Unable to load platform settings.");}finally{setBusy(false);}}
  useEffect(()=>{load();},[]);
  async function save(e){e.preventDefault();setBusy(true);setError("");setNotice("");try{const r=await fetch(`${API}/admin/platform-settings`,{method:"PUT",headers:{"Content-Type":"application/json",...adminHeaders()},body:JSON.stringify({pinPrice:settings.pinPrice,ghDueHours:settings.ghDueHours,maxGroupStreakDays:Number(settings.maxGroupStreakDays)})});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||"Could not save platform settings.");setSettings({...defaults,...d.settings});setNotice("Platform settings (PIN price, GH window, and Max Group Streak Days) saved permanently.");}catch(e){setError(e.message||"Could not save platform settings.");}finally{setBusy(false);}}
  return <section className="pg-admin-panel pg-admin-full-panel pg-bl-section pg-platform-settings"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">PLATFORM / PERSISTENT CONFIGURATION</p><h2>PIN Purchase, GH Window &amp; Streak Limit Settings</h2><p>These values are stored in PostgreSQL and used by backend PIN purchase, GH window, and group streak limit logic.</p></div><span className="pg-admin-count">Database saved</span></div>
    {error&&<div className="pg-admin-alert">{error}</div>}{notice&&<div className="pg-admin-success">{notice}</div>}
    <form className="pg-platform-settings-grid pg-bl-sub" onSubmit={save}>
      <label>PIN purchase value (USDT)<input type="number" min="0.000001" max="100000" step="0.000001" required value={settings.pinPrice} onChange={e=>setSettings(old=>({...old,pinPrice:e.target.value}))}/><small>Applied to new PIN purchase orders.</small></label>
      <label>GH action window (hours)<input type="number" min="1" max="720" step="1" required value={settings.ghDueHours} onChange={e=>setSettings(old=>({...old,ghDueHours:e.target.value}))}/><small>Time window after GH becomes eligible.</small></label>
      <label>Max Group Streak Days<input type="number" min="7" max="365" step="1" required value={settings.maxGroupStreakDays} onChange={e=>setSettings(old=>({...old,maxGroupStreakDays:e.target.value}))}/><small>Streak days per commitment group before clean auto-completion (default 45).</small></label>
      <div className="pg-platform-settings-actions"><button className="pg-admin-primary" type="submit" disabled={busy}>{busy?"Saving…":"Save Platform Settings"}</button><button className="pg-admin-outline" type="button" onClick={load} disabled={busy}>Reload saved values</button></div>
    </form><p className="pg-admin-muted">Settings updates merge into the existing platform configuration. Changing Max Group Streak Days applies cleanly to newly created commitment groups.</p>
  </section>;
}


function StreakDataWorkspace() {
  const [rows,setRows]=useState([]);
  const [search,setSearch]=useState("");
  const [page,setPage]=useState(1);
  const [total,setTotal]=useState(0);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const pageSize=25;
  async function load(nextPage=page) {
    setBusy(true);setError("");
    try {
      const query=new URLSearchParams({search,page:String(nextPage),pageSize:String(pageSize)});
      const response=await fetch(`${API}/admin/streak-data?${query}`,{headers:adminHeaders()});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.success) throw new Error(data.message||`Unable to load streak data (${response.status}).`);
      setRows(Array.isArray(data.streaks)?data.streaks:[]);setTotal(Number(data.total||0));setPage(Number(data.page||nextPage));
    } catch(e){setError(e.message||"Unable to load streak data.");}
    finally{setBusy(false);}
  }
  useEffect(()=>{load(1);},[search]);
  const pages=Math.max(1,Math.ceil(total/pageSize));
  return <section className="pg-admin-panel pg-admin-full-panel pg-admin-streak-data pg-bl-section">
    <div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">MEMBER MONITORING / PH STREAKS</p><h2>Streak Data</h2><p>Member-by-member view of PH commitments, completed streaks, restoration status and GH eligibility.</p></div><span className="pg-admin-count">{total} members</span></div>
    <div className="pg-admin-streak-toolbar"><div className="pg-admin-search"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search User ID, name or email…"/></div><button type="button" className="pg-admin-outline" onClick={()=>load(page)} disabled={busy}>{busy?"Loading…":"Refresh"}</button></div>
    {error&&<div className="pg-admin-alert" role="alert">{error}</div>}
    <div className="pg-admin-table-wrap"><table><thead><tr>
      <th>Sr.</th><th>User ID / Name</th><th>Member Status</th><th>Active Daily PH</th><th>Streak Groups</th><th>PH This Cycle</th><th>Streak Status</th><th>Restoration Lives</th><th>Restoration Deadline (IST)</th><th>GH Eligible</th><th>Last Event</th><th>Last Updated</th>
    </tr></thead><tbody>{rows.map((row,index)=>{
      const grpList = Array.isArray(row.commitment_groups) ? row.commitment_groups : [];
      return <tr key={row.member_id}>
      <td>{(page-1)*pageSize+index+1}</td>
      <td><b>{row.user_id||"—"}</b><small className="pg-admin-subline">{row.full_name||"Member"}</small><small className="pg-admin-subline">{row.email||""}</small></td>
      <td><span className={`pg-admin-pill ${row.member_status==="active"?"green":"red"}`}>{row.member_status}</span></td>
      <td>{row.daily_ph_commitment ? `${row.daily_ph_commitment} PH` : (row.completed_group_count > 0 ? "0 PH (Completed)" : "Not committed")}</td>
      <td>{grpList.length > 0 ? <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>{grpList.map(g => (
        <span key={g.groupNumber} className={`pg-admin-pill ${g.status === "COMPLETED" ? "blue" : g.status === "ACTIVE" ? "green" : "amber"}`} style={{ fontSize: 10, whiteSpace: "nowrap" }}>
          G{g.groupNumber}: {g.phQuantity} PH · {g.successfulStreakCount}/{g.maxStreakDays || 45}{g.status === "COMPLETED" ? " ✓" : g.status === "ARCHIVED" ? " (Arch)" : ""}
        </span>
      ))}</div> : <b>{row.successful_streak_count||0}</b>}</td>
      <td>{row.completed_ph_count||0}</td>
      <td><span className={`pg-admin-pill ${row.streak_status==="ACTIVE"?"green":row.streak_status==="RESTORATION"?"amber":row.streak_status==="BROKEN"?"red":"blue"}`}>{row.streak_status||"NO STREAK"}</span></td>
      <td>{row.restoration_lives_used||0} / 2</td>
      <td>{row.restoration_deadline_at?new Date(row.restoration_deadline_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"—"}</td>
      <td>{Number(row.gh_eligible_count||0)} · {Number(row.gh_eligible_value||0).toFixed(2)} USDT</td>
      <td>{row.last_event_type||"—"}{row.last_event_at&&<small className="pg-admin-subline">{new Date(row.last_event_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})}</small>}</td>
      <td>{row.updated_at?new Date(row.updated_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"—"}</td>
    </tr>;
    })}{!rows.length&&<tr><td colSpan="12" className="pg-admin-streak-empty">{busy?"Loading member streak data…":"No streak records found."}</td></tr>}</tbody></table></div>
    <footer className="pg-admin-streak-pagination"><span>Page {page} of {pages} · {total} members</span><div><button type="button" className="pg-admin-outline" disabled={busy||page<=1} onClick={()=>load(page-1)}>← Previous</button><button type="button" className="pg-admin-outline" disabled={busy||page>=pages} onClick={()=>load(page+1)}>Next →</button></div></footer>
  </section>;
}

function CompensationSettingsWorkspace() {
  const [settings, setSettings] = useState({ levelAmounts: Array(10).fill(0.5), levelUnlockDirects: Array.from({length:10},(_,i)=>i+1), enabled: false, distributionTotal: 5 }), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  async function load() { setBusy(true); try { const r = await fetch(`${API}/admin/compensation-settings`, { headers: adminHeaders() }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Unable to load Level Income settings."); setSettings(d.settings); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  useEffect(() => { load(); }, []);
  const setArray = (key, index, value) => setSettings(old => ({ ...old, [key]: old[key].map((v, i) => i === index ? value : v) }));
  const distributionTotal = settings.levelAmounts.reduce((sum,value)=>sum+Number(value||0),0);
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const r = await fetch(`${API}/admin/compensation-settings`, { method: "PUT", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(settings) });
      const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Could not save Level Income settings.");
      setSettings(d.settings); setNotice("Level Income distribution saved. Each completed PH now uses the configured 5 USDT pool.");
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <section className="pg-admin-panel pg-admin-full-panel pg-bl-section">
    <div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">LEVEL INCOME / CONFIGURATION</p><h2>Level Income Distribution</h2><p>Set the USDT amount paid to each generation from the fixed 5.00 USDT pool on every completed PH.</p></div><span className="pg-admin-count">5.00 USDT / PH</span></div>
    {error && <div className="pg-admin-alert">{error}</div>}{notice && <div className="pg-admin-success">{notice}</div>}
    <form onSubmit={save} className="pg-admin-compensation-form pg-bl-sub">
      <div className="pg-level-income-pool-summary"><div><span>FIXED PH LEVEL INCOME POOL</span><strong>5.00 USDT</strong></div><div><span>CURRENT DISTRIBUTION</span><strong className={Math.abs(distributionTotal-5)<0.000001?"is-valid":"is-invalid"}>{distributionTotal.toFixed(2)} USDT</strong></div></div>
      <div className="pg-admin-compensation-grid">{settings.levelAmounts.map((amount, i) => <label key={i}>Generation {i + 1} · USDT<input type="number" min="0" max="5" step="0.01" value={amount} onChange={e => setArray("levelAmounts", i, Number(e.target.value))}/><small>Unlock: {i + 1} qualified active direct{ i === 0 ? "" : "s" } with a completed first PH</small></label>)}</div>
      <button className="pg-admin-primary" type="submit" disabled={busy || Math.abs(distributionTotal-5)>0.000001}>{busy ? "Saving…" : "Save 5 USDT Distribution"}</button>
    </form>
    <div className="pg-admin-note"><ShieldCheck size={17}/> Progressive unlocking: Level 1 requires 1 qualified direct, Level 2 requires 2, continuing to 10 directs for Level 10. A direct qualifies once after their first completed PH. Locked-level income lapses permanently and is never back-paid.</div>
  </section>;
}

function PHHistoryWorkspace() {
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("newest");
  const [error, setError] = useState("");
  const [expandedMember, setExpandedMember] = useState(null);
  const [expandedPage, setExpandedPage] = useState(1);

  async function load() {
    try {
      const q = new URLSearchParams({ search, from, to, sort });
      const r = await fetch(`${API}/admin/ph-requests?${q}`, { headers: adminHeaders() });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.message || "Unable to load PH history.");
      setRows(Array.isArray(d.requests) ? d.requests : []);
      setExpandedMember(null);
      setExpandedPage(1);
      setError("");
    } catch (e) {
      setError(e?.message || "Unable to load PH history.");
    }
  }

  useEffect(() => { load(); }, [search, from, to, sort]);

  const approvedRows = rows.filter(row =>
    ["APPROVED", "PAYMENT SENT", "COMPLETED"].includes(String(row.status || "").trim().toUpperCase())
  );

  const groups = Object.values(approvedRows.reduce((acc, row) => {
    const key = row.memberId || row.memberName || "unknown";
    if (!acc[key]) acc[key] = { memberId: key, memberName: row.memberName || "Member", items: [] };
    acc[key].items.push(row);
    return acc;
  }, {}));
  const pagedGroups = usePagination(groups, ADMIN_PAGE_SIZE, `${search}|${from}|${to}|${sort}|${status}`);

  const totalPhQty = approvedRows.length;
  const totalPhValue = approvedRows.reduce((sum, row) => sum + Number(row.amount || 0), 0);

  return (
    <section className="pg-admin-panel pg-admin-full-panel pg-admin-glow-amber pg-admin-ph-history pg-bl-section pg-bl-accent">
      <div className="pg-admin-panel-head">
        <div>
          <p className="pg-admin-kicker">PH MANAGEMENT / MEMBER HISTORY</p>
          <h2>PH History</h2>
          <p>Approved PH requests only. Unrequested PIN inventory is excluded. Expand a member to inspect PH and GH recipient details.</p>
        </div>
        <span className="pg-admin-count">{groups.length} members · {approvedRows.length} PH records</span>
      </div>

      <DateSearchBar
        search={search} setSearch={setSearch}
        from={from} setFrom={setFrom} to={to} setTo={setTo}
        onRefresh={load}
        onDownload={() => downloadReport(
          `/admin/ph-requests/export.csv?search=${encodeURIComponent(search)}&from=${from}&to=${to}&status=${encodeURIComponent(status)}`,
          "peerorbit-ph-history.csv"
        ).catch(e => setError(e?.message || "Report download failed."))}
        placeholder="Search PH user or request ID..."
      />

      <div className="pg-admin-filter-row">
        <label>Sort by <select value={sort} onChange={e => setSort(e.target.value)}>
          <option value="newest">Newest to oldest</option>
          <option value="oldest">Oldest to newest</option>
          <option value="qty_desc">High PH quantity to low</option>
          <option value="qty_asc">Low PH quantity to high</option>
        </select></label>
      </div>

      <div className="pg-admin-stat-grid pg-admin-ph-summary">
        <Stat icon={Activity} label="Total PH Received" value={String(totalPhQty)} note="Approved PH requests" accent/>
        <Stat icon={CircleDollarSign} label="Total PH Value" value={`${totalPhValue.toFixed(2)} USDT`} note="Approved PH request value" accent/>
      </div>

      {error && <div className="pg-admin-alert">{error}</div>}

      <div className="pg-admin-table-wrap pg-admin-ph-member-table">
        <table>
          <thead>
            <tr>
              <th>Sr. No.</th><th>User ID</th><th>User Name</th>
              <th>Completed PH Qty</th><th>Total PH Value</th><th className="pg-admin-ph-expand-heading">PH Details</th>
            </tr>
          </thead>
          <tbody>
            {pagedGroups.pageRows.map((group, groupIndex) => {
              const completed = group.items;
              const total = completed.reduce((sum, item) => sum + Number(item.amount || 0), 0);
              const isExpanded = expandedMember === group.memberId;
              const detailPageSize = ADMIN_PAGE_SIZE;
              const detailPageCount = Math.max(1, Math.ceil(completed.length / detailPageSize));
              const activeDetailPage = Math.min(expandedPage, detailPageCount);
              const detailStart = (activeDetailPage - 1) * detailPageSize;
              const visibleDetails = completed.slice(detailStart, detailStart + detailPageSize);
              const pageNumbers = detailPageCount <= 7
                ? Array.from({ length: detailPageCount }, (_, index) => index + 1)
                : [...new Set([1, activeDetailPage - 1, activeDetailPage, activeDetailPage + 1, detailPageCount])]
                    .filter(pageNumber => pageNumber >= 1 && pageNumber <= detailPageCount)
                    .sort((a, b) => a - b);
              return (
                <React.Fragment key={group.memberId}>
                  <tr className={isExpanded ? "pg-admin-ph-member-row is-expanded" : "pg-admin-ph-member-row"}>
                    <td>{pagedGroups.start + groupIndex + 1}</td>
                    <td><b>{group.memberId}</b></td>
                    <td>{group.memberName}</td>
                    <td>{completed.length}</td>
                    <td>{total.toFixed(2)} USDT</td>
                    <td className="pg-admin-ph-expand-cell">
                      <button
                        type="button"
                        className="pg-admin-ph-expand-button"
                        aria-expanded={isExpanded}
                        onClick={() => {
                          setExpandedMember(isExpanded ? null : group.memberId);
                          setExpandedPage(1);
                        }}
                      >
                        <ChevronDown size={15} className={isExpanded ? "rotated" : ""}/>
                        {isExpanded ? "Hide details" : `View ${completed.length} PH records`}
                      </button>
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr className="pg-admin-ph-expanded-row">
                      <td colSpan={6}>
                        <div className="pg-admin-ph-expanded-content">
                          <div className="pg-admin-ph-expanded-heading">
                            <b>{group.memberName}</b>
                            <span>{group.memberId} · {completed.length} approved PH records</span>
                          </div>
                          <div className="pg-admin-table-wrap pg-admin-ph-detail-table">
                            <table>
                              <thead>
                                <tr>
                                  <th>Sr. No.</th><th>PH ID</th><th>Quantity</th><th>Value</th>
                                  <th>Date &amp; Time (IST)</th><th>GH User ID</th><th>GH User Name</th>
                                  <th>GH Wallet Address</th><th>Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {visibleDetails.map((item, itemIndex) => {
                                  const recipients = Array.isArray(item.ghRecipients) ? item.ghRecipients : [];
                                  const eventDate = item.paymentSentAt || item.approvedAt || item.createdAt;
                                  return (
                                    <tr key={item.id}>
                                      <td>{detailStart + itemIndex + 1}</td>
                                      <td>{item.id}</td>
                                      <td>1 PIN</td>
                                      <td>{Number(item.amount || 0).toFixed(2)} USDT</td>
                                      <td>{eventDate ? new Date(eventDate).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"}</td>
                                      <td>{recipients.length ? recipients.map(r => r.userId).filter(Boolean).join(", ") : "—"}</td>
                                      <td>{recipients.length ? recipients.map(r => r.fullName).filter(Boolean).join(", ") : "Not assigned"}</td>
                                      <td>{recipients.length ? recipients.map(r => r.walletAddress).filter(Boolean).map(address => address.length > 14 ? `${address.slice(0, 5)}…${address.slice(-5)}` : address).join(", ") : "—"}</td>
                                      <td><span className={`pg-admin-pill ${["PAYMENT SENT", "COMPLETED"].includes(String(item.status || "").toUpperCase()) ? "green" : "amber"}`}>{item.status}</span></td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                          {detailPageCount > 1 && (
                            <div className="pg-admin-ph-pagination" aria-label="PH history pages">
                              <span className="pg-admin-ph-page-summary">
                                Showing {detailStart + 1}–{Math.min(detailStart + detailPageSize, completed.length)} of {completed.length} records
                              </span>
                              <div className="pg-admin-ph-page-controls">
                                <button
                                  type="button"
                                  className="pg-admin-ph-page-button"
                                  disabled={activeDetailPage === 1}
                                  onClick={() => setExpandedPage(page => Math.max(1, page - 1))}
                                >Previous</button>
                                {pageNumbers.map((pageNumber, pageIndex) => (
                                  <React.Fragment key={pageNumber}>
                                    {pageIndex > 0 && pageNumber - pageNumbers[pageIndex - 1] > 1 && (
                                      <span className="pg-admin-ph-page-ellipsis">…</span>
                                    )}
                                    <button
                                      type="button"
                                      className={`pg-admin-ph-page-button ${activeDetailPage === pageNumber ? "active" : ""}`}
                                      aria-current={activeDetailPage === pageNumber ? "page" : undefined}
                                      onClick={() => setExpandedPage(pageNumber)}
                                    >{pageNumber}</button>
                                  </React.Fragment>
                                ))}
                                <button
                                  type="button"
                                  className="pg-admin-ph-page-button"
                                  disabled={activeDetailPage === detailPageCount}
                                  onClick={() => setExpandedPage(page => Math.min(detailPageCount, page + 1))}
                                >Next</button>
                              </div>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        {!groups.length && <EmptyState text="No approved PH history records match these filters."/>}
      </div>
      <AdminPagination {...pagedGroups} onChange={pagedGroups.setPage} label="members"/>
    </section>
  );
}

function Stat({ icon: Icon, label, value, note, accent, compact }) {
  return <article className={`pg-admin-stat pg-bl-section ${accent ? "accent pg-bl-accent" : ""} ${compact ? "pg-admin-stat-compact" : ""}`}><div className="pg-admin-stat-top"><span>{label}</span><i><Icon size={19}/></i></div><strong>{value}</strong><small>{note}</small></article>;
}

function MemberTable({ members, onToggle, compact = false }) {
  const paged = usePagination(members, ADMIN_PAGE_SIZE, members.length);
  if (!members.length) return <EmptyState text="No members yet. Register a test member from the member portal."/>;
  return <><div className="pg-admin-table-wrap"><table><thead><tr><th>Member</th><th>Referral Code</th><th>Joined</th><th>Status</th><th>Action</th></tr></thead><tbody>{paged.pageRows.map(member => <tr key={member.id}><td><div className="pg-admin-member-cell"><span>{(member.fullName || "M").slice(0, 1).toUpperCase()}</span><div><b>{member.fullName} {member.isSystemRoot && <span className="pg-admin-pill blue">ADMIN ID · ROOT</span>}</b><small>{member.email}</small></div></div></td><td><code>{member.referralCode}</code></td><td>{member.createdAt ? new Date(member.createdAt).toLocaleDateString() : "—"}</td><td><span className={`pg-admin-pill ${member.status === "active" ? "green" : "red"}`}>{member.status}</span></td><td><button className={`pg-admin-action ${member.status === "active" ? "block" : "unblock"}`} onClick={() => onToggle?.(member, member.status === "active" ? "blocked" : "active")}>{member.status === "active" ? <><Ban size={14}/> Block</> : <><CheckCircle2 size={14}/> Activate</>}</button></td></tr>)}</tbody></table></div><AdminPagination {...paged} onChange={paged.setPage} label="members"/></>;
}

function EmptyModule({ title, subtitle, detail }) {
  return <section className="pg-admin-panel pg-admin-empty-module pg-bl-section"><div className="pg-admin-empty-icon"><CircleDollarSign size={28}/></div><p className="pg-admin-kicker">MODULE IN DEVELOPMENT</p><h2>{title}</h2><p>{subtitle}</p><div className="pg-admin-note">{detail}</div></section>;
}

function EmptyState({ text }) {
  return <div className="pg-admin-empty-state">{text}</div>;
}

const DEPARTMENT_OPTIONS = [
  ["reports", "Overview, Income & Streak Data"],
  ["members", "User Management"],
  ["pin_management", "PIN & Pin Wallet Management"],
  ["system_wallet", "System ID & Wallet"],
  ["ph_requests", "PH History"],
  ["link_swap", "Link Swap Management"],
  ["support", "Support Center & Wallet Change"],
  ["treasury", "Treasury & GH Management"],
  ["system_settings", "System Settings"],
  ["telegram_management", "Telegram Bot Management"],
  ["admin_roles", "Admin Roles (2nd Master Full Access)"]
];
const ALL_DEPARTMENT_KEYS = DEPARTMENT_OPTIONS.map(([key]) => key);

function AdminRolesWorkspace() {
  const [admins, setAdmins] = useState([]);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [departments, setDepartments] = useState([]);
  const [status, setStatus] = useState("active");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const headers = () => ({ ...adminHeaders(), "Content-Type": "application/json" });
  async function load() {
    const r = await fetch(`${API}/admin/roles`, { headers: adminHeaders() });
    const d = await r.json();
    if (!r.ok || !d.success) throw new Error(d.message || "Could not load admins.");
    setAdmins(d.admins || []);
    setTwoFactorRequired(Boolean(d.twoFactorRequired));
  }
  useEffect(() => { load().catch(e => setError(e.message)); }, []);
  function startEdit(a) { setEditing(a); setName(a.name); setEmail(a.email); setPassword(""); setDepartments(a.role === "master_admin" ? [...ALL_DEPARTMENT_KEYS] : (a.departments || [])); setStatus(a.status); setError(""); setNotice(""); }
  function reset() { setEditing(null); setName(""); setEmail(""); setPassword(""); setDepartments([]); setStatus("active"); }
  function toggle(d) {
    setDepartments(old => {
      if (d === "admin_roles") {
        return old.includes("admin_roles") ? old.filter(x => x !== "admin_roles") : [...ALL_DEPARTMENT_KEYS];
      }
      return old.includes(d) ? old.filter(x => x !== d) : [...old, d];
    });
  }
  const allSelected = ALL_DEPARTMENT_KEYS.every(k => departments.includes(k));
  const isCoMasterSelection = allSelected || departments.includes("admin_roles");
  async function save(e) {
    e.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const url = editing ? `${API}/admin/roles/${editing.id}` : `${API}/admin/roles`;
      const payload = {
        name,
        email,
        departments: isCoMasterSelection ? ALL_DEPARTMENT_KEYS : departments,
        role: isCoMasterSelection ? "master_admin" : "department_admin",
        fullMasterAccess: isCoMasterSelection,
        status
      };
      if (!editing || password.trim()) payload.password = password;
      const r = await fetch(url, { method: editing ? "PUT" : "POST", headers: headers(), body: JSON.stringify(payload) });
      const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Could not save admin.");
      setNotice(editing ? "Admin permissions updated." : (isCoMasterSelection ? "2nd Master Admin created with full access to all 16 tabs." : "Department admin created.")); reset(); await load();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  async function handleReset2fa(targetAdmin) {
    if (!window.confirm(`Reset Google Authenticator 2FA for ${targetAdmin.email}? They will scan a new QR code on their next login.`)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await fetch(`${API}/admin/roles/${targetAdmin.id}/reset-2fa`, { method: "POST", headers: headers() });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.message || "Could not reset 2FA.");
      setNotice(d.message || "2FA reset.");
      await load();
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const pagedAdmins = usePagination(admins, ADMIN_PAGE_SIZE, admins.length);
  return <section className="pg-admin-panel pg-admin-full-panel pg-bl-section">
    <div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">ACCESS CONTROL</p><h2>Admin Roles Workspace</h2><p>Create Co-Master or department admins and manage all 16 workspace permissions per account.</p></div><span className="pg-admin-count">{admins.length} admins</span></div>
    {error && <div className="pg-admin-alert">{error}</div>}{notice && <div className="pg-admin-note">{notice}</div>}
    <form onSubmit={save} className="pg-admin-role-form pg-bl-sub">
      <div className="pg-admin-role-grid">
        <label>Admin name<input value={name} onChange={e => setName(e.target.value)} required minLength={2}/></label>
        <label>Email address<input value={email} onChange={e => setEmail(e.target.value)} type="email" required disabled={!!editing}/></label>
        {!editing && <label>Password<input value={password} onChange={e => setPassword(e.target.value)} type="password" minLength={12} required placeholder="At least 12 characters"/></label>}
        {editing && <label>New password (optional)<input value={password} onChange={e => setPassword(e.target.value)} type="password" minLength={12} placeholder="Leave blank to keep current"/></label>}
        {editing && <label>Account status<select value={status} onChange={e => setStatus(e.target.value)}><option value="active">Active</option><option value="disabled">Disabled</option></select></label>}
      </div>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8, margin: "12px 0 8px" }}>
        <b className="pg-admin-role-label" style={{ margin: 0 }}>Assign departments (covers all 16 tabs)</b>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="pg-admin-outline" style={{ padding: "5px 12px", fontSize: 12 }} onClick={() => setDepartments([...ALL_DEPARTMENT_KEYS])}>
            Select All (2nd Master Admin)
          </button>
          <button type="button" className="pg-admin-outline" style={{ padding: "5px 12px", fontSize: 12 }} onClick={() => setDepartments([])}>
            Clear All
          </button>
        </div>
      </div>
      {isCoMasterSelection && (
        <div className="pg-admin-note" style={{ marginBottom: 10 }}>
          <b>2nd Master Admin Mode:</b> This account will have complete access to all 16 Admin Panel tabs and all Master Admin actions (with its own separate login &amp; Google Authenticator 2FA).
        </div>
      )}
      <div className="pg-admin-department-grid">{DEPARTMENT_OPTIONS.map(([key, label]) => <label key={key}><input type="checkbox" checked={departments.includes(key)} onChange={() => toggle(key)}/>{label}</label>)}</div>
      <div className="pg-admin-role-actions"><button className="pg-admin-primary" type="submit" disabled={busy || !departments.length}>{busy ? "Saving..." : editing ? "Save Changes" : (isCoMasterSelection ? "Create 2nd Master Admin" : "Create Department Admin")}</button>{editing && <button type="button" className="pg-admin-outline" onClick={reset}>Cancel</button>}</div>
    </form>
    <div className="pg-admin-table-wrap"><table><thead><tr><th>Admin</th><th>Role &amp; Departments</th><th>2FA</th><th>Status</th><th>Action</th></tr></thead><tbody>{pagedAdmins.pageRows.map(a => <tr key={a.id}><td><b>{a.name}</b><br/><small>{a.email}</small></td><td><span className={`pg-admin-pill ${a.role === "master_admin" ? "green" : "amber"}`} style={{ marginRight: 6 }}>{a.role === "master_admin" ? "2ND MASTER" : "DEPARTMENT"}</span><small>{a.role === "master_admin" ? "All 16 Tabs & Full Actions" : (a.departments || []).map(d => d.replaceAll("_", " ")).join(", ")}</small></td><td><span className={`pg-admin-pill ${a.totp_enabled_at ? "green" : "amber"}`}>{a.totp_enabled_at ? "2FA Active" : (twoFactorRequired ? "Setup on Login" : "2FA Off")}</span></td><td><span className={`pg-admin-pill ${a.status === "active" ? "green" : "red"}`}>{a.status}</span></td><td style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><button className="pg-admin-action" onClick={() => startEdit(a)}>Edit access</button>{a.totp_enabled_at && <button className="pg-admin-action" onClick={() => handleReset2fa(a)} disabled={busy}>Reset 2FA</button>}</td></tr>)}</tbody></table></div>
    <AdminPagination {...pagedAdmins} onChange={pagedAdmins.setPage} label="admins"/>
    <p className="pg-admin-note">Passwords are stored as secure hashes and cannot be viewed after creation. When 2FA is active on the server, each admin sets up their own Google Authenticator QR code on first login.</p>
  </section>;
}

function MetricCard({ label, value, note }) {
  return <Stat icon={CircleDollarSign} label={label} value={value} note={note} compact/>;
}

function ReportDateControls({ from, setFrom, to, setTo, onRefresh, onDownload, busy }) {
  return <div className="pg-admin-toolbar pg-admin-report-toolbar">
    <label className="pg-admin-date"><CalendarDays size={15}/><input type="date" value={from} onChange={e => setFrom(e.target.value)} aria-label="From date"/></label>
    <label className="pg-admin-date"><CalendarDays size={15}/><input type="date" value={to} onChange={e => setTo(e.target.value)} aria-label="To date"/></label>
    <button className="pg-admin-outline" onClick={onRefresh} disabled={busy}>Refresh</button>
    <button className="pg-admin-download" onClick={onDownload} disabled={busy}><Download size={15}/> Download CSV</button>
  </div>;
}

function TreasuryWorkspace() {
  const [data, setData] = useState(null), [from, setFrom] = useState(""), [to, setTo] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function load() {
    setBusy(true); setError("");
    try { const q = new URLSearchParams({ from, to }); const r = await fetch(`${API}/admin/treasury?${q}`, { headers: adminHeaders() }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Unable to load Treasury."); setData(d.treasury); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  useEffect(() => { load(); }, []);
  const n = v => `${Number(v || 0).toFixed(2)} USDT`;
  return <section className="pg-admin-panel pg-admin-full-panel pg-admin-treasury pg-bl-section pg-bl-accent">
    <div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">FINANCIAL CONTROL / LEDGER SUMMARY</p><h2>Treasury</h2><p>Recorded practice inflows, PH volume, PIN purchases, GH payouts and current liability.</p></div><span className="pg-admin-count">IST · 12:00 AM reset</span></div>
    <ReportDateControls from={from} setFrom={setFrom} to={to} setTo={setTo} onRefresh={load} onDownload={() => downloadReport(`/admin/treasury/export.csv?from=${from}&to=${to}`, "peerorbit-treasury-ledger.csv").catch(e => setError(e.message))} busy={busy}/>
    {error && <div className="pg-admin-alert">{error}</div>}
    <div className="pg-admin-stat-grid">
      <MetricCard label="Total Inflow" value={n(data?.totalInflow)} note={`24h: ${n(data?.inflow24h)}`}/>
      <MetricCard label="Total PH Inflow" value={n(data?.totalPHInflow)} note={`24h: ${n(data?.phInflow24h)} · ${data?.totalPHQuantity || 0} PH records`}/>
      <MetricCard label="PIN Purchase Inflow" value={n(data?.totalPinPurchaseInflow)} note={`24h: ${n(data?.pinPurchaseInflow24h)} · ${data?.totalPinPurchaseQuantity || 0} orders`}/>
      <MetricCard label="Total GH Outflow" value={n(data?.totalOutflow)} note={`24h: ${n(data?.totalOutflow24h)} · ${data?.ghPaidQuantity || 0} GH paid`}/>
      <MetricCard label="Funds Available for GH" value={n(data?.fundsAvailableForGH)} note="Estimated recorded inflow less GH paid and reserved transactions"/>
      <MetricCard label="Current GH Liability" value={n(data?.ghLiability)} note={`${data?.ghPendingQuantity || 0} pending GH requests`}/>
      <MetricCard label="Total PH Quantity" value={data?.totalPHQuantity ?? 0} note="PH payment records recorded"/>
      <MetricCard label="Reserved Funds" value={n(data?.reserved)} note="Pending / reserved transaction rows"/>
    </div>
    <div className="pg-admin-note"><ShieldCheck size={17}/>{data?.notice || "Treasury values are calculated from stored records. No real funds are processed in this practice environment."}</div>
    {busy && <p className="pg-admin-empty-state">Loading treasury ledger…</p>}
  </section>;
}

function GHManagementWorkspace() {
  const [data, setData] = useState(null), [from, setFrom] = useState(""), [to, setTo] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [typeFilter, setTypeFilter] = useState("all"), [sortBy, setSortBy] = useState("newest");
  async function load() {
    setBusy(true); setError("");
    try { const q = new URLSearchParams({ from, to }); const r = await fetch(`${API}/admin/gh-management?${q}`, { headers: adminHeaders() }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Unable to load GH Management."); setData(d); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  useEffect(() => { load(); }, []);
  const n = v => `${Number(v || 0).toFixed(2)} USDT`;
  const cards = [["Total GH Paid", data?.summary?.totalPaid], ["Total GH Pending", data?.summary?.totalPending], ["Upcoming GH · 24h", data?.summary?.upcoming24h], ["GH Paid · 24h", data?.summary?.paid24h], ["Working Income GH Paid", data?.summary?.workingIncomePaid], ["System GH Paid", data?.summary?.systemGHPaid], ["PH User GH Paid", data?.summary?.phUserGHPaid]];
  const records = data?.records || [];
  const isSystem = row => Boolean(row.system || row.ghType === "SYSTEM_ID");
  const category = row => isSystem(row) ? "system" : row.ghType === "WORKING_INCOME" ? "working" : "ph";
  const counts = { all: records.length, ph: records.filter(r => category(r) === "ph").length, system: records.filter(r => category(r) === "system").length, working: records.filter(r => category(r) === "working").length };
  const visibleRecords = records.filter(row => typeFilter === "all" || category(row) === typeFilter).slice().sort((a,b) => {
    if (sortBy === "oldest") return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
    if (sortBy === "amount_high") return Number(b.amount || 0) - Number(a.amount || 0);
    if (sortBy === "amount_low") return Number(a.amount || 0) - Number(b.amount || 0);
    if (sortBy === "status") return String(a.status || "").localeCompare(String(b.status || ""));
    return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  });
  const filters = [{id:"all",label:"All GH"},{id:"ph",label:"PH Users GH"},{id:"system",label:"System GH"},{id:"working",label:"Working Income GH"}];
  const pagedGhRecords = usePagination(visibleRecords, ADMIN_PAGE_SIZE, `${typeFilter}|${sortBy}|${from}|${to}`);
  return <section className="pg-admin-panel pg-admin-full-panel pg-bl-section pg-bl-accent-indigo">
    <div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">GH OPERATIONS / PAYOUT TRACKING</p><h2>GH Management</h2><p>Paid, pending and upcoming GH requests with quantity and USDT value.</p></div><span className="pg-admin-count">IST</span></div>
    <ReportDateControls from={from} setFrom={setFrom} to={to} setTo={setTo} onRefresh={load} onDownload={() => downloadReport(`/admin/gh-management/export.csv?from=${from}&to=${to}`, "peerorbit-gh-management.csv").catch(e => setError(e.message))} busy={busy}/>
    {error && <div className="pg-admin-alert">{error}</div>}
    <div className="pg-admin-stat-grid">{cards.map(([label, item]) => <MetricCard key={label} label={label} value={`${item?.quantity ?? 0} · ${n(item?.amount)}`} note="Quantity · recorded USDT value"/>)}</div>
    <div className="pg-admin-panel-head"><div><h3>GH Records</h3><p>Individual requests from the selected date range.</p></div><span className="pg-admin-count">{visibleRecords.length} records</span></div>
    <div className="pg-gh-record-controls">
      <div className="pg-gh-record-filters" role="group" aria-label="Filter GH records">
        {filters.map(filter => <button type="button" key={filter.id} aria-pressed={typeFilter===filter.id} className={typeFilter===filter.id?"active":""} onClick={()=>setTypeFilter(filter.id)}>{filter.label}<b>{counts[filter.id]}</b></button>)}
      </div>
      <label className="pg-gh-record-sort">Sort records
        <select value={sortBy} onChange={e=>setSortBy(e.target.value)}>
          <option value="newest">Latest request first</option><option value="oldest">Oldest request first</option><option value="amount_high">Amount: high to low</option><option value="amount_low">Amount: low to high</option><option value="status">Status</option>
        </select>
      </label>
    </div>
    <div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>GH ID</th><th>Type</th><th>Member UID</th><th>Member Name</th><th>PH User ID / Name</th><th>Wallet Address</th><th>Amount</th><th>Remaining</th><th>Status</th><th>Requested At (IST)</th><th>Eligible At (IST)</th><th>Paid At (IST)</th></tr></thead><tbody>{pagedGhRecords.pageRows.map((row,index)=><tr key={row.id}><td>{pagedGhRecords.start+index+1}</td><td><code>{row.id}</code></td><td>{isSystem(row)?"SYSTEM":row.ghType}</td><td>{row.memberUid}</td><td>{row.memberName}</td><td>{row.phUserName||row.phUserUid?<><b>{row.phUserName||"Member"}</b>{row.phUserUid&&<small className="pg-admin-subline">{row.phUserUid}</small>}</>:"—"}</td><td className="pg-gh-wallet-address">{row.walletAddress || "—"}</td><td>{n(row.amount)}</td><td>{n(row.remaining)}</td><td><span className={`pg-admin-pill ${row.status==="COMPLETED"?"green":row.status==="CANCELLED"?"red":"amber"}`}>{row.status}</span></td><td>{row.createdAt?new Date(row.createdAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"—"}</td><td>{row.eligibleAt?new Date(row.eligibleAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"—"}</td><td>{row.paidAt?new Date(row.paidAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}):"—"}</td></tr>)}</tbody></table>{!busy&&!visibleRecords.length&&<EmptyState text="No GH records found for this filter and date range."/>}</div>
    <AdminPagination {...pagedGhRecords} onChange={pagedGhRecords.setPage} label="GH records"/>
  </section>;
}

function SystemWalletWorkspace() {
  const [profiles, setProfiles] = useState([]), [quantity, setQuantity] = useState("1"), [fullName, setFullName] = useState(""), [addresses, setAddresses] = useState({}), [reportFilter, setReportFilter] = useState({ search: "", from: "", to: "" }), [openAuditId, setOpenAuditId] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  async function load() { setBusy(true); setError(""); try { const r = await fetch(`${API}/admin/system-wallet`, { headers: adminHeaders() }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Unable to load system wallets."); const list = d.profiles || (d.profile ? [d.profile] : []); setProfiles(list); setAddresses(Object.fromEntries(list.map(p => [p.id, p.wallet_address || ""]))); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  useEffect(() => { load(); }, []);
  async function generate(e) { e.preventDefault(); setBusy(true); setError(""); setNotice(""); try { const r = await fetch(`${API}/admin/system-wallet/generate`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ quantity: Number(quantity), fullName }) }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Could not generate System IDs."); setNotice(`${d.generatedCount} System ID(s) generated for ${fullName}.`); setFullName(""); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  async function saveAddress(profile) { setBusy(true); setError(""); setNotice(""); try { const r = await fetch(`${API}/admin/system-wallet/${profile.id}/address`, { method: "PUT", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ walletAddress: addresses[profile.id] || "" }) }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Could not save wallet address."); setNotice(`Wallet address saved for ${profile.public_uid || profile.system_id}.`); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  async function toggle(profile) { setBusy(true); setError(""); setNotice(""); try { const r = await fetch(`${API}/admin/system-wallet/${profile.id}/status`, { method: "PATCH", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ active: !profile.active }) }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "Could not update System ID status."); setNotice(`${profile.public_uid || profile.system_id} ${d.profile.active ? "activated" : "deactivated"}.`); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  const pagedProfiles = usePagination(profiles, ADMIN_PAGE_SIZE, profiles.length);
  const filteredReport = profiles.filter(p => matchesDateAndSearch(p.created_at, null, [p.public_uid || p.system_id, p.full_name || p.name, p.wallet_address], reportFilter));
  const pagedReport = usePagination(filteredReport, ADMIN_PAGE_SIZE, `${reportFilter.search}|${reportFilter.from}|${reportFilter.to}|${filteredReport.length}`);
  return <section className="pg-admin-panel pg-admin-full-panel pg-admin-system-wallet pg-bl-section pg-bl-accent-indigo"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">SYSTEM OPERATIONS / FALLBACK GH RECEIVERS</p><h2>System ID & Wallet Address</h2><p>Create multiple internal receiver accounts. Each receives a unique UID in the same PCH-###### format as registered members.</p></div><span className="pg-admin-count">Admin only · {profiles.length} IDs</span></div>
    <div className="pg-admin-system-warning"><ShieldCheck size={18}/><div><b>Internal system receivers</b><span>System IDs are stored separately from registered members. They cannot log in, sponsor referrals or earn member commissions. Their green system tag remains admin-only.</span></div></div>
    <form className="pg-admin-pin-card pg-bl-sub" onSubmit={generate}><p className="pg-admin-kicker">CREATE SYSTEM RECEIVERS</p><h3>Generate multiple System IDs</h3><label htmlFor="pg-system-id-name">Full name</label><input id="pg-system-id-name" type="text" maxLength="120" value={fullName} onChange={e => setFullName(e.target.value)} placeholder="Enter system receiver full name" required/><label htmlFor="pg-system-id-quantity">Quantity</label><input id="pg-system-id-quantity" type="number" min="1" max="100" value={quantity} onChange={e => setQuantity(e.target.value)} required/><small>Generate 1–100 unique UIDs per request.</small><button className="pg-admin-primary" disabled={busy} type="submit">＋ Generate {quantity || 0} System ID(s)</button></form>
    {error && <div className="pg-admin-alert">{error}</div>}{notice && <div className="pg-admin-success">{notice}</div>}
    <div className="pg-admin-panel-head"><div><h3>System Receiver Inventory</h3><p>Manage each UID and its dedicated BEP-20 wallet.</p></div><button className="pg-admin-outline" onClick={load} disabled={busy}>Refresh</button></div>
    <div className="pg-admin-table-wrap"><table><thead><tr><th>System UID</th><th>Full name</th><th>Wallet address</th><th>Status</th><th>Created</th><th>Actions</th></tr></thead><tbody>{pagedProfiles.pageRows.map(profile => <tr key={profile.id}><td><b>{profile.public_uid || profile.system_id}</b><small className="pg-admin-subline">SYSTEM RECEIVER</small></td><td>{profile.full_name || profile.name || "—"}</td><td><div className="pg-admin-system-input"><input aria-label={`Wallet address for ${profile.public_uid || profile.system_id}`} value={addresses[profile.id] ?? profile.wallet_address ?? ""} onChange={e => setAddresses(old => ({ ...old, [profile.id]: e.target.value }))} placeholder="0x..."/><button className="pg-admin-action" disabled={busy || !(addresses[profile.id] || "").trim()} onClick={() => saveAddress(profile)}>Save</button></div></td><td><span className={`pg-admin-pill ${profile.active && profile.wallet_address ? "green" : "amber"}`}>{profile.active ? (profile.wallet_address ? "ACTIVE" : "ADDRESS PENDING") : "INACTIVE"}</span></td><td>{new Date(profile.created_at).toLocaleString()}</td><td><button className="pg-admin-action" disabled={busy} onClick={() => toggle(profile)}>{profile.active ? "Deactivate" : "Activate"}</button></td></tr>)}</tbody></table>{!profiles.length && <EmptyState text="No system receiver IDs yet. Generate one or more above."/>}</div>
    <AdminPagination {...pagedProfiles} onChange={pagedProfiles.setPage} label="system IDs"/>
    <div className="pg-admin-pin-inventory pg-bl-sub">
      <div className="pg-admin-panel-head"><div><h3>System ID GH &amp; Wallet Audit Report</h3><p>GH received per System ID address, total USDT value, and wallet replacement audit history.</p></div><span className="pg-admin-count">{filteredReport.length} IDs</span></div>
      <DateSearchBar search={reportFilter.search} setSearch={v => setReportFilter(f => ({ ...f, search: v }))} from={reportFilter.from} setFrom={v => setReportFilter(f => ({ ...f, from: v }))} to={reportFilter.to} setTo={v => setReportFilter(f => ({ ...f, to: v }))} onRefresh={load} onDownload={() => exportCsvFile("peerorbit-system-id-gh-report.csv", ["Sr No", "UID", "Name", "Wallet Address", "GH Received Count", "GH Value (USDT)", "Address Changes"], filteredReport.map((p, idx) => [idx + 1, p.public_uid || p.system_id, p.full_name || p.name || "", p.wallet_address || "", p.gh_received_count || 0, Number(p.gh_received_usdt || 0).toFixed(2), (p.addressAudit || []).length]))} placeholder="Search UID, name, wallet address..."/>
      <div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>UID</th><th>Name</th><th>Wallet Address</th><th>GH Received</th><th>Value (USDT)</th><th>Audit Report</th></tr></thead><tbody>{pagedReport.pageRows.map((p, idx) => { const isOpen = openAuditId === p.id; const audits = p.addressAudit || []; return <React.Fragment key={p.id}><tr><td>{pagedReport.start + idx + 1}</td><td><b>{p.public_uid || p.system_id}</b></td><td>{p.full_name || p.name || "—"}</td><td>{p.wallet_address ? <code>{p.wallet_address}</code> : "—"}</td><td><b>{Number(p.gh_received_count || 0)}</b></td><td className="pg-admin-money-green"><b>{Number(p.gh_received_usdt || 0).toFixed(2)} USDT</b></td><td><button type="button" className="pg-admin-action unblock" onClick={() => setOpenAuditId(isOpen ? null : p.id)}>{isOpen ? `Hide Audit (${audits.length}) ▲` : `Audit Report (${audits.length}) ▼`}</button></td></tr>{isOpen && <tr className="pg-admin-inline-detail-row"><td colSpan="7"><div className="pg-admin-income-history pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>Wallet Address Audit · {p.public_uid || p.system_id}</h3><p>History of wallet address additions and replacements.</p></div><button type="button" className="pg-admin-outline" onClick={() => setOpenAuditId(null)}>Close</button></div><div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>Date &amp; Time (IST)</th><th>Old Address</th><th>New Address</th><th>Updated By</th></tr></thead><tbody>{audits.map((a, aIdx) => <tr key={a.id}><td>{aIdx + 1}</td><td>{a.updatedAt ? new Date(a.updatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"}</td><td>{a.oldAddress ? <code>{a.oldAddress}</code> : "First address added"}</td><td>{a.newAddress ? <code>{a.newAddress}</code> : "—"}</td><td>{a.updatedBy || "Admin"}</td></tr>)}</tbody></table>{!audits.length && <EmptyState text="No wallet address replacement records found for this UID yet."/>}</div></div></td></tr>}</React.Fragment>; })}</tbody></table>{!filteredReport.length && <EmptyState text="No System IDs match these filters."/>}</div>
      <AdminPagination {...pagedReport} onChange={pagedReport.setPage} label="system IDs"/>
    </div>
    <div className="pg-admin-note"><ShieldCheck size={17}/> Only active System IDs with a valid wallet address should be selected for system GH matching. Keep a record of the UID used for each GH allocation.</div>
  </section>;
}

function exportCsvFile(filename, headers, rows) {
  const esc = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(","), ...rows.map(r => r.map(esc).join(","))].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function matchesDateAndSearch(dateVal, searchText, searchFields, { search, from, to }) {
  const q = String(search || "").trim().toLowerCase();
  if (q && !searchFields.some(v => String(v ?? "").toLowerCase().includes(q))) return false;
  if (from || to) {
    if (!dateVal) return false;
    const istDate = new Date(dateVal).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    if (from && istDate < from) return false;
    if (to && istDate > to) return false;
  }
  return true;
}

function SystemPinWorkspace() {
  const [quantity, setQuantity] = useState("10"), [assignUser, setAssignUser] = useState(""), [assignQuantity, setAssignQuantity] = useState("1"), [pins, setPins] = useState([]), [generateReport, setGenerateReport] = useState([]), [purchases, setPurchases] = useState([]), [transfers, setTransfers] = useState([]), [pinUsageByMember, setPinUsageByMember] = useState([]), [selectedPinMemberId, setSelectedPinMemberId] = useState(""), [counts, setCounts] = useState({ available: 0, assigned: 0, redeemed: 0, total: 0 }), [generated, setGenerated] = useState([]), [assigned, setAssigned] = useState([]), [verifiedUser,setVerifiedUser] = useState(null), [verifyBusy,setVerifyBusy] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [genFilter, setGenFilter] = useState({ search: "", from: "", to: "" });
  const [purFilter, setPurFilter] = useState({ search: "", from: "", to: "" });
  const [trfFilter, setTrfFilter] = useState({ search: "", from: "", to: "" });
  const [phFilter, setPhFilter] = useState({ search: "", from: "", to: "" });
  const [invFilter, setInvFilter] = useState({ search: "", from: "", to: "" });
  async function load() { try { const [inventoryResponse, purchaseResponse] = await Promise.all([fetch(`${API}/admin/system-pins`, { headers: adminHeaders() }), fetch(`${API}/admin/pin-purchases`, { headers: adminHeaders() })]); const d = await inventoryResponse.json(); const pd = await purchaseResponse.json(); if (!inventoryResponse.ok || !d.success) throw new Error(d.message || "Unable to load PIN inventory."); if (!purchaseResponse.ok || !pd.success) throw new Error(pd.message || "Unable to load PIN purchase history."); setPins(d.pins || []); setGenerateReport(d.generateReport || []); setCounts(d.counts || {}); setPurchases(pd.purchases || []); setTransfers(pd.transfers || []); setPinUsageByMember(pd.pinUsageByMember || []); } catch (e) { setError(e.message); } }
  useEffect(() => { load(); }, []);
  async function generate(e) { e.preventDefault(); setBusy(true); setError(""); setNotice(""); setGenerated([]); try { const r = await fetch(`${API}/admin/system-pins/generate`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ quantity: Number(quantity) }) }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "PIN generation failed."); setGenerated(d.pins || []); setNotice(`${d.generatedCount} free system PIN(s) generated and added to available inventory.`); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  async function verifyAssignUser() { setVerifyBusy(true); setError(""); setNotice(""); setVerifiedUser(null); try { const r=await fetch(`${API}/admin/system-pins/verify-user`,{method:"POST",headers:{"Content-Type":"application/json",...adminHeaders()},body:JSON.stringify({userId:assignUser.trim()})}); const d=await r.json(); if(!r.ok||!d.success||!d.verified) throw new Error(d.message||"User verification failed."); setVerifiedUser({...d.user,lookupValue:assignUser.trim()}); } catch(e) { setError(e.message); } finally { setVerifyBusy(false); } }
  async function assign(e) { e.preventDefault(); if(!verifiedUser||verifiedUser.lookupValue!==assignUser.trim()) { setError("Verify the recipient User ID before sending PINs."); return; } setBusy(true); setError(""); setNotice(""); setAssigned([]); try { const r = await fetch(`${API}/admin/system-pins/assign`, { method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ userId: assignUser, quantity: Number(assignQuantity) }) }); const d = await r.json(); if (!r.ok || !d.success) throw new Error(d.message || "PIN assignment failed."); setAssigned(d.pins || []); setNotice(`${d.assignedCount} PIN(s) assigned to ${d.user.name} (${d.user.userId}).`); await load(); } catch (e) { setError(e.message); } finally { setBusy(false); } }
  const filteredGenerate = generateReport.filter(r => matchesDateAndSearch(r.generated_at, null, [r.generated_by, r.total_pins], genFilter));
  const filteredPurchases = purchases.filter(r => matchesDateAndSearch(r.createdAt, null, [r.id, r.memberId, r.memberName, r.transactionHash, r.practiceReference, r.status], purFilter));
  const filteredTransfers = transfers.filter(r => matchesDateAndSearch(r.transferred_at, null, [r.transfer_id, r.sender_name, r.sender_user_id, r.receiver_name, r.receiver_user_id, r.status], trfFilter));
  const filteredPhMembers = pinUsageByMember.filter(r => matchesDateAndSearch(r.latest_event_at, null, [r.member_name, r.member_user_id, ...(r.pins || []).flatMap(p => [p.pin_id, p.ph_id, p.status])], phFilter));
  const filteredPins = pins.filter(r => matchesDateAndSearch(r.generated_at, null, [r.pin_code, r.status, r.assigned_user_id, r.assigned_user_name], invFilter));
  const paidUserPurchases = purchases.filter(p => /paid|complete|success/i.test(p.status));
  const purchasedPinsTotal = paidUserPurchases.reduce((sum, p) => sum + Number(p.quantity || 0), 0);
  const purchasedPinsValue = paidUserPurchases.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const pagedGenerate = usePagination(filteredGenerate, ADMIN_PAGE_SIZE, `${genFilter.search}|${genFilter.from}|${genFilter.to}|${filteredGenerate.length}`);
  const pagedPurchases = usePagination(filteredPurchases, ADMIN_PAGE_SIZE, `${purFilter.search}|${purFilter.from}|${purFilter.to}|${filteredPurchases.length}`);
  const pagedTransfers = usePagination(filteredTransfers, ADMIN_PAGE_SIZE, `${trfFilter.search}|${trfFilter.from}|${trfFilter.to}|${filteredTransfers.length}`);
  const pagedPinUsage = usePagination(filteredPhMembers, ADMIN_PAGE_SIZE, `${phFilter.search}|${phFilter.from}|${phFilter.to}|${filteredPhMembers.length}`);
  const selectedPinMember = filteredPhMembers.find(m => m.member_id === selectedPinMemberId) || null;
  const pagedMemberPins = usePagination(selectedPinMember?.pins || [], ADMIN_PAGE_SIZE, selectedPinMemberId);
  const pagedPins = usePagination(filteredPins, ADMIN_PAGE_SIZE, `${invFilter.search}|${invFilter.from}|${invFilter.to}|${filteredPins.length}`);
  return <section className="pg-admin-panel pg-admin-full-panel pg-admin-system-pins pg-bl-section pg-bl-accent"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">PIN MANAGEMENT / SYSTEM INVENTORY</p><h2>System PIN Generation</h2><p>Generate free PIN inventory and allocate it directly to a member for controlled P2P distribution.</p></div><span className="pg-admin-count">Admin generated</span></div>
    <div className="pg-admin-stat-grid pg-admin-pin-stats"><Stat icon={ShieldCheck} label="Total Generated" value={counts.total ?? 0} note="All system PIN records"/><Stat icon={Activity} label="Available" value={counts.available ?? 0} note="Ready for assignment"/><Stat icon={Users} label="Assigned" value={counts.assigned ?? 0} note="Sent to members"/><Stat icon={CheckCircle2} label="Redeemed" value={counts.redeemed ?? 0} note="Marked as redeemed"/><Stat icon={Wallet} label="User Purchased PINs" value={`${purchasedPinsTotal} · ${purchasedPinsValue.toFixed(2)} USDT`} note="Total PINs & value purchased by users"/></div>
    <div className="pg-admin-pin-grid"><form className="pg-admin-pin-card pg-bl-sub" onSubmit={generate}><div className="pg-admin-pin-card-icon"><ShieldCheck size={21}/></div><p className="pg-admin-kicker">STEP 01 / CREATE INVENTORY</p><h3>Generate Free PINs</h3><p>Create unique system PIN codes and add them to available inventory.</p><label htmlFor="pg-pin-generate-quantity">Quantity to generate</label><input id="pg-pin-generate-quantity" type="number" min="1" max="10000" value={quantity} onChange={e => setQuantity(e.target.value)} required/><small>Enter any quantity from 1 to 10,000.</small><button className="pg-admin-primary" disabled={busy} type="submit">＋ Generate {quantity || 0} PINs</button></form>
      <form className="pg-admin-pin-card pg-bl-sub" onSubmit={assign}><div className="pg-admin-pin-card-icon gold"><Users size={21}/></div><p className="pg-admin-kicker">STEP 02 / P2P DISTRIBUTION</p><h3>Send PINs to User</h3><p>Assign available system PINs directly to a member using their User ID.</p><label htmlFor="pg-pin-user-id">User ID</label><div className="pg-pin-admin-verify-row"><input id="pg-pin-user-id" value={assignUser} onChange={e => {setAssignUser(e.target.value);setVerifiedUser(null);setAssigned([]);}} placeholder="Enter member User ID" required/><button type="button" className="pg-admin-outline" onClick={verifyAssignUser} disabled={verifyBusy||!assignUser.trim()}>{verifyBusy?"Verifying…":"Verify User"}</button></div>{verifiedUser&&<div className="pg-pin-admin-verified"><CheckCircle2 size={17}/><div><b>{verifiedUser.name}</b><small>{verifiedUser.userId} · {verifiedUser.email}</small></div><span>VERIFIED</span></div>}<label htmlFor="pg-pin-assign-quantity">Quantity to send</label><input id="pg-pin-assign-quantity" type="number" min="1" max="10000" value={assignQuantity} onChange={e => setAssignQuantity(e.target.value)} required/><button className="pg-admin-primary" disabled={busy || !counts.available || !verifiedUser || verifiedUser.lookupValue!==assignUser.trim()} type="submit">Send PINs to User <ArrowUpRight size={16}/></button><small>{counts.available || 0} available PIN(s) in system inventory.</small></form></div>
    {error && <div className="pg-admin-alert">{error}</div>}{notice && <div className="pg-admin-success">{notice}</div>}
    {!!generated.length && <div className="pg-admin-pin-results pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>Newly Generated PINs</h3><p>Copy and retain these codes securely. They are available for assignment.</p></div><button type="button" className="pg-admin-outline" onClick={() => navigator.clipboard?.writeText(generated.map(p => p.pinCode).join("\n"))}>Copy all PINs</button></div><div className="pg-admin-pin-code-list">{generated.map(pin => <code key={pin.id}>{pin.pinCode}</code>)}</div></div>}
    {!!assigned.length && <div className="pg-admin-pin-results pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>Assigned PINs</h3><p>These PINs have been allocated to {assignUser}.</p></div><button type="button" className="pg-admin-outline" onClick={() => navigator.clipboard?.writeText(assigned.join("\n"))}>Copy assigned PINs</button></div><div className="pg-admin-pin-code-list">{assigned.map(pin => <code key={pin}>{pin}</code>)}</div></div>}
    <div className="pg-admin-pin-inventory pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>Admin PIN Generate Report</h3><p>Total system PINs generated per batch with date and time (IST).</p></div><span className="pg-admin-count">{filteredGenerate.length} batches</span></div><DateSearchBar search={genFilter.search} setSearch={v => setGenFilter(f => ({ ...f, search: v }))} from={genFilter.from} setFrom={v => setGenFilter(f => ({ ...f, from: v }))} to={genFilter.to} setTo={v => setGenFilter(f => ({ ...f, to: v }))} onRefresh={load} onDownload={() => exportCsvFile("peerorbit-admin-pin-generate-report.csv", ["Sr No", "Generated By", "Total PINs Generated", "Available", "Assigned", "Redeemed", "Date & Time (IST)"], filteredGenerate.map((r, i) => [i + 1, r.generated_by, r.total_pins, r.available_pins, r.assigned_pins, r.redeemed_pins, r.generated_at ? new Date(r.generated_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : ""]))} placeholder="Search admin email or count..."/><div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>Generated By</th><th>Total PINs Generated</th><th>Available</th><th>Assigned</th><th>Redeemed</th><th>Date &amp; Time (IST)</th></tr></thead><tbody>{pagedGenerate.pageRows.map((row, idx) => <tr key={row.batch_key}><td>{pagedGenerate.start + idx + 1}</td><td>{row.generated_by}</td><td><b>{Number(row.total_pins || 0)}</b></td><td>{Number(row.available_pins || 0)}</td><td>{Number(row.assigned_pins || 0)}</td><td>{Number(row.redeemed_pins || 0)}</td><td>{row.generated_at ? new Date(row.generated_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"}</td></tr>)}</tbody></table>{!filteredGenerate.length && <EmptyState text="No admin PIN generation records match these filters."/>}</div><AdminPagination {...pagedGenerate} onChange={pagedGenerate.setPage} label="batches"/></div>
    <div className="pg-admin-pin-inventory pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>PIN Purchase History</h3><p>One row per purchase transaction, using the same purchase-order records shown in each member's Pin Wallet.</p></div><span className="pg-admin-count">{filteredPurchases.length} records</span></div><DateSearchBar search={purFilter.search} setSearch={v => setPurFilter(f => ({ ...f, search: v }))} from={purFilter.from} setFrom={v => setPurFilter(f => ({ ...f, from: v }))} to={purFilter.to} setTo={v => setPurFilter(f => ({ ...f, to: v }))} onRefresh={load} onDownload={() => exportCsvFile("peerorbit-pin-purchase-history.csv", ["Order ID", "User ID", "User Name", "Quantity", "Amount (USDT)", "Purchase Date (IST)", "Hash / Reference", "Status"], filteredPurchases.map(p => [p.id, p.memberId, p.memberName, p.quantity, p.amount.toFixed(2), p.createdAt ? new Date(p.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "", p.transactionHash || p.practiceReference || "", p.status]))} placeholder="Search Order ID, User ID, name, hash..."/><div className="pg-admin-table-wrap"><table><thead><tr><th>Order ID</th><th>User ID / Name</th><th>Quantity</th><th>Amount</th><th>Purchase Date (IST)</th><th>Hash / Reference</th><th>Status</th></tr></thead><tbody>{pagedPurchases.pageRows.map(purchase => <tr key={purchase.id}><td><code>{purchase.id}</code></td><td><b>{purchase.memberName || "Member"}</b><small className="pg-admin-subline">{purchase.memberId}</small></td><td>{purchase.quantity}</td><td>{purchase.amount.toFixed(2)} USDT</td><td>{purchase.createdAt ? new Date(purchase.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"}</td><td>{purchase.transactionHash && /^0x[a-fA-F0-9]{64}$/.test(purchase.transactionHash) ? <a href={`${EXPLORER_BASE_URL}/tx/${purchase.transactionHash}`} target="_blank" rel="noopener noreferrer">{purchase.transactionHash.slice(0, 7)}…{purchase.transactionHash.slice(-5)}</a> : purchase.practiceReference || "—"}</td><td><span className={`pg-admin-pill ${/paid|complete|success/i.test(purchase.status) ? "green" : "amber"}`}>{purchase.status}</span></td></tr>)}</tbody></table>{!filteredPurchases.length && <EmptyState text="No PIN shop purchases found."/>}</div><AdminPagination {...pagedPurchases} onChange={pagedPurchases.setPage} label="purchases"/></div>
    <div className="pg-admin-pin-inventory pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>PIN Transfer Ledger</h3><p>Both members share the same immutable Transfer ID.</p></div><span className="pg-admin-count">{filteredTransfers.length} transfers</span></div><DateSearchBar search={trfFilter.search} setSearch={v => setTrfFilter(f => ({ ...f, search: v }))} from={trfFilter.from} setFrom={v => setTrfFilter(f => ({ ...f, from: v }))} to={trfFilter.to} setTo={v => setTrfFilter(f => ({ ...f, to: v }))} onRefresh={load} onDownload={() => exportCsvFile("peerorbit-pin-transfer-ledger.csv", ["Transfer ID", "Sender Name", "Sender UID", "Receiver Name", "Receiver UID", "Quantity", "Date & Time (IST)", "Status"], filteredTransfers.map(r => [r.transfer_id, r.sender_name, r.sender_user_id, r.receiver_name, r.receiver_user_id, r.quantity, r.transferred_at ? new Date(r.transferred_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "", r.status]))} placeholder="Search Transfer ID, sender, receiver..."/><div className="pg-admin-table-wrap"><table><thead><tr><th>Transfer ID</th><th>Sender</th><th>Receiver</th><th>Quantity</th><th>Date &amp; Time (IST)</th><th>Status</th></tr></thead><tbody>{pagedTransfers.pageRows.map(row => <tr key={row.transfer_id}><td><code>{row.transfer_id}</code></td><td><b>{row.sender_name}</b><small className="pg-admin-subline">{row.sender_user_id}</small></td><td><b>{row.receiver_name}</b><small className="pg-admin-subline">{row.receiver_user_id}</small></td><td>{row.quantity}</td><td>{row.transferred_at ? new Date(row.transferred_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"}</td><td><span className="pg-admin-pill green">{row.status}</span></td></tr>)}</tbody></table>{!filteredTransfers.length && <EmptyState text="No PIN transfers recorded."/>}</div><AdminPagination {...pagedTransfers} onChange={pagedTransfers.setPage} label="transfers"/></div>
    <div className="pg-admin-pin-inventory pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>PINs Allocated to PH</h3><p>Member-wise PH PIN usage, remaining inventory, and per-PIN allocation details.</p></div><span className="pg-admin-count">{filteredPhMembers.length} members</span></div><DateSearchBar search={phFilter.search} setSearch={v => setPhFilter(f => ({ ...f, search: v }))} from={phFilter.from} setFrom={v => setPhFilter(f => ({ ...f, from: v }))} to={phFilter.to} setTo={v => setPhFilter(f => ({ ...f, to: v }))} onRefresh={load} onDownload={() => exportCsvFile("peerorbit-pins-allocated-to-ph.csv", ["Member Name", "Member UID", "Total PINs Used for PH", "Total PINs in Inventory", "PIN ID", "PH ID", "Allocated Date & Time (IST)", "Status"], filteredPhMembers.flatMap(m => (m.pins || []).map(p => [m.member_name, m.member_user_id, m.total_pins_used, m.inventory_pins, p.pin_id, p.ph_id || "", p.event_at ? new Date(p.event_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "", p.status])))} placeholder="Search Member, UID, PIN ID, PH ID..."/><div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>Member</th><th>Total PINs Used for PH</th><th>Total PINs in Inventory</th><th>Last Allocated (IST)</th><th>Actions</th></tr></thead><tbody>{pagedPinUsage.pageRows.map((row, idx) => { const isOpen = selectedPinMemberId === row.member_id; return <React.Fragment key={row.member_id}><tr><td>{pagedPinUsage.start + idx + 1}</td><td><b>{row.member_name}</b><small className="pg-admin-subline">{row.member_user_id}</small></td><td><b>{Number(row.total_pins_used || 0)}</b></td><td>{Number(row.inventory_pins || 0)}</td><td>{row.latest_event_at ? new Date(row.latest_event_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"}</td><td><button type="button" className="pg-admin-action unblock" onClick={() => setSelectedPinMemberId(isOpen ? "" : row.member_id)}>{isOpen ? "Hide Details ▲" : "View Details ▼"}</button></td></tr>{isOpen && <tr className="pg-admin-inline-detail-row"><td colSpan="6"><div className="pg-admin-income-history pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>PIN Allocation Details · {row.member_name} ({row.member_user_id})</h3><p>Individual PIN IDs allocated to PH requests, timestamps, and consumption status.</p></div><button type="button" className="pg-admin-outline" onClick={() => setSelectedPinMemberId("")}>Close</button></div><div className="pg-admin-table-wrap"><table><thead><tr><th>Sr. No.</th><th>PIN ID</th><th>PH ID</th><th>Allocated Date &amp; Time (IST)</th><th>Status</th></tr></thead><tbody>{pagedMemberPins.pageRows.map((pin, pIdx) => <tr key={`${pin.pin_id}-${pin.ph_id || pIdx}`}><td>{pagedMemberPins.start + pIdx + 1}</td><td><code>{pin.pin_id}</code></td><td>{pin.ph_id || "—"}</td><td>{pin.event_at ? new Date(pin.event_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"}</td><td><span className={`pg-admin-pill ${pin.status === "CONSUMED" ? "green" : pin.status === "BURNED" ? "red" : "amber"}`}>{pin.status}</span></td></tr>)}</tbody></table>{!(row.pins || []).length && <EmptyState text="No PIN allocation records found for this member."/>}</div><AdminPagination {...pagedMemberPins} onChange={pagedMemberPins.setPage} label="PINs"/></div></td></tr>}</React.Fragment>; })}</tbody></table>{!filteredPhMembers.length && <EmptyState text="No PH PIN allocations recorded."/>}</div><AdminPagination {...pagedPinUsage} onChange={pagedPinUsage.setPage} label="members"/></div>
    <div className="pg-admin-pin-inventory pg-bl-sub"><div className="pg-admin-panel-head"><div><h3>Recent System PIN Inventory</h3><p>Latest generated codes and assignment status.</p></div><span className="pg-admin-count">{filteredPins.length} PINs</span></div><DateSearchBar search={invFilter.search} setSearch={v => setInvFilter(f => ({ ...f, search: v }))} from={invFilter.from} setFrom={v => setInvFilter(f => ({ ...f, from: v }))} to={invFilter.to} setTo={v => setInvFilter(f => ({ ...f, to: v }))} onRefresh={load} onDownload={() => exportCsvFile("peerorbit-system-pin-inventory.csv", ["PIN Code", "Status", "Assigned User ID", "Assigned User Name", "Generated (IST)", "Assigned (IST)"], filteredPins.map(p => [p.pin_code, p.status, p.assigned_user_id || "", p.assigned_user_name || "", p.generated_at ? new Date(p.generated_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "", p.assigned_at ? new Date(p.assigned_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : ""]))} placeholder="Search PIN code, status, assigned user..."/><div className="pg-admin-table-wrap"><table><thead><tr><th>PIN Code</th><th>Status</th><th>Assigned User ID</th><th>Generated</th><th>Assigned</th></tr></thead><tbody>{pagedPins.pageRows.map(pin => <tr key={pin.id}><td><code>{pin.pin_code}</code></td><td><span className={`pg-admin-pill ${pin.status === "ASSIGNED" ? "green" : pin.status === "REDEEMED" ? "blue" : "amber"}`}>{pin.status}</span></td><td>{pin.assigned_user_id || "—"}{pin.assigned_user_name && <small className="pg-admin-subline">{pin.assigned_user_name}</small>}</td><td>{new Date(pin.generated_at).toLocaleString()}</td><td>{pin.assigned_at ? new Date(pin.assigned_at).toLocaleString() : "—"}</td></tr>)}</tbody></table>{!filteredPins.length && <EmptyState text="No system-generated PINs yet. Generate a quantity to start the inventory."/>}</div><AdminPagination {...pagedPins} onChange={pagedPins.setPage} label="system PINs"/></div>
    <div className="pg-admin-note"><ShieldCheck size={17}/> Generated PINs are stored separately from paid PIN purchases. Connect the member-side PIN wallet/redemption workflow to this inventory before using assigned PINs as spendable member PINs.</div>
  </section>;
}
