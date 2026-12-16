import React, { useCallback, useEffect, useMemo, useState } from "react";
import { API } from "../lib/api";
import { ArrowLeftRight, RefreshCw, Search, ShieldCheck, Clock3, Users, Wallet, AlertTriangle, X, CheckCircle2, FileText, Link2 } from "lucide-react";
import "./LinkSwapWorkspace.css";

const headers = () => {
  try { const s = JSON.parse(sessionStorage.getItem("pg-admin-session") || "null"); return s?.token ? { Authorization: `Bearer ${s.token}` } : {}; }
  catch { return {}; }
};
const money = n => `${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })} USDT`;
const date = v => v ? new Date(v).toLocaleString() : "—";
const dateOnly = v => v ? new Date(v).toLocaleDateString() : "—";
const time = v => v ? new Date(v).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—";
const short = v => String(v || "").length > 14 ? `${String(v).slice(0, 8)}…${String(v).slice(-4)}` : (v || "—");

export default function LinkSwapWorkspace() {
  const [tab, setTab] = useState("links");
  const [data, setData] = useState({ phRequests: [], ghRequests: [], links: [] });
  const [logs, setLogs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [ghTypeFilter, setGhTypeFilter] = useState("all");
  const [selectedPh, setSelectedPh] = useState([]);
  const [selectedGh, setSelectedGh] = useState([]);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({ phId: "", ghId: "", amount: "", newGhId: "", newPhId: "", reason: "", extendHours: "24", blockOldSender: false });

  const request = useCallback(async (path, options = {}) => {
    const response = await fetch(`${API}${path}`, { ...options, headers: { ...headers(), ...(options.body ? { "Content-Type": "application/json" } : {}), ...(options.headers || {}) } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.success === false) throw new Error(body.message || `Request failed (${response.status})`);
    return body;
  }, []);

  const load = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const [queues, audit] = await Promise.all([
        request("/admin/link-swap/queues?phLimit=200&ghLimit=200"),
        request("/admin/link-swap/audit")
      ]);
      setData({ phRequests: queues.phRequests || [], ghRequests: queues.ghRequests || [], links: queues.links || [] });
      setLogs(audit.events || []);
    } catch (e) { setError(e.message || "Unable to load Link Swap data."); }
    finally { setBusy(false); }
  }, [request]);

  useEffect(() => { load(); }, [load]);
  const openPh = useMemo(() => data.phRequests.reduce((s, x) => s + Number(x.unmatched_balance || 0), 0), [data.phRequests]);
  const openGh = useMemo(() => data.ghRequests.reduce((s, x) => s + Number(x.unmatched_balance || 0), 0), [data.ghRequests]);
  const activeLinks = data.links.filter(x => ["PENDING", "SLIP_UPLOADED"].includes(String(x.status).toUpperCase())).length;
  const actionNeeded = data.links.filter(x => ["EXPIRED", "DISPUTED"].includes(String(x.status).toUpperCase())).length;
  const matches = rows => rows.filter(x => JSON.stringify(x).toLowerCase().includes(search.toLowerCase()));

  function startModal(kind, link = null) {
    setForm({ phId: "", ghId: "", amount: link?.amount ? String(link.amount) : "", newGhId: "", newPhId: "", reason: "", extendHours: "24", blockOldSender: false });
    setModal({ kind, link });
  }
  async function submitAction(e) {
    e.preventDefault(); if (!modal) return;
    setBusy(true); setError(""); setNotice("");
    try {
      let path, body;
      if (modal.kind === "intercept") { path = "/admin/link-swap/intercept"; body = { phId: form.phId, ghId: form.ghId, amount: form.amount, extendHours: Number(form.extendHours) }; }
      if (modal.kind === "receiver") { path = `/admin/link-swap/${encodeURIComponent(modal.link.id)}/swap-receiver`; body = { newGhId: form.newGhId, reason: form.reason, extendHours: Number(form.extendHours) }; }
      if (modal.kind === "sender") { path = `/admin/link-swap/${encodeURIComponent(modal.link.id)}/swap-sender`; body = { newPhId: form.newPhId, reason: form.reason, extendHours: Number(form.extendHours), blockOldSender: form.blockOldSender }; }
      const result = await request(path, { method: "POST", body: JSON.stringify(body) });
      setNotice(result.message || (modal.kind === "intercept" ? "Link created successfully." : "Link swap completed successfully."));
      setModal(null); await load();
    } catch (e2) { setError(e2.message || "The operation could not be completed."); }
    finally { setBusy(false); }
  }
  async function assignSelected() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await request("/admin/link-swap/assign-batch", { method:"POST", body:JSON.stringify({phIds:selectedPh,ghIds:selectedGh}) });
      setNotice(result.message || "Selected PH and GH users linked.");
      setSelectedPh([]); setSelectedGh([]);
      await load();
    } catch(e) { setError(e.message || "Unable to assign selected links."); }
    finally { setBusy(false); }
  }
  const toggleSelection = (setter, current, id) => setter(current.includes(id) ? current.filter(x=>x!==id) : [...current,id]);
  async function createSystemGh() {
    const amount=window.prompt("System ID GH amount (USDT):","100"); if(amount===null)return;
    setBusy(true);setError("");setNotice("");try{const result=await request("/admin/link-swap/system-gh",{method:"POST",body:JSON.stringify({amount})});setNotice(result.message||"System ID GH created.");setTab("gh");await load();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function markPaymentSent(link) {
    if(!window.confirm(`Record that PH payment for link ${short(link.id)} has been sent? This starts the two time-based GH entitlements (day 8 and day 16) and creates the scheduled PH-user GH entitlements.`))return;
    setBusy(true);setError("");setNotice("");try{const result=await request(`/admin/link-swap/${encodeURIComponent(link.id)}/mark-payment-sent`,{method:"POST",body:JSON.stringify({})});setNotice(result.message||"PH payment sent recorded.");await load();}catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function sweepExpired() {
    if (!window.confirm("Run expiry sweep now? Expired links will be released and the associated sender may be blocked according to the configured rules.")) return;
    setBusy(true); setError("");
    try { const result = await request("/admin/link-swap/expiry-sweep", { method: "POST", body: JSON.stringify({ limit: 200 }) }); setNotice(`Expiry sweep complete. ${result.processed || 0} link(s) processed.`); await load(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const tabs = [{ id: "links", label: "Link Manager", icon: Link2 }, { id: "ph", label: "PH Queue", icon: Wallet }, { id: "gh", label: "GH Queue", icon: Users }, { id: "logs", label: "Swap Audit Logs", icon: FileText }];

  return <section className="pg-ls-workspace">
    <div className="pg-ls-heading"><div><p className="pg-admin-kicker">OPERATIONS / MATCHING CONTROL</p><h1>Link Swap Management</h1><p>Monitor sender and receiver queues, manage active links and review every swap action.</p></div><div className="pg-ls-head-actions"><button className="pg-ls-btn secondary" onClick={load} disabled={busy}><RefreshCw size={15}/> Refresh</button><button className="pg-ls-btn secondary" onClick={createSystemGh} disabled={busy}><Users size={15}/> Add System GH</button></div></div>
    {error && <div className="pg-ls-alert error"><AlertTriangle size={16}/>{error}<button onClick={() => setError("")}><X size={15}/></button></div>}
    {notice && <div className="pg-ls-alert success"><CheckCircle2 size={16}/>{notice}<button onClick={() => setNotice("")}><X size={15}/></button></div>}
    <div className="pg-ls-kpis">
      <Kpi icon={Wallet} label="Open PH Pool" value={money(openPh)} sub={`${data.phRequests.length} eligible sender requests`}/>
      <Kpi icon={Users} label="Open GH Pool" value={money(openGh)} sub={`${data.ghRequests.length} eligible receiver requests`}/>
      <Kpi icon={Link2} label="Active Pending Links" value={activeLinks} sub="Pending or slip uploaded"/>
      <Kpi icon={AlertTriangle} label="Action Needed" value={actionNeeded} sub="Expired or disputed links" warn/>
    </div>
    <div className="pg-ls-tabs">{tabs.map(t => { const I=t.icon; return <button key={t.id} className={tab===t.id?"active":""} onClick={() => { setTab(t.id); setSearch(""); }}><I size={15}/>{t.label}{t.id==="ph"?` (${data.phRequests.length})`:t.id==="gh"?` (${data.ghRequests.length})`:""}</button>; })}<button className="pg-ls-sweep" onClick={sweepExpired} disabled={busy}><Clock3 size={14}/> Expiry Sweep</button></div>
    <div className="pg-ls-toolbar"><div className="pg-ls-search"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search IDs, members, status..."/></div><span>{busy ? "Syncing with database…" : "Live PostgreSQL data"}</span></div>
    {tab === "links" && <>
      <div className="pg-ls-match-grid">
        <div className="pg-ls-match-card"><div className="pg-ls-card-title"><div><h2>PH User List</h2><p>Approved users ready to send PH</p></div><span>{matches(data.phRequests).length} available</span></div>
          {matches(data.phRequests).map(x=><label className="pg-ls-select-row" key={x.id}><input type="checkbox" checked={selectedPh.includes(x.id)} onChange={()=>toggleSelection(setSelectedPh,selectedPh,x.id)}/><span><b>{x.member_name || "PH Member"}</b><small>{x.user_code || x.referral_code || short(x.member_id)} · {short(x.wallet_address)}</small></span><strong>{money(x.unmatched_balance)}</strong></label>)}
          {!matches(data.phRequests).length&&<Empty text="No eligible PH users."/>}
        </div>
        <div className="pg-ls-match-card"><div className="pg-ls-card-title"><div><h2>GH User List</h2><p>Eligible users and system receivers</p></div><span>{matches(data.ghRequests).length} available</span></div>
          {matches(data.ghRequests).map(x=><label className="pg-ls-select-row" key={x.id}><input type="checkbox" checked={selectedGh.includes(x.id)} onChange={()=>toggleSelection(setSelectedGh,selectedGh,x.id)}/><span><b>{x.member_name || x.system_id || "GH Receiver"}</b><small>{x.system_id || x.user_code || x.referral_code || short(x.member_id)} · {short(x.wallet_address)}</small><small className={`pg-ls-gh-tag ${x.gh_type==="WORKING_INCOME"?"red":x.gh_type==="SYSTEM_ID"?"green":"white"}`}>{x.gh_type==="WORKING_INCOME"?"WORKING INCOME GH":x.gh_type==="SYSTEM_ID"?"SYSTEM ID GH":"NORMAL PH USER GH"}</small></span><strong>{money(x.unmatched_balance)}</strong></label>)}
          {!matches(data.ghRequests).length&&<Empty text="No eligible GH users."/>}
        </div>
      </div>
      <div className="pg-ls-assign-bar"><div><b>{selectedPh.length} PH</b><span> selected</span><i/> <b>{selectedGh.length} GH</b><span> selected</span><small>Fixed amount: 100 USDT per one-to-one match</small></div><button className="pg-ls-btn gold" disabled={busy||!selectedPh.length||selectedPh.length!==selectedGh.length} onClick={assignSelected}><Link2 size={15}/> Assign {selectedPh.length===selectedGh.length?selectedPh.length:0} Link(s)</button></div>
      <div className="pg-ls-table-card"><div className="pg-ls-card-title"><div><h2>Assigned Link History</h2><p>Active and historical PH → GH payment links</p></div><span>{matches(data.links).length} records</span></div><div className="pg-ls-table-wrap"><table><thead><tr><th>Link ID</th><th>Sender / PH</th><th>Receiver / GH</th><th>Amount</th><th>Status</th><th>Expires</th><th>Actions</th></tr></thead><tbody>{matches(data.links).map(l=><tr key={l.id}><td><b className="gold-text">{short(l.id)}</b><small>{date(l.created_at)}</small></td><td>{l.sender_name || "Sender"}<small>{short(l.ph_id)}</small></td><td>{l.receiver_name || "Receiver"}<small>{l.system_id||short(l.gh_id)}</small>{l.gh_type==="WORKING_INCOME"&&<small className="pg-ls-gh-tag red">WORKING INCOME GH</small>}{l.gh_type==="SYSTEM_ID"&&<small className="pg-ls-gh-tag green">SYSTEM ID GH</small>}{l.wallet_address&&<small>{short(l.wallet_address)}</small>}</td><td className="amount">{money(l.amount)}</td><td><Status value={l.status}/></td><td>{date(l.expires_at)}</td><td><div className="pg-ls-actions">{String(l.status).toUpperCase()==="PENDING"&&<button className="green" disabled={busy} onClick={()=>markPaymentSent(l)}>Record PH Sent</button>}<button disabled={!['PENDING','SLIP_UPLOADED'].includes(String(l.status).toUpperCase())} onClick={()=>startModal("receiver",l)}>Swap Receiver</button><button className="indigo" disabled={!['PENDING','SLIP_UPLOADED','EXPIRED','DISPUTED'].includes(String(l.status).toUpperCase())} onClick={()=>startModal("sender",l)}>Swap Sender</button></div></td></tr>)}</tbody></table>{!matches(data.links).length&&<Empty text="No link records found."/>}</div></div></>}
    {tab === "ph" && <QueueTable title="PH Queue — Senders" description="Approved Provide Help requests with available unmatched balance." rows={matches(data.phRequests)} kind="ph"/>}
    {tab === "gh" && (() => {
      const filteredGhRows = matches(data.ghRequests).filter(row => {
        const category = row.gh_type === "WORKING_INCOME" ? "red" : row.gh_type === "SYSTEM_ID" ? "green" : "white";
        return ghTypeFilter === "all" || category === ghTypeFilter;
      });
      const filters = [
        { id: "all", label: "All GH", count: data.ghRequests.length },
        { id: "red", label: "Working Income GH", count: data.ghRequests.filter(x => x.gh_type === "WORKING_INCOME").length },
        { id: "green", label: "System ID GH", count: data.ghRequests.filter(x => x.gh_type === "SYSTEM_ID").length },
        { id: "white", label: "PH User GH", count: data.ghRequests.filter(x => !["WORKING_INCOME", "SYSTEM_ID"].includes(x.gh_type)).length }
      ];
      return <div className="pg-ls-table-card">
        <div className="pg-ls-card-title"><div><h2>GH Request Register</h2><p>Open Get Help requests with category, creation date and time.</p></div><span>{filteredGhRows.length} records</span></div>
        <div className="pg-ls-gh-filters" role="group" aria-label="Filter GH request category">
          {filters.map(filter => <button type="button" key={filter.id} className={`pg-ls-gh-filter ${filter.id} ${ghTypeFilter === filter.id ? "active" : ""}`} onClick={() => setGhTypeFilter(filter.id)}>{filter.label}<b>{filter.count}</b></button>)}
        </div>
        <div className="pg-ls-table-wrap"><table><thead><tr><th>Sr. No.</th><th>Date</th><th>Time</th><th>GH Request ID</th><th>Member</th><th>GH Category</th><th>Amount</th><th>Available</th><th>Status</th></tr></thead><tbody>
          {filteredGhRows.map((row,index) => <tr key={row.id}>
            <td>{index+1}</td><td>{dateOnly(row.created_at)}</td><td>{time(row.created_at)}</td>
            <td className="gold-text">{short(row.id)}</td><td><b>{row.member_name || row.system_id || "GH Receiver"}</b><small>{row.system_id || row.user_code || row.referral_code || short(row.member_id)}</small></td>
            <td><GHTypeBadge type={row.gh_type}/></td><td className="amount">{money(row.requested_amount)}</td><td className="amount">{money(row.unmatched_balance)}</td><td><Status value={row.status}/></td>
          </tr>)}
        </tbody></table>{!filteredGhRows.length&&<Empty text="No GH requests match this category filter."/>}</div>
      </div>;
    })()}
    {tab === "logs" && <div className="pg-ls-table-card"><div className="pg-ls-card-title"><div><h2>Swap Audit Logs</h2><p>Database audit trail for Link Swap Management operations.</p></div><span>{matches(logs).length} events</span></div><div className="pg-ls-table-wrap"><table><thead><tr><th>Timestamp</th><th>Admin</th><th>Action</th><th>Link ID</th><th>Details</th></tr></thead><tbody>{matches(logs).map(x=><tr key={x.id}><td>{date(x.created_at)}</td><td>{x.actor_email}</td><td><Status value={x.action}/></td><td>{short(x.link_id)}</td><td className="pg-ls-details">{typeof x.details === "string" ? x.details : JSON.stringify(x.details || {})}</td></tr>)}</tbody></table>{!matches(logs).length&&<Empty text="No audit events recorded yet."/>}</div></div>}
    {modal && <div className="pg-ls-overlay" onMouseDown={e=>{if(e.target===e.currentTarget)setModal(null);}}><form className="pg-ls-modal" onSubmit={submitAction}><div className="pg-ls-modal-head"><div><p className="pg-admin-kicker">LINK SWAP CONTROL</p><h2>{modal.kind==="intercept"?"Create New Link":modal.kind==="receiver"?"Swap Receiver":"Swap Sender"}</h2><p>{modal.link?`Link ${short(modal.link.id)} · ${money(modal.link.amount)}`:"Match an eligible PH sender with a GH receiver."}</p></div><button type="button" onClick={()=>setModal(null)}><X size={18}/></button></div>
      {modal.kind==="intercept"&&<><Field label="PH Request — Sender"><select required value={form.phId} onChange={e=>setForm({...form,phId:e.target.value})}><option value="">Select eligible PH request</option>{data.phRequests.map(x=><option key={x.id} value={x.id}>{x.member_name||"Member"} · {x.system_id||x.user_code||x.referral_code||short(x.member_id)} · {x.gh_type||"PH_USER"} · Available {money(x.unmatched_balance)}</option>)}</select></Field><Field label="GH Request — Receiver"><select required value={form.ghId} onChange={e=>setForm({...form,ghId:e.target.value})}><option value="">Select open GH request</option>{data.ghRequests.map(x=><option key={x.id} value={x.id}>{x.member_name||"Member"} · {x.system_id||x.user_code||x.referral_code||short(x.member_id)} · {x.gh_type||"PH_USER"} · Available {money(x.unmatched_balance)}</option>)}</select></Field><Field label="Match amount (USDT)"><input required type="number" min="0.000001" step="0.000001" value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})} placeholder="Enter amount"/></Field></>}
      {modal.kind==="receiver"&&<Field label="Replacement GH Request — Receiver"><select required value={form.newGhId} onChange={e=>setForm({...form,newGhId:e.target.value})}><option value="">Select replacement receiver</option>{data.ghRequests.filter(x=>x.id!==modal.link.gh_id).map(x=><option key={x.id} value={x.id}>{x.member_name||"Member"} · {x.system_id||x.user_code||x.referral_code||short(x.member_id)} · {x.gh_type||"PH_USER"} · Available {money(x.unmatched_balance)}</option>)}</select></Field>}
      {modal.kind==="sender"&&<><Field label="Replacement PH Request — Sender"><select required value={form.newPhId} onChange={e=>setForm({...form,newPhId:e.target.value})}><option value="">Select replacement sender</option>{data.phRequests.filter(x=>x.id!==modal.link.ph_id).map(x=><option key={x.id} value={x.id}>{x.member_name||"Member"} · {x.system_id||x.user_code||x.referral_code||short(x.member_id)} · {x.gh_type||"PH_USER"} · Available {money(x.unmatched_balance)}</option>)}</select></Field><label className="pg-ls-check"><input type="checkbox" checked={form.blockOldSender} onChange={e=>setForm({...form,blockOldSender:e.target.checked})}/> Block previous sender account</label></>}
      {modal.kind!=="intercept"&&<Field label="Reason for change"><textarea required rows="3" value={form.reason} onChange={e=>setForm({...form,reason:e.target.value})} placeholder="Document why this swap is required"/></Field>}
      <Field label="Link timer extension (hours)"><input required type="number" min="1" max="168" value={form.extendHours} onChange={e=>setForm({...form,extendHours:e.target.value})}/></Field>
      <div className="pg-ls-modal-note"><ShieldCheck size={16}/> Changes are validated and committed transactionally by the server. Every operation is written to the audit log.</div><div className="pg-ls-modal-actions"><button type="button" className="pg-ls-btn secondary" onClick={()=>setModal(null)}>Cancel</button><button className="pg-ls-btn gold" disabled={busy}>{busy?"Processing…":"Confirm operation"}</button></div>
    </form></div>}
  </section>;
}
function Kpi({icon:Icon,label,value,sub,warn}){return <div className={`pg-ls-kpi ${warn?"warn":""}`}><div className="pg-ls-kpi-top"><span>{label}</span><i><Icon size={17}/></i></div><strong>{value}</strong><small>{sub}</small></div>}
function Status({value}){const s=String(value||"UNKNOWN");const cls=/EXPIRED|DISPUTED|REJECT/i.test(s)?"red":/PENDING|OPEN/i.test(s)?"amber":/SWAPPED|MATCHED|COMPLETE|APPROVED|INTERCEPT/i.test(s)?"green":"blue";return <span className={`pg-ls-status ${cls}`}>{s.replaceAll("_"," ")}</span>}
function Empty({text}){return <div className="pg-ls-empty"><div><ArrowLeftRight size={20}/></div>{text}</div>}
function Field({label,children}){return <label className="pg-ls-field"><span>{label}</span>{children}</label>}
function GHTypeBadge({type}){if(type==="WORKING_INCOME")return <small className="pg-ls-gh-tag red">WORKING INCOME GH</small>;if(type==="SYSTEM_ID")return <small className="pg-ls-gh-tag green">SYSTEM ID GH</small>;return <small className="pg-ls-gh-tag white">NORMAL PH USER GH</small>;}
function QueueTable({title,description,rows,kind}){return <div className="pg-ls-table-card"><div className="pg-ls-card-title"><div><h2>{title}</h2><p>{description}</p></div><span>{rows.length} requests</span></div><div className="pg-ls-table-wrap"><table><thead><tr><th>Member / GH Type</th><th>Request ID</th><th>Created / Eligible</th><th>Wallet Address</th><th>Request Amount</th><th>Available Balance</th><th>Status</th>{kind==="gh"&&<th>Priority</th>}</tr></thead><tbody>{rows.map(x=><tr key={x.id}><td><b>{x.member_name||"Member"}</b><small>{x.system_id||x.user_code||x.referral_code||short(x.member_id)}</small>{kind==="gh"&&<GHTypeBadge type={x.gh_type}/>}</td><td className="gold-text">{short(x.id)}</td><td>{date(x.created_at)}{kind==="gh"&&x.eligible_at&&<small>Eligible: {date(x.eligible_at)}</small>}</td><td className="pg-ls-wallet-cell">{x.wallet_address||"Wallet not registered"}</td><td className="amount">{money(kind==="ph"?x.amount:x.requested_amount)}</td><td className="amount">{money(x.unmatched_balance)}</td><td><Status value={x.status}/></td>{kind==="gh"&&<td>{x.priority??"—"}</td>}</tr>)}</tbody></table>{!rows.length&&<Empty text="No eligible queue requests found."/>}</div></div>}
