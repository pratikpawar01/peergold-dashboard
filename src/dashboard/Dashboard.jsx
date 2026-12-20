import React, { useCallback, useEffect, useRef, useState } from "react";
import { useAppKit } from "@reown/appkit/react";
import { useAccount, useChainId, usePublicClient, useSwitchChain, useWalletClient } from "wagmi";
import { parseAbi } from "viem";
import "./Dashboard.css";
import "./Dashboard.mobile.css";
import { apiRequest } from "../lib/api";
import WalletConnectControl from "../auth/WalletConnectControl";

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
    history: <><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></>,
    handshake: <><path d="m8 12 2 2a2 2 0 0 0 3 0l3-3"/><path d="m3 11 4-4 4 1 2-1 4 1 4 4-3 3-3-2-2 2-3-2-2 1-5-4Z"/><path d="m7 7-2-2-3 3 2 2M17 7l2-2 3 3-2 2"/></>,
    "calendar-check": <><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-4"/></>,
    "calendar-clock": <><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5"/><path d="M16 2v4M8 2v4M3 10h5"/><circle cx="16" cy="16" r="6"/><path d="M16 14v2l1 1"/></>,
    timer: <><line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/></>,
    chart: <><path d="M4 19V5M4 19h17"/><path d="m7 15 4-4 3 2 5-6"/></>,
    check: <><path d="m5 12 4 4L19 6"/></>,
    pin: <><path d="M12 21s7-4.4 7-11a7 7 0 1 0-14 0c0 6.6 7 11 7 11Z"/><circle cx="12" cy="10" r="2.3"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    minus: <><path d="M5 12h14"/></>
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.home}</svg>;
};

const PAGE_SIZE = 10;
const PEERGOLD_CHAIN_ID = Number(import.meta.env.VITE_PEERGOLD_CHAIN_ID || 97);
const PEERGOLD_FACTORY_ADDRESS = import.meta.env.VITE_PEERGOLD_FACTORY_ADDRESS || "0x525A18f593d307Bb30FfFf202C0E8A4e69301768";
const PEERGOLD_TOKEN_ADDRESS = import.meta.env.VITE_PEERGOLD_TOKEN_ADDRESS || "0xA8d94C31960ec5384048B4f43B4151bE25162338";
const FACTORY_ABI = parseAbi([
  "function createAccount() returns (address)",
  "function accountOf(address user) view returns (address)",
  "event AccountCreated(address indexed user,address indexed account)"
]);
const TOKEN_ABI = parseAbi([
  "function allowance(address owner,address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
  "function approve(address spender,uint256 value) returns (bool)"
]);
const USER_ACCOUNT_ABI = parseAbi([
  "function executePH(bytes32 phRequestId,address recipientA,address recipientB,uint256 deadline,bytes adminSignature)"
]);
const Pagination = ({ page, total, onChange }) => {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages <= 1) return null;
  const start = Math.max(1, Math.min(pages - 4, page - 2));
  const items = Array.from({ length: Math.min(5, pages) }, (_, i) => start + i);
  return <nav className="pg-pagination" aria-label="History pagination">
    <button type="button" onClick={() => onChange(Math.max(1, page - 1))} disabled={page <= 1}>Previous</button>
    {items.map(number => <button type="button" key={number} className={number === page ? "is-current" : ""} aria-current={number === page ? "page" : undefined} onClick={() => onChange(number)}>{number}</button>)}
    <button type="button" onClick={() => onChange(Math.min(pages, page + 1))} disabled={page >= pages}>Next</button>
    <span>Page {page} of {pages} · {total} records</span>
  </nav>;
};

const money = (n) => `${Number(n).toFixed(2)} USDT`;
const shortAddress = (address) => address ? `${address.slice(0, 6)}...${address.slice(-4)}` : "Not connected";
const formatPHDate = (value) => value ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST" : "—";


export default function Dashboard({ user, onLogout }) {
  const { open: openWalletModal } = useAppKit();
  const { address: connectedWalletAddress, isConnected: isWalletConnected } = useAccount();
  const chainId = useChainId();
  const publicClient = usePublicClient();
  const { data: walletClient } = useWalletClient();
  const { switchChainAsync } = useSwitchChain();
  const memberPageStorageKey = `pg-member-active-page:${user?.userId || user?.id || user?.email || "session"}`;
  const memberPages = ["Home", "GH Activity", "My Team", "PIN Shop", "Profile", "Pin Wallet"];
  const [page, setPage] = useState(() => {
    try {
      const savedPage = sessionStorage.getItem(memberPageStorageKey);
      return memberPages.includes(savedPage) ? savedPage : "Home";
    } catch { return "Home"; }
  });
  const changePage = (nextPage) => {
    if (!memberPages.includes(nextPage)) return;
    try { sessionStorage.setItem(memberPageStorageKey, nextPage); } catch { /* Storage may be unavailable in private browsing. */ }
    setPage(nextPage);
  };
  const [walletGuardMessage, setWalletGuardMessage] = useState("");
  const [pinQuantity, setPinQuantity] = useState(1);
  const [pinConfirmOpen, setPinConfirmOpen] = useState(false);
  const [pinMessage, setPinMessage] = useState("");
  const [pinPurchaseSuccess, setPinPurchaseSuccess] = useState(null);
  const [phRequestSuccess, setPhRequestSuccess] = useState(null);
  const [phPaymentSuccess, setPhPaymentSuccess] = useState(null);
  const [smartAccountAddress, setSmartAccountAddress] = useState("");
  const [mockUsdtBalance, setMockUsdtBalance] = useState("0.000000");
  const [smartAccountBusy, setSmartAccountBusy] = useState(false);
  const [smartAccountMessage, setSmartAccountMessage] = useState("");
  const [pendingPhConfirmation, setPendingPhConfirmation] = useState(null);
  const [pinRecords, setPinRecords] = useState([]);
  const [phRequests, setPhRequests] = useState([]);
  const [ghRequests, setGhRequests] = useState([]);
  const [ghActivity, setGhActivity] = useState([]);
  const [ghHistory, setGhHistory] = useState([]);
  const [ghView, setGhView] = useState("Active");
  const [ghQuantity, setGhQuantity] = useState(1);
  const [ghMessage, setGhMessage] = useState("");
  const [phSendRequest, setPhSendRequest] = useState(null);
  const [phMessage, setPhMessage] = useState("");
  const [phFilter, setPhFilter] = useState("Pending");
  const [phTab, setPhTab] = useState("Activity");
  const [phStreakData, setPhStreakData] = useState({streak:null,streakStarted:false,lockedDailyPhCommitment:null,history:[]});
  const [phStreakCommitment, setPhStreakCommitment] = useState("1");
  const [phStreakBusy, setPhStreakBusy] = useState(false);
  const [phStreakMessage, setPhStreakMessage] = useState("");
  const [showFullStreakProgress, setShowFullStreakProgress] = useState(false);
  const [pinTransferUserId, setPinTransferUserId] = useState("");
  const [pinTransferQuantity, setPinTransferQuantity] = useState(1);
  const [pinTransferMessage, setPinTransferMessage] = useState("");
  const [pinTransferSuccess, setPinTransferSuccess] = useState(null);
  const [pinTransferRecipient, setPinTransferRecipient] = useState(null);
  const [pinTransferLookupBusy, setPinTransferLookupBusy] = useState(false);
  const [pinTransferBusy, setPinTransferBusy] = useState(false);
  const [pinTransferIdempotencyKey, setPinTransferIdempotencyKey] = useState(() => {
    const saved = sessionStorage.getItem("pg-pin-transfer-idempotency-key");
    if (saved) return saved;
    const key = window.crypto?.randomUUID?.() || `pin-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sessionStorage.setItem("pg-pin-transfer-idempotency-key", key);
    return key;
  });
  const pinTransferLock = useRef(false);
  const [pinTransfers, setPinTransfers] = useState([]);
  const [purchaseHistory, setPurchaseHistory] = useState([]);
  const [pinUseHistory, setPinUseHistory] = useState([]);
  const [phHistoryRows, setPhHistoryRows] = useState([]);
  const [pinWalletSummary, setPinWalletSummary] = useState({ available: 0, purchased: 0, transferred: 0, used_burned: 0 });
  const [copiedWalletAddress, setCopiedWalletAddress] = useState("");
  const [pinWalletHistoryPage, setPinWalletHistoryPage] = useState(1);
  const [pinWalletHistoryHasMore, setPinWalletHistoryHasMore] = useState(false);
  const [pinWalletHistorySort, setPinWalletHistorySort] = useState("desc");
  const [phBatchQuantity, setPhBatchQuantity] = useState(1);
  const [phRequestsToday, setPhRequestsToday] = useState(0);
  const [phRequestsRemaining, setPhRequestsRemaining] = useState(10);
  const [dailyPhLimit,setDailyPhLimit]=useState(10);
  const [pinPrice,setPinPrice]=useState(5);
  const [ghDueHours,setGhDueHours]=useState(24);
  const [availablePinCount, setAvailablePinCount] = useState(0);
  const [phLinks, setPhLinks] = useState([]);
  const [copiedPH, setCopiedPH] = useState("");
  const [istNow, setIstNow] = useState(() => new Date());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [walletAddress, setWalletAddress] = useState(user?.verifiedWalletAddress || "");
  const handleWalletLinked = useCallback((address) => setWalletAddress(address), []);
  useEffect(() => {
    let active = true;
    if (!isWalletConnected || !connectedWalletAddress || !publicClient) {
      setMockUsdtBalance("0.000000");
      return () => { active = false; };
    }
    publicClient.readContract({ address: PEERGOLD_TOKEN_ADDRESS, abi: TOKEN_ABI, functionName: "balanceOf", args: [connectedWalletAddress] })
      .then((balance) => { if (active) setMockUsdtBalance((Number(balance) / 1_000_000).toFixed(6)); })
      .catch(() => { if (active) setMockUsdtBalance("0.000000"); });
    return () => { active = false; };
  }, [isWalletConnected, connectedWalletAddress, publicClient]);

  useEffect(() => {
    let active = true;

    if (
      !walletAddress ||
      !isWalletConnected ||
      !connectedWalletAddress ||
      walletAddress.toLowerCase() !== connectedWalletAddress.toLowerCase()
    ) {
      setSmartAccountAddress("");
      return () => {
        active = false;
      };
    }

    const loadSmartAccount = async () => {
      try {
        const result = await apiRequest("/wallet/contract-account");

        if (!active) return;

        setSmartAccountAddress(result.accountAddress || "");

        if (result.accountAddress && publicClient) {
          const balance = await publicClient.readContract({
            address: PEERGOLD_TOKEN_ADDRESS,
            abi: TOKEN_ABI,
            functionName: "balanceOf",
            args: [connectedWalletAddress],
          });

          if (active) {
            setMockUsdtBalance((Number(balance) / 1_000_000).toFixed(6));
          }
        }
      } catch (error) {
        if (active) {
          setSmartAccountMessage(
            error.message || "Unable to check your smart account."
          );
        }
      }
    };

    loadSmartAccount();

    return () => {
      active = false;
    };
  }, [walletAddress, isWalletConnected, connectedWalletAddress, publicClient]);
  const [walletMessage, setWalletMessage] = useState("");
  const [incomeHistory,setIncomeHistory]=useState([]);
  const [incomeSummary,setIncomeSummary]=useState({LEVEL_INCOME:0});
  const [teamOverview,setTeamOverview]=useState({team:{members:[],levels:[],totalMembers:0,directMembers:0,activeMembers:0,unlockedLevels:0},income:{total_income:0,today_income:0,level_income:0}});
  const [teamReportLevel,setTeamReportLevel]=useState(null);
  const [teamReportSearch,setTeamReportSearch]=useState("");
  const [teamReportPage,setTeamReportPage]=useState(1);
  const [teamLoading,setTeamLoading]=useState(true);
  const [teamError,setTeamError]=useState("");
  const teamOverviewLoadedRef=useRef(false);
  const teamOverviewRequestRef=useRef(null);
  const [phActivityPage,setPhActivityPage]=useState(1);
  const [phHistoryPage,setPhHistoryPage]=useState(1);
  const [ghActivePage,setGhActivePage]=useState(1);
  const [ghHistoryPage,setGhHistoryPage]=useState(1);
  const [pinPurchasePage,setPinPurchasePage]=useState(1);
  const [pinTransferPage,setPinTransferPage]=useState(1);
  const [pinUsePage,setPinUsePage]=useState(1);
  const [pinReceivedPage,setPinReceivedPage]=useState(1);
  const [incomeHistoryPage,setIncomeHistoryPage]=useState(1);

  useEffect(() => {
    if(teamReportLevel==null) return undefined;
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow="hidden";
    const closeOnEscape=(event)=>{if(event.key==="Escape")setTeamReportLevel(null);};
    window.addEventListener("keydown",closeOnEscape);
    return ()=>{document.body.style.overflow=previousOverflow;window.removeEventListener("keydown",closeOnEscape);};
  }, [teamReportLevel]);

  const openTeamMemberReport=(level)=>{setTeamReportLevel(Number(level));setTeamReportSearch("");setTeamReportPage(1);};
  const walletConnected = Boolean(walletAddress);
  const openWalletPicker = () => openWalletModal({ view: "Connect", namespace: "eip155" });
  const ensureWalletReadyForAction = async () => {
    setWalletGuardMessage("");
    if (!isWalletConnected || !connectedWalletAddress) {
      setWalletGuardMessage("Your wallet is not connected. Please connect your wallet to continue.");
      return false;
    }
    try {
      await apiRequest(`/wallet/check?address=${encodeURIComponent(connectedWalletAddress)}`);
    } catch (error) {
      setWalletGuardMessage(error.code === "WALLET_WHITELISTED_BY_ANOTHER_USER"
        ? "This wallet is associated with another user. Please switch wallets to continue."
        : "This wallet is not linked with your PEERGOLD account. Please switch wallets to continue.");
      return false;
    }
    if (!walletAddress) {
      setWalletGuardMessage("Your PEERGOLD account does not have a verified wallet yet. Please verify the connected wallet using the wallet control above.");
      return false;
    }
    if (connectedWalletAddress.toLowerCase() !== walletAddress.toLowerCase()) {
      setWalletGuardMessage("This wallet is not linked with your PEERGOLD account. Please switch to your linked wallet.");
      return false;
    }
    if (!sessionStorage.getItem("peergold-wallet-session")) {
      setWalletGuardMessage("Your wallet needs authorization. Please verify your linked wallet to continue.");
      return false;
    }
    return true;
  };
  useEffect(() => {
    // Let the dashboard own scroll restoration so a browser refresh cannot
    // restore an unrelated offset from the previous workspace.
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  }, []);
  useEffect(() => {
    // A workspace switch should never inherit the previous workspace's scroll offset.
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const main = document.querySelector(".pg-main");
    if (main) main.scrollTop = 0;
  }, [page]);
  useEffect(() => {
    if (page !== "Home") return undefined;
    loadPHStreak().catch(error => setPhStreakMessage(error.message||"Unable to load PH streak."));
    return undefined;
  }, [page]);

  useEffect(() => {
    if (page !== "Home" && page !== "My Team") return undefined;
    const timer = window.setInterval(() => setIstNow(new Date()), 15000);
    return () => window.clearInterval(timer);
  }, [page]);
  const loadPHStreak = async () => {
    const data = await apiRequest("/member/ph-streak");
    setPhStreakData({streak:data.streak||null,streakStarted:Boolean(data.streakStarted),
      lockedDailyPhCommitment:data.lockedDailyPhCommitment||null,
      history:Array.isArray(data.history)?data.history:[],timer:data.timer||null});
    const savedCommitment=data.streak?.daily_ph_commitment||data.lockedDailyPhCommitment;
    if(savedCommitment) { setPhStreakCommitment(String(savedCommitment)); setPhBatchQuantity(Number(savedCommitment)); }
    return data;
  };
  const commitPHStreak = async () => {
    if(phStreakBusy) return;
    setPhStreakBusy(true); setPhStreakMessage("");
    try {
      const data=await apiRequest("/member/ph-streak/commit",{method:"POST",body:JSON.stringify({dailyPhCommitment:Number(phStreakCommitment)})});
      setPhStreakMessage(data.message||"PH commitment saved.");
      await loadPHStreak();
    } catch(error) { setPhStreakMessage(error.message||"Unable to save PH commitment."); }
    finally { setPhStreakBusy(false); }
  };

  const loadMemberActivity = async (historyPage = 1, appendHistory = false) => {
    const data = await apiRequest(`/member/activity?historyPage=${historyPage}&historyPageSize=1000&historySort=${pinWalletHistorySort}`);
    setPinRecords((data.pins || []).map(row => ({ id: row.id, quantity:Number(row.quantity||1), amount:Number(row.amount||0), status: row.status, createdAt: row.created_at, metadata:row.metadata||{} })));
    setPinTransfers(current => appendHistory ? [...current, ...(Array.isArray(data.pinTransfers) ? data.pinTransfers : [])] : (Array.isArray(data.pinTransfers) ? data.pinTransfers : []));
    setPurchaseHistory(current => appendHistory ? [...current, ...(Array.isArray(data.purchaseHistory) ? data.purchaseHistory : [])] : (Array.isArray(data.purchaseHistory) ? data.purchaseHistory : []));
    setPinUseHistory(current => appendHistory ? [...current, ...(Array.isArray(data.pinUseHistory) ? data.pinUseHistory : [])] : (Array.isArray(data.pinUseHistory) ? data.pinUseHistory : []));
    setPhHistoryRows(current => appendHistory ? [...current, ...(Array.isArray(data.phHistory) ? data.phHistory : [])] : (Array.isArray(data.phHistory) ? data.phHistory : []));
    setPinWalletHistoryPage(historyPage);
    const hp=data.historyPagination||{};
    setPinWalletHistoryHasMore(Boolean(hp.purchaseHasMore||hp.transferHasMore||hp.pinUseHasMore||hp.phHasMore));
    setPinWalletSummary(data.pinWalletSummary || { available: Number(data.availablePinCount || 0), purchased: 0, transferred: 0, used_burned: 0 });
    setPhLinks(Array.isArray(data.matchedLinks) ? data.matchedLinks : []);
    setPhRequests((data.phRequests || []).filter(row => row.status !== "Not Requested").map(row => ({
      id: row.id, pinId: row.metadata?.pinId || "—", status: row.status,
      amount: Number(row.amount || 0), address: row.address || "",
      requestedAt: row.created_at,
      approvedAt: row.approved_at, sentAt: row.payment_sent_at || row.metadata?.simulatedPaymentSentAt || null,
      paymentDeadline: row.ph_payment_deadline_at, detailsVisibleAt: row.recipient_details_visible_at, expiredAt: row.expired_at, txHash: row.payment_tx_hash || "", demo: Boolean(row.metadata?.practiceMode || row.metadata?.simulatedPayment)
    })));
    setGhRequests((data.ghRequests || []).map(row => ({ id: row.id, amount: Number(row.requested_amount), unmatched: Number(row.unmatched_balance), status: row.status, createdAt: row.created_at })));
    setGhActivity(Array.isArray(data.ghActivity) ? data.ghActivity : []);
    setGhHistory(Array.isArray(data.ghHistory) ? data.ghHistory : []);
    setPhRequestsToday(Number(data.phRequestsToday ?? data.pinCountToday ?? 0));
    setDailyPhLimit(Number(data.dailyPhLimit||10));
    setPinPrice(Number(data.pinPrice||5));
    setPhRequestsRemaining(Number(data.phRequestsRemaining ?? Math.max(0,Number(data.dailyPhLimit||10)-Number(data.phRequestsToday ?? data.pinCountToday ?? 0))));
    setAvailablePinCount(Number(data.availablePinCount ?? (data.pins || []).filter(row=>row.status==='AVAILABLE').length));
  };
  useEffect(() => { loadMemberActivity(1,false).catch(error => setPinMessage(error.message)); }, [pinWalletHistorySort]);
  useEffect(() => {
    let active = true;
    const refreshPlatformSettings = async () => {
      try {
        const data = await apiRequest("/member/platform-settings");
        if (!active) return;
        const nextLimit = Number(data.dailyPhLimit || 10);
        const nextUsed = Number(data.phRequestsToday || 0);
        setPinPrice(Number(data.pinPrice || 5));
        setDailyPhLimit(nextLimit);
        setPhRequestsToday(nextUsed);
        setPhRequestsRemaining(Number(data.phRequestsRemaining ?? Math.max(0, nextLimit - nextUsed)));
        if (Array.isArray(data.ghActivity)) setGhActivity(data.ghActivity);
        if (Number.isFinite(Number(data.ghDueHours))) setGhDueHours(Number(data.ghDueHours));
      } catch { /* Keep the last successfully loaded platform settings during transient network errors. */ }
    };
    refreshPlatformSettings();
    const shouldPollSettings = ["Home", "GH Activity", "My Team", "PIN Shop", "Pin Wallet"].includes(page);
    if (!shouldPollSettings) return () => { active = false; };
    const timer = window.setInterval(refreshPlatformSettings, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [page]);
  useEffect(()=>{apiRequest("/member/income-history").then(data=>{setIncomeHistory(data.history||[]);setIncomeSummary(data.summary||{LEVEL_INCOME:0});}).catch(error=>setPinMessage(error.message));},[]);
  const loadTeamOverview=async()=>{
    // Keep the existing chart mounted during background refreshes. Only the first
    // request uses the blocking loading state; overlapping polls share one request.
    if(teamOverviewRequestRef.current) return teamOverviewRequestRef.current;
    const isInitialLoad=!teamOverviewLoadedRef.current;
    if(isInitialLoad) setTeamLoading(true);
    setTeamError("");
    const request=(async()=>{
      try{
        const data=await apiRequest("/member/team-overview");
        setTeamOverview(data);
        teamOverviewLoadedRef.current=true;
      }catch(error){
        setTeamError(error.message||"Unable to refresh team overview.");
        // On initial failure, show the error notice; on refresh failure, retain the last chart data.
      }finally{
        if(isInitialLoad) setTeamLoading(false);
        teamOverviewRequestRef.current=null;
      }
    })();
    teamOverviewRequestRef.current=request;
    return request;
  };
  useEffect(() => {
    if (page === "GH Activity") {
      loadMemberActivity(1,false).catch(error => setGhMessage(error.message||"Unable to refresh GH activity."));
      const ghTimer=window.setInterval(()=>loadMemberActivity(1,false).catch(()=>{}),60000);
      return ()=>window.clearInterval(ghTimer);
    }
    if (page !== "Home" && page !== "My Team") return undefined;
    loadTeamOverview();
    const timer = window.setInterval(() => {
      loadTeamOverview().catch(() => {});
      // Refresh detailed PH/GH activity only while its owning screen is visible.
      if (page === "My Team") loadMemberActivity(1, false).catch(() => {});
    }, 60000);
    return () => window.clearInterval(timer);
  }, [page, pinWalletHistorySort]);
  const pinTotal = pinQuantity * pinPrice;
  const buyDemoPins = async () => {
    if (!(await ensureWalletReadyForAction())) { setPinConfirmOpen(false); return; }
    if (!Number.isSafeInteger(Number(pinQuantity)) || pinQuantity < 1 || pinQuantity > 5000) return;
    try {
      const result = await apiRequest("/member/pins", { method: "POST", body: JSON.stringify({ quantity: pinQuantity }) });
      await loadMemberActivity();
      setAvailablePinCount(Number(result.availablePinCount ?? availablePinCount + pinQuantity));
      setPinConfirmOpen(false);
      setPinMessage("");
      setPinPurchaseSuccess({quantity:Number(result.quantity||pinQuantity),totalAmount:Number(result.totalAmount||pinTotal),reference:result.practiceReference||result.purchaseOrderId||"Practice order",practiceMode:true});
      setPinQuantity(1);
    } catch (error) { setPinMessage(error.message); }
  };
  const requestPH = async (requestId) => {
    if (!(await ensureWalletReadyForAction())) return;
    try {
      await apiRequest(`/member/ph-requests/${encodeURIComponent(requestId)}/request`, { method: "POST", body: JSON.stringify({}) });
      await loadMemberActivity();
      setPhMessage("");
      setPhRequestSuccess({quantity:1,requestId:String(requestId),message:"Your PH request has been submitted successfully and released to Link Swap assignment."});
    } catch (error) { setPhMessage(error.message); }
  };

  const requestPHBatch = async () => {
    if (!(await ensureWalletReadyForAction())) return;
    const quantity=Number(phBatchQuantity);
    if(!Number.isInteger(quantity)||quantity<1||quantity>dailyPhLimit||quantity>phRequestsRemaining||quantity>availablePinCount) return;
    try {
      const result=await apiRequest("/member/ph-requests/request-batch",{method:"POST",body:JSON.stringify({quantity})});
      setPhMessage("");
      setPhRequestSuccess({quantity:Number(result.requested||quantity),requestId:result.requests?.[0]?.id||"",message:`${Number(result.requested||quantity)} PH request(s) submitted successfully and released to Link Swap assignment.`});
      setPhBatchQuantity(Number(phStreakData.streak?.daily_ph_commitment||1));
      await loadMemberActivity();
    } catch(error){setPhMessage(error.message);}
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

  const shortWalletValue = (value) => value && value.length > 10 ? `${value.slice(0,5)}…${value.slice(-5)}` : (value || "—");
  const isBscScanHash = (value) => /^0x[a-fA-F0-9]{64}$/.test(String(value || ""));
  const copyGhWallet = async (address) => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopiedWalletAddress(address);
      window.setTimeout(() => setCopiedWalletAddress(current => current === address ? "" : current), 1800);
    } catch { setPhMessage("Clipboard access is unavailable in this browser."); }
  };

  const phCounts = {
    all: phRequests.length,
    pending: phRequests.filter((item) => !["Completed", "COMPLETED", "Payment Sent"].includes(item.status) && item.status !== "EXPIRED" && item.status !== "Rejected By Admin").length,
    approved: phRequests.filter((item) => item.status === "Approved").length,
    completed: phRequests.filter((item) => ["Completed", "COMPLETED", "Payment Sent"].includes(item.status)).length
  };
  const visiblePHRequests = phRequests.filter((request) => phFilter === "Completed"
    ? ["Completed", "COMPLETED", "Payment Sent"].includes(request.status)
    : !["Completed", "COMPLETED", "Payment Sent"].includes(request.status) && request.status !== "Rejected By Admin" && request.status !== "EXPIRED");
  const pagedPHRequests = visiblePHRequests.slice((phActivityPage-1)*PAGE_SIZE, phActivityPage*PAGE_SIZE);
  const pagedPHHistoryRows = phHistoryRows.slice((phHistoryPage-1)*PAGE_SIZE, phHistoryPage*PAGE_SIZE);
  const sortedGhActivity = [...ghActivity].sort((a,b)=>new Date(b.createdAt||b.dueAt||0)-new Date(a.createdAt||a.dueAt||0));
  const sortedGhHistory = [...ghHistory].sort((a,b)=>new Date(b.completedAt||0)-new Date(a.completedAt||0));
  const pagedGhActivity = sortedGhActivity.slice((ghActivePage-1)*PAGE_SIZE, ghActivePage*PAGE_SIZE);
  const pagedGhHistory = sortedGhHistory.slice((ghHistoryPage-1)*PAGE_SIZE, ghHistoryPage*PAGE_SIZE);
  const pagedPurchaseHistory = purchaseHistory.slice((pinPurchasePage-1)*PAGE_SIZE, pinPurchasePage*PAGE_SIZE);
  const pagedPinTransfers = pinTransfers.slice((pinTransferPage-1)*PAGE_SIZE, pinTransferPage*PAGE_SIZE);
  const pagedPinUseHistory = pinUseHistory.slice((pinUsePage-1)*PAGE_SIZE, pinUsePage*PAGE_SIZE);
  const receivedPinTransfers = pinTransfers.filter(row=>row.direction==='RECEIVED');
  const pagedReceivedPinTransfers = receivedPinTransfers.slice((pinReceivedPage-1)*PAGE_SIZE, pinReceivedPage*PAGE_SIZE);
  const filteredIncomeHistory = incomeHistory;
  const pagedIncomeHistory = filteredIncomeHistory.slice((incomeHistoryPage-1)*PAGE_SIZE, incomeHistoryPage*PAGE_SIZE);
  const selectedTeamReportLevel = teamReportLevel == null ? null : teamOverview.team.levels.find(level=>Number(level.level)===Number(teamReportLevel));
  const teamReportRows = (selectedTeamReportLevel?.members || []).filter(member => {
    const query=teamReportSearch.trim().toLowerCase();
    return !query || [member.user_id,member.full_name,member.wallet_address].some(value=>String(value||"").toLowerCase().includes(query));
  });
  const teamReportPages = Math.max(1,Math.ceil(teamReportRows.length/PAGE_SIZE));
  const pagedTeamReportRows = teamReportRows.slice((teamReportPage-1)*PAGE_SIZE,teamReportPage*PAGE_SIZE);


  const verifyPendingPhPayment = async (pending = pendingPhConfirmation) => {
    if (!pending?.id || !pending?.txHash) return;
    try {
      const result = await apiRequest(`/member/ph-requests/${encodeURIComponent(pending.id)}/confirm-payment`, { method: "POST", body: JSON.stringify({ txHash: pending.txHash }) });
      setPendingPhConfirmation(null);
      setPhSendRequest(null);
      setPhMessage("");
      setPhPaymentSuccess({ message: result.message || "PH payment verified on BNB Testnet.", amount: 20, requestId: pending.id, txHash: pending.txHash });
      await Promise.all([loadMemberActivity(),loadPHStreak()]);
    } catch (error) {
      setPhMessage(`Transaction ${pending.txHash} was submitted, but backend verification is still pending: ${error.message}. Do not send again; retry verification.`);
    }
  };

  const confirmBlockchainPHSend = async () => {
    if (!phSendRequest?.id) return;
    if (pendingPhConfirmation?.id === phSendRequest.id) return verifyPendingPhPayment(pendingPhConfirmation);
    if (!(await ensureWalletReadyForAction())) return;
    if (chainId !== PEERGOLD_CHAIN_ID) {
      try { await switchChainAsync({ chainId: PEERGOLD_CHAIN_ID }); setPhMessage("Switched to BNB Testnet. Click Send 20 USDT again to continue."); }
      catch (error) { setPhMessage(error.shortMessage || error.message || "Unable to switch to BNB Testnet."); }
      return;
    }
    if (!walletClient || !publicClient) { setPhMessage("Wallet provider is still loading. Please try again."); return; }
    setSmartAccountBusy(true);
    let activeAccountAddress = smartAccountAddress;
    try {
      if (!activeAccountAddress) {
        setPhMessage("Checking your individual PEERGOLD account…");
        const onChainAccount = await publicClient.readContract({ address: PEERGOLD_FACTORY_ADDRESS, abi: FACTORY_ABI, functionName: "accountOf", args: [connectedWalletAddress] });
        if (onChainAccount && onChainAccount !== "0x0000000000000000000000000000000000000000") {
          const synced = await apiRequest("/wallet/contract-account");
          activeAccountAddress = synced.accountAddress || onChainAccount;
        } else {
          setPhMessage("First PH: confirm individual account deployment in MetaMask…");
          const deploymentHash = await walletClient.writeContract({ account: connectedWalletAddress, address: PEERGOLD_FACTORY_ADDRESS, abi: FACTORY_ABI, functionName: "createAccount" });
          const deploymentReceipt = await publicClient.waitForTransactionReceipt({ hash: deploymentHash });
          if (deploymentReceipt.status !== "success") throw new Error("Individual account deployment reverted. No PH payment was sent.");
          const verifiedAccount = await apiRequest("/wallet/contract-account/confirm", { method: "POST", body: JSON.stringify({ txHash: deploymentHash }) });
          activeAccountAddress = verifiedAccount.accountAddress;
        }
        if (!activeAccountAddress) throw new Error("Backend could not verify your individual account. PH payment was not started.");
        setSmartAccountAddress(activeAccountAddress);
      }
      setPhMessage("Preparing the admin-authorized PH transaction…");
      const balance = await publicClient.readContract({ address: PEERGOLD_TOKEN_ADDRESS, abi: TOKEN_ABI, functionName: "balanceOf", args: [connectedWalletAddress] });
      if (balance < 20_000_000n) throw new Error("Your wallet needs at least 20 mUSDT. Ask the testnet administrator to mint MockUSDT to this test wallet.");
      const allowance = await publicClient.readContract({ address: PEERGOLD_TOKEN_ADDRESS, abi: TOKEN_ABI, functionName: "allowance", args: [connectedWalletAddress, activeAccountAddress] });
      if (allowance < 20_000_000n) {
        setPhMessage("Please approve 20 mUSDT for your individual PEERGOLD account in MetaMask…");
        const approvalHash = await walletClient.writeContract({ account: connectedWalletAddress, address: PEERGOLD_TOKEN_ADDRESS, abi: TOKEN_ABI, functionName: "approve", args: [activeAccountAddress, 20_000_000n] });
        const approvalReceipt = await publicClient.waitForTransactionReceipt({ hash: approvalHash });
        if (approvalReceipt.status !== "success") throw new Error("MockUSDT approval transaction reverted.");
      }
      const prepared = await apiRequest(`/member/ph-requests/${encodeURIComponent(phSendRequest.id)}/prepare-payment`, { method: "POST", body: JSON.stringify({}) });
      setPhMessage("Please confirm the two 10 mUSDT transfers in MetaMask…");
      const txHash = await walletClient.writeContract({
        account: connectedWalletAddress,
        address: activeAccountAddress,
        abi: USER_ACCOUNT_ABI,
        functionName: "executePH",
        args: [prepared.phRequestBytes32, prepared.recipientA, prepared.recipientB, BigInt(prepared.deadline), prepared.signature]
      });
      setPendingPhConfirmation({ id: phSendRequest.id, txHash });
      setPhMessage("PH transaction submitted. Waiting for blockchain confirmation…");
      const phReceipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
      if (phReceipt.status !== "success") {
        setPendingPhConfirmation(null);
        throw new Error("The PH transaction reverted on BNB Testnet. No PH payment was recorded.");
      }
      await verifyPendingPhPayment({ id: phSendRequest.id, txHash });
    } catch (error) {
      setPhMessage(error.shortMessage || error.message || "PH transaction failed. Check MetaMask and try again.");
    } finally { setSmartAccountBusy(false); }
  };

  const lookupPinRecipient = async () => {
    const uid=pinTransferUserId.trim();
    setPinTransferRecipient(null); setPinTransferMessage("");
    if(!uid){setPinTransferMessage("Enter a User ID first.");return;}
    setPinTransferLookupBusy(true);
    try {
      const result=await apiRequest(`/member/pins/recipient/${encodeURIComponent(uid)}`);
      setPinTransferRecipient(result.recipient?{...result.recipient,lookupValue:uid}:null);
      if(!result.recipient) setPinTransferMessage("User ID could not be verified.");
    } catch(error){setPinTransferMessage(error.message);}
    finally{setPinTransferLookupBusy(false);}
  };

  const transferPins = async (event) => {
    event.preventDefault(); setPinTransferMessage("");
    if (pinTransferLock.current) return;
    if(!pinTransferRecipient || pinTransferRecipient.lookupValue.toUpperCase()!==pinTransferUserId.trim().toUpperCase()){
      setPinTransferMessage("Verify the recipient User ID before transferring PINs.");return;
    }
    pinTransferLock.current = true; setPinTransferBusy(true);
    try {
      const result = await apiRequest("/member/pins/transfer", { method: "POST", body: JSON.stringify({ recipientUserId: pinTransferUserId.trim(), quantity: Number(pinTransferQuantity), idempotencyKey: pinTransferIdempotencyKey }) });
      setPinTransferMessage("");
      setPinTransferSuccess({
        quantity: Number(result.quantity ?? pinTransferQuantity),
        recipientName: result.recipientName || result.recipient?.fullName || pinTransferRecipient.fullName || "PEERGOLD member",
        recipientUserId: result.recipientUserId || result.recipient?.userId || pinTransferRecipient.userId || pinTransferUserId.trim(),
        transferId: result.transferId || result.transferBatchId || result.transfer?.transferId || "",
      });
      setPinTransferUserId(""); setPinTransferQuantity(1); setPinTransferRecipient(null);
      const nextTransferKey = window.crypto?.randomUUID?.() || `pin-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem("pg-pin-transfer-idempotency-key", nextTransferKey);
      setPinTransferIdempotencyKey(nextTransferKey);
      await loadMemberActivity();
    } catch (error) { setPinTransferMessage(error.message); }
    finally { pinTransferLock.current = false; setPinTransferBusy(false); }
  };

  const confirmGHReceived = async (ghId) => {
    try {
      const result = await apiRequest(`/member/gh-requests/${encodeURIComponent(ghId)}/received`, { method: "POST", body: JSON.stringify({}) });
      setGhMessage(result.message || "GH receipt confirmed.");
      await loadMemberActivity();
    } catch (error) { setGhMessage(error.message); }
  };

  const nav = [
    { label: "Home", icon: "home" },
    { label: "GH Activity", icon: "handshake" },
    { label: "My Team", icon: "users" },
    { label: "PIN Shop", icon: "pin" },
    { label: "Pin Wallet", icon: "wallet" }
  ];


  const createGHRequest = async (event) => {
    event.preventDefault();
    try {
      const result = await apiRequest("/member/gh-requests", { method: "POST", body: JSON.stringify({ quantity: Number(ghQuantity) }) });
      await Promise.all([loadMemberActivity(), loadTeamOverview()]);
      setGhMessage(result.message || "Working Income GH request created.");
      setGhQuantity(1);
    } catch (error) { setGhMessage(error.message); }
  };

  const streakCountdown = (target) => {
    if(!target) return "—";
    const ms=Math.max(0,new Date(target).getTime()-istNow.getTime());
    const total=Math.floor(ms/1000);
    const hours=Math.floor(total/3600), minutes=Math.floor((total%3600)/60), seconds=total%60;
    return `${String(hours).padStart(2,"0")}:${String(minutes).padStart(2,"0")}:${String(seconds).padStart(2,"0")}`;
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


  const Stat = ({ label, value, note, icon, gold = false }) => (
    <article
      className={`pg-stat pg-halo-surface ${gold ? "pg-stat-gold" : ""}`}
      data-halo={gold ? "saffron-dominant" : "indigo-saffron"}
     
    >
      <div className="pg-stat-top"><span>{label}</span><span className="pg-stat-icon"><Icon name={icon} size={18}/></span></div>
      <strong>{value}</strong><small>{note}</small>
    </article>
  );

  const DetailCard = ({ title, description, value, status }) => (
    <article className="pg-detail-card">
      <div><span className="pg-detail-kicker">{title}</span><h3>{value}</h3><p>{description}</p></div>
      <span className="pg-status-pill">{status}</span>
    </article>
  );

  return (
    <div className="pg-shell" data-theme="midnight-indigo" data-border="antique-bronze" data-halo="on" data-power="balanced">
      {pinTransferSuccess && (
        <div
          className="pg-transfer-success-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPinTransferSuccess(null);
          }}
        >
          <section
            className="pg-transfer-success-modal pg-halo-surface"
            data-halo="imperial-dual"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pg-transfer-success-title"
          >
            <button
              type="button"
              className="pg-transfer-success-close"
              aria-label="Close success message"
              onClick={() => setPinTransferSuccess(null)}
            >×</button>
            <div className="pg-transfer-success-icon"><Icon name="check" size={30} /></div>
            <p className="pg-transfer-success-eyebrow">PIN OWNERSHIP UPDATED</p>
            <h2 id="pg-transfer-success-title">PIN Transfer Successful</h2>
            <p className="pg-transfer-success-copy">Your PINs have been transferred successfully.</p>
            <div className="pg-transfer-success-details">
              <div><span>PINs transferred</span><strong>{pinTransferSuccess.quantity}</strong></div>
              <div><span>Recipient</span><strong>{pinTransferSuccess.recipientName}</strong></div>
              <div><span>Recipient User ID</span><strong>{pinTransferSuccess.recipientUserId}</strong></div>
              {pinTransferSuccess.transferId && (
                <div><span>Transfer ID</span><strong>{pinTransferSuccess.transferId}</strong></div>
              )}
            </div>
            <button
              type="button"
              className="pg-transfer-success-button"
              onClick={() => setPinTransferSuccess(null)}
            >Done</button>
          </section>
        </div>
      )}
      <header className="pg-topbar">
        <div className="pg-brand"><span className="pg-brand-mark">P</span><span><b>PEER<span>GOLD</span></b><small>HELPING NETWORK</small></span></div>
        <div className="pg-top-actions">
          <WalletConnectControl onLinked={handleWalletLinked} />
          <button className="pg-icon-button" aria-label="Open menu" onClick={() => setDrawerOpen(true)}><Icon name="menu" size={23}/></button>
        </div>
      </header>

      {walletMessage && <div className="pg-wallet-message" role="status">{walletMessage}</div>}
      {walletGuardMessage && <div className="pg-wallet-action-alert" role="alert">
        <div className="pg-wallet-action-alert-copy"><strong>{walletGuardMessage}</strong><span>Wallet security is required before PIN purchases and PH actions can continue.</span></div>
        <button type="button" onClick={openWalletPicker}>{isWalletConnected ? "Switch Wallet" : "Connect Wallet"}</button>
        <button type="button" className="pg-wallet-action-alert-close" aria-label="Dismiss wallet message" onClick={() => setWalletGuardMessage("")}>×</button>
      </div>}

      <main className="pg-main">
        {page !== "Home" && <div className="pg-welcome-row">
          <div><p className="pg-eyebrow">MEMBER AREA</p><h1>{page}</h1><p className="pg-subheading">Manage your PEERGOLD account.</p></div>

        </div>}

        {page === "Home" && <>
          <section className="pg-member-identity pg-halo-surface" data-halo="indigo-saffron">
            <div className="pg-member-avatar">{(user?.fullName || user?.name || "M").trim().slice(0,1).toUpperCase()}</div>
            <div className="pg-member-identity-details">
              <p className="pg-eyebrow">MEMBER DASHBOARD</p>
              <h1>{user?.fullName || user?.name || "Member"}</h1>
              <div className="pg-member-meta">
                <span className="pg-member-userid"><small>USER ID</small><strong>{user?.publicId || user?.userId || user?.id || "—"}</strong></span>
              </div>
            </div>
            <span className="pg-member-wallet-right"><small>WHITELISTED WALLET</small><strong title={walletAddress || user?.walletAddress || user?.wallet_address || "Not connected"}>{shortAddress(walletAddress || user?.walletAddress || user?.wallet_address || "")}</strong></span>
          </section>
          <section className="pg-referral-card pg-home-invite-card pg-halo-surface" data-halo="saffron-indigo">
            <div><p className="pg-eyebrow">GROW YOUR NETWORK</p><h2>Your invite link</h2><p>Share your referral link to invite new members to PEERGOLD.</p></div>
            <div className="pg-referral-copy"><span>{`${window.location.origin}/?ref=${user?.referralCode || ""}`}</span><button type="button" onClick={copyReferral}><Icon name="copy" size={16}/>{copied ? "Copied" : "Copy link"}</button></div>
          </section>
          <section className="pg-stats-grid">
            <Stat label="Total Profit" value="—" note="Profit formula requires confirmation" icon="chart" gold/>
            <Stat label="Total Level Income" value={money(Number(teamOverview.income?.total_income ?? Number(incomeSummary.LEVEL_INCOME||0)))} note="Level Income ledger total" icon="wallet"/>
            <Stat label="Active Members" value={String(Number(teamOverview.team?.activeMembers||0))} note="Live active downline count" icon="users"/>
            <Stat label="PIN Balance" value={String(Number(availablePinCount||0))} note="Live available PIN inventory" icon="shield"/>
          </section>
          <section className="pg-ph-streak-card pg-halo-surface" data-halo="imperial-dual" aria-labelledby="pg-ph-streak-title">
            <div className="pg-ph-streak-head">
              <button type="button" className="pg-ph-streak-mark pg-ph-streak-mark-button" aria-label="Open full streak progress" onClick={()=>setShowFullStreakProgress(true)}><Icon name="flame" size={25}/></button>
              <div><p className="pg-eyebrow">DAILY COMMITMENT TRACKER</p><h2 id="pg-ph-streak-title">PH Streak</h2><p>Build your streak through successful completion of your committed PH count.</p></div>
              <span className="pg-ph-streak-count">{Number(phStreakData.streak?.successful_streak_count||0)} <small>STREAKS</small></span>
            </div>
            <div className="pg-streak-seven" aria-label="Latest seven streak events">
              <div className="pg-streak-seven-head"><div><strong>Recent streak progress</strong><span>Latest 7 verified events</span></div><button type="button" onClick={()=>setShowFullStreakProgress(true)}>View full progress <Icon name="arrow-up-right" size={14}/></button></div>
              <div className="pg-streak-seven-track">{Array.from({length:7},(_,i)=>{const event=phStreakData.history[phStreakData.history.length-1-i];return <div className={`pg-streak-day ${event?'is-recorded':''}`} key={event?.id||`streak-empty-${i}`} title={event?`${new Date(event.created_at).toLocaleDateString('en-IN',{timeZone:'Asia/Kolkata'})} · ${event.status}`:'No recorded event'}><span className="pg-streak-day-icon"><Icon name={event?'check':'minus'} size={15}/></span><b>{event?`#${Number(event.streak_number||0)}`:'—'}</b><small>{event?new Date(event.created_at).toLocaleDateString('en-IN',{day:'2-digit',month:'short',timeZone:'Asia/Kolkata'}):'Pending'}</small></div>})}</div>
            </div>
            <div className="pg-ph-streak-timers">
              <div><span>REGULAR PH TIMER · IST</span><strong>{streakCountdown(phStreakData.timer?.regular_deadline_at)}</strong><small>Resets at 12:00 AM</small></div>
              <div><span>BUFFER DEADLINE · IST</span><strong>{streakCountdown(phStreakData.timer?.buffer_deadline_at)}</strong><small>Following midnight · 48h cycle limit</small></div>
            </div>
            {(!phStreakData.streak || !phStreakData.streakStarted) ? <div className="pg-ph-streak-commit">
              <div><strong>Commit your daily PH count</strong><p>Choose 1–5 PH requests. You can change this commitment any number of times before submitting your first PH request. It becomes permanently locked when your first streak starts.</p></div>
              <div className="pg-ph-streak-commit-controls">
                <label htmlFor="pg-ph-streak-count">PH per day</label>
                <select id="pg-ph-streak-count" value={phStreakCommitment} disabled={phStreakData.streakStarted} onChange={e=>setPhStreakCommitment(e.target.value)}>
                  {[1,2,3,4,5].map(value=><option key={value} value={value}>{value} PH{value>1?"s":""} daily</option>)}
                </select>
                <button type="button" className="pg-gold-button" onClick={commitPHStreak} disabled={phStreakBusy}>{phStreakBusy?"Saving…":(phStreakData.streakStarted?"Start new streak with locked commitment":(phStreakData.streak?"Update commitment":"Confirm commitment"))}</button>
              </div>
            </div> : <div className="pg-ph-streak-metrics">
              <article><span>FIXED DAILY COMMITMENT</span><strong>{Number(phStreakData.streak.daily_ph_commitment)} PH</strong></article>
              <article><span>SUCCESSFUL STREAKS</span><strong>{Number(phStreakData.streak.successful_streak_count||0)}</strong></article>
              <article><span>PH COMPLETED THIS CYCLE</span><strong>{Number(phStreakData.streak.completed_ph_count||0)} / {Number(phStreakData.streak.daily_ph_commitment)}</strong></article>
              <div className="pg-ph-streak-qualification"><div><span>INITIAL GH QUALIFICATION</span><strong>{Math.min(7,Number(phStreakData.streak.successful_streak_count||0))} / 7 SUCCESSFUL STREAKS</strong></div><div className="pg-ph-streak-progress"><span style={{width:`${Math.min(100,Number(phStreakData.streak.successful_streak_count||0)/7*100)}%`}}/></div></div>
              {phStreakData.streak.status === "RESTORATION" && <div className="pg-ph-streak-restoration"><strong>RESTORATION REQUIRED</strong><span>Restoration payment deadline: {phStreakData.streak.restoration_deadline_at ? new Date(phStreakData.streak.restoration_deadline_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}) : "Pending"}</span><small>Life {Number(phStreakData.streak.restoration_lives_used||0)+1} · Fee {Number(phStreakData.streak.restoration_lives_used||0)===0?"5":"10"} USDT · Payment flow needs wallet verification.</small></div>}
              <p className="pg-ph-streak-lock-note"><Icon name="lock" size={14}/> Your commitment becomes permanently locked when you submit your first PH request and start your first streak. It cannot be changed afterwards, even if a streak ends.</p>
            </div>}
            {phStreakMessage && <p className="pg-ph-streak-message" role="status">{phStreakMessage}</p>}
            <div className="pg-ph-streak-history">
              <div className="pg-ph-streak-history-head"><div><h3>Streak Maintenance History</h3><p>Verified PH activity, successful streaks and GH eligibility events.</p></div><span>{phStreakData.history.length} RECORDS</span></div>
              <div className="pg-ph-streak-table-wrap"><table className="pg-ph-streak-table">
                <thead><tr><th>Sr. No.</th><th>Date &amp; Time (IST)</th><th>Streak</th><th>PH Qty</th><th>Value (USDT)</th><th>Status</th><th>Transaction Hash</th></tr></thead>
                <tbody>{phStreakData.history.length ? phStreakData.history.map((row,index)=><tr key={row.id}>
                  <td>{index+1}</td><td>{new Date(row.created_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})}</td>
                  <td>#{Number(row.streak_number||0)}</td><td>{Number(row.ph_quantity||0)}</td><td>{Number(row.ph_value||0).toFixed(2)}</td>
                  <td><span className={`pg-ph-streak-status ${String(row.status||"").toLowerCase().replace(/[^a-z]+/g,"-")}`}>{row.status}</span></td>
                  <td>{row.transaction_hash ? <a href={`https://testnet.bscscan.com/tx/${row.transaction_hash}`} target="_blank" rel="noreferrer">{`${row.transaction_hash.slice(0,8)}…${row.transaction_hash.slice(-6)}`}</a> : "—"}</td>
                </tr>) : <tr><td colSpan="7" className="pg-ph-streak-empty">Your streak maintenance events will appear here.</td></tr>}</tbody>
              </table></div>
            </div>
            {showFullStreakProgress && <div className="pg-streak-modal-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setShowFullStreakProgress(false);}}><section className="pg-streak-modal" role="dialog" aria-modal="true" aria-labelledby="pg-streak-modal-title"><header><div><span className="pg-eyebrow">YOUR CONSISTENCY JOURNEY</span><h3 id="pg-streak-modal-title">Full streak progress</h3><p>All verified streak and PH maintenance events recorded for your account.</p></div><button type="button" aria-label="Close progress" onClick={()=>setShowFullStreakProgress(false)}><Icon name="x" size={20}/></button></header><div className="pg-streak-modal-summary"><div><span>Current streak</span><strong>{Number(phStreakData.streak?.successful_streak_count||0)}</strong></div><div><span>Daily commitment</span><strong>{Number(phStreakData.streak?.daily_ph_commitment||phStreakCommitment)} PH</strong></div><div><span>Recorded events</span><strong>{phStreakData.history.length}</strong></div></div><div className="pg-streak-modal-list">{phStreakData.history.length?phStreakData.history.slice().reverse().map((row,index)=><article key={row.id||index}><span className="pg-streak-event-icon"><Icon name="flame" size={17}/></span><div><strong>Streak #{Number(row.streak_number||0)} · {row.status||'Recorded'}</strong><p>{new Date(row.created_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})} · {Number(row.ph_quantity||0)} PH · {Number(row.ph_value||0).toFixed(2)} USDT</p>{row.transaction_hash&&<a href={`https://testnet.bscscan.com/tx/${row.transaction_hash}`} target="_blank" rel="noreferrer">View transaction <Icon name="external-link" size={12}/></a>}</div></article>):<div className="pg-streak-no-events">Your verified streak events will appear here after your first completed PH.</div>}</div></section></div>}
          </section>

          <section className="pg-section-block pg-special-ph pg-halo-surface" data-halo="indigo-saffron">
            <div className="pg-ph-heading">
              <div className="pg-ph-heading-copy">
                <span className="pg-ph-heading-icon"><Icon name="shield" size={23}/></span>
                <div>
                  <p className="pg-eyebrow">SPECIAL PH CENTRE</p>
                  <h2>PH Activity</h2>
                  <p className="pg-subheading">Use available PINs to submit PH requests. Maximum 10 PH requests per IST day.</p>
                </div>
              </div>
              <span className="pg-demo-tag">{phRequests.length} TOTAL REQUESTS</span>
            </div>

            <div className="pg-ph-tabs" role="tablist" aria-label="PH views">
              <button type="button" className={phTab === "Activity" ? "is-active" : ""} onClick={() => setPhTab("Activity")}>PH Activity</button>
              <button type="button" className={phTab === "History" ? "is-active" : ""} onClick={() => setPhTab("History")}>PH History</button>
            </div>
            {phTab === "Activity" && <>
            <div className="pg-ph-stats">
              <div className="pg-ph-stat"><span>Available PINs</span><strong>{availablePinCount}</strong></div>
              <div className="pg-ph-stat is-pending"><span>PH requests today</span><strong>{phRequestsToday}/{dailyPhLimit}</strong></div>
              <div className="pg-ph-stat is-approved"><span>Approved</span><strong>{phCounts.approved}</strong></div>
              <div className="pg-ph-stat is-complete"><span>PH completed</span><strong>{phCounts.completed}</strong></div>
            </div>

            <div className="pg-ph-bulk-request">
              <div><span className="pg-eyebrow">FIXED STREAK PH REQUEST</span><h3>{phStreakData.streak ? `Committed count: ${Number(phStreakData.streak.daily_ph_commitment)} PH` : "PH streak commitment required"}</h3><p>{phStreakData.streak ? "The request count is locked to your original streak commitment. PINs are consumed individually when each PH request is created." : "Set your daily PH commitment in the PH Streak section above before requesting PH."}</p></div>
              <div className="pg-ph-fixed-count"><strong>{phStreakData.streak ? Number(phStreakData.streak.daily_ph_commitment) : "—"}</strong><span>FIXED PH COUNT</span></div>
              <button type="button" className="pg-ph-request-button" onClick={requestPHBatch} disabled={!phStreakData.streak||!availablePinCount||availablePinCount<Number(phStreakData.streak?.daily_ph_commitment||0)||!phRequestsRemaining}><Icon name="arrow" size={16}/> Request {phStreakData.streak ? Number(phStreakData.streak.daily_ph_commitment) : 0} PH</button>
            </div>
            <div className="pg-ph-toolbar">
              <div><h3>Request history</h3><p>Each selected PIN creates one PH request and cannot be reused.</p></div>
              <span className="pg-ph-scroll-hint"><Icon name="arrow" size={14}/> Scroll to view all</span>
            </div>

            <div className="pg-ph-filters" role="group" aria-label="Filter PH requests">
              {["Pending", "Completed"].map((filter) => (
                <button key={filter} type="button" className={phFilter === filter ? "pg-ph-filter is-active" : "pg-ph-filter"} onClick={() => { setPhFilter(filter); setPhActivityPage(1); }}>
                  {filter}<span>{filter === "Pending" ? phCounts.pending : phCounts.completed}</span>
                </button>
              ))}
            </div>

            <div className="pg-ph-list" aria-live="polite">
              {pagedPHRequests.length ? pagedPHRequests.map((request, index) => (
                <article className={`pg-ph-request-card status-${["Completed", "COMPLETED", "Payment Sent"].includes(request.status) ? "complete" : request.status === "Approved" ? "approved" : request.status === "Pending Approval" ? "pending" : "new"}`} key={request.id}>
                  <div className="pg-ph-request-main">
                    <div className="pg-ph-number">{String((phActivityPage-1)*PAGE_SIZE+index+1).padStart(2, "0")}</div>
                    <div className="pg-ph-request-title">
                      <span>PH REQUEST</span>
                      <strong>{request.pinId}</strong>
                      <small>Request ID: {request.id}{request.demo ? " · DEMO" : ""}</small>
                    </div>
                    <span className={`pg-ph-status status-${["Completed", "COMPLETED", "Payment Sent"].includes(request.status) ? "complete" : ["Approved", "Matched", "Awaiting PH Payment", "PARTIALLY_MATCHED"].includes(request.status) ? "approved" : request.status === "Pending Approval" ? "pending" : "new"}`}>
                      <i/>{request.status === "Not Requested" ? "Not requested" : request.status === "Pending Approval" ? "Pending approval" : ["Completed", "COMPLETED", "Payment Sent"].includes(request.status) ? "Completed" : request.status === "EXPIRED" ? "Expired · PIN burned" : request.status}
                    </span>
                  </div>

                  <div className="pg-ph-timestamps">
                    <span><b>Requested</b>{formatPHDate(request.requestedAt)}</span>
                    <span><b>Approved</b>{formatPHDate(request.approvedAt)}</span>
                  </div>

                  {request.status === "Not Requested" && (
                    <div className="pg-ph-action-row"><p>This PIN is available. Select it through the bulk PH request control above.</p></div>
                  )}
                  {request.status === "Pending Approval" && (
                    <div className="pg-ph-pending-note"><span className="pg-ph-spinner"/><div><strong>Queued for Link Swap assignment</strong><p>Your PH is automatically confirmed. Recipient details will appear after an admin assigns a GH link.</p></div></div>
                  )}
                  {(request.status === "Awaiting PH Payment" || request.status === "Matched" || request.status === "Approved" || request.status === "PARTIALLY_MATCHED") && (() => {
                    const links = phLinks.filter(link => link.ph_id === request.id && link.status !== "EXPIRED" && link.status !== "SWAPPED");
                    const first = links[0];
                    const deadline = request.paymentDeadline ? new Date(request.paymentDeadline).getTime() : null;
                    const remaining = deadline ? Math.max(0, deadline - istNow.getTime()) : null;
                    
                    const totalSeconds = remaining === null ? null : Math.floor(remaining/1000);
                    const countdown = totalSeconds === null ? "—" : `${String(Math.floor(totalSeconds/3600)).padStart(2,"0")}:${String(Math.floor(totalSeconds%3600/60)).padStart(2,"0")}:${String(totalSeconds%60).padStart(2,"0")}`;
                    return <div className="pg-ph-payment-details">
                      <div className="pg-ph-detail-block"><span>PH PAYMENT AMOUNT</span><strong className="pg-ph-amount">{money(request.amount || 20)}</strong></div>
                      {first && request.paymentDeadline ? <div className="pg-ph-recipient-details"><strong>Assigned GH recipient(s)</strong>{links.map((link,index)=><span key={link.id || `${link.receiver_wallet}-${index}`}>Transfer {index+1}: {money(link.amount)} · {link.receiver_user_id || "GH wallet"} · {link.receiver_name || "Recipient"}<br/>Wallet: {link.receiver_wallet || "Wallet address unavailable"}</span>)}</div> : <div className="pg-ph-simulation-note"><Icon name="clock" size={17}/><div><strong>Waiting for link assignment</strong><small>Recipient details and the payment deadline appear after the full 20 USDT is assigned.</small></div></div>}
                      <div className="pg-ph-payment-action-stack">
                        {request.paymentDeadline && <div className="pg-ph-payment-timer"><span>PAYMENT WINDOW</span><strong>{remaining > 0 ? countdown : "EXPIRED"}</strong><small>Complete payment before this deadline.</small></div>}
                        {first && request.paymentDeadline && remaining > 0 && <button type="button" className="pg-gold-button pg-ph-send-button" disabled={smartAccountBusy || !walletAddress || !isWalletConnected} onClick={async () => { if (await ensureWalletReadyForAction()) setPhSendRequest({id:request.id,amount:20,links:links.map(link=>({amount:Number(link.amount),address:link.receiver_wallet}))}); }}>Send 20 USDT</button>}
                      </div>
                    </div>;
                  })()}
                  {request.status === "EXPIRED" && <div className="pg-ph-simulation-note"><Icon name="clock" size={17}/><div><strong>PH request expired — PIN burned</strong><small>The 24-hour payment deadline passed. This PIN cannot be reused or transferred.</small></div></div>}
                  {["Completed", "COMPLETED", "Payment Sent"].includes(request.status) && (
                    <div className="pg-ph-complete-note"><Icon name="check" size={18}/><div><strong>PH payment recorded</strong><small>Verified on-chain amount: {money(request.amount || 20)}</small><small>Recorded: {formatPHDate(request.sentAt)}</small></div></div>
                  )}
                </article>
              )) : (
                <div className="pg-empty-state"><span><Icon name="shield" size={25}/></span><b>{phRequests.length ? "No requests in this category" : "No PH requests yet"}</b><p>{phRequests.length ? "Choose another filter to view your PH activity." : "Purchase PINs in the PIN Shop, then choose how many to submit together (up to your remaining daily PH quota)."}</p></div>
              )}
            </div>
            <Pagination page={phActivityPage} total={visiblePHRequests.length} onChange={setPhActivityPage}/>
            </>}
            {phTab === "History" && <div className="pg-ph-history-section">
              <div className="pg-ph-history-heading"><div><h3>Completed PH History</h3><p>Completed PH requests with their assigned GH recipient and payment reference.</p></div><div className="pg-ph-history-tools"><span className="pg-demo-tag">{phHistoryRows.length} RECORDS</span><select aria-label="Sort PH history" value={pinWalletHistorySort} onChange={e=>setPinWalletHistorySort(e.target.value)}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select></div></div>
              {phHistoryRows.length ? <div className="pg-ph-history-table-wrap"><table className="pg-ph-history-table">
                <thead><tr><th>Sr. No.</th><th>PH ID</th><th>Amount</th><th>GH User ID</th><th>GH Full Name</th><th>Date &amp; Time</th><th>GH Wallet Address</th><th>TRX Hash</th><th>Status</th></tr></thead>
                <tbody>{pagedPHHistoryRows.map((row,index)=>{
                  const recipients=Array.isArray(row.gh_recipients)?row.gh_recipients:[];
                  const txHash=row.payment_tx_hash||"";
                  return <tr key={row.ph_id}>
                    <td>{(phHistoryPage-1)*PAGE_SIZE+index+1}</td><td className="pg-ph-history-id">{row.ph_id}</td><td>{money(row.amount)}</td>
                    <td><div className="pg-ph-history-stack">{recipients.length?recipients.map((r,i)=><span key={`${r.ghUserId}-${i}`}>{r.ghUserId||"—"}</span>):"—"}</div></td>
                    <td><div className="pg-ph-history-stack">{recipients.length?recipients.map((r,i)=><span key={`${r.ghFullName}-${i}`}>{r.ghFullName||"—"}</span>):"—"}</div></td>
                    <td>{formatPHDate(row.payment_sent_at)}</td>
                    <td><div className="pg-ph-history-stack">{recipients.length?recipients.map((r,i)=>r.walletAddress?<button type="button" className="pg-ph-copy-link" key={`${r.walletAddress}-${i}`} onClick={()=>copyGhWallet(r.walletAddress)} title="Click to copy full wallet address">{shortWalletValue(r.walletAddress)} <Icon name="copy" size={13}/>{copiedWalletAddress===r.walletAddress?<small>Copied</small>:null}</button>:<span key={i}>—</span>):"—"}</div></td>
                    <td>{isBscScanHash(txHash)?<a className="pg-ph-explorer-link" href={`https://testnet.bscscan.com/tx/${txHash}`} target="_blank" rel="noopener noreferrer" title="Open transaction on BscScan">{shortWalletValue(txHash)} <Icon name="arrow" size={13}/></a>:<span className="pg-ph-no-hash">{row.metadata?.practiceMode?"Practice · no on-chain hash":"Not available"}</span>}</td>
                    <td><span className="pg-ph-status status-complete"><i/>Completed</span></td>
                  </tr>;
                })}</tbody>
              </table></div> : <div className="pg-empty-state"><b>No successful PH records yet</b><p>Completed PH transactions will appear here after payment is recorded.</p></div>}
              <Pagination page={phHistoryPage} total={phHistoryRows.length} onChange={setPhHistoryPage}/>
            </div>}
            {phMessage && <p className="pg-wallet-message" role="status">{phMessage}</p>}
            <p className="pg-notice"><Icon name="shield" size={17}/> BNB Testnet: after GH assignment, your first Send PH action deploys your individual account automatically, then completes any required token approval and the two 10 mUSDT transfers. PEERGOLD marks PH complete only after backend receipt/event verification.</p>
          </section>
          {phSendRequest && <div className="pg-modal-backdrop" onClick={() => setPhSendRequest(null)}>
            <div className="pg-pin-modal pg-ph-wallet-modal pg-halo-surface" data-halo="imperial-dual" role="dialog" aria-modal="true" aria-labelledby="pg-ph-send-title" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="pg-ph-modal-close" onClick={() => setPhSendRequest(null)} aria-label="Close payment confirmation"><Icon name="close" size={18}/></button>
              <div className="pg-ph-modal-token">₮</div>
              <p className="pg-eyebrow">WALLET CONFIRMATION</p>
              <h2 id="pg-ph-send-title">Review USDT transfer</h2>
              <p className="pg-ph-modal-intro">If this is your first PH, your individual account is deployed automatically first. Then any required token approval and the two 10 mUSDT PH transfers are confirmed in MetaMask.</p>
              <div className="pg-ph-modal-amount"><span>You are sending</span><strong>{money(phSendRequest.amount || 20)}</strong></div>
              <div className="pg-modal-line"><span>Transfer 1 · 10 USDT</span><strong>{shortAddress(phSendRequest.links?.[0]?.address)}</strong></div>
              <div className="pg-modal-line"><span>Transfer 2 · 10 USDT</span><strong>{shortAddress(phSendRequest.links?.[1]?.address || phSendRequest.links?.[0]?.address)}</strong></div>
              <div className="pg-modal-line"><span>Network</span><strong>BNB Testnet · Chain ID 97</strong></div>
              <p className="pg-pin-modal-note">On first use, MetaMask asks you to deploy your account. If token allowance is missing, a separate approval is also required; then confirm the PH transaction. Subsequent PH payments skip deployment.</p>
              {pendingPhConfirmation && pendingPhConfirmation.id === phSendRequest.id && <button className="pg-secondary-button" type="button" onClick={() => verifyPendingPhPayment(pendingPhConfirmation)}>Retry transaction verification</button>}
              <div className="pg-modal-actions"><button className="pg-secondary-button" onClick={() => setPhSendRequest(null)}>Cancel</button><button className="pg-gold-button" onClick={confirmBlockchainPHSend} disabled={smartAccountBusy}>{pendingPhConfirmation?.id === phSendRequest.id ? "Verify Payment" : smartAccountBusy ? "Processing…" : "Send 20 USDT"}</button></div>
            </div>
          </div>}
           </>}
        {page === "GH Activity" && <>
          <section className="pg-gh-activity-page pg-halo-surface" data-halo="imperial-dual" aria-labelledby="pg-gh-activity-title">
            <div className="pg-gh-head">
              <div className="pg-gh-heading-copy">
                <span className="pg-gh-heading-icon"><Icon name="clock" size={20}/></span>
                <div><p className="pg-eyebrow">GET HELP TRACKER</p><h2 id="pg-gh-activity-title">GH Activity</h2><p>Track GH entitlements released after successful PH streak completion.</p></div>
              </div>
              <span className="pg-gh-cycle-tag">PH STREAK · 12–24 HOUR WINDOW</span>
            </div>

            <div className="pg-gh-schedule-strip pg-gh-streak-window">
              <div className="pg-gh-schedule-item"><span className="pg-gh-schedule-number"><Icon name="clock" size={16}/></span><div><strong>GH receiving window</strong><small>Starts after all committed PHs are successfully completed.</small></div><span className="pg-gh-schedule-day">12–24 HRS</span></div>
            </div>

            <div className="pg-gh-metrics">
              <article className="pg-gh-metric"><span>ACTIVE GH</span><strong>{ghActivity.length}</strong><small>Upcoming · Due · Matched</small></article>
              <article className="pg-gh-metric"><span>COMPLETED GH</span><strong>{ghHistory.length}</strong><small>Simulated payment records</small></article>
              <article className="pg-gh-metric"><span>GH RELEASE RULE</span><strong>12–24h</strong><small>After successful streak PH completion</small></article>
            </div>

            <div className="pg-gh-content-card">
              <div className="pg-gh-content-toolbar">
                <div><h3>GH records</h3><p>GH eligibility follows successful streak completion and the recorded receiving window.</p></div>
                <div className="pg-gh-tabs" role="tablist" aria-label="GH activity views">
                  <button type="button" role="tab" aria-selected={ghView === "Active"} className={ghView === "Active" ? "is-active" : ""} onClick={() => setGhView("Active")}>Active <b>{ghActivity.length}</b></button>
                  <button type="button" role="tab" aria-selected={ghView === "History"} className={ghView === "History" ? "is-active" : ""} onClick={() => setGhView("History")}>History <b>{ghHistory.length}</b></button>
                </div>
              </div>

              {ghView === "Active" ? <div className="pg-gh-record-list">
                {ghActivity.length ? pagedGhActivity.map((row,index) => {
                  const now = istNow.getTime();
                  const due = row.dueAt ? new Date(row.dueAt).getTime() : null;
                  const deadline = row.deadlineAt ? new Date(row.deadlineAt).getTime() : null;
                  const timer = (target) => { if (!target || !Number.isFinite(target)) return "—"; const ms=Math.max(0,target-now); const d=Math.floor(ms/86400000), h=Math.floor(ms%86400000/3600000), m=Math.floor(ms%3600000/60000); return d ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`; };
                  const status = String(row.status || "UPCOMING").toUpperCase();
                  const dueLabel = status === "UPCOMING" ? timer(due) : status === "OVERDUE" ? "Overdue" : "Due now";
                  const actionLabel = status === "MATCHED" || status === "DUE" ? timer(deadline || (due ? due+86400000 : null)) : status === "OVERDUE" ? "Window expired" : "Starts when due";
                  return <article className="pg-gh-record" key={row.id || `${row.phId}-${row.sequence}`}>
                    <div className="pg-gh-record-top"><div className="pg-gh-record-index">{String((ghActivePage-1)*PAGE_SIZE+index+1).padStart(2,"0")}</div><div className="pg-gh-record-title"><span>{row.streakBased ? `GH for streak #${row.sourceStreakNumber || "—"}` : (Number(row.sequence || (index%2+1)) === 1 ? "Legacy 1st GH" : "Legacy 2nd GH")}</span><strong>{row.phId || "PH ID pending"}</strong></div><span className={`pg-gh-status-pill status-${status.toLowerCase()}`}>{status.replaceAll("_"," ")}</span></div>
                    {status !== "UPCOMING" && <div className="pg-gh-member-details"><div><small>PH USER ID</small><strong>{row.ghUserId || "Awaiting PH sender"}</strong></div><div><small>PH USERNAME</small><strong>{row.ghUsername || "Not assigned yet"}</strong></div>{row.ghWallet && <div><small>PH WALLET ADDRESS</small><strong>{row.ghWallet}</strong></div>}</div>}
                    <div className="pg-gh-countdowns"><div className="pg-gh-countdown-box"><span><Icon name="calendar-clock" size={14}/> {"12–24 HOUR RECEIVING WINDOW"}</span><strong>{dueLabel}</strong><small>{status === "UPCOMING" ? "Time until this GH is due" : "Scheduled release"}</small></div><div className="pg-gh-countdown-box pg-gh-countdown-deadline"><span><Icon name="timer" size={14}/> {ghDueHours}-HOUR ACTION WINDOW</span><strong>{actionLabel}</strong><small>{status === "MATCHED" || status === "DUE" ? `${ghDueHours}-hour confirmation window after GH eligibility` : status === "OVERDUE" ? `${ghDueHours}-hour window has ended` : "Begins when GH becomes due"}</small></div></div>
                    {status === "MATCHED" && <button type="button" className="pg-gold-button pg-gh-received-button" onClick={() => confirmGHReceived(row.id)}>Confirm GH Received · {money(row.amount)}</button>}
                  </article>;
                }) : <div className="pg-gh-empty-state"><span><Icon name="calendar-check" size={24}/></span><strong>No active GH schedules</strong><p>Your streak-linked GH entitlement will appear here after the required successful PH streak is completed.</p></div>}
                <Pagination page={ghActivePage} total={ghActivity.length} onChange={setGhActivePage}/>
              </div> : <div className="pg-gh-history-list">
                {ghHistory.length ? pagedGhHistory.map((row,index)=><article className="pg-gh-history-card" key={row.id || index}><span className="pg-gh-history-icon"><Icon name="check" size={18}/></span><div className="pg-gh-history-info"><strong>{row.phId || "PH record"} <span>· {row.streakBased ? `STREAK ${row.sourceStreakNumber || "—"}` : `LEGACY GH ${row.sequence || "—"}`}</span></strong><small>PH: {row.ghUserId || "—"} · {row.ghUsername || "Member"}</small>{row.ghWallet && <small>PH Wallet: {row.ghWallet}</small>}<small>Received {formatPHDate(row.completedAt)}</small></div><span className="pg-gh-status-pill status-completed">COMPLETED</span></article>) : <div className="pg-gh-empty-state"><span><Icon name="history" size={24}/></span><strong>No completed GH yet</strong><p>Completed GH records will be listed here with their matching member details.</p></div>}
                <Pagination page={ghHistoryPage} total={ghHistory.length} onChange={setGhHistoryPage}/>
              </div>}
            </div>
            {ghMessage && <p className="pg-wallet-message" role="status">{ghMessage}</p>}
            <p className="pg-gh-footnote"><Icon name="shield" size={15}/> GH eligibility is linked to verified PH streak completion. Legacy Day 8 / Day 16 records remain historical.</p>
          </section>
        </>}

                {page === "My Team" && <div className="pg-team-page">
          <section className="pg-page-panel pg-team-overview-heading pg-halo-surface" data-halo="indigo-saffron"><div className="pg-section-heading"><div><p className="pg-eyebrow">NETWORK OVERVIEW</p><h2>My team</h2><p className="pg-subheading">Track your downline, level unlock progress and Level Income.</p></div><button className="pg-admin-outline" onClick={loadTeamOverview}>Refresh</button></div></section>
          {teamError&&<p className="pg-wallet-message" role="alert">{teamError}</p>}
          <section className="pg-page-panel pg-team-metrics-panel"><div className="pg-team-metrics">
            <article><span>DIRECT MEMBERS</span><strong>{teamOverview.team.directMembers}</strong><small>Personally referred members</small></article>
            <article><span>TOTAL DOWNLINE</span><strong>{teamOverview.team.totalMembers}</strong><small>Members across 10 levels</small></article>
            <article><span>ACTIVE MEMBERS</span><strong>{teamOverview.team.activeMembers}</strong><small>Currently active team</small></article>
            <article><span>LEVELS UNLOCKED</span><strong>{teamOverview.team.unlockedLevels}/10</strong><small>1 active direct with completed PH unlocks all generations</small></article>
            <article><span>TODAY'S LEVEL INCOME</span><strong>{money(teamOverview.income.today_income||0)}</strong><small>Level Income credits today</small></article>
            <article><span>TOTAL LEVEL INCOME</span><strong>{money(teamOverview.income.total_income||0)}</strong><small>All-time Level Income credits</small></article>
          </div></section>
          <section className="pg-page-panel pg-working-income-panel pg-halo-surface" data-halo="saffron-dominant">
            <div className="pg-section-heading"><div><p className="pg-eyebrow">WORKING INCOME</p><h3>Working Income Withdrawal</h3><p className="pg-subheading">Every 100 USDT of eligible Working Income unlocks one GH request of 100 USDT. PH-linked streak GH entitlements are tracked separately in GH Activity.</p></div><span className="pg-demo-tag">100 USDT / REQUEST</span></div>
            <div className="pg-working-income-metrics">
              <article><span>TOTAL WORKING INCOME</span><strong>{money(teamOverview.workingIncome?.earned||0)}</strong></article>
              <article><span>ALREADY USED / REQUESTED</span><strong>{money(teamOverview.workingIncome?.used||0)}</strong></article>
              <article><span>AVAILABLE WORKING INCOME</span><strong>{money(teamOverview.workingIncome?.available||0)}</strong></article>
              <article><span>ELIGIBLE GH REQUESTS</span><strong>{teamOverview.workingIncome?.eligibleRequests||0}</strong></article>
            </div>
            <form className="pg-working-income-form" onSubmit={createGHRequest}>
              <div><label htmlFor="gh-quantity">Number of GH requests</label><input id="gh-quantity" type="number" min="1" max={Math.max(1,teamOverview.workingIncome?.eligibleRequests||1)} step="1" value={ghQuantity} onChange={e=>setGhQuantity(Math.max(1,Number(e.target.value)||1))}/><small>Each request is fixed at 100 USDT. Maximum currently eligible: {teamOverview.workingIncome?.eligibleRequests||0}.</small></div>
              <div className="pg-working-income-total"><span>REQUEST TOTAL</span><strong>{money(Number(ghQuantity)*100)}</strong></div>
              <button type="submit" className="pg-gold-button" disabled={!(teamOverview.workingIncome?.eligibleRequests>0)||ghQuantity>(teamOverview.workingIncome?.eligibleRequests||0)}>Request GH</button>
            </form>
            {ghMessage&&<p className="pg-wallet-message" role="status">{ghMessage}</p>}
            <div className="pg-pin-record-list">{ghRequests.map(row=><div className="pg-pin-record" key={row.id}><span className="pg-pin-record-icon"><Icon name="users"/></span><div><strong>{row.id}</strong><small>{new Date(row.createdAt).toLocaleString()} · {row.unmatched.toFixed(2)} USDT unmatched</small></div><span className="pg-pin-pending">{row.status}</span></div>)}</div>
          </section>
          <section className="pg-page-panel pg-team-income">
            <div className="pg-section-heading"><div><p className="pg-eyebrow">LEVEL INCOME</p><h3>My Level Income</h3><p className="pg-subheading">Up to 0.50 USDT per generation from each completed PH, subject to one active completed-PH direct.</p></div></div>
            <div className="pg-income-summary-grid">
              <article className="pg-income-summary-card selected"><span>Total Level Income</span><strong>{money(teamOverview.income.level_income||0)}</strong><small>5.00 USDT PH pool · configured per-generation distribution</small></article>
            </div>
            <div className="pg-income-history-list">{filteredIncomeHistory.length?pagedIncomeHistory.map(row=><article className="pg-income-history-row" key={row.id}><div><strong>{`Level ${row.metadata?.level||'—'} commission`}</strong><small>{row.metadata?.sourceMemberName||row.metadata?.sourceMemberId||row.source_reference||'Income activity'} · {formatPHDate(row.earned_at)}</small><small>{row.status.toUpperCase()} {row.metadata?.levelAmount!=null?` · ${Number(row.metadata.levelAmount).toFixed(2)} USDT / generation`:row.metadata?.rate!=null?` · Legacy ${row.metadata.rate}%`:''}</small></div><b>{money(row.amount)}</b></article>):<div className="pg-empty-state"><span><Icon name="clock" size={25}/></span><b>No Level Income records yet</b><p>When eligible Level Income is credited, its details will appear here.</p></div>}<Pagination page={incomeHistoryPage} total={filteredIncomeHistory.length} onChange={setIncomeHistoryPage}/></div>
          </section>
          <section className="pg-page-panel pg-team-levels">
            <div className="pg-section-heading"><div><p className="pg-eyebrow">10-LEVEL NETWORK</p><h3>Team Chart</h3></div></div>
            {teamLoading && !teamOverviewLoadedRef.current ? <p className="pg-notice">Loading your downline...</p> : !teamOverviewLoadedRef.current && teamError ? <p className="pg-notice">{teamError}</p> : <>
              <div className="pg-team-chart-frame">
                <div className="pg-team-chart-scroll" aria-label="Scrollable 10-level team chart">
                  <table className="pg-team-chart-table">
                    <thead><tr><th className="pg-team-chart-sticky">Level</th><th>Total Members</th><th>Active Members</th><th>PH Qty</th><th>Total PH (USDT)</th><th>Level Income Earned (USDT)</th><th>View</th></tr></thead>
                    <tbody>{teamOverview.team.levels.map(level=><tr key={level.level}>
                      <td className="pg-team-chart-sticky"><span className="pg-team-chart-level">L{level.level}</span></td>
                      <td>{level.memberCount}</td><td>{level.activeMembers}</td><td>{level.totalPHQty||0}</td>
                      <td className="pg-team-chart-ph">{money(level.totalPH||0)}</td><td className="pg-team-chart-income">{money(level.levelIncome||0)}</td>
                      <td><button type="button" className="pg-team-chart-view" onClick={()=>openTeamMemberReport(level.level)}>VIEW</button></td>
                    </tr>)}</tbody>
                  </table>
                </div>

              </div>
            </>}

          </section>
                      <section className="pg-page-panel pg-working-history-section"><div className="pg-section-heading"><div><p className="pg-eyebrow">WORKING INCOME RECORDS</p><h3>Working Income Withdrawal History</h3><p className="pg-subheading">Your Working Income GH request and completion records.</p></div></div>{teamOverview.workingIncome?.history?.length ? <div className="pg-working-history-wrap"><table className="pg-working-history-table"><thead><tr><th>Sr. No.</th><th>GH ID</th><th>Quantity of GH (USDT)</th><th>Requested On (IST)</th><th>Received On (IST)</th><th>TX Hash</th><th>Status</th></tr></thead><tbody>{teamOverview.workingIncome.history.map((row,index)=><tr key={row.id}><td>{index+1}</td><td>{row.id}</td><td>{money(row.requested_amount)}</td><td>{formatPHDate(row.created_at)}</td><td>{row.received_at?formatPHDate(row.received_at):"—"}</td><td>{row.tx_hash||"—"}</td><td><span className={`pg-team-member-status ${row.status==='COMPLETED'?'active':'inactive'}`}>{row.status}</span></td></tr>)}</tbody></table></div>:<div className="pg-empty-state"><b>No Working Income withdrawal records yet</b><p>Submitted GH requests will appear here.</p></div>}</section>
          {teamReportLevel!=null && selectedTeamReportLevel && <div className="pg-team-report-overlay" role="presentation" onMouseDown={event=>{if(event.target===event.currentTarget)setTeamReportLevel(null);}}>
            <section className="pg-team-report-modal" role="dialog" aria-modal="true" aria-labelledby="pg-team-report-title">
              <header className="pg-team-report-header"><div><h3 id="pg-team-report-title">Level {teamReportLevel} — Member Report</h3><p>{selectedTeamReportLevel.memberCount} members · {money(selectedTeamReportLevel.totalPH||0)} total PH · {money(selectedTeamReportLevel.levelIncome||0)} level income</p></div><button type="button" className="pg-team-report-close" onClick={()=>setTeamReportLevel(null)} aria-label="Close member report"><Icon name="close" size={18}/></button></header>
              <div className="pg-team-report-kpis">
                <article><span>Total Members</span><strong>{selectedTeamReportLevel.memberCount}</strong></article>
                <article><span>PH Quantity</span><strong>{selectedTeamReportLevel.totalPHQty||0}</strong></article>
                <article><span>Total PH (USDT)</span><strong>{money(selectedTeamReportLevel.totalPH||0)}</strong></article>
                <article><span>Level Income Earned</span><strong>{money(selectedTeamReportLevel.levelIncome||0)}</strong></article>
              </div>
              <div className="pg-team-report-controls">
                <input type="search" value={teamReportSearch} onChange={event=>{setTeamReportSearch(event.target.value);setTeamReportPage(1);}} placeholder="Search member ID, name or wallet..." aria-label="Search level members"/>
              </div>
              <div className="pg-team-report-table-wrap"><table className="pg-team-report-table"><thead><tr><th>Sr. No.</th><th>User ID</th><th>Full Name</th><th>Wallet Address</th><th>PH Qty</th><th>PH Paid (USDT)</th><th>PIN Holding</th><th>Income Earned (USDT)</th><th>Joining Date &amp; Time (IST)</th><th>Status</th></tr></thead><tbody>
                {pagedTeamReportRows.map((member,index)=><tr key={member.id}><td>{(teamReportPage-1)*PAGE_SIZE+index+1}</td><td className="pg-team-report-mono">{member.user_id||"—"}</td><td>{member.full_name||"—"}</td><td className="pg-team-report-wallet">{member.wallet_address||"Not registered"}</td><td>{member.ph_qty||0}</td><td>{money(member.total_ph||0)}</td><td>{member.pin_holding||0}</td><td className="pg-team-chart-income">{money(member.level_income||0)}</td><td>{formatPHDate(member.created_at)}</td><td><span className={`pg-team-member-status ${member.status==='active'?'active':'inactive'}`}>{member.status}</span></td></tr>)}
                {!pagedTeamReportRows.length && <tr><td colSpan="10" className="pg-team-report-empty">No members found for this search or filter.</td></tr>}
              </tbody></table></div>
              <footer className="pg-team-report-footer"><span>Page {teamReportPage} of {teamReportPages} · {teamReportRows.length} members</span><div><button type="button" disabled={teamReportPage<=1} onClick={()=>setTeamReportPage(page=>Math.max(1,page-1))}>← Previous</button><button type="button" disabled={teamReportPage>=teamReportPages} onClick={()=>setTeamReportPage(page=>Math.min(teamReportPages,page+1))}>Next →</button></div></footer>
            </section>
          </div>}

        </div>}

                {page === "PIN Shop" && <section className="pg-page-panel pg-pin-shop pg-halo-surface" data-halo="saffron-indigo">
          <div className="pg-section-heading"><div><p className="pg-eyebrow">PIN PURCHASE CENTRE</p><h2>Buy PINs</h2><p className="pg-subheading">Purchase PINs for your account.</p></div><span className="pg-demo-tag">PRACTICE MODE</span></div>
          <div className="pg-pin-summary-grid">
            <div className="pg-pin-summary"><span>PRICE PER PIN</span><strong>{pinPrice.toFixed(2)} USDT</strong></div>
            <div className="pg-pin-summary"><span>AVAILABLE PINs</span><strong>{availablePinCount}</strong></div>
          </div>
          <div className="pg-pin-buy-card">
            <div className="pg-pin-card-heading"><span className="pg-pin-icon"><Icon name="pin" size={25}/></span><div><h3>Standard PIN</h3><p>Each PIN is priced at {pinPrice.toFixed(2)} USDT.</p></div></div>
            <div className="pg-pin-quantity"><span>Select quantity</span><div><button type="button" aria-label="Decrease quantity" onClick={() => setPinQuantity(q => Math.max(1,q-1))} disabled={pinQuantity<=1}><Icon name="minus"/></button><input aria-label="PIN purchase quantity" type="number" min="1" max="5000" step="1" value={pinQuantity} onChange={e=>setPinQuantity(Math.min(5000,Math.max(1,Number.parseInt(e.target.value,10)||1)))}/><button type="button" aria-label="Increase quantity" onClick={() => setPinQuantity(q => Math.min(5000,q+1))} disabled={pinQuantity>=5000}><Icon name="plus"/></button></div></div>
            <div className="pg-pin-total"><span>Total payment</span><strong>{money(pinTotal)}</strong></div>
            <button className="pg-gold-button pg-pin-buy-button" onClick={async () => { setPinMessage(""); if (await ensureWalletReadyForAction()) setPinConfirmOpen(true); }} disabled={pinQuantity<1||pinQuantity>5000}>Continue to payment <Icon name="arrow" size={17}/></button>
            <p className="pg-pin-payment-note"><Icon name="shield" size={16}/> Practice simulator only. No wallet payment or real USDT transfer is performed.</p>
          </div>
          {pinMessage && <p className="pg-wallet-message" role="status">{pinMessage}</p>}
          <section className="pg-pin-transfer-card">
            <div className="pg-section-heading"><div><p className="pg-eyebrow">PIN OWNERSHIP</p><h2>Transfer PIN</h2><p className="pg-subheading">Verify the recipient's User ID and full name before sending unused PINs.</p></div></div>
            <form className="pg-pin-transfer-form" onSubmit={transferPins}>
              <label>Recipient User ID<input value={pinTransferUserId} onChange={e=>{setPinTransferUserId(e.target.value);setPinTransferRecipient(null);}} placeholder="Enter PEERGOLD User ID" required /></label>
              <button className="pg-pin-verify-button" type="button" onClick={lookupPinRecipient} disabled={pinTransferLookupBusy||!pinTransferUserId.trim()}>{pinTransferLookupBusy?"Checking…":"Verify User ID"}</button>
              <label>PIN quantity<input type="number" min="1" max="100" value={pinTransferQuantity} onChange={e=>setPinTransferQuantity(Math.max(1,Number(e.target.value)||1))} required /></label>
              <button className="pg-gold-button" type="submit" disabled={!pinTransferRecipient||pinTransferBusy}>{pinTransferBusy?"Transferring…":"Transfer PINs"}</button>
            </form>
            {pinTransferRecipient&&<div className="pg-pin-recipient-verified"><Icon name="check" size={18}/><div><small>VERIFIED RECIPIENT</small><strong>{pinTransferRecipient.fullName}</strong><span>{pinTransferRecipient.userId}</span></div></div>}
            <p className="pg-pin-payment-note">Only unused PINs can be transferred. Requested, consumed or burned PINs cannot be transferred.</p>
            {pinTransferMessage && <p className="pg-wallet-message" role="status">{pinTransferMessage}</p>}
            <h3>PIN Transfer History</h3>
            {pinTransfers.length ? <div className="pg-pin-transfer-history-wrap"><table className="pg-pin-transfer-history"><thead><tr><th>Sr. No.</th><th>Transfer ID</th><th>Direction</th><th>To / From User ID</th><th>Name</th><th>Quantity</th><th>Date &amp; Time</th><th>Status</th></tr></thead><tbody>{pagedPinTransfers.map((row,index)=><tr key={row.id}><td>{(pinTransferPage-1)*PAGE_SIZE+index+1}</td><td>{row.transfer_id||row.id||"—"}</td><td>{row.direction}</td><td>{row.counterparty_user_id||"—"}</td><td>{row.counterparty_name||"Member"}</td><td>{row.quantity}</td><td>{formatPHDate(row.transferred_at)}</td><td><span className="pg-pin-transfer-status">{row.status}</span></td></tr>)}</tbody></table></div> : <p className="pg-pin-payment-note">No PIN transfers yet.</p>}
            <Pagination page={pinTransferPage} total={pinTransfers.length} onChange={setPinTransferPage}/>
          </section>
          <section className="pg-pin-wallet-history-section pg-shop-purchase-history">
            <div className="pg-pin-wallet-section-head"><div><p className="pg-eyebrow">ORDER RECORDS</p><h3>Purchase History</h3><p>These are the same purchase transactions displayed in your Pin Wallet.</p></div></div>
            {purchaseHistory.length?<div className="pg-pin-wallet-table-wrap"><table className="pg-pin-wallet-table"><thead><tr><th>Sr. No.</th><th>TX ID</th><th>Quantity</th><th>Value</th><th>Date &amp; Time</th><th>Hash / Practice Reference</th><th>Status</th></tr></thead><tbody>{pagedPurchaseHistory.map((row,i)=><tr key={row.tx_id}><td>{(pinPurchasePage-1)*PAGE_SIZE+i+1}</td><td>{row.tx_id}</td><td>{row.quantity}</td><td>{money(row.total_amount)}</td><td>{formatPHDate(row.created_at)}</td><td>{row.transaction_hash&&isBscScanHash(row.transaction_hash)?<a href={`https://bscscan.com/tx/${row.transaction_hash}`} target="_blank" rel="noopener noreferrer">{shortWalletValue(row.transaction_hash)}</a>:row.practice_reference||"—"}</td><td>{row.status}</td></tr>)}</tbody></table></div>:<p className="pg-pin-wallet-empty">No purchase orders recorded yet.</p>}
            <Pagination page={pinPurchasePage} total={purchaseHistory.length} onChange={setPinPurchasePage}/>
          </section>
          <div className="pg-section-heading pg-pin-list-heading"><div><p className="pg-eyebrow">YOUR PIN INVENTORY</p><h2>My PINs</h2></div><span className="pg-demo-tag">{pinRecords.length} RECORDS</span></div>
          {pinRecords.length ? <div className="pg-pin-record-list">{pinRecords.map(pin=><div className="pg-pin-record" key={pin.id}><span className="pg-pin-record-icon"><Icon name="pin"/></span><div><strong>{pin.id}</strong><small>{new Date(pin.createdAt).toLocaleString()}</small></div><span className="pg-pin-pending">{pin.status}</span></div>)}</div> : <div className="pg-empty-state"><span><Icon name="pin" size={25}/></span><b>No PINs purchased yet</b><p>Your PIN purchase records will appear here.</p></div>}
          {pinConfirmOpen && <div className="pg-modal-backdrop" onClick={() => setPinConfirmOpen(false)}><div className="pg-pin-modal pg-halo-surface" data-halo="imperial-dual" role="dialog" aria-modal="true" aria-labelledby="pg-pin-confirm-title" onClick={e=>e.stopPropagation()}><p className="pg-eyebrow">ORDER SUMMARY</p><h2 id="pg-pin-confirm-title">Confirm PIN purchase</h2><div className="pg-modal-line"><span>Quantity</span><strong>{pinQuantity} PIN{pinQuantity>1?"s":""}</strong></div><div className="pg-modal-line"><span>Price per PIN</span><strong>{pinPrice.toFixed(2)} USDT</strong></div><div className="pg-modal-line pg-modal-total"><span>Total</span><strong>{money(pinTotal)}</strong></div><p className="pg-pin-modal-note">Practice-mode order only. This records PINs in the local simulator; it does not send or verify real USDT.</p><div className="pg-modal-actions"><button className="pg-secondary-button" onClick={()=>setPinConfirmOpen(false)}>Cancel</button><button className="pg-gold-button" onClick={buyDemoPins}>Create practice order</button></div></div></div>}
          {pinPurchaseSuccess && <div className="pg-modal-backdrop pg-success-backdrop" onClick={()=>setPinPurchaseSuccess(null)}><div className="pg-success-modal" role="dialog" aria-modal="true" aria-labelledby="pg-pin-success-title" onClick={e=>e.stopPropagation()}><div className="pg-success-mark"><Icon name="check" size={36}/></div><p className="pg-eyebrow">PIN SHOP · PRACTICE ORDER</p><h2 id="pg-pin-success-title">PIN Successfully Purchased!</h2><p>Your practice order has been recorded successfully.</p><div className="pg-success-details"><span>Quantity <b>{pinPurchaseSuccess.quantity} PIN(s)</b></span><span>Order value <b>{money(pinPurchaseSuccess.totalAmount)}</b></span><span>Reference <b>{pinPurchaseSuccess.reference}</b></span></div><span className="pg-success-practice-tag">SIMULATOR MODE · NO REAL USDT TRANSFER</span><button className="pg-gold-button" onClick={()=>setPinPurchaseSuccess(null)}>Continue</button></div></div>}
        </section>}

        {page === "Profile" && <section className="pg-page-panel pg-halo-surface" data-halo="indigo-dominant"><p className="pg-eyebrow">ACCOUNT INFORMATION</p><h2>My profile</h2><div className="pg-profile-avatar">{(user?.fullName || "M").slice(0,1).toUpperCase()}</div><h3 className="pg-profile-name">{user?.fullName || "Member"}</h3><p className="pg-profile-email">{user?.email || "—"}</p><div className="pg-profile-fields">{[["User ID",user?.userId || user?.publicId || user?.id || "—"],["Sponsor ID",user?.sponsorCode || "—"],["Referral ID",user?.referralCode || "—"],["Email",user?.email || "—"],["Verified account wallet",walletConnected ? walletAddress : "Not verified"],["Joined since",user?.createdAt ? new Date(user.createdAt).toLocaleDateString("en-IN") : "—"]].map(([k,v])=><div className="pg-profile-field" key={k}><span>{k}</span><strong>{v}</strong></div>)}</div><p className="pg-notice"><Icon name="shield" size={17}/> Account details and verified wallet are loaded from your PEERGOLD member profile.</p></section>}

        {page === "Pin Wallet" && <section className="pg-page-panel pg-pin-wallet-page pg-halo-surface" data-halo="saffron-indigo">
          <div className="pg-section-heading"><div><p className="pg-eyebrow">PEERGOLD PIN LEDGER</p><h2>Pin Wallet</h2><p className="pg-subheading">A complete record of PIN purchases, transfers, receipts and PH usage.</p></div><div className="pg-pin-wallet-tools"><span className="pg-demo-tag">LIVE DATABASE RECORDS</span><select aria-label="Sort Pin Wallet history" value={pinWalletHistorySort} onChange={e=>setPinWalletHistorySort(e.target.value)}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select></div></div>
          <div className="pg-pin-wallet-summary">
            <article><span>Available PINs</span><strong>{Number(pinWalletSummary.available||0)}</strong><small>Ready to use or transfer</small></article>
            <article><span>Purchased PINs</span><strong>{Number(pinWalletSummary.purchased||0)}</strong><small>Total purchased</small></article>
            <article><span>Transferred PINs</span><strong>{Number(pinWalletSummary.transferred||0)}</strong><small>Sent to other members</small></article>
            <article><span>Used / Burned</span><strong>{Number(pinWalletSummary.used_burned||0)}</strong><small>Permanently consumed</small></article>
          </div>

          <section className="pg-pin-wallet-history-section pg-pin-history-purchases">
            <div className="pg-pin-wallet-section-head"><div><p className="pg-eyebrow">SHOP TRANSACTIONS</p><h3>Purchase History</h3><p>Each PIN Shop order remains a separate purchase record.</p></div><span>{purchaseHistory.length} ORDERS</span></div>
            {purchaseHistory.length?<div className="pg-pin-wallet-table-wrap"><table className="pg-pin-wallet-table"><thead><tr><th>Sr. No.</th><th>TX ID</th><th>Purchase Quantity</th><th>Value</th><th>Date &amp; Time</th><th>Transaction Hash / Reference</th><th>Status</th></tr></thead><tbody>{pagedPurchaseHistory.map((row,i)=><tr key={row.tx_id}><td>{(pinPurchasePage-1)*PAGE_SIZE+i+1}</td><td>{row.tx_id}</td><td>{row.quantity}</td><td>{money(row.total_amount)}</td><td>{formatPHDate(row.created_at)}</td><td>{row.transaction_hash&&isBscScanHash(row.transaction_hash)? <a href={`https://bscscan.com/tx/${row.transaction_hash}`} target="_blank" rel="noopener noreferrer">{shortWalletValue(row.transaction_hash)}</a> : (row.practice_reference||"—")}</td><td><span className="pg-pin-transfer-status">{row.status}</span></td></tr>)}</tbody></table></div>:<p className="pg-pin-wallet-empty">No purchase orders recorded yet.</p>}
            <Pagination page={pinPurchasePage} total={purchaseHistory.length} onChange={setPinPurchasePage}/>
          </section>

          <section className="pg-pin-wallet-history-section pg-pin-history-transfers">
            <div className="pg-pin-wallet-section-head"><div><p className="pg-eyebrow">PIN OWNERSHIP MOVEMENT</p><h3>PIN Transfer History</h3><p>Sent and received records share the same transfer reference.</p></div></div>
            {pinTransfers.length?<div className="pg-pin-wallet-table-wrap"><table className="pg-pin-wallet-table"><thead><tr><th>Sr. No.</th><th>Transfer ID</th><th>Direction</th><th>{"To / From User ID"}</th><th>Name</th><th>Quantity</th><th>Date &amp; Time</th><th>Status</th></tr></thead><tbody>{pagedPinTransfers.map((row,i)=><tr key={`${row.transfer_id||row.id}-${row.direction}`}><td>{(pinTransferPage-1)*PAGE_SIZE+i+1}</td><td className="pg-ph-history-id">{row.transfer_id||row.id}</td><td>{row.direction}</td><td>{row.counterparty_user_id||"—"}</td><td>{row.counterparty_name||"Member"}</td><td>{row.quantity}</td><td>{formatPHDate(row.transferred_at)}</td><td><span className="pg-pin-transfer-status">{row.status}</span></td></tr>)}</tbody></table></div>:<p className="pg-pin-wallet-empty">No PIN transfers yet.</p>}
            <Pagination page={pinTransferPage} total={pinTransfers.length} onChange={setPinTransferPage}/>
          </section>

          <section className="pg-pin-wallet-history-section pg-pin-history-used">
            <div className="pg-pin-wallet-section-head"><div><p className="pg-eyebrow">PH ALLOCATION LEDGER</p><h3>PINs Used for PH</h3><p>Each allocated PIN is linked to its own PH request and cannot be reused.</p></div></div>
            {pinUseHistory.length?<div className="pg-pin-wallet-table-wrap"><table className="pg-pin-wallet-table"><thead><tr><th>Sr. No.</th><th>PIN ID</th><th>PH ID</th><th>Date &amp; Time</th><th>Status</th></tr></thead><tbody>{pagedPinUseHistory.map((row,i)=><tr key={`${row.pin_id}-${row.ph_id}`}><td>{(pinUsePage-1)*PAGE_SIZE+i+1}</td><td>{row.pin_id}</td><td>{row.ph_id||"—"}</td><td>{formatPHDate(row.event_at)}</td><td><span className={`pg-pin-use-status ${row.display_status==='BURNED'?'is-burned':row.display_status==='USED'?'is-used':''}`}>{row.display_status==='REQUESTED'?'ALLOCATED':row.display_status}</span></td></tr>)}</tbody></table></div>:<p className="pg-pin-wallet-empty">No PINs have been allocated to PH yet.</p>}
            <Pagination page={pinUsePage} total={pinUseHistory.length} onChange={setPinUsePage}/>
          </section>

          <section className="pg-pin-wallet-history-section pg-pin-history-received">
            <div className="pg-pin-wallet-section-head"><div><p className="pg-eyebrow">INCOMING PIN OWNERSHIP</p><h3>Received PIN History</h3><p>PINs credited to your wallet by other PEERGOLD members.</p></div></div>
            {pinTransfers.filter(row=>row.direction==='RECEIVED').length?<div className="pg-pin-wallet-table-wrap"><table className="pg-pin-wallet-table"><thead><tr><th>Sr. No.</th><th>Sender UID</th><th>Name</th><th>Quantity</th><th>Date &amp; Time</th><th>Transfer ID</th></tr></thead><tbody>{pagedReceivedPinTransfers.map((row,i)=><tr key={row.transfer_id||row.id}><td>{(pinReceivedPage-1)*PAGE_SIZE+i+1}</td><td>{row.counterparty_user_id||"—"}</td><td>{row.counterparty_name||"Member"}</td><td>{row.quantity}</td><td>{formatPHDate(row.transferred_at)}</td><td>{row.transfer_id||row.id}</td></tr>)}</tbody></table></div>:<p className="pg-pin-wallet-empty">No incoming PIN transfers yet.</p>}
            <Pagination page={pinReceivedPage} total={receivedPinTransfers.length} onChange={setPinReceivedPage}/>
          </section>
          <p className="pg-notice"><Icon name="shield" size={17}/> Available balance is calculated from individual PIN records. Practice purchase references are not blockchain transaction hashes.</p>
        </section>}
      </main>

      <nav className="pg-bottom-nav" aria-label="Main navigation">{nav.map(item=><button key={item.label} className={page===item.label?"pg-nav-item pg-active":"pg-nav-item"} onClick={()=>changePage(item.label)}><Icon name={item.icon} size={20}/><span>{item.label}</span></button>)}</nav>

      {drawerOpen && <div className="pg-drawer-backdrop" onClick={()=>setDrawerOpen(false)}><aside className="pg-drawer" onClick={e=>e.stopPropagation()}><div className="pg-drawer-head"><div><p className="pg-eyebrow">QUICK MENU</p><h2>Navigation &amp; more</h2></div><button className="pg-icon-button" onClick={()=>setDrawerOpen(false)} aria-label="Close menu"><Icon name="close"/></button></div><p className="pg-drawer-section-label">NAVIGATION</p>{[...nav.slice(0,1),...nav.slice(1),{label:"Profile",icon:"user"}].map(item=><button className={`pg-drawer-link${page===item.label?" is-current": ""}`} key={item.label} onClick={()=>{changePage(item.label);setDrawerOpen(false);}}><Icon name={item.icon}/><span>{item.label}</span>{page===item.label?<span className="pg-drawer-current">CURRENT</span>:<Icon name="arrow" size={16}/>}</button>)}<p className="pg-drawer-section-label pg-drawer-secondary-label">MORE</p>{[["settings","Settings"],["help","Help & Support"],["shield","Privacy Policy"],["help","Terms & Conditions"]].map(([icon,label])=><button className="pg-drawer-link" key={label} onClick={()=>setDrawerOpen(false)}><Icon name={icon}/><span>{label}</span><Icon name="arrow" size={16}/></button>)}<button className="pg-drawer-link pg-logout-link" onClick={()=>{setDrawerOpen(false); if (onLogout) onLogout(); else window.location.reload();}}><Icon name="logout"/><span>Logout</span><Icon name="arrow" size={16}/></button><div className="pg-drawer-foot">PEERGOLD <span>•</span> MEMBER MENU</div></aside></div>}
      <footer className="pg-footer-note">PEERGOLD UI CONCEPT · PRACTICE ENVIRONMENT</footer>
      {phRequestSuccess && <div className="pg-modal-backdrop pg-success-backdrop" onClick={()=>setPhRequestSuccess(null)}><div className="pg-success-modal" role="dialog" aria-modal="true" aria-labelledby="pg-ph-success-title" onClick={e=>e.stopPropagation()}><div className="pg-success-mark"><Icon name="check" size={36}/></div><p className="pg-eyebrow">PROVIDE HELP · REQUEST CONFIRMATION</p><h2 id="pg-ph-success-title">PH Successfully Requested!</h2><p>{phRequestSuccess.message}</p><div className="pg-success-details"><span>Requests submitted <b>{phRequestSuccess.quantity}</b></span>{phRequestSuccess.requestId&&<span>First request ID <b>{phRequestSuccess.requestId}</b></span>}<span>Next step <b>Link Swap Assignment</b></span></div><span className="pg-success-practice-tag">BNB TESTNET · 20 USDT PH</span><button className="pg-gold-button" onClick={()=>setPhRequestSuccess(null)}>Continue</button></div></div>}
      {phPaymentSuccess && <div className="pg-modal-backdrop pg-success-backdrop" onClick={()=>setPhPaymentSuccess(null)}><div className="pg-success-modal pg-ph-payment-success-modal" role="dialog" aria-modal="true" aria-labelledby="pg-ph-payment-success-title" onClick={e=>e.stopPropagation()}><div className="pg-success-mark"><Icon name="check" size={36}/></div><p className="pg-eyebrow">PH PAYMENT · BNB TESTNET</p><h2 id="pg-ph-payment-success-title">PH Payment Successfully Recorded!</h2><p>{phPaymentSuccess.message}</p><div className="pg-success-details"><span>PH amount <b>{money(phPaymentSuccess.amount)}</b></span><span>Level Income pool <b>5.00 USDT</b></span><span>GH eligibility <b>Streak-based</b></span></div><span className="pg-success-practice-tag">BNB TESTNET · BLOCKCHAIN VERIFIED</span><button className="pg-gold-button" onClick={()=>setPhPaymentSuccess(null)}>Continue</button></div></div>}
    </div>
  );
}
