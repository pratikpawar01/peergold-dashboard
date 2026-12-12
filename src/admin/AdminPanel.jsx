import { API } from "../lib/api";
import React, { useEffect, useMemo, useState } from "react";
import { Activity, ArrowDownRight, ArrowUpRight, Bell, CheckCircle2, ChevronDown, CircleDollarSign, Clock3, LayoutDashboard, LogOut, Menu, Search, ShieldCheck, Users, Wallet, X, Ban, UserCheck } from "lucide-react";
import "./AdminPanel.css";

const IS_DEV = import.meta.env.DEV;
const DEMO_EMAIL = "admin@peergold.test";
const DEMO_PASSWORD = "admin123";
const adminHeaders = () => {
  try {
    const saved = JSON.parse(sessionStorage.getItem("pg-admin-session") || "null");
    return saved?.token ? { Authorization: `Bearer ${saved.token}` } : {};
  } catch { return {}; }
};

export default function AdminPanel() {
  const [admin, setAdmin] = useState(() => {
    try { const saved = JSON.parse(sessionStorage.getItem("pg-admin-session") || "null"); return saved?.token ? saved : null; } catch { return null; }
  });
  const [email, setEmail] = useState(IS_DEV ? DEMO_EMAIL : "");
  const [password, setPassword] = useState(IS_DEV ? DEMO_PASSWORD : "");
  const [error, setError] = useState("");
  const [page, setPage] = useState("Overview");
  const [stats, setStats] = useState(null);
  const [members, setMembers] = useState([]);
  const [requests, setRequests] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);

  async function loadData() {
    setLoading(true);
    try {
      const [overviewRes, memberRes, phRes] = await Promise.all([
        fetch(`${API}/admin/overview`, { headers: adminHeaders() }),
        fetch(`${API}/admin/members`, { headers: adminHeaders() }),
        fetch(`${API}/admin/ph-requests`, { headers: adminHeaders() })
      ]);
      if (![overviewRes, memberRes, phRes].every((response) => response.ok)) {
        const failed = [overviewRes, memberRes, phRes].find((response) => !response.ok);
        throw new Error(`Admin API request failed (${failed.status}). Check the backend deployment and admin session.`);
      }
      const [overview, memberData, phData] = await Promise.all([overviewRes.json(), memberRes.json(), phRes.json()]);
      if (overview.success) setStats(overview.stats);
      if (memberData.success) setMembers(memberData.members);
      if (phData.success) setRequests(phData.requests);
    } catch (e) {
      setError(e?.message || "Backend unavailable. Check the API connection.");
    } finally { setLoading(false); }
  }

  useEffect(() => { if (admin) loadData(); }, [admin]);

  async function handleLogin(event) {
    event.preventDefault();
    setError("");
    try {
      const response = await fetch(`${API}/admin/login`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      const responseText = await response.text();
      let data = {};
      try { data = responseText ? JSON.parse(responseText) : {}; } catch {
        throw new Error(`Admin API returned a non-JSON response (HTTP ${response.status}). This usually means the Vercel API route was not reached.`);
      }
      if (!response.ok || !data.success || !data.token) {
        setError(data.message || `Admin sign in failed (HTTP ${response.status}).`);
        return;
      }
      const adminSession = { ...data.admin, token: data.token };
      sessionStorage.setItem("pg-admin-session", JSON.stringify(adminSession));
      setAdmin(adminSession);
    } catch (loginError) {
      setError(loginError?.message || "Unable to reach the admin API. Check the deployed /api/admin/login route.");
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
    sessionStorage.removeItem("pg-admin-session");
    setAdmin(null);
    window.location.href = "/";
  }

  const filteredMembers = useMemo(() => members.filter(member =>
    `${member.fullName} ${member.email} ${member.referralCode}`.toLowerCase().includes(search.toLowerCase())
  ), [members, search]);

  if (!admin) return (
    <main className="pg-admin-login">
      <form className="pg-admin-login-card" onSubmit={handleLogin}>
        <div className="pg-admin-logo"><ShieldCheck size={25}/></div>
        <p className="pg-admin-kicker">PEERGOLD CONTROL CENTRE</p>
        <h1>Admin Portal</h1>
        <p className="pg-admin-muted">{IS_DEV ? "Sign in to manage the development simulator." : "Sign in with your authorized production administrator credentials."}</p>
        <label>Email address</label>
        <input value={email} onChange={e => setEmail(e.target.value)} type="email" required/>
        <label>Password</label>
        <input value={password} onChange={e => setPassword(e.target.value)} type="password" required/>
        {error && <div className="pg-admin-error">{error}</div>}
        <button className="pg-admin-primary" type="submit">Enter Admin Panel <ArrowUpRight size={17}/></button>
        {IS_DEV && <div className="pg-admin-demo"><b>Development demo access</b><span>{DEMO_EMAIL}</span><span>{DEMO_PASSWORD}</span></div>}
        <a className="pg-admin-back" href="/">← Back to Member Portal</a>
      </form>
    </main>
  );

  const navItems = [
    { name: "Overview", icon: LayoutDashboard },
    { name: "Members", icon: Users },
    { name: "PIN Management", icon: ShieldCheck },
    { name: "PH Requests", icon: Activity },
    { name: "Wallet & Finance", icon: Wallet }
  ];

  return (
    <div className="pg-admin-shell">
      <aside className="pg-admin-sidebar">
        <div className="pg-admin-brand"><span className="pg-admin-brand-mark">P</span><div><b>PEER<span>GOLD</span></b><small>ADMIN CONSOLE</small></div></div>
        <div className="pg-admin-nav-label">WORKSPACE</div>
        <nav>{navItems.map(item => {
          const ItemIcon = item.icon;
          return <button key={item.name} className={page === item.name ? "active" : ""} onClick={() => setPage(item.name)}><ItemIcon size={18}/>{item.name}{item.name === "PH Requests" && requests.length > 0 && <em>{requests.length}</em>}</button>;
        })}</nav>
        <div className="pg-admin-sidebar-bottom"><div className="pg-admin-status"><i/> Neon database connected</div><button onClick={logout}><LogOut size={17}/> Sign out</button></div>
      </aside>

      <main className="pg-admin-main">
        <header className="pg-admin-topbar">
          <div><span className="pg-admin-mobile-brand">PEERGOLD / </span><b>{page}</b><small>Manage your platform operations</small></div>
          <div className="pg-admin-top-right"><span className="pg-admin-mode">DEVELOPMENT MODE</span><button className="pg-admin-icon"><Bell size={18}/></button><div className="pg-admin-avatar">PA</div><div className="pg-admin-admin-name"><b>Platform Admin</b><small>Super administrator (demo)</small></div><button className="pg-admin-icon" onClick={logout}><LogOut size={17}/></button></div>
        </header>

        {error && <div className="pg-admin-alert">{error}<button onClick={() => setError("")}><X size={15}/></button></div>}

        {page === "Overview" && <>
          <section className="pg-admin-welcome"><div><p className="pg-admin-kicker">OVERVIEW / DASHBOARD</p><h1>Good to see you, Admin.</h1><p>Here's what's happening across your PEERGOLD simulator today.</p></div><button onClick={loadData} className="pg-admin-outline">↻ Refresh data</button></section>
          <section className="pg-admin-stat-grid">
            <Stat icon={Users} label="Total Members" value={stats?.totalMembers ?? "—"} note="Registered simulator users"/>
            <Stat icon={UserCheck} label="Active Members" value={stats?.activeMembers ?? "—"} note="Accounts currently active" trend="positive"/>
            <Stat icon={ShieldCheck} label="PINs Purchased" value={stats?.totalPins ?? "0"} note="Recorded in simulator"/>
            <Stat icon={Clock3} label="Pending PH" value={stats?.pendingPH ?? "0"} note="Awaiting admin action" accent/>
          </section>
          <section className="pg-admin-panel-grid">
            <div className="pg-admin-panel"><div className="pg-admin-panel-head"><div><h3>Recent Members</h3><p>Latest accounts registered in the simulator</p></div><button onClick={() => setPage("Members")}>View all <ArrowUpRight size={15}/></button></div>
              <MemberTable members={(stats?.recentMembers || []).slice(0,5)} compact onToggle={updateMemberStatus}/></div>
            <div className="pg-admin-panel pg-admin-quick"><div className="pg-admin-panel-head"><div><h3>Platform Snapshot</h3><p>Current development environment</p></div></div>
              <div className="pg-admin-snapshot"><span>System mode</span><b className="pg-admin-green">SIMULATION</b></div>
              <div className="pg-admin-snapshot"><span>Data storage</span><b>Neon PostgreSQL</b></div>
              <div className="pg-admin-snapshot"><span>Pending withdrawals</span><b>{stats?.pendingWithdrawals ?? 0}</b></div>
              <div className="pg-admin-snapshot"><span>Blocked members</span><b>{stats?.blockedMembers ?? 0}</b></div>
              <div className="pg-admin-note"><ShieldCheck size={17}/> No real funds or blockchain transfers are processed in this environment.</div>
            </div>
          </section>
        </>}

        {page === "Members" && <section className="pg-admin-panel pg-admin-full-panel"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">USER MANAGEMENT</p><h2>Members</h2><p>Search accounts and manage their simulator access.</p></div><span className="pg-admin-count">{members.length} members</span></div><div className="pg-admin-toolbar"><div className="pg-admin-search"><Search size={17}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, email or referral code"/></div><button className="pg-admin-outline" onClick={loadData}>Refresh</button></div><MemberTable members={filteredMembers} onToggle={updateMemberStatus}/></section>}

        {page === "PIN Management" && <EmptyModule title="PIN Management" subtitle="PIN inventory and purchase monitoring" detail="The member PIN purchase flow will be connected to this admin module in the next integration stage."/>}
        {page === "PH Requests" && <section className="pg-admin-panel pg-admin-full-panel"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">PAYMENT HANDLING</p><h2>PH Requests</h2><p>Review member PH requests and their approval status.</p></div><span className="pg-admin-count">{requests.length} requests</span></div>{requests.length === 0 ? <EmptyState text="No PH requests have reached the backend yet. We'll connect the member PH workflow next."/> : <div className="pg-admin-table-wrap"><table><thead><tr><th>Request ID</th><th>Member</th><th>Amount</th><th>Status</th><th>Requested</th></tr></thead><tbody>{requests.map(r => <tr key={r.id}><td>{r.id}</td><td>{r.memberName || "Member"}</td><td>{Number(r.amount || 0).toFixed(2)} USDT</td><td><span className="pg-admin-pill">{r.status}</span></td><td>{r.createdAt ? new Date(r.createdAt).toLocaleString() : "—"}</td></tr>)}</tbody></table></div>}</section>}
        {page === "Wallet & Finance" && <EmptyModule title="Wallet & Finance" subtitle="Financial operations and transaction oversight" detail="The ledger, collective rewards and withdrawal approval controls will be added after PIN and PH workflows are connected."/>}
        <footer className="pg-admin-footer">PEERGOLD Admin Console <span>Development simulator · Not for real financial operations</span></footer>
      </main>
    </div>
  );
}

function Stat({ icon: Icon, label, value, note, accent }) {
  return <article className={`pg-admin-stat ${accent ? "accent" : ""}`}><div className="pg-admin-stat-top"><span>{label}</span><i><Icon size={19}/></i></div><strong>{value}</strong><small>{note}</small></article>;
}
function MemberTable({ members, onToggle, compact = false }) {
  if (!members.length) return <EmptyState text="No members yet. Register a test member from the member portal." />;
  return <div className="pg-admin-table-wrap"><table><thead><tr><th>Member</th><th>Referral Code</th><th>Joined</th><th>Status</th><th>Action</th></tr></thead><tbody>{members.map(member => <tr key={member.id}><td><div className="pg-admin-member-cell"><span>{(member.fullName || "M").slice(0,1).toUpperCase()}</span><div><b>{member.fullName}</b><small>{member.email}</small></div></div></td><td><code>{member.referralCode}</code></td><td>{member.createdAt ? new Date(member.createdAt).toLocaleDateString() : "—"}</td><td><span className={`pg-admin-pill ${member.status === "active" ? "green" : "red"}`}>{member.status}</span></td><td><button className={`pg-admin-action ${member.status === "active" ? "block" : "unblock"}`} onClick={() => onToggle?.(member, member.status === "active" ? "blocked" : "active")}>{member.status === "active" ? <><Ban size={14}/> Block</> : <><CheckCircle2 size={14}/> Activate</>}</button></td></tr>)}</tbody></table></div>;
}
function EmptyModule({ title, subtitle, detail }) { return <section className="pg-admin-panel pg-admin-empty-module"><div className="pg-admin-empty-icon"><CircleDollarSign size={28}/></div><p className="pg-admin-kicker">MODULE IN DEVELOPMENT</p><h2>{title}</h2><p>{subtitle}</p><div className="pg-admin-note">{detail}</div></section>; }
function EmptyState({ text }) { return <div className="pg-admin-empty-state">{text}</div>; }
