import { API } from "../lib/api";
import React, { useEffect, useMemo, useState } from "react";
import { Activity, ArrowDownRight, ArrowUpRight, Bell, CheckCircle2, ChevronDown, CircleDollarSign, Clock3, LayoutDashboard, LogOut, Menu, Search, ShieldCheck, Users, Wallet, X, Ban, UserCheck, Landmark, Settings, UserPlus, Download, CalendarDays, TrendingUp, ArrowLeftRight } from "lucide-react";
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
      const results = await Promise.all(tasks.map(async ([key,url]) => {
        const response = await fetch(url, { headers: adminHeaders() });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success) throw new Error(data.message || `Admin API request failed (${response.status}).`);
        return [key,data];
      }));
      for (const [key,data] of results) {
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
    if (admin.role !== "master_admin" && admin.role !== "admin") {
      const order = [["reports","Overview"],["members","User Management"],["pin_management","PIN Management"],["ph_requests","PH History"],
  ["link_swap","Link Swap Management"],["treasury","Treasury"],["system_settings","System Settings"]];
      const first = order.find(([key]) => admin.departments?.includes(key));
      if (first) setPage(first[1]);
    }
  }, [admin]);
  useEffect(() => {
    if (admin && (admin.role === "master_admin" || admin.role === "admin" || admin.departments?.includes("treasury"))) {
      fetch(`${API}/admin/treasury`, { headers: adminHeaders() }).then(r => r.json()).then(d => { if (d.success) setTreasury(d.treasury); }).catch(() => {});
    }
  }, [admin]);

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
    `${member.fullName} ${member.email} ${member.referralCode} ${member.sponsorCode} ${member.sponsorName} ${member.userId}`.toLowerCase().includes(search.toLowerCase())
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

  const allNavItems = [
    { name: "Overview", icon: LayoutDashboard, department: "reports" },
    { name: "User Management", icon: Users, department: "members" },
    { name: "User Income Details", icon: TrendingUp, department: "reports" },
    { name: "PIN Management", icon: ShieldCheck, department: "pin_management" },
    { name: "PH History", icon: Activity, department: "ph_requests" },
    { name: "Link Swap Management", icon: ArrowLeftRight, department: "link_swap" },
    { name: "Treasury", icon: Landmark, department: "treasury" },
    { name: "Admin Roles Workspace", icon: UserPlus, department: "admin_roles", masterOnly: true },
    { name: "System Settings", icon: Settings, department: "system_settings" }
  ];
  const navItems = allNavItems.filter(item => admin.role === "master_admin" || admin.role === "admin" || admin.departments?.includes(item.department));

  return (
    <div className="pg-admin-shell">
      <aside className="pg-admin-sidebar">
        <div className="pg-admin-brand"><span className="pg-admin-brand-mark">P</span><div><b>PEER<span>GOLD</span></b><small>ADMIN CONSOLE</small></div></div>
        <div className="pg-admin-nav-label">WORKSPACE</div>
        <nav>{navItems.map(item => {
          const ItemIcon = item.icon;
          return <button key={item.name} className={page === item.name ? "active" : ""} onClick={() => setPage(item.name)}><ItemIcon size={18}/>{item.name}{item.name === "PH History" && requests.length > 0 && <em>{requests.length}</em>}</button>;
        })}</nav>
        <div className="pg-admin-sidebar-bottom"><div className="pg-admin-status"><i/> Neon database connected</div><button onClick={logout}><LogOut size={17}/> Sign out</button></div>
      </aside>

      <main className="pg-admin-main">
        <header className="pg-admin-topbar">
          <div><span className="pg-admin-mobile-brand">PEERGOLD / </span><b>{page}</b><small>Manage your platform operations</small></div>
          <div className="pg-admin-top-right"><span className="pg-admin-mode">DEVELOPMENT MODE</span><button className="pg-admin-icon"><Bell size={18}/></button><div className="pg-admin-avatar">PA</div><div className="pg-admin-admin-name"><b>{admin.name || "Administrator"}</b><small>{admin.role === "master_admin" || admin.role === "admin" ? "Master administrator" : "Department administrator"}</small></div><button className="pg-admin-icon" onClick={logout}><LogOut size={17}/></button></div>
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
            <div className="pg-admin-panel"><div className="pg-admin-panel-head"><div><h3>Recent Members</h3><p>Latest accounts registered in the simulator</p></div><button onClick={() => setPage("User Management")}>View all <ArrowUpRight size={15}/></button></div>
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

        {page === "User Management" && <UserManagementWorkspace members={filteredMembers} search={search} setSearch={setSearch} onToggle={updateMemberStatus} onRefresh={loadData}/>} 
        {page === "User Income Details" && <IncomeWorkspace/>}

        {page === "PIN Management" && <PINManagementWorkspace/>}
        {page === "Link Swap Management" && <LinkSwapWorkspace/>}
        {page === "PH History" && <PHHistoryWorkspace/>}
        {page === "Treasury" && <TreasuryWorkspace treasury={treasury} onRefresh={() => fetch(`${API}/admin/treasury`, { headers: adminHeaders() }).then(r => r.json()).then(d => d.success && setTreasury(d.treasury))}/>}
        {page === "Admin Roles Workspace" && <AdminRolesWorkspace/>}
        {page === "System Settings" && <EmptyModule title="System Settings" subtitle="Platform configuration and operational controls" detail="System-wide settings will be connected here in a controlled, auditable way."/>}
        <footer className="pg-admin-footer">PEERGOLD Admin Console <span>Development simulator · Not for real financial operations</span></footer>
      </main>
    </div>
  );
}

function downloadReport(path, filename) {
  return fetch(`${API}${path}`, { headers: adminHeaders() }).then(async response => {
    if (!response.ok) { const d=await response.json().catch(()=>({})); throw new Error(d.message||"Report download failed."); }
    const blob=await response.blob(); const url=window.URL.createObjectURL(blob); const a=document.createElement("a"); a.href=url; a.download=filename; a.click(); window.URL.revokeObjectURL(url);
  });
}
function DateSearchBar({search,setSearch,from,setFrom,to,setTo,onRefresh,onDownload,placeholder}) {
  return <div className="pg-admin-toolbar pg-admin-report-toolbar"><div className="pg-admin-search"><Search size={17}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder={placeholder}/></div><label className="pg-admin-date"><CalendarDays size={15}/><input type="date" value={from} onChange={e=>setFrom(e.target.value)} aria-label="From date"/></label><label className="pg-admin-date"><CalendarDays size={15}/><input type="date" value={to} onChange={e=>setTo(e.target.value)} aria-label="To date"/></label><button className="pg-admin-outline" onClick={onRefresh}>Refresh</button><button className="pg-admin-download" onClick={onDownload}><Download size={15}/> Download CSV</button></div>
}
function UserManagementWorkspace({members,search,setSearch,onToggle,onRefresh}) {
  const [from,setFrom]=useState(""); const [to,setTo]=useState("");
  const visible=members.filter(m=>(!from||new Date(m.createdAt)>=new Date(`${from}T00:00:00`))&&(!to||new Date(m.createdAt)<new Date(`${to}T23:59:59`)));
  return <section className="pg-admin-panel pg-admin-full-panel pg-admin-glow-blue"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">USER MANAGEMENT / DIRECTORY</p><h2>Member Directory</h2><p>SP User ID, sponsor relationship, joining details and account controls.</p></div><span className="pg-admin-count">{visible.length} members</span></div><DateSearchBar search={search} setSearch={setSearch} from={from} setFrom={setFrom} to={to} setTo={setTo} onRefresh={onRefresh} onDownload={()=>downloadReport(`/admin/members/export.csv?search=${encodeURIComponent(search)}&from=${from}&to=${to}`,'peergold-user-report.csv').catch(()=>{})} placeholder="Search username, SP ID, sponsor..."/><div className="pg-admin-table-wrap"><table><thead><tr><th>Username / Email</th><th>SP User ID</th><th>Sponsor Name / ID</th><th>Joining Date & Time</th><th>Status</th><th>Actions</th></tr></thead><tbody>{visible.map(m=><tr key={m.id}><td><div className="pg-admin-member-cell"><span>{(m.fullName||'M').slice(0,1).toUpperCase()}</span><div><b>{m.fullName}</b><small>{m.email}</small></div></div></td><td><code>{m.userId||m.referralCode}</code></td><td><div><b>{m.sponsorName||'—'}</b><small>{m.sponsorCode||'No sponsor'}</small></div></td><td>{m.createdAt?new Date(m.createdAt).toLocaleString():'—'}</td><td><span className={`pg-admin-pill ${m.status==='active'?'green':'red'}`}>{m.status}</span></td><td><button className={`pg-admin-action ${m.status==='active'?'block':'unblock'}`} onClick={()=>onToggle(m,m.status==='active'?'blocked':'active')}>{m.status==='active'?<><Ban size={14}/> Block</>:<><CheckCircle2 size={14}/> Activate</>}</button></td></tr>)}</tbody></table>{!visible.length&&<EmptyState text="No users match these filters."/>}</div></section>
}
function IncomeWorkspace(){
 const [rows,setRows]=useState([]),[search,setSearch]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[historyUser,setHistoryUser]=useState(''),[history,setHistory]=useState([]);
 async function load(){setBusy(true);setError('');try{const q=new URLSearchParams({search,from,to});const r=await fetch(`${API}/admin/income?${q}`,{headers:adminHeaders()});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||'Unable to load income report.');setRows(d.incomes||[]);}catch(e){setError(e.message);}finally{setBusy(false);}}
 async function openHistory(userId){setHistoryUser(userId);try{const r=await fetch(`${API}/admin/income/${encodeURIComponent(userId)}/history`,{headers:adminHeaders()});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||'Unable to load income history.');setHistory(d.history||[]);}catch(e){setError(e.message);setHistory([]);}}
 useEffect(()=>{load();},[search,from,to]);
 return <section className="pg-admin-panel pg-admin-full-panel pg-admin-glow-green"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">USER FINANCE / INCOME LEDGER</p><h2>User Income Details</h2><p>Claimed and unclaimed income totals calculated from the income ledger.</p></div><span className="pg-admin-count">{rows.length} records</span></div><DateSearchBar search={search} setSearch={setSearch} from={from} setFrom={setFrom} to={to} setTo={setTo} onRefresh={load} onDownload={()=>downloadReport(`/admin/income/export.csv?search=${encodeURIComponent(search)}&from=${from}&to=${to}`,'peergold-income-report.csv').catch(e=>setError(e.message))} placeholder="Search user ID, name or sponsor..."/>{error&&<div className="pg-admin-alert">{error}</div>}<div className="pg-admin-table-wrap"><table><thead><tr><th>User ID / Name</th><th>Sponsor ID / Name</th><th>Total Pins</th><th>Claimed Income</th><th>Unclaimed Income</th><th>Claimed Date & Time</th><th>Status</th><th>Actions</th></tr></thead><tbody>{rows.map((r,i)=><tr key={`${r.userId}-${i}`}><td><b>{r.userName}</b><small className="pg-admin-subline">{r.userId}</small></td><td><b>{r.sponsorName||'—'}</b><small className="pg-admin-subline">{r.sponsorId||'—'}</small></td><td>{r.totalPins}</td><td className="pg-admin-money-green">{r.claimedIncome.toFixed(2)} USDT</td><td className="pg-admin-money-gold">{r.unclaimedIncome.toFixed(2)} USDT</td><td>{r.claimedAt?new Date(r.claimedAt).toLocaleString():'—'}</td><td><span className="pg-admin-pill green">{r.status}</span></td><td><button className="pg-admin-action unblock" onClick={()=>openHistory(r.userId)}>View History</button></td></tr>)}</tbody></table>{busy&&<EmptyState text="Loading income records..."/>}{!busy&&!rows.length&&<EmptyState text="No income ledger records found. Totals remain zero until real income entries are recorded."/>}</div>{historyUser&&<div className="pg-admin-income-history"><div className="pg-admin-panel-head"><div><h3>Income history · {historyUser}</h3><p>Individual income credits and claim records</p></div><button className="pg-admin-outline" onClick={()=>setHistoryUser('')}>Close</button></div><div className="pg-admin-table-wrap"><table><thead><tr><th>Source</th><th>Reference</th><th>Amount</th><th>Earned Date</th><th>Claimed Date</th><th>Status</th></tr></thead><tbody>{history.map(h=><tr key={h.id}><td>{h.sourceType}</td><td>{h.sourceReference||'—'}</td><td>{h.amount.toFixed(2)} USDT</td><td>{new Date(h.earnedAt).toLocaleString()}</td><td>{h.claimedAt?new Date(h.claimedAt).toLocaleString():'—'}</td><td>{h.status}</td></tr>)}</tbody></table>{!history.length&&<EmptyState text="No income history entries exist for this member yet."/>}</div></div>}</section>
}
function PINManagementWorkspace(){
 const [rows,setRows]=useState([]),[error,setError]=useState('');
 async function load(){try{const r=await fetch(`${API}/admin/pins`,{headers:adminHeaders()});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||'Could not load PIN orders.');setRows(d.pins||[]);}catch(e){setError(e.message);}}
 useEffect(()=>{load();},[]);
 return <section className="pg-admin-panel pg-admin-full-panel pg-admin-glow-blue"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">MEMBER OPERATIONS / PIN ORDERS</p><h2>PIN Management</h2><p>PIN order records submitted from member accounts. Practice orders are not paid or activated.</p></div><span className="pg-admin-count">{rows.length} orders</span><button className="pg-admin-outline" onClick={load}>Refresh</button></div>{error&&<div className="pg-admin-alert">{error}</div>}<div className="pg-admin-table-wrap"><table><thead><tr><th>Order ID</th><th>Member</th><th>Quantity</th><th>Amount</th><th>Created</th><th>Status</th><th>Mode</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td><code>{r.id}</code></td><td><b>{r.memberName}</b><small className="pg-admin-subline">{r.email}</small></td><td>{r.quantity}</td><td>{r.amount.toFixed(2)} USDT</td><td>{new Date(r.createdAt).toLocaleString()}</td><td><span className="pg-admin-pill amber">{r.status}</span></td><td><span className="pg-admin-pill blue">{r.practiceMode?'Practice':'Legacy'}</span></td></tr>)}</tbody></table>{!rows.length&&<EmptyState text="No PIN orders have been created yet."/>}</div></section>
}
function LinkSwapWorkspace(){
 const [data,setData]=useState({phRequests:[],ghRequests:[],links:[]}),[audit,setAudit]=useState([]),[phId,setPhId]=useState(''),[ghId,setGhId]=useState(''),[amount,setAmount]=useState(''),[hours,setHours]=useState('24'),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function load(){setError('');try{const [q,a]=await Promise.all([fetch(`${API}/admin/link-swap/queues`,{headers:adminHeaders()}),fetch(`${API}/admin/link-swap/audit`,{headers:adminHeaders()})]);const qd=await q.json(),ad=await a.json();if(!q.ok||!qd.success)throw new Error(qd.message||'Could not load swap queues.');if(!a.ok||!ad.success)throw new Error(ad.message||'Could not load audit history.');setData(qd);setAudit(ad.events||[]);}catch(e){setError(e.message);}}
 useEffect(()=>{load();},[]);
 async function intercept(e){e.preventDefault();setBusy(true);setError('');try{const r=await fetch(`${API}/admin/link-swap/intercept`,{method:'POST',headers:{'Content-Type':'application/json',...adminHeaders()},body:JSON.stringify({phId,ghId,amount,extendHours:Number(hours)})});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||'Could not create link.');setPhId('');setGhId('');setAmount('');await load();}catch(e){setError(e.message);}finally{setBusy(false);}}
 async function sweep(){setBusy(true);try{const r=await fetch(`${API}/admin/link-swap/expiry-sweep`,{method:'POST',headers:{'Content-Type':'application/json',...adminHeaders()},body:JSON.stringify({limit:100})});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||'Expiry sweep failed.');await load();}catch(e){setError(e.message);}finally{setBusy(false);}}
 return <section className="pg-admin-panel pg-admin-full-panel pg-admin-glow-blue"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">P2P OPERATIONS / MATCHING CONTROL</p><h2>Link Swap Management</h2><p>Review approved PH and open GH queues, create manual matches and inspect audit events.</p></div><div className="pg-admin-head-actions"><span className="pg-admin-count">{data.links.length} links</span><button className="pg-admin-outline" onClick={load}>Refresh</button><button className="pg-admin-outline" onClick={sweep} disabled={busy}>Run expiry sweep</button></div></div>{error&&<div className="pg-admin-alert">{error}</div>}
 <div className="pg-admin-stat-grid"><Stat icon={Activity} label="Eligible PH" value={data.phRequests.length} note="Approved PH with unmatched balance"/><Stat icon={Users} label="Open GH" value={data.ghRequests.length} note="GH requests with unmatched balance"/><Stat icon={ArrowLeftRight} label="Active links" value={data.links.filter(x=>['PENDING','SLIP_UPLOADED'].includes(x.status)).length} note="Awaiting member action" accent/></div>
 <form className="pg-admin-role-form" onSubmit={intercept}><h3>Manual Link Intercept</h3><div className="pg-admin-role-grid"><label>PH Request<select required value={phId} onChange={e=>setPhId(e.target.value)}><option value="">Select approved PH</option>{data.phRequests.map(x=><option key={x.id} value={x.id}>{x.id} · {x.member_name} · {x.unmatched_balance} USDT</option>)}</select></label><label>GH Request<select required value={ghId} onChange={e=>setGhId(e.target.value)}><option value="">Select open GH</option>{data.ghRequests.map(x=><option key={x.id} value={x.id}>{x.id} · {x.member_name} · {x.unmatched_balance} USDT</option>)}</select></label><label>Match amount<input required value={amount} onChange={e=>setAmount(e.target.value)} type="number" min="0.000001" step="0.000001" placeholder="USDT"/></label><label>Timer (hours)<input required value={hours} onChange={e=>setHours(e.target.value)} type="number" min="1" max="168"/></label></div><button className="pg-admin-primary" type="submit" disabled={busy||!phId||!ghId||!amount}>{busy?'Processing...':'Create Link Swap'}</button></form>
 <h3 className="pg-admin-section-title">Current PH Queue</h3><QueueTable rows={data.phRequests} kind="PH"/><h3 className="pg-admin-section-title">Current GH Queue</h3><QueueTable rows={data.ghRequests} kind="GH"/><h3 className="pg-admin-section-title">Link History</h3><div className="pg-admin-table-wrap"><table><thead><tr><th>Link</th><th>PH</th><th>GH</th><th>Amount</th><th>Status</th><th>Expires</th><th>Actions</th></tr></thead><tbody>{data.links.map(x=><tr key={x.id}><td>#{x.id}</td><td>{x.ph_id}</td><td>{x.gh_id}</td><td>{Number(x.amount).toFixed(2)} USDT</td><td><span className="pg-admin-pill amber">{x.status}</span></td><td>{new Date(x.expires_at).toLocaleString()}</td><td><div className="pg-admin-row-actions"><button className="pg-admin-action" onClick={async()=>{const newGhId=window.prompt('Enter replacement GH request ID:');if(!newGhId)return;const reason=window.prompt('Reason for receiver swap (optional):')||'';const r=await fetch(`${API}/admin/link-swap/${x.id}/swap-receiver`,{method:'POST',headers:{'Content-Type':'application/json',...adminHeaders()},body:JSON.stringify({newGhId,reason,extendHours:Number(hours)})});const d=await r.json();if(!r.ok)window.alert(d.message||'Receiver swap failed');else load();}}>Swap receiver</button><button className="pg-admin-action" onClick={async()=>{const newPhId=window.prompt('Enter replacement PH request ID:');if(!newPhId)return;const reason=window.prompt('Reason for sender swap (optional):')||'';const r=await fetch(`${API}/admin/link-swap/${x.id}/swap-sender`,{method:'POST',headers:{'Content-Type':'application/json',...adminHeaders()},body:JSON.stringify({newPhId,reason,extendHours:Number(hours)})});const d=await r.json();if(!r.ok)window.alert(d.message||'Sender swap failed');else load();}}>Swap sender</button></div></td></tr>)}</tbody></table>{!data.links.length&&<EmptyState text="No links created yet."/>}</div>
 <h3 className="pg-admin-section-title">Audit History</h3><div className="pg-admin-table-wrap"><table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Link</th><th>Details</th></tr></thead><tbody>{audit.map(x=><tr key={x.id}><td>{new Date(x.created_at).toLocaleString()}</td><td>{x.actor_email}</td><td>{x.action}</td><td>{x.link_id||'—'}</td><td><code>{JSON.stringify(x.details)}</code></td></tr>)}</tbody></table>{!audit.length&&<EmptyState text="No swap audit events yet."/>}</div></section>
}
function QueueTable({rows,kind}){return <div className="pg-admin-table-wrap"><table><thead><tr><th>Request</th><th>Member</th><th>Original Amount</th><th>Unmatched</th><th>Status</th><th>Created</th></tr></thead><tbody>{rows.map(x=><tr key={x.id}><td><code>{x.id}</code></td><td>{x.member_name}<small className="pg-admin-subline">{x.user_code||x.member_id}</small></td><td>{Number(kind==='PH'?x.amount:x.requested_amount).toFixed(2)} USDT</td><td className="pg-admin-money-green">{Number(x.unmatched_balance).toFixed(2)} USDT</td><td>{x.status}</td><td>{new Date(x.created_at).toLocaleString()}</td></tr>)}</tbody></table>{!rows.length&&<EmptyState text={`No eligible ${kind} requests in queue.`}/>}</div>}

function PHHistoryWorkspace(){
 const [rows,setRows]=useState([]),[search,setSearch]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[status,setStatus]=useState(''),[error,setError]=useState('');
 async function load(){try{const q=new URLSearchParams({search,from,to,status});const r=await fetch(`${API}/admin/ph-requests?${q}`,{headers:adminHeaders()});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||'Unable to load PH history.');setRows(d.requests||[]);}catch(e){setError(e.message);}}
 useEffect(()=>{load();},[search,from,to,status]);
 return <section className="pg-admin-panel pg-admin-full-panel pg-admin-glow-amber"><div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">PH MANAGEMENT / TRANSACTION HISTORY</p><h2>PH History</h2><p>Track request creation, approval and recipient information.</p></div><span className="pg-admin-count">{rows.length} requests</span></div><DateSearchBar search={search} setSearch={setSearch} from={from} setFrom={setFrom} to={to} setTo={setTo} onRefresh={load} onDownload={()=>downloadReport(`/admin/ph-requests/export.csv?search=${encodeURIComponent(search)}&from=${from}&to=${to}&status=${encodeURIComponent(status)}`,'peergold-ph-history.csv').catch(e=>setError(e.message))} placeholder="Search requester, recipient or PH ID..."/><div className="pg-admin-filter-row"><label>Status <select value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option><option>Pending</option><option>Pending Approval</option><option>Confirmed</option><option>Approved</option><option>Rejected By Admin</option></select></label></div>{error&&<div className="pg-admin-alert">{error}</div>}<div className="pg-admin-table-wrap"><table><thead><tr><th>PH User ID / Name</th><th>PH Created</th><th>Confirmed / Approved</th><th>Sent To User</th><th>Amount</th><th>Status</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td><b>{r.memberName||'Member'}</b><small className="pg-admin-subline">{r.memberId}</small><small className="pg-admin-subline">{r.id}</small></td><td>{r.createdAt?new Date(r.createdAt).toLocaleString():'—'}</td><td>{r.approvedAt?new Date(r.approvedAt).toLocaleString():'—'}</td><td><b>{r.recipientName||'—'}</b><small className="pg-admin-subline">{r.recipientUserId||'Recipient not assigned'}</small></td><td>{r.amount.toFixed(2)} USDT</td><td><span className={`pg-admin-pill ${/reject/i.test(r.status)?'red':/confirm|approv/i.test(r.status)?'green':'amber'}`}>{/Pending Approval|pending/i.test(r.status)?'Pending':/Approved|Confirmed/i.test(r.status)?'Confirmed':r.status}</span>{r.status==='Pending Approval'&&<div className="pg-admin-row-actions"><button className="pg-admin-action unblock" onClick={async()=>{const address=window.prompt('Practice recipient wallet address (test only):');if(!address)return;const response=await fetch(`${API}/admin/ph-requests/${encodeURIComponent(r.id)}/decision`,{method:'PATCH',headers:{'Content-Type':'application/json',...adminHeaders()},body:JSON.stringify({decision:'approve',address})});const data=await response.json();if(!response.ok)window.alert(data.message||'Approval failed');else load();}}>Approve</button><button className="pg-admin-action block" onClick={async()=>{const reason=window.prompt('Rejection reason (optional):')||'';const response=await fetch(`${API}/admin/ph-requests/${encodeURIComponent(r.id)}/decision`,{method:'PATCH',headers:{'Content-Type':'application/json',...adminHeaders()},body:JSON.stringify({decision:'reject',reason})});const data=await response.json();if(!response.ok)window.alert(data.message||'Rejection failed');else load();}}>Reject</button></div>}</td></tr>)}</tbody></table>{!rows.length&&<EmptyState text="No PH history records match these filters."/>}</div></section>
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


const DEPARTMENT_OPTIONS = [
  ["members","User Management"],["pin_management","PIN Management"],["ph_requests","PH History"],
  ["link_swap","Link Swap Management"],
  ["treasury","Treasury"],["reports","Reports & Analytics"],["system_settings","System Settings"]
];
function AdminRolesWorkspace() {
  const [admins,setAdmins]=useState([]);
  const [editing,setEditing]=useState(null);
  const [name,setName]=useState("");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [departments,setDepartments]=useState([]);
  const [status,setStatus]=useState("active");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const headers=()=>({...adminHeaders(),"Content-Type":"application/json"});
  async function load(){const r=await fetch(`${API}/admin/roles`,{headers:adminHeaders()});const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||"Could not load admins.");setAdmins(d.admins);}
  useEffect(()=>{load().catch(e=>setError(e.message));},[]);
  function startEdit(a){setEditing(a);setName(a.name);setEmail(a.email);setPassword("");setDepartments(a.departments||[]);setStatus(a.status);}
  function reset(){setEditing(null);setName("");setEmail("");setPassword("");setDepartments([]);setStatus("active");}
  function toggle(d){setDepartments(old=>old.includes(d)?old.filter(x=>x!==d):[...old,d]);}
  async function save(e){
    e.preventDefault();setBusy(true);setError("");setNotice("");
    try{
      const url=editing?`${API}/admin/roles/${editing.id}`:`${API}/admin/roles`;
      const r=await fetch(url,{method:editing?"PUT":"POST",headers:headers(),body:JSON.stringify({name,email,password,departments,status})});
      const d=await r.json();if(!r.ok||!d.success)throw new Error(d.message||"Could not save admin.");
      setNotice(editing?"Admin permissions updated.":"Department admin created.");reset();await load();
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <section className="pg-admin-panel pg-admin-full-panel">
    <div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">ACCESS CONTROL</p><h2>Admin Roles Workspace</h2><p>Create department admins and manage multiple department permissions per account.</p></div><span className="pg-admin-count">{admins.length} admins</span></div>
    {error&&<div className="pg-admin-alert">{error}</div>}{notice&&<div className="pg-admin-note">{notice}</div>}
    <form onSubmit={save} className="pg-admin-role-form">
      <div className="pg-admin-role-grid">
        <label>Admin name<input value={name} onChange={e=>setName(e.target.value)} required minLength={2}/></label>
        <label>Email address<input value={email} onChange={e=>setEmail(e.target.value)} type="email" required disabled={!!editing}/></label>
        {!editing&&<label>Temporary password<input value={password} onChange={e=>setPassword(e.target.value)} type="password" minLength={12} required placeholder="At least 12 characters"/></label>}
        {editing&&<label>Account status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="active">Active</option><option value="disabled">Disabled</option></select></label>}
      </div>
      <b className="pg-admin-role-label">Assign departments</b>
      <div className="pg-admin-department-grid">{DEPARTMENT_OPTIONS.map(([key,label])=><label key={key}><input type="checkbox" checked={departments.includes(key)} onChange={()=>toggle(key)}/>{label}</label>)}</div>
      <div className="pg-admin-role-actions"><button className="pg-admin-primary" type="submit" disabled={busy||!departments.length}>{busy?"Saving...":editing?"Save Changes":"Create Department Admin"}</button>{editing&&<button type="button" className="pg-admin-outline" onClick={reset}>Cancel</button>}</div>
    </form>
    <div className="pg-admin-table-wrap"><table><thead><tr><th>Admin</th><th>Departments</th><th>Status</th><th>Action</th></tr></thead><tbody>{admins.map(a=><tr key={a.id}><td><b>{a.name}</b><br/><small>{a.email}</small></td><td>{(a.departments||[]).map(d=>d.replaceAll("_"," ")).join(", ")}</td><td><span className={`pg-admin-pill ${a.status==="active"?"green":"red"}`}>{a.status}</span></td><td><button className="pg-admin-action" onClick={()=>startEdit(a)}>Edit access</button></td></tr>)}</tbody></table></div>
    <p className="pg-admin-note">Passwords are stored as secure hashes and cannot be viewed after creation. To change a password, use a separate password-reset workflow.</p>
  </section>;
}
function TreasuryWorkspace({treasury,onRefresh}) {
  return <section className="pg-admin-panel pg-admin-full-panel">
    <div className="pg-admin-panel-head"><div><p className="pg-admin-kicker">FINANCIAL CONTROL</p><h2>Treasury</h2><p>Monitor recorded inflows, outflows and reserved transactions.</p></div><button className="pg-admin-outline" onClick={onRefresh}>Refresh</button></div>
    <div className="pg-admin-stat-grid">
      <Stat icon={ArrowDownRight} label="Total Inflow" value={`${Number(treasury?.totalInflow||0).toFixed(2)} USDT`} note="Completed recorded deposits"/>
      <Stat icon={ArrowUpRight} label="Total Outflow" value={`${Number(treasury?.totalOutflow||0).toFixed(2)} USDT`} note="Completed recorded withdrawals"/>
      <Stat icon={CircleDollarSign} label="Reserved Funds" value={`${Number(treasury?.reserved||0).toFixed(2)} USDT`} note="Pending / reserved transactions" accent/>
    </div>
    <div className="pg-admin-note"><ShieldCheck size={17}/>{treasury?.notice||"Treasury figures are based on recorded transaction rows. Available balance must not be inferred until a reconciled ledger is implemented."}</div>
    <p className="pg-admin-empty-state">Deposit and withdrawal transaction tables, approvals and reconciliation controls will be connected as their backend ledger workflows are implemented.</p>
  </section>;
}
