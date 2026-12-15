import React, { useEffect, useState } from "react";
import "./Dashboard.css";
import { apiRequest } from "../lib/api";

const Icon = ({ name, size = 20 }) => {
  const paths = {
    home: <><path d="m3 10 9-7 9 7"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    user: <><circle cx="12" cy="8" r="4"/><path d="M5 21a7 7 0 0 1 14 0"/></>,
    wallet: <><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18"/><path d="M16 14h.01"/></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16"/></>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>,
    arrow: <><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></>,
    close: <><path d="m18 6-12 12M6 6l12 12"/></>,
    settings: <><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.6.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.6-.9l-1.7.6-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.9l-1.4-1.1 1.4-2.4 1.7.6 1.6-.9.3-1.8h2.8l.3 1.8 1.6.9 1.7-.6 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.8Z"/></>,
    help: <><circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.5 2.5 0 1 1 4.4 1.6c-1.1 1.1-2 1.4-2 3"/><path d="M12 17h.01"/></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    chart: <><path d="M4 19V5M4 19h17"/><path d="m7 15 4-4 3 2 5-6"/></>,
    check: <><path d="m5 12 4 4L19 6"/></>,
    pin: <><path d="M12 21s7-4.4 7-11a7 7 0 1 0-14 0c0 6.6 7 11 7 11Z"/><circle cx="12" cy="10" r="2.3"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    minus: <><path d="M5 12h14"/></>
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.home}</svg>;
};

const money = (n) => `${Number(n).toFixed(2)} USDT`;
const shortAddress = (address) => address ? `${address.slice(0, 6)}...${address.slice(-4)}` : "Not connected";
const formatPHDate = (value) => value ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST" : "—";

export default function Dashboard({ user, onLogout }) {
  const [page, setPage] = useState("Home");
  const [pinQuantity, setPinQuantity] = useState(1);
  const [pinConfirmOpen, setPinConfirmOpen] = useState(false);
  const [pinMessage, setPinMessage] = useState("");
  const [pinRecords, setPinRecords] = useState([]);
  const [phRequests, setPhRequests] = useState([]);
  const [ghRequests, setGhRequests] = useState([]);
  const [ghActivity, setGhActivity] = useState([]);
  const [ghHistory, setGhHistory] = useState([]);
  const [ghView, setGhView] = useState("Active");
  const [ghAmount, setGhAmount] = useState("100");
  const [ghMessage, setGhMessage] = useState("");
  const [phSendRequest, setPhSendRequest] = useState(null);
  const [phMessage, setPhMessage] = useState("");
  const [phFilter, setPhFilter] = useState("All");
  const [copiedPH, setCopiedPH] = useState("");
  const [pinCountToday, setPinCountToday] = useState(() => {
    try { const saved = JSON.parse(localStorage.getItem("pg-pin-daily") || "{}"); return saved.date === new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) ? Number(saved.count || 0) : 0; } catch { return 0; }
  });
  const [istNow, setIstNow] = useState(() => new Date());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [walletAddress, setWalletAddress] = useState("");
  const [walletMessage, setWalletMessage] = useState("");
  const [levelIncome, setLevelIncome] = useState(0);
  const [walletBalance, setWalletBalance] = useState(0);
  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawMessage, setWithdrawMessage] = useState("");
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  const walletConnected = Boolean(walletAddress);
  const istParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit",
    year: "numeric", month: "2-digit", day: "2-digit", hourCycle: "h23"
  }).formatToParts(istNow).reduce((acc, part) => (acc[part.type] = part.value, acc), {});
  const istDateKey = `${istParts.year}-${istParts.month}-${istParts.day}`;
  const secondsToMidnight = Math.max(0, (23 - Number(istParts.hour)) * 3600 + (59 - Number(istParts.minute)) * 60 + (60 - Number(istParts.second)));
  const countdownText = `${String(Math.floor(secondsToMidnight / 3600)).padStart(2,"0")}:${String(Math.floor((secondsToMidnight % 3600) / 60)).padStart(2,"0")}:${String(secondsToMidnight % 60).padStart(2,"0")}`;
  useEffect(() => {
    const timer = window.setInterval(() => setIstNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const loadMemberActivity = async () => {
    const data = await apiRequest("/member/activity");
    setPinRecords((data.pins || []).map(row => ({ id: row.id, status: row.status, createdAt: row.created_at })));
    setPhRequests((data.phRequests || []).map(row => ({
      id: row.id, pinId: row.metadata?.pinId || "—", status: row.status,
      amount: Number(row.amount || 0), address: row.address || "",
      requestedAt: row.status === "Not Requested" ? null : row.created_at,
      approvedAt: row.approved_at, sentAt: row.metadata?.sentAt || null,
      txHash: row.metadata?.txHash || "", demo: Boolean(row.metadata?.practiceMode)
    })));
    setGhRequests((data.ghRequests || []).map(row => ({ id: row.id, amount: Number(row.requested_amount), unmatched: Number(row.unmatched_balance), status: row.status, createdAt: row.created_at })));
    setGhActivity(Array.isArray(data.ghActivity) ? data.ghActivity : []);
    setGhHistory(Array.isArray(data.ghHistory) ? data.ghHistory : []);
    setPinCountToday(Number(data.pinCountToday || 0));
  };
  useEffect(() => { loadMemberActivity().catch(error => setPinMessage(error.message)); }, []);
  const pinsRemaining = Math.max(0, 10 - pinCountToday);
  const pinTotal = pinQuantity * 5;
  const buyDemoPins = async () => {
    if (pinQuantity < 1 || pinQuantity > pinsRemaining) return;
    try {
      const result = await apiRequest("/member/pins", { method: "POST", body: JSON.stringify({ quantity: pinQuantity }) });
      await loadMemberActivity();
      setPinCountToday(Number(result.pinCountToday || 0));
      setPinConfirmOpen(false);
      setPinMessage(result.message || "Practice PIN order saved.");
      setPinQuantity(1);
    } catch (error) { setPinMessage(error.message); }
  };
  const requestPH = async (requestId) => {
    try {
      await apiRequest(`/member/ph-requests/${encodeURIComponent(requestId)}/request`, { method: "POST", body: JSON.stringify({}) });
      await loadMemberActivity();
      setPhMessage("Your practice PH request has been submitted for admin review.");
    } catch (error) { setPhMessage(error.message); }
  };

  const copyPHAddress = async (request) => {
    try {
      await navigator.clipboard.writeText(request.address);
      setCopiedPH(request.id);
      window.setTimeout(() => setCopiedPH(""), 1600);
    } catch {
      setPhMessage("Clipboard access is unavailable in this browser.");
    }
  };

  const phCounts = {
    all: phRequests.length,
    pending: phRequests.filter((item) => item.status === "Pending Approval").length,
    approved: phRequests.filter((item) => item.status === "Approved").length,
    completed: phRequests.filter((item) => item.status === "Payment Sent").length
  };
  const visiblePHRequests = phRequests.filter((request) => {
    if (phFilter === "Pending") return request.status === "Pending Approval";
    if (phFilter === "Approved") return request.status === "Approved";
    if (phFilter === "Completed") return request.status === "Payment Sent";
    return true;
  });

  const confirmDemoPHSend = () => {
    setPhSendRequest(null);
    setPhMessage("Payment submission is disabled in practice mode. No blockchain transfer was made.");
  };

  const nav = [
    { label: "Home", icon: "home" },
    { label: "My Team", icon: "users" },
    { label: "PIN Shop", icon: "pin" },
    { label: "Profile", icon: "user" },
    { label: "Wallet", icon: "wallet" }
  ];

  const connectWallet = async () => {
    setWalletMessage("");
    if (!window.ethereum) {
      setWalletMessage("No browser wallet detected. Install MetaMask or another injected wallet.");
      return;
    }
    try {
      const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
      if (accounts && accounts.length) {
        setWalletAddress(accounts[0]);
        setWalletMessage("Wallet connected.");
      } else {
        setWalletMessage("No wallet account was returned.");
      }
    } catch (error) {
      setWalletMessage(error?.message || "Wallet connection was cancelled.");
    }
  };

  const disconnectWallet = () => {
    // A website cannot revoke a wallet's browser permission. This only clears
    // the connected address from this demo interface.
    setWalletAddress("");
    setWalletMessage("Wallet disconnected from this demo view.");
  };

  const createGHRequest = async (event) => {
    event.preventDefault();
    try {
      const result = await apiRequest("/member/gh-requests", { method: "POST", body: JSON.stringify({ amount: ghAmount }) });
      await loadMemberActivity();
      setGhMessage(result.message || "Practice GH request created.");
    } catch (error) { setGhMessage(error.message); }
  };

  const copyReferral = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/?ref=${encodeURIComponent(user?.referralCode || "")}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      alert("Copy is not available in this browser.");
    }
  };

  const transferToWallet = () => {
    if (levelIncome <= 0) return;
    setWalletBalance((current) => current + levelIncome);
    setLevelIncome(0);
    setWithdrawMessage("Demo transfer completed. No blockchain transaction was made.");
  };

  const submitWithdraw = (event) => {
    event.preventDefault();
    const amount = Number(withdrawAmount);
    if (!Number.isFinite(amount) || amount < 10) {
      setWithdrawMessage("Minimum withdrawal is 10 USDT.");
      return;
    }
    if (amount > walletBalance) {
      setWithdrawMessage("Insufficient wallet balance.");
      return;
    }
    setWalletBalance((current) => current - amount);
    setWithdrawAmount("");
    setWithdrawMessage("Demo withdrawal recorded. No real USDT was sent.");
  };

  const Stat = ({ label, value, note, icon, gold = false }) => (
    <article className={`pg-stat ${gold ? "pg-stat-gold" : ""}`}>
      <div className="pg-stat-top"><span>{label}</span><span className="pg-stat-icon"><Icon name={icon} size={18}/></span></div>
      <strong>{value}</strong><small>{note}</small>
    </article>
  );

  const DetailCard = ({ title, description, value, status }) => (
    <article className="pg-detail-card"><div><span className="pg-detail-kicker">{title}</span><h3>{value}</h3><p>{description}</p></div><span className="pg-status-pill">{status}</span></article>
  );

  return (
    <div className="pg-shell">
      <header className="pg-topbar">
        <div className="pg-brand"><span className="pg-brand-mark">P</span><span><b>PEER<span>GOLD</span></b><small>HELPING NETWORK</small></span></div>
        <div className="pg-top-actions">
          <button
            className={`pg-wallet-connect ${walletConnected ? "is-connected" : "is-disconnected"}`}
            onClick={walletConnected ? disconnectWallet : connectWallet}
            title={walletConnected ? walletAddress : "Connect browser wallet"}
          >
            <span className="pg-connection-dot"/>
            {walletConnected ? `Connected · ${shortAddress(walletAddress)}` : "Wallet disconnected"}
          </button>
          <button className="pg-icon-button" aria-label="Open menu" onClick={() => setDrawerOpen(true)}><Icon name="menu" size={23}/></button>
        </div>
      </header>

      {walletMessage && <div className="pg-wallet-message" role="status">{walletMessage}</div>}

      <main className="pg-main">
        {page !== "Home" && <div className="pg-welcome-row">
          <div><p className="pg-eyebrow">MEMBER AREA</p><h1>{page}</h1><p className="pg-subheading">Manage your PEERGOLD account.</p></div>
          <div className="pg-member-chip"><span/> MEMBER ACCOUNT</div>
        </div>}

        {page === "Home" && <>
          <section className="pg-member-identity">
            <div className="pg-member-avatar">{(user?.fullName || user?.name || "M").trim().slice(0,1).toUpperCase()}</div>
            <div className="pg-member-identity-details">
              <p className="pg-eyebrow">MEMBER DASHBOARD</p>
              <h1>{user?.username || user?.userName || user?.fullName || user?.name || "Member"}</h1>
              <p className="pg-member-fullname">{user?.fullName || user?.name || "Full name not available"}</p>
              <div className="pg-member-meta">
                <span><small>USER ID</small><strong>{user?.publicId || user?.userId || user?.id || "—"}</strong></span>
                <span><small>CONNECTED WALLET</small><strong title={walletAddress || user?.walletAddress || user?.wallet_address || "Not connected"}>{shortAddress(walletAddress || user?.walletAddress || user?.wallet_address || "")}</strong></span>
              </div>
            </div>
            <span className="pg-member-account-tag">MEMBER ACCOUNT</span>
          </section>
          <section className="pg-referral-card pg-home-invite-card">
            <div><p className="pg-eyebrow">GROW YOUR NETWORK</p><h2>Your invite link</h2><p>Share your referral link to invite new members to PEERGOLD.</p></div>
            <div className="pg-referral-copy"><span>{`${window.location.origin}/?ref=${user?.referralCode || ""}`}</span><button type="button" onClick={copyReferral}><Icon name="copy" size={16}/>{copied ? "Copied" : "Copy link"}</button></div>
          </section>
          <section className="pg-hero">
            <div className="pg-orb pg-orb-one"/><div className="pg-orb pg-orb-two"/>
            <div className="pg-hero-content"><span className="pg-hero-label">MEMBER ACCOUNT SUMMARY</span><p className="pg-hero-title">Your progress,<br/><em>at a glance.</em></p><p className="pg-hero-copy">A clear view of your demo activity, team and wallet records.</p><button className="pg-gold-button" onClick={() => setPage("Wallet")}>View wallet <Icon name="arrow" size={17}/></button></div>
            <div className="pg-hero-seal"><span>PG</span><small>MEMBER</small></div>
          </section>
          <section className="pg-stats-grid">
            <Stat label="Total Profit" value={money(0)} note="Demo value only" icon="chart" gold/>
            <Stat label="Total Income" value={money(levelIncome + walletBalance)} note="Level income + wallet balance" icon="wallet"/>
            <Stat label="Active Members" value="00" note="Active team members" icon="users"/>
            <Stat label="PIN Balance" value="00" note="Available demo PINs" icon="shield"/>
          </section>
          <section className="pg-section-block">
            <div className="pg-section-heading"><div><p className="pg-eyebrow">ACTIVITY CENTRE</p><h2>Plan overview</h2></div><span className="pg-demo-tag">DATABASE RECORDS</span></div>
            <div className="pg-details-grid">
              <DetailCard title="PIN DETAILS" value="No PIN activity" description="Your PIN records will appear here." status="No activity"/>
              <DetailCard title="PH DETAILS" value="No PH requests" description="Outgoing-help records will appear here." status="No activity"/>
              <DetailCard title="GH DETAILS" value="No GH requests" description="Incoming-help records will appear here." status="No activity"/>
            </div>
          </section>
          <section className="pg-section-block pg-special-ph">
            <div className="pg-ph-heading">
              <div className="pg-ph-heading-copy">
                <span className="pg-ph-heading-icon"><Icon name="shield" size={23}/></span>
                <div>
                  <p className="pg-eyebrow">SPECIAL PH CENTRE</p>
                  <h2>My PH Requests</h2>
                  <p className="pg-subheading">Every purchased PIN gives you one individual PH request.</p>
                </div>
              </div>
              <span className="pg-demo-tag">{phRequests.length} TOTAL REQUESTS</span>
            </div>

            <div className="pg-ph-stats">
              <div className="pg-ph-stat"><span>Total PINs / Requests</span><strong>{phCounts.all}</strong></div>
              <div className="pg-ph-stat is-pending"><span>Pending approval</span><strong>{phCounts.pending}</strong></div>
              <div className="pg-ph-stat is-approved"><span>Approved</span><strong>{phCounts.approved}</strong></div>
              <div className="pg-ph-stat is-complete"><span>Payment completed</span><strong>{phCounts.completed}</strong></div>
            </div>

            <div className="pg-ph-toolbar">
              <div>
                <h3>Request history</h3>
                <p>Submit each request separately. Payment details appear after admin approval.</p>
              </div>
              <span className="pg-ph-scroll-hint"><Icon name="arrow" size={14}/> Scroll to view all</span>
            </div>

            <div className="pg-ph-filters" role="group" aria-label="Filter PH requests">
              {["All", "Pending", "Approved", "Completed"].map((filter) => (
                <button key={filter} type="button" className={phFilter === filter ? "pg-ph-filter is-active" : "pg-ph-filter"} onClick={() => setPhFilter(filter)}>
                  {filter}<span>{filter === "All" ? phCounts.all : filter === "Pending" ? phCounts.pending : filter === "Approved" ? phCounts.approved : phCounts.completed}</span>
                </button>
              ))}
            </div>

            <div className="pg-ph-list" aria-live="polite">
              {visiblePHRequests.length ? visiblePHRequests.map((request, index) => (
                <article className={`pg-ph-request-card status-${request.status === "Payment Sent" ? "complete" : request.status === "Approved" ? "approved" : request.status === "Pending Approval" ? "pending" : "new"}`} key={request.id}>
                  <div className="pg-ph-request-main">
                    <div className="pg-ph-number">{String(index + 1).padStart(2, "0")}</div>
                    <div className="pg-ph-request-title">
                      <span>PH REQUEST</span>
                      <strong>{request.pinId}</strong>
                      <small>Request ID: {request.id}{request.demo ? " · DEMO" : ""}</small>
                    </div>
                    <span className={`pg-ph-status status-${request.status === "Payment Sent" ? "complete" : request.status === "Approved" ? "approved" : request.status === "Pending Approval" ? "pending" : "new"}`}>
                      <i/>{request.status === "Not Requested" ? "Not requested" : request.status === "Pending Approval" ? "Pending approval" : request.status === "Payment Sent" ? "Completed" : "Approved"}
                    </span>
                  </div>

                  <div className="pg-ph-timestamps">
                    <span><b>Requested</b>{formatPHDate(request.requestedAt)}</span>
                    <span><b>Approved</b>{formatPHDate(request.approvedAt)}</span>
                  </div>

                  {request.status === "Not Requested" && (
                    <div className="pg-ph-action-row">
                      <p>Your PIN is eligible. Submit this PH request for admin review.</p>
                      <button className="pg-ph-request-button" type="button" onClick={() => requestPH(request.id)}><Icon name="arrow" size={16}/> Request PH</button>
                    </div>
                  )}
                  {request.status === "Pending Approval" && (
                    <div className="pg-ph-pending-note"><span className="pg-ph-spinner"/><div><strong>Waiting for admin approval</strong><p>Your request has been submitted. The practice recipient address and amount will appear here once approved.</p></div></div>
                  )}
                  {request.status === "Approved" && (
                    <div className="pg-ph-payment-details">
                      <div className="pg-ph-detail-block"><span>PAYMENT AMOUNT</span><strong className="pg-ph-amount">{money(request.amount || 100)}</strong></div>
                      <div className="pg-ph-detail-block pg-ph-address-block"><span>RECIPIENT PH ADDRESS</span><div><strong title={request.address}>{request.address || "Address pending from admin"}</strong>{request.address && <button type="button" className="pg-ph-copy-button" onClick={() => copyPHAddress(request)} aria-label="Copy PH address"><Icon name="copy" size={15}/>{copiedPH === request.id ? "Copied" : "Copy"}</button>}</div></div>
                      <button className="pg-ph-send-button" type="button" disabled={!request.address} onClick={() => setPhSendRequest(request)}><Icon name="arrow" size={16}/> Send USDT</button>
                    </div>
                  )}
                  {request.status === "Payment Sent" && (
                    <div className="pg-ph-complete-note"><Icon name="check" size={18}/><div><strong>Practice payment submission is disabled</strong><small>Transaction reference: {request.txHash || "Pending transaction record"}</small><small>Sent: {formatPHDate(request.sentAt)}</small></div></div>
                  )}
                </article>
              )) : (
                <div className="pg-empty-state"><span><Icon name="shield" size={25}/></span><b>{phRequests.length ? "No requests in this category" : "No PH requests yet"}</b><p>{phRequests.length ? "Choose another filter to view your PH activity." : "Purchase PINs in the PIN Shop. One PH request will be created for every PIN."}</p></div>
              )}
            </div>
            {phMessage && <p className="pg-wallet-message" role="status">{phMessage}</p>}
            <p className="pg-notice"><Icon name="shield" size={17}/> Demo preview: the two approved requests use sample addresses. “Approve &amp; Send” marks a demo payment as completed only; it does not transfer real USDT. Live transfers require wallet integration, the verified BEP20 USDT contract and backend validation.</p>
          </section>
          {phSendRequest && <div className="pg-modal-backdrop" onClick={() => setPhSendRequest(null)}>
            <div className="pg-pin-modal pg-ph-wallet-modal" role="dialog" aria-modal="true" aria-labelledby="pg-ph-send-title" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="pg-ph-modal-close" onClick={() => setPhSendRequest(null)} aria-label="Close payment confirmation"><Icon name="close" size={18}/></button>
              <div className="pg-ph-modal-token">₮</div>
              <p className="pg-eyebrow">WALLET CONFIRMATION</p>
              <h2 id="pg-ph-send-title">Review USDT transfer</h2>
              <p className="pg-ph-modal-intro">Confirm the payment details before approving the transaction in your connected wallet.</p>
              <div className="pg-ph-modal-amount"><span>You are sending</span><strong>{money(phSendRequest.amount || 100)}</strong></div>
              <div className="pg-modal-line"><span>To address</span><strong>{shortAddress(phSendRequest.address)}</strong></div>
              <div className="pg-modal-line"><span>Network</span><strong>BEP20 · BNB Smart Chain</strong></div>
              <p className="pg-pin-modal-note">Preview only: this button records a simulated completion. It does not open MetaMask or transfer real USDT. A verified USDT token contract and backend transaction validation are required before production use.</p>
              <div className="pg-modal-actions"><button className="pg-secondary-button" onClick={() => setPhSendRequest(null)}>Cancel</button><button className="pg-gold-button" onClick={confirmDemoPHSend}>Close</button></div>
            </div>
          </div>}
          <section className="pg-gh-activity-page" aria-labelledby="pg-gh-activity-title">
            <div className="pg-gh-head">
              <div className="pg-gh-heading-copy">
                <span className="pg-gh-heading-icon"><Icon name="clock" size={20}/></span>
                <div><p className="pg-eyebrow">GET HELP TRACKER</p><h2 id="pg-gh-activity-title">GH Activity</h2><p>Track the two GH entitlements linked to each completed PH payment.</p></div>
              </div>
              <span className="pg-gh-cycle-tag">2 GH CYCLES · 8 / 16 DAYS</span>
            </div>

            <div className="pg-gh-schedule-strip">
              <div className="pg-gh-schedule-item"><span className="pg-gh-schedule-number">01</span><div><strong>First GH</strong><small>Due on day 8</small></div><span className="pg-gh-schedule-day">DAY 08</span></div>
              <div className="pg-gh-schedule-divider" aria-hidden="true"/>
              <div className="pg-gh-schedule-item"><span className="pg-gh-schedule-number">02</span><div><strong>Second GH</strong><small>Due on day 16</small></div><span className="pg-gh-schedule-day">DAY 16</span></div>
            </div>

            <div className="pg-gh-metrics">
              <article className="pg-gh-metric"><span>ACTIVE GH</span><strong>{ghActivity.length}</strong><small>Upcoming · Due · Matched</small></article>
              <article className="pg-gh-metric"><span>COMPLETED GH</span><strong>{ghHistory.length}</strong><small>Verified completed records</small></article>
              <article className="pg-gh-metric"><span>ENTITLEMENTS / PH</span><strong>02</strong><small>One on day 8, one on day 16</small></article>
            </div>

            <div className="pg-gh-content-card">
              <div className="pg-gh-content-toolbar">
                <div><h3>GH records</h3><p>Each entitlement has its own due date and 24-hour action window.</p></div>
                <div className="pg-gh-tabs" role="tablist" aria-label="GH activity views">
                  <button type="button" role="tab" aria-selected={ghView === "Active"} className={ghView === "Active" ? "is-active" : ""} onClick={() => setGhView("Active")}>Active <b>{ghActivity.length}</b></button>
                  <button type="button" role="tab" aria-selected={ghView === "History"} className={ghView === "History" ? "is-active" : ""} onClick={() => setGhView("History")}>History <b>{ghHistory.length}</b></button>
                </div>
              </div>

              {ghView === "Active" ? <div className="pg-gh-record-list">
                {ghActivity.length ? ghActivity.map((row,index) => {
                  const now = istNow.getTime();
                  const due = row.dueAt ? new Date(row.dueAt).getTime() : null;
                  const deadline = row.deadlineAt ? new Date(row.deadlineAt).getTime() : null;
                  const timer = (target) => { if (!target || !Number.isFinite(target)) return "—"; const ms=Math.max(0,target-now); const d=Math.floor(ms/86400000), h=Math.floor(ms%86400000/3600000), m=Math.floor(ms%3600000/60000); return d ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`; };
                  const status = String(row.status || "UPCOMING").toUpperCase();
                  const dueLabel = status === "UPCOMING" ? timer(due) : status === "DUE" || status === "MATCHED" ? "Due now" : timer(due);
                  const actionLabel = status === "MATCHED" ? timer(deadline) : status === "DUE" ? timer(deadline || (due ? due+86400000 : null)) : "Starts when due";
                  return <article className="pg-gh-record" key={row.id || `${row.phId}-${row.sequence}`}>
                    <div className="pg-gh-record-top"><div className="pg-gh-record-index">{String(index+1).padStart(2,"0")}</div><div className="pg-gh-record-title"><span>{`GH ENTITLEMENT ${row.sequence || (index%2+1)}`}</span><strong>{row.phId || "PH ID pending"}</strong></div><span className={`pg-gh-status-pill status-${status.toLowerCase()}`}>{status.replaceAll("_"," ")}</span></div>
                    <div className="pg-gh-member-details"><div><small>GH USER ID</small><strong>{row.ghUserId || "Awaiting match"}</strong></div><div><small>GH USERNAME</small><strong>{row.ghUsername || "Not assigned yet"}</strong></div></div>
                    <div className="pg-gh-countdowns"><div className="pg-gh-countdown-box"><span><Icon name="calendar-clock" size={14}/> 8-DAY SCHEDULE</span><strong>{dueLabel}</strong><small>{status === "UPCOMING" ? "Time until this GH is due" : "Scheduled release"}</small></div><div className="pg-gh-countdown-box pg-gh-countdown-deadline"><span><Icon name="timer" size={14}/> 24-HOUR ACTION WINDOW</span><strong>{actionLabel}</strong><small>{status === "MATCHED" || status === "DUE" ? "Time remaining to complete action" : "Begins when GH becomes due"}</small></div></div>
                  </article>;
                }) : <div className="pg-gh-empty-state"><span><Icon name="calendar-check" size={24}/></span><strong>No active GH schedules</strong><p>Your two GH records will appear here after an eligible PH payment is recorded as sent.</p></div>}
              </div> : <div className="pg-gh-history-list">
                {ghHistory.length ? ghHistory.map((row,index)=><article className="pg-gh-history-card" key={row.id || index}><span className="pg-gh-history-icon"><Icon name="check" size={18}/></span><div className="pg-gh-history-info"><strong>{row.phId || "PH record"} <span>· GH {row.sequence || "—"}</span></strong><small>{row.ghUserId || "—"} · {row.ghUsername || "Member"}</small><small>Completed {formatPHDate(row.completedAt)}</small></div><span className="pg-gh-status-pill status-completed">COMPLETED</span></article>) : <div className="pg-gh-empty-state"><span><Icon name="history" size={24}/></span><strong>No completed GH yet</strong><p>Verified completed GH payments will be listed here with their completion details.</p></div>}
              </div>}
            </div>
            <p className="pg-gh-footnote"><Icon name="shield" size={15}/> Timers use recorded backend timestamps. Only system-verified completed GH payments appear in History.</p>
          </section>
        </>}

        {page === "My Team" && <section className="pg-page-panel">
          <div className="pg-section-heading"><div><p className="pg-eyebrow">NETWORK OVERVIEW</p><h2>My team</h2></div><span className="pg-demo-tag">DATABASE RECORDS</span></div>
          <div className="pg-stats-grid pg-team-stats">
            <Stat label="Active Members" value="00" note="Currently active members" icon="users" gold/>
            <Stat label="Total Team" value="00" note="All levels combined" icon="chart"/>
            <Stat label="Total Income Earned" value={money(levelIncome + walletBalance)} note="Level income earned to date" icon="wallet"/>
          </div>
          <section className="pg-page-panel pg-gh-practice-panel">
            <p className="pg-eyebrow">GET HELP QUEUE / PRACTICE</p><h3>Create GH Request</h3>
            <p className="pg-subheading">Create a database-backed practice GH request. It will appear in Admin → Link Swap Management.</p>
            <form className="pg-withdraw-form" onSubmit={createGHRequest}><label htmlFor="gh-amount">Requested amount (USDT)</label><input id="gh-amount" type="number" min="0.000001" max="1000000" step="0.000001" required value={ghAmount} onChange={e=>setGhAmount(e.target.value)}/><button type="submit" className="pg-gold-button">Create practice GH request</button></form>
            {ghMessage&&<p className="pg-wallet-message" role="status">{ghMessage}</p>}
            <div className="pg-pin-record-list">{ghRequests.map(row=><div className="pg-pin-record" key={row.id}><span className="pg-pin-record-icon"><Icon name="users"/></span><div><strong>{row.id}</strong><small>{new Date(row.createdAt).toLocaleString()} · {row.unmatched.toFixed(2)} USDT unmatched</small></div><span className="pg-pin-pending">{row.status}</span></div>)}</div>
          </section>
          <div className="pg-income-panel">
            <div><span className="pg-detail-kicker">AVAILABLE TO WITHDRAW</span><h3>{money(levelIncome)}</h3><p>Level income earned and ready to transfer into your wallet.</p></div>
            <button className="pg-gold-button" onClick={transferToWallet} disabled={levelIncome <= 0}>Transfer to wallet <Icon name="arrow" size={17}/></button>
          </div>
          <h3 className="pg-subsection-title">Level overview</h3>
          <div className="pg-level-list">{Array.from({length:10},(_,i)=><div className="pg-level-row" key={i}><span className="pg-level-number">L{i+1}</span><span>Level {i+1}</span><strong>0 active members</strong><span className="pg-level-track"><i/></span></div>)}</div>
          <p className="pg-notice"><Icon name="shield" size={17}/> Member counts and level income are demo values until connected to your backend.</p>
        </section>}

        {page === "PIN Shop" && <section className="pg-page-panel pg-pin-shop">
          <div className="pg-section-heading"><div><p className="pg-eyebrow">PIN PURCHASE CENTRE</p><h2>Buy PINs</h2><p className="pg-subheading">Purchase PINs for your account.</p></div><span className="pg-demo-tag">PRACTICE MODE</span></div>
          <div className="pg-pin-summary-grid">
            <div className="pg-pin-summary"><span>PRICE PER PIN</span><strong>5.00 USDT</strong></div>
            <div className="pg-pin-summary"><span>DAILY PURCHASE LIMIT</span><strong>10 PINs</strong></div>
            <div className="pg-pin-summary"><span>REMAINING TODAY</span><strong>{pinsRemaining} PINs</strong></div>
          </div>
          <div className="pg-pin-buy-card">
            <div className="pg-pin-card-heading"><span className="pg-pin-icon"><Icon name="pin" size={25}/></span><div><h3>Standard PIN</h3><p>Each PIN is priced at 5 USDT.</p></div></div>
            <div className="pg-pin-quantity"><span>Select quantity</span><div><button aria-label="Decrease quantity" onClick={() => setPinQuantity(q => Math.max(1,q-1))} disabled={pinQuantity<=1}><Icon name="minus"/></button><strong>{pinQuantity}</strong><button aria-label="Increase quantity" onClick={() => setPinQuantity(q => Math.min(pinsRemaining,q+1))} disabled={pinQuantity>=pinsRemaining}><Icon name="plus"/></button></div></div>
            <div className="pg-pin-total"><span>Total payment</span><strong>{money(pinTotal)}</strong></div>
            <button className="pg-gold-button pg-pin-buy-button" onClick={() => { setPinMessage(""); setPinConfirmOpen(true); }} disabled={pinsRemaining===0}>Continue to payment <Icon name="arrow" size={17}/></button>
            <p className="pg-pin-payment-note"><Icon name="shield" size={16}/> Payment destination: PIN Fund Collection Wallet (address will be configured during backend integration).</p>
          </div>
          <div className="pg-pin-limit"><div><span className="pg-detail-kicker">DAILY LIMIT RESET</span><h3>{countdownText}</h3><p>Time remaining until 12:00 AM midnight IST.</p></div><div className="pg-pin-limit-track"><span style={{width:`${pinCountToday*10}%`}}/></div><small>{pinCountToday} of 10 PINs purchased today</small></div>
          {pinMessage && <p className="pg-wallet-message" role="status">{pinMessage}</p>}
          <div className="pg-section-heading pg-pin-list-heading"><div><p className="pg-eyebrow">YOUR PURCHASE RECORDS</p><h2>My PINs</h2></div><span className="pg-demo-tag">{pinRecords.length} RECORDS</span></div>
          {pinRecords.length ? <div className="pg-pin-record-list">{pinRecords.map(pin=><div className="pg-pin-record" key={pin.id}><span className="pg-pin-record-icon"><Icon name="pin"/></span><div><strong>{pin.id}</strong><small>{new Date(pin.createdAt).toLocaleString()}</small></div><span className="pg-pin-pending">{pin.status}</span></div>)}</div> : <div className="pg-empty-state"><span><Icon name="pin" size={25}/></span><b>No PINs purchased yet</b><p>Your PIN purchase records will appear here.</p></div>}
          {pinConfirmOpen && <div className="pg-modal-backdrop" onClick={() => setPinConfirmOpen(false)}><div className="pg-pin-modal" role="dialog" aria-modal="true" aria-labelledby="pg-pin-confirm-title" onClick={e=>e.stopPropagation()}><p className="pg-eyebrow">ORDER SUMMARY</p><h2 id="pg-pin-confirm-title">Confirm PIN purchase</h2><div className="pg-modal-line"><span>Quantity</span><strong>{pinQuantity} PIN{pinQuantity>1?"s":""}</strong></div><div className="pg-modal-line"><span>Price per PIN</span><strong>5.00 USDT</strong></div><div className="pg-modal-line pg-modal-total"><span>Total</span><strong>{money(pinTotal)}</strong></div><p className="pg-pin-modal-note">The collection wallet address and on-chain payment verification will be connected during backend work. This preview does not send USDT or activate PINs.</p><div className="pg-modal-actions"><button className="pg-secondary-button" onClick={()=>setPinConfirmOpen(false)}>Cancel</button><button className="pg-gold-button" onClick={buyDemoPins}>Create practice order</button></div></div></div>}
        </section>}

        {page === "Profile" && <section className="pg-page-panel"><p className="pg-eyebrow">ACCOUNT INFORMATION</p><h2>My profile</h2><div className="pg-profile-avatar">{(user?.fullName || "M").slice(0,1).toUpperCase()}</div><h3 className="pg-profile-name">{user?.fullName || "Member"}</h3><p className="pg-profile-email">{user?.email || "—"}</p><div className="pg-profile-fields">{[["User ID",user?.id || "—"],["Sponsor ID",user?.sponsorCode || "—"],["Referral ID",user?.referralCode || "—"],["Email",user?.email || "—"],["Registered wallet address",walletConnected ? walletAddress : "Not connected"],["Joined since",user?.createdAt ? new Date(user.createdAt).toLocaleDateString("en-IN") : "—"]].map(([k,v])=><div className="pg-profile-field" key={k}><span>{k}</span><strong>{v}</strong></div>)}</div><p className="pg-notice"><Icon name="shield" size={17}/> Account details are loaded from your registered member profile. Wallet details are still local to this demo.</p></section>}

        {page === "Wallet" && <section className="pg-page-panel">
          <p className="pg-eyebrow">WALLET CENTRE</p><h2>My wallet</h2>
          <div className="pg-wallet-balance"><span>AVAILABLE WALLET BALANCE</span><strong>{money(walletBalance)}</strong><small>Demo balance only. Real on-chain balance is not fetched.</small></div>
          <div className="pg-wallet-address"><div><span>Connected wallet address</span><strong>{walletConnected ? walletAddress : "Not connected"}</strong></div><span className={`pg-status-pill ${walletConnected ? "pg-status-green" : "pg-status-red"}`}>{walletConnected ? "Connected" : "Disconnected"}</span></div>
          <div className="pg-withdraw-card">
            <div><span className="pg-detail-kicker">WITHDRAW USDT</span><h3>Withdraw from wallet</h3><p>Minimum withdrawal: <strong>10 USDT</strong></p></div>
            <button className="pg-gold-button" onClick={() => setWithdrawOpen((open) => !open)} disabled={walletBalance < 10}>Withdraw <Icon name="arrow" size={17}/></button>
          </div>
          {withdrawOpen && <form className="pg-withdraw-form" onSubmit={submitWithdraw}>
            <label htmlFor="withdraw-amount">Withdrawal amount (USDT)</label>
            <input id="withdraw-amount" type="number" min="10" step="0.01" max={walletBalance} value={withdrawAmount} onChange={(e) => setWithdrawAmount(e.target.value)} placeholder="Enter amount (min. 10 USDT)" />
            <button type="submit" className="pg-gold-button">Confirm demo withdrawal</button>
          </form>}
          {withdrawMessage && <p className="pg-wallet-message" role="status">{withdrawMessage}</p>}
          <h3 className="pg-subsection-title">Recent transactions</h3>
          <div className="pg-empty-state"><span><Icon name="clock" size={25}/></span><b>No transactions yet</b><p>Your wallet activity will appear here.</p></div>
          <p className="pg-notice"><Icon name="shield" size={17}/> Demo only: no real USDT is transferred or withdrawn by these controls.</p>
        </section>}
      </main>

      <nav className="pg-bottom-nav" aria-label="Main navigation">{nav.map(item=><button key={item.label} className={page===item.label?"pg-nav-item pg-active":"pg-nav-item"} onClick={()=>setPage(item.label)}><Icon name={item.icon} size={20}/><span>{item.label}</span></button>)}</nav>

      {drawerOpen && <div className="pg-drawer-backdrop" onClick={()=>setDrawerOpen(false)}><aside className="pg-drawer" onClick={e=>e.stopPropagation()}><div className="pg-drawer-head"><div><p className="pg-eyebrow">QUICK MENU</p><h2>More options</h2></div><button className="pg-icon-button" onClick={()=>setDrawerOpen(false)} aria-label="Close menu"><Icon name="close"/></button></div>{[["settings","Settings"],["help","Help & Support"],["shield","Privacy Policy"],["help","Terms & Conditions"]].map(([icon,label])=><button className="pg-drawer-link" key={label} onClick={()=>setDrawerOpen(false)}><Icon name={icon}/><span>{label}</span><Icon name="arrow" size={16}/></button>)}<button className="pg-drawer-link pg-logout-link" onClick={()=>{setDrawerOpen(false); if (onLogout) onLogout(); else window.location.reload();}}><Icon name="logout"/><span>Logout</span><Icon name="arrow" size={16}/></button><div className="pg-drawer-foot">PEERGOLD <span>•</span> UI CONCEPT 01</div></aside></div>}
      <footer className="pg-footer-note">PEERGOLD UI CONCEPT · PRACTICE ENVIRONMENT</footer>
    </div>
  );
}
