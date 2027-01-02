import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createLatestLoader, syncWithRetry } from "./phSync.js";
import { createPortal } from "react-dom";
import { useAppKit } from "@reown/appkit/react";
import { useAccount, useChainId, useDisconnect, usePublicClient, useSignMessage, useSwitchChain, useWalletClient } from "wagmi";
import { formatUnits, parseAbi, parseUnits } from "viem";
import "./Dashboard.css";
import "./Dashboard.mobile.css";
import { apiRequest } from "../lib/api";
import WalletConnectControl from "../auth/WalletConnectControl";
import SupportCenter from "../support/SupportCenter";
import { LegalDocumentPage } from "../legal/LegalDocument";
import PeerOrbitIcon from "../components/PeerOrbitIcon";
import PeerOrbitWordmark from "../components/PeerOrbitWordmark";
import MaintenanceTabCard from "../components/MaintenanceTabCard";
import StreakCompletedPopup from "./StreakCompletedPopup";
import { peergoldReadClient } from "../lib/walletKit";

/* ============================================================================
   ANIMATED REALISTIC FLAME ICON (from Royal Neon Preview)
   ============================================================================ */
const FlameIcon = ({ size = 26 }) => {
  const gradId = useId().replace(/:/g, "");
  return (
    <svg className="flame-svg" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <defs>
        <linearGradient id={`pg-flame-${gradId}`} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#D95C00" />
          <stop offset="55%" stopColor="#FFBA2B" />
          <stop offset="100%" stopColor="#FFF5E6" />
        </linearGradient>
      </defs>
      <path
        d="M12 2c.4 3.5-2 5.4-2 8.2 0 1.4 1 2.4 2.2 2.4 1.5 0 2.6-1.3 2.6-3.1 2.3 1.7 3.7 4.4 3.7 7.1A6.5 6.5 0 0 1 12 23a6.5 6.5 0 0 1-6.5-6.4c0-3.7 2.2-7.1 6.5-14.6Z"
        fill={`url(#pg-flame-${gradId})`}
      />
      <path
        d="M12 11.5c.4 1.7-1.1 2.6-1.1 4.1 0 1.3.9 2.2 2 2.2s2-.9 2-2.2c0-1.6-1.1-2.8-2.9-4.1Z"
        fill="#FFF5E6"
      />
    </svg>
  );
};

/* ============================================================================
   3D HORIZON ARC STREAK BADGE (Static Flame & Count + Slow Steady End-to-End Flash)
   ============================================================================ */
const STREAK_ARC_THEMES = {
  gold: {
    flashOuter: "#FFE082",
    flashMid: "#FFF3C4",
    flameGlow0: "rgba(255,186,43,0.45)",
    flameGlow1: "rgba(217,92,0,0.16)",
    well0: "#281845",
    well1: "#130b26",
    well2: "#090514",
    wellStroke: "rgba(255,196,77,0.16)",
    trackStroke: "#080412",
    base0: "#782800",
    base1: "#9A4800",
    base2: "#6B4400",
    body0: "#B84700",
    body1: "#F59E0B",
    body2: "#FFD45E",
    body3: "#FFF5D6",
    gloss0: "rgba(255,255,255,0.18)",
    gloss1: "rgba(255,250,220,0.82)",
    gloss2: "rgba(255,255,255,0.35)",
    innerRim: "rgba(255,200,90,0.28)",
    num0: "#FFFBEB",
    num1: "#FDE68A",
    num2: "#D97706",
    label: "#FBBF24",
  },
  royal: {
    flashOuter: "#F0ABFC",
    flashMid: "#FFF3C4",
    flameGlow0: "rgba(168,85,247,0.42)",
    flameGlow1: "rgba(255,186,43,0.12)",
    well0: "#231652",
    well1: "#11092c",
    well2: "#080418",
    wellStroke: "rgba(192,132,252,0.2)",
    trackStroke: "#070314",
    base0: "#25136E",
    base1: "#4C1D95",
    base2: "#78350F",
    body0: "#4F46E5",
    body1: "#9333EA",
    body2: "#E879F9",
    body3: "#FFBA2B",
    gloss0: "rgba(224,231,255,0.35)",
    gloss1: "rgba(255,255,255,0.82)",
    gloss2: "rgba(255,243,199,0.6)",
    innerRim: "rgba(216,180,254,0.32)",
    num0: "#FFFFFF",
    num1: "#E9D5FF",
    num2: "#A78BFA",
    label: "#C4B5FD",
  },
};

const StreakArcBadge = ({ count = 0, variant = "gold", onClick }) => {
  const uid = useId().replace(/:/g, "");
  const t = STREAK_ARC_THEMES[variant] || STREAK_ARC_THEMES.gold;
  const displayCount = Math.max(0, Number(count || 0));
  const countFontSize = displayCount >= 1000 ? 34 : displayCount >= 100 ? 40 : 48;
  const arcD = "M 47.67 151.83 A 74 74 0 1 1 152.33 151.83";
  const arcBaseD = "M 47.67 154.33 A 74 74 0 1 1 152.33 154.33";
  const arcGlossD = "M 46.40 151.60 A 75.8 75.8 0 1 1 153.60 151.60";
  const arcInnerRimD = "M 50.15 151.35 A 70.5 70.5 0 1 1 149.85 151.35";

  return (
    <button
      type="button"
      className={`pg-streak-arc-square is-${variant}`}
      onClick={onClick}
      aria-label={`${displayCount} day platform streak. View streak history`}
      title="Platform Streak — View streak history"
    >
      <svg className="pg-streak-arc-svg" viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <filter id={`pg-arc-shadow-${uid}`} x="-25%" y="-25%" width="150%" height="150%">
            <feDropShadow dx="0" dy="6" stdDeviation="5" floodColor="#05020d" floodOpacity="0.9" />
          </filter>
          <filter id={`pg-arc-flame-shadow-${uid}`} x="-35%" y="-35%" width="170%" height="170%">
            <feDropShadow dx="0" dy="3" stdDeviation="2.5" floodColor="#000000" floodOpacity="0.72" />
          </filter>
          <mask id={`pg-arc-mask-${uid}`} maskUnits="userSpaceOnUse" x="0" y="0" width="200" height="200">
            <rect width="200" height="200" fill="black" />
            <path d={arcD} fill="none" stroke="white" strokeWidth="13.5" strokeLinecap="round" />
          </mask>
          <radialGradient id={`pg-arc-fglow-${uid}`} cx="50%" cy="42%" r="48%">
            <stop offset="0%" stopColor={t.flameGlow0} />
            <stop offset="55%" stopColor={t.flameGlow1} />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </radialGradient>
          <radialGradient id={`pg-arc-well-${uid}`} cx="50%" cy="38%" r="60%">
            <stop offset="0%" stopColor={t.well0} />
            <stop offset="68%" stopColor={t.well1} />
            <stop offset="100%" stopColor={t.well2} />
          </radialGradient>
          <linearGradient id={`pg-arc-base-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={t.base0} />
            <stop offset="50%" stopColor={t.base1} />
            <stop offset="100%" stopColor={t.base2} />
          </linearGradient>
          <linearGradient id={`pg-arc-body-${uid}`} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor={t.body0} />
            <stop offset="32%" stopColor={t.body1} />
            <stop offset="68%" stopColor={t.body2} />
            <stop offset="100%" stopColor={t.body3} />
          </linearGradient>
          <linearGradient id={`pg-arc-gloss-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={t.gloss0} />
            <stop offset="48%" stopColor={t.gloss1} />
            <stop offset="100%" stopColor={t.gloss2} />
          </linearGradient>
          <linearGradient id={`pg-arc-flame-${uid}`} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#D95C00" />
            <stop offset="55%" stopColor="#FFBA2B" />
            <stop offset="100%" stopColor="#FFF5E6" />
          </linearGradient>
          <linearGradient id={`pg-arc-num-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={t.num0} />
            <stop offset="65%" stopColor={t.num1} />
            <stop offset="100%" stopColor={t.num2} />
          </linearGradient>
        </defs>

        <circle cx="100" cy="100" r="64" fill={`url(#pg-arc-well-${uid})`} stroke={t.wellStroke} strokeWidth="1.5" />
        <circle cx="100" cy="96" r="56" fill={`url(#pg-arc-fglow-${uid})`} />

        <path d={arcD} fill="none" stroke={t.trackStroke} strokeWidth="19" strokeLinecap="round" />

        <g filter={`url(#pg-arc-shadow-${uid})`}>
          <path d={arcBaseD} fill="none" stroke={`url(#pg-arc-base-${uid})`} strokeWidth="15" strokeLinecap="round" />
          <path d={arcD} fill="none" stroke={`url(#pg-arc-body-${uid})`} strokeWidth="13" strokeLinecap="round" />
        </g>

        <path d={arcGlossD} fill="none" stroke={`url(#pg-arc-gloss-${uid})`} strokeWidth="2.4" strokeLinecap="round" opacity="0.82" />
        <path d={arcInnerRimD} fill="none" stroke={t.innerRim} strokeWidth="1.2" strokeLinecap="round" />

        <g mask={`url(#pg-arc-mask-${uid})`}>
          <path className="pg-arc-flash-l1" d={arcD} pathLength="100" fill="none" stroke={t.flashOuter} strokeWidth="15" strokeLinecap="round" />
          <path className="pg-arc-flash-l2" d={arcD} pathLength="100" fill="none" stroke={t.flashOuter} strokeWidth="14" strokeLinecap="round" />
          <path className="pg-arc-flash-l3" d={arcD} pathLength="100" fill="none" stroke={t.flashMid} strokeWidth="13" strokeLinecap="round" />
          <path className="pg-arc-flash-l4" d={arcD} pathLength="100" fill="none" stroke="#FFFFFF" strokeWidth="10" strokeLinecap="round" />
        </g>

        <g transform="translate(79, 44) scale(1.75)" filter={`url(#pg-arc-flame-shadow-${uid})`}>
          <path d="M12 2c.4 3.5-2 5.4-2 8.2 0 1.4 1 2.4 2.2 2.4 1.5 0 2.6-1.3 2.6-3.1 2.3 1.7 3.7 4.4 3.7 7.1A6.5 6.5 0 0 1 12 23a6.5 6.5 0 0 1-6.5-6.4c0-3.7 2.2-7.1 6.5-14.6Z" fill={`url(#pg-arc-flame-${uid})`} />
          <path d="M12 11.5c.4 1.7-1.1 2.6-1.1 4.1 0 1.3.9 2.2 2 2.2s2-.9 2-2.2c0-1.6-1.1-2.8-2.9-4.1Z" fill="#FFF5E6" />
        </g>

        <text x="100" y="138" textAnchor="middle" fill="rgba(0,0,0,0.75)" fontSize={countFontSize} fontWeight="900">{displayCount}</text>
        <text x="100" y="135" textAnchor="middle" fill={`url(#pg-arc-num-${uid})`} fontSize={countFontSize} fontWeight="900">{displayCount}</text>
        <text x="100" y="152" textAnchor="middle" fill={t.label} fontSize="9.5" fontWeight="800" letterSpacing="1.8">PLATFORM</text>
        <text x="100" y="164" textAnchor="middle" fill={t.label} fontSize="10.5" fontWeight="800" letterSpacing="2.4">STREAK</text>
      </svg>
    </button>
  );
};

/* Official Tether USDT & BNB icons used in the PIN Shop checkout modal */
const UsdtCoinIcon = ({ size = 16, style }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" style={{ flexShrink: 0, ...style }}>
    <circle cx="32" cy="32" r="32" fill="#26A17B" />
    <path
      fill="#FFFFFF"
      d="M35.6 34.4v-.02c-.21.02-1.3.08-3.59.08-1.86 0-3.17-.05-3.64-.08v.02c-7.18-.32-12.54-1.57-12.54-3.07 0-1.5 5.36-2.75 12.54-3.07v4.9c.48.03 1.82.11 3.67.11 2.23 0 3.35-.09 3.56-.11v-4.9c7.17.32 12.51 1.57 12.51 3.07 0 1.5-5.34 2.75-12.51 3.07zm0-6.64v-4.38h10.02V16.7H18.42v6.68h9.95v4.37c-8.11.37-14.2 1.98-14.2 3.9 0 1.93 6.09 3.53 14.2 3.9v13.97h7.23V35.55c8.09-.37 14.17-1.97 14.17-3.9 0-1.92-6.08-3.52-14.17-3.89z"
    />
  </svg>
);

const BnbChainIcon = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
    <path
      d="M16 4l4.5 4.5-6 6-4.5-4.5L16 4zm8.5 8.5L29 17l-4.5 4.5-4.5-4.5 4.5-4.5zM7.5 12.5L12 17l-4.5 4.5L3 17l4.5-4.5zm8.5 8.5l4.5 4.5L16 30l-4.5-4.5L16 21zm0-7l3 3-3 3-3-3 3-3z"
      fill="#F3BA2F"
    />
  </svg>
);

const PIN_SUCCESS_SPARKLES = Array.from({ length: 12 }, (_, i) => {
  const angle = (Math.PI * 2 * i) / 12;
  const dist = 46 + (i % 3) * 7;
  const colors = ["#FDE68A", "#F59E0B", "#10B981", "#34D399", "#A78BFA"];
  return {
    key: i,
    color: colors[i % colors.length],
    dx: `${Math.round(Math.cos(angle) * dist)}px`,
    dy: `${Math.round(Math.sin(angle) * dist)}px`
  };
});

const formatUsdtAmount = (value) =>
  Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ============================================================================
   ICON SET (original 23 + fixed 5 missing: flame, arrow-up-right, lock, x, external-link)
   ============================================================================ */
const Icon = ({ name, size = 20 }) => {
  if (name === "flame") return <FlameIcon size={size} />;
  const paths = {
    home: <><path d="m3 10 9-7 9 7" /><path d="M5 9v11h14V9" /><path d="M9 20v-6h6v6" /></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="10" cy="7" r="4" /><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>,
    user: <><circle cx="12" cy="8" r="4" /><path d="M5 21a7 7 0 0 1 14 0" /></>,
    wallet: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 9h18" /><path d="M16 14h.01" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></>,
    arrow: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
    "arrow-up-right": <><path d="M7 17 17 7" /><path d="M8 7h9v9" /></>,
    "external-link": <><path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></>,
    close: <><path d="m18 6-12 12M6 6l12 12" /></>,
    x: <><path d="m18 6-12 12M6 6l12 12" /></>,
    lock: <><rect width="18" height="11" x="3" y="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" /></>,
    settings: <><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.6.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.6-.9l-1.7.6-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.9l-1.4-1.1 1.4-2.4 1.7.6 1.6-.9.3-1.8h2.8l.3 1.8 1.6.9 1.7-.6 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.8Z" /></>,
    help: <><circle cx="12" cy="12" r="9" /><path d="M9.6 9a2.5 2.5 0 1 1 4.4 1.6c-1.1 1.1-2 1.4-2 3" /><path d="M12 17h.01" /></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3" /><path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7" /></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    history: <><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l4 2" /></>,
    handshake: <><path d="m8 12 2 2a2 2 0 0 0 3 0l3-3" /><path d="m3 11 4-4 4 1 2-1 4 1 4 4-3 3-3-2-2 2-3-2-2 1-5-4Z" /><path d="m7 7-2-2-3 3 2 2M17 7l2-2 3 3-2 2" /></>,
    "calendar-check": <><rect width="18" height="18" x="3" y="4" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /><path d="m9 16 2 2 4-4" /></>,
    "calendar-clock": <><path d="M21 7.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.5" /><path d="M16 2v4M8 2v4M3 10h5" /><circle cx="16" cy="16" r="6" /><path d="M16 14v2l1 1" /></>,
    timer: <><line x1="10" x2="14" y1="2" y2="2" /><line x1="12" x2="15" y1="14" y2="11" /><circle cx="12" cy="14" r="8" /></>,
    chart: <><path d="M4 19V5M4 19h17" /><path d="m7 15 4-4 3 2 5-6" /></>,
    check: <><path d="m5 12 4 4L19 6" /></>,
    pin: <><path d="M12 21s7-4.4 7-11a7 7 0 1 0-14 0c0 6.6 7 11 7 11Z" /><circle cx="12" cy="10" r="2.3" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    minus: <><path d="M5 12h14" /></>
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name] || paths.home}
    </svg>
  );
};

/* ============================================================================
   3D FOIL TILT HANDLERS & 3-LAYER UNCLIPPED BACKLIGHT HALO WRAPPER
   ============================================================================ */
const handleTiltMove = (event) => {
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
  const card = event.currentTarget;
  const r = card.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const px = (event.clientX - r.left) / r.width;
  const py = (event.clientY - r.top) / r.height;
  card.style.setProperty("--mx", `${px * 100}%`);
  card.style.setProperty("--my", `${py * 100}%`);
  card.style.transform = `perspective(1000px) rotateY(${(px - 0.5) * 9}deg) rotateX(${-(py - 0.5) * 9}deg)`;
};

const handleTiltLeave = (event) => {
  event.currentTarget.style.transform = "";
};

const HaloShell = ({
  as: Tag = "section",
  halo = "indigo-saffron",
  className = "",
  innerClassName = "",
  tilt = false,
  sweep = false,
  sweepDelay = "",
  role,
  id,
  "aria-labelledby": ariaLabelledBy,
  "aria-modal": ariaModal,
  onClick,
  onMouseDown,
  children
}) => (
  <Tag
    id={id}
    role={role}
    aria-labelledby={ariaLabelledBy}
    aria-modal={ariaModal}
    className={`bl-section pg-halo-surface ${tilt ? "sov-tilt" : ""} ${className}`.trim()}
    data-halo={halo}
    onMouseMove={tilt ? handleTiltMove : undefined}
    onMouseLeave={tilt ? handleTiltLeave : undefined}
    onClick={onClick}
    onMouseDown={onMouseDown}
  >
    <div className={`bl-inner ${innerClassName}`.trim()}>
      <div className="bevel-line" aria-hidden="true" />
      {sweep && <div className={`sweep-bar ${sweepDelay}`.trim()} aria-hidden="true" />}
      {tilt && <div className="foil-spot" aria-hidden="true" />}
      {children}
    </div>
  </Tag>
);

const CrownBadge = ({ children, sizeClass = "", aura = true, asButton = false, onClick, ariaLabel }) => {
  const badge = <div className={`crown-badge ${sizeClass}`.trim()}>{children}</div>;
  if (asButton) {
    return (
      <button type="button" className="crown-wrap crown-wrap-btn" onClick={onClick} aria-label={ariaLabel}>
        {aura && <div className="crown-aura" aria-hidden="true" />}
        {badge}
      </button>
    );
  }
  return (
    <div className="crown-wrap">
      {aura && <div className="crown-aura" aria-hidden="true" />}
      {badge}
    </div>
  );
};

/* ============================================================================
   WEB3 & PLATFORM CONSTANTS (100% preserved from original Dashboard.jsx)
   ============================================================================ */
const PAGE_SIZE = 10;
const PH_BATCH_PENDING_STORAGE_KEY = "pg-ph-batch-pending";
const ARC_CIRCUMFERENCE = 289.03;
const PEERGOLD_CHAIN_ID = Number(import.meta.env.VITE_PEERGOLD_CHAIN_ID || 97);
const PEERGOLD_IS_MAINNET = PEERGOLD_CHAIN_ID === 56;
const PEERGOLD_EXPLORER_URL = PEERGOLD_IS_MAINNET ? "https://bscscan.com" : "https://testnet.bscscan.com";
const PEERGOLD_TOKEN_DECIMALS = Number(import.meta.env.VITE_PEERGOLD_TOKEN_DECIMALS || (PEERGOLD_IS_MAINNET ? 18 : 6));
const PEERGOLD_PH_TOTAL_UNITS = 20n * (10n ** BigInt(PEERGOLD_TOKEN_DECIMALS));
const PEERGOLD_TOKEN_LABEL = PEERGOLD_IS_MAINNET ? "USDT" : "MockUSDT";
const PEERGOLD_NETWORK_LABEL = PEERGOLD_IS_MAINNET ? "BNB Smart Chain" : "BNB Testnet";
const formatTokenUnits = (raw, fixed = 6) => {
  try {
    return Number(formatUnits(BigInt(raw || 0n), PEERGOLD_TOKEN_DECIMALS)).toFixed(fixed);
  } catch {
    return (0).toFixed(fixed);
  }
};
const PEERGOLD_FACTORY_ADDRESS = import.meta.env.VITE_PEERGOLD_FACTORY_ADDRESS || "0x913f89eB696ac06a974AA3FFC84831b1CccDA338";
const PEERGOLD_TOKEN_ADDRESS = import.meta.env.VITE_PEERGOLD_TOKEN_ADDRESS || "0x3817B11f3B4dA843c8a68f671b14C127862C403c";
const FACTORY_ABI = parseAbi([
  "function createAccount() returns (address)",
  "function token() view returns (address)",
  "function accountOf(address user) view returns (address)",
  "event AccountCreated(address indexed user,address indexed account)"
]);
const TOKEN_ABI = parseAbi([
  "function allowance(address owner,address spender) view returns (uint256)",
  "function balanceOf(address owner) view returns (uint256)",
  "function approve(address spender,uint256 value) returns (bool)",
  "function transfer(address to,uint256 value) returns (bool)",
  "function decimals() view returns (uint8)"
]);
const USER_ACCOUNT_ABI = parseAbi([
  "function owner() view returns (address)",
  "function token() view returns (address)",
  "function executePH(bytes32 phRequestId,address recipientA,address recipientB,uint256 deadline,bytes adminSignature)",
  "function executeBatchPH(bytes32[] phRequestIds,address[] recipients,uint256[] deadlines,bytes[] adminSignatures)"
]);

const Pagination = ({ page, total, onChange }) => {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const start = Math.max(1, Math.min(pages - 4, page - 2));
  const items = Array.from({ length: Math.min(5, pages) }, (_, i) => start + i);
  return (
    <nav className="pg-pagination" aria-label="History pagination">
      <button type="button" onClick={() => onChange(Math.max(1, page - 1))} disabled={page <= 1}>Previous</button>
      {items.map((number) => (
        <button
          type="button"
          key={number}
          className={number === page ? "is-current" : ""}
          aria-current={number === page ? "page" : undefined}
          onClick={() => onChange(number)}
        >
          {number}
        </button>
      ))}
      <button type="button" onClick={() => onChange(Math.min(pages, page + 1))} disabled={page >= pages}>Next</button>
      <span>Page {page} of {pages} · {total} records</span>
    </nav>
  );
};

const money = (n) => `${Number(n).toFixed(2)} USDT`;
const shortAddress = (address) => address ? `${address.slice(0, 6)}...${address.slice(-4)}` : "Not connected";
const isExplicitWalletRejection = (error) => {
  const candidates = [error, error?.cause, error?.data, error?.cause?.cause].filter(Boolean);
  return candidates.some((item) => {
    const code = String(item?.code ?? "").toUpperCase();
    const message = String(item?.shortMessage || item?.message || "");
    return code === "4001" || code === "ACTION_REJECTED" || code === "USER_REJECTED" ||
      /user rejected|user denied|rejected the request|request rejected/i.test(message);
  });
};
const describeWalletRpcError = (error) => {
  if (isExplicitWalletRejection(error)) return "Transaction was cancelled in your wallet.";
  const candidates = [
    error?.cause?.shortMessage,
    error?.cause?.reason,
    error?.details,
    error?.cause?.details,
    error?.shortMessage,
    error?.message
  ].filter((v) => typeof v === "string" && v.trim());
  const specific = candidates.find((msg) => !/^an unknown rpc error occurred\.?$/i.test(msg.trim()));
  const raw = specific || candidates[0] || "Wallet RPC request failed. Please try again.";
  if (/insufficient funds/i.test(raw)) {
    return "Your wallet does not have enough BNB to cover BNB Smart Chain gas fees. Add a small amount of BNB and try again.";
  }
  if (/allowance|transfer amount exceeds/i.test(raw)) {
    return "Your USDT allowance is still syncing in your wallet. Wait a few seconds and tap Send again.";
  }
  if (/unknown rpc error/i.test(raw)) {
    return "Your wallet's BNB Smart Chain RPC dropped the request (common right after approval). Wait 3 seconds and tap Send again, or check that you have a small amount of BNB for gas.";
  }
  return raw;
};
const formatDateTimeNoTz = (value) => {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const datePart = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  const timePart = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
  return `${datePart}, ${timePart}`;
};
const formatPHDate = (value) => value
  ? new Date(value).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true
    }) + " IST"
  : "—";

const getPhStatusKey = (status) => {
  if (["Completed", "COMPLETED", "Payment Sent"].includes(status)) return "complete";
  if (["Approved", "Matched", "Awaiting PH Payment", "PARTIALLY_MATCHED"].includes(status)) return "approved";
  if (status === "Pending Approval") return "pending";
  if (status === "EXPIRED") return "expired";
  return "new";
};


function TelegramConnectCard({
  isGuestPreview = false,
  onOpenAuth,
  onStatusChange,
  sectionRef,
  connectBtnRef,
  highlightNotice = "",
  isHighlighted = false,
}) {
  const [account, setAccount] = useState(null);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [pendingLink, setPendingLink] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoPos, setInfoPos] = useState({ top: 16, left: 12, width: 300 });
  const infoBtnRef = useRef(null);
  const infoPopoverRef = useRef(null);

  const updateInfoPosition = useCallback(() => {
    const btn = infoBtnRef.current;
    if (!btn || typeof window === "undefined") return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const width = Math.min(310, Math.max(220, vw - margin * 2));
    const preferredLeft = rect.right - width;
    const left = Math.max(margin, Math.min(vw - width - margin, preferredLeft));
    const estHeight = infoPopoverRef.current?.offsetHeight || 130;
    let top = rect.bottom + 8;
    if (top + estHeight > vh - margin && rect.top - estHeight - 8 >= margin) {
      top = rect.top - estHeight - 8;
    } else {
      top = Math.max(margin, Math.min(vh - estHeight - margin, top));
    }
    setInfoPos({ top, left, width });
  }, []);

  useEffect(() => {
    if (!infoOpen) return undefined;
    updateInfoPosition();
    const raf = window.requestAnimationFrame(updateInfoPosition);
    const handleOutside = (event) => {
      const target = event.target;
      if (infoBtnRef.current?.contains(target)) return;
      if (infoPopoverRef.current?.contains(target)) return;
      setInfoOpen(false);
    };
    const handleKey = (event) => {
      if (event.key === "Escape") setInfoOpen(false);
    };
    const handleResize = () => updateInfoPosition();
    document.addEventListener("pointerdown", handleOutside, true);
    document.addEventListener("touchstart", handleOutside, true);
    window.addEventListener("keydown", handleKey);
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleResize, true);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", handleOutside, true);
      document.removeEventListener("touchstart", handleOutside, true);
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleResize, true);
    };
  }, [infoOpen, updateInfoPosition]);

  const refresh = useCallback(async () => {
    if (isGuestPreview) {
      setAccount(null);
      setNotificationsEnabled(false);
      setError('');
      onStatusChange?.({ linked: false, notificationsEnabled: false });
      return null;
    }
    try {
      const data = await apiRequest('/telegram/me');
      const linkedAccount = data.account || null;
      const enabled = linkedAccount ? (data.notificationsEnabled !== false && linkedAccount.notifications_enabled !== false) : false;
      setAccount(linkedAccount);
      setNotificationsEnabled(enabled);
      setError('');
      onStatusChange?.({ linked: Boolean(linkedAccount), notificationsEnabled: enabled });
      if (linkedAccount) {
        setPendingLink('');
        setMessage((prev) => (prev.includes('Complete the connection') || prev.includes('Tap Start')) ? 'Telegram connected successfully! You can now submit your PH request.' : prev);
      }
      return linkedAccount;
    } catch (e) {
      setError(e?.message || 'Could not load Telegram connection status.');
      return null;
    }
  }, [isGuestPreview, onStatusChange]);

  useEffect(() => { refresh(); }, [refresh]);

  // Auto-refresh status when the user returns from Telegram (tab focus/visibility)
  // and gently poll ONLY while a linking link is actively pending (max 2 minutes).
  useEffect(() => {
    if (isGuestPreview) return undefined;
    const onReturn = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    if (!pendingLink) {
      return () => {
        document.removeEventListener('visibilitychange', onReturn);
        window.removeEventListener('focus', onReturn);
      };
    }
    let checks = 0;
    const timer = window.setInterval(async () => {
      checks += 1;
      if (checks > 24) {
        window.clearInterval(timer);
        return;
      }
      if (document.visibilityState !== 'visible') return;
      const linked = await refresh();
      if (linked) window.clearInterval(timer);
    }, 5000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [pendingLink, refresh]);

  const connect = async () => {
    if (isGuestPreview) {
      onOpenAuth?.("login");
      return;
    }
    setBusy(true); setError(''); setMessage(''); setCopiedLink(false);
    try {
      const data = await apiRequest('/telegram/link-token', { method: 'POST', body: '{}' });
      const deepLink = String(data.deepLink || '').trim();
      if (!deepLink) throw new Error('Could not generate the Telegram linking link.');
      setPendingLink(deepLink);
      const opened = window.open(deepLink, '_blank', 'noopener,noreferrer');
      setMessage(opened
        ? 'Telegram opened in a new tab. Tap Start inside Telegram within 10 minutes to complete linking.'
        : 'Link ready! If Telegram did not open automatically, tap "Open Telegram" or copy the link below.');
    } catch (e) { setError(e?.message || 'Could not create a Telegram linking link.'); }
    finally { setBusy(false); }
  };

  const copyPendingLink = async () => {
    if (!pendingLink) return;
    try {
      await navigator.clipboard.writeText(pendingLink);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = pendingLink;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 2000);
      } catch {
        setError('Could not copy automatically. Long-press the Open Telegram button to copy.');
      }
    }
  };

  const toggleNotifications = async (nextEnabled) => {
    setBusy(true); setError(''); setMessage('');
    try {
      const data = await apiRequest('/telegram/preferences', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: Boolean(nextEnabled) })
      });
      const enabled = Boolean(data.notificationsEnabled);
      setNotificationsEnabled(enabled);
      onStatusChange?.({ linked: Boolean(account), notificationsEnabled: enabled });
      setMessage(data.message || (enabled ? 'Telegram notifications turned on.' : 'Telegram notifications muted.'));
    } catch (e) {
      setError(e?.message || 'Could not update Telegram notification preference.');
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm('Disconnect Telegram from this PEERORBIT UID? Other PEERORBIT accounts linked to the same Telegram chat will remain connected.')) return;
    setBusy(true); setError(''); setMessage(''); setPendingLink('');
    try {
      await apiRequest('/telegram/link', { method: 'DELETE' });
      setAccount(null);
      setNotificationsEnabled(false);
      onStatusChange?.({ linked: false, notificationsEnabled: false });
      setMessage('Telegram has been disconnected from this PEERORBIT account.');
    } catch (e) { setError(e?.message || 'Could not disconnect Telegram.'); }
    finally { setBusy(false); }
  };

  return (
    <section
      id="pg-telegram-connect-section"
      ref={sectionRef}
      className={`inset-panel pg-telegram-member-card ${isHighlighted ? "is-attention" : ""}`}
    >
      <div className="pg-telegram-member-head">
        <div className="pg-telegram-identity">
          <span className="pg-telegram-logo-badge" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path d="M21.4 4.6 18.2 19.6c-.24 1.07-.87 1.33-1.76.83l-4.86-3.58-2.34 2.26c-.26.26-.48.48-.98.48l.35-4.96 9.02-8.15c.39-.35-.08-.54-.6-.2L5.88 13.3 1.08 11.8c-1.04-.33-1.06-1.04.22-1.54L20.04 3.04c.87-.32 1.63.2 1.36 1.56Z" fill="currentColor" />
            </svg>
          </span>
          <div className="pg-telegram-title-wrap">
            <p className="pg-eyebrow">PEERORBIT NOTIFICATIONS</p>
            <div className="pg-telegram-title-row">
              <h3>Telegram account connection</h3>
              <button
                ref={infoBtnRef}
                type="button"
                className={`pg-streak-info-btn ${infoOpen ? "is-open" : ""}`}
                aria-label="Telegram connection information"
                aria-expanded={infoOpen}
                title="More information"
                onClick={() => setInfoOpen((open) => !open)}
              >
                i
              </button>
            </div>
          </div>
        </div>
        <span className={`pg-telegram-state ${account && notificationsEnabled ? 'is-connected' : ''}`}>
          {!account ? 'NOT CONNECTED' : notificationsEnabled ? 'CONNECTED' : 'NOTIFICATIONS OFF'}
        </span>
      </div>
      {infoOpen && typeof document !== "undefined" && createPortal(
        <div
          ref={infoPopoverRef}
          className="pg-streak-info-popover pg-streak-info-portal"
          role="dialog"
          aria-label="Telegram connection information"
          style={{ top: `${infoPos.top}px`, left: `${infoPos.left}px`, width: `${infoPos.width}px` }}
        >
          <div className="pg-streak-info-item">
            <p>Connect this UID to receive PH, GH and streak notifications. You can link multiple PEERORBIT UIDs to the same Telegram chat by repeating this step from each account.</p>
          </div>
        </div>,
        document.body
      )}
      {account && (
        <div className="pg-telegram-linked">
          <b>Connected Telegram</b>
          <span>{account.first_name || 'Telegram user'}{account.username ? ` · @${account.username}` : ''}</span>
        </div>
      )}
      {account && !notificationsEnabled && (
        <div className="pg-telegram-required-notice" role="alert">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Your Telegram Bot notifications are currently turned off. Turn them on so you never miss PH, GH, or streak alerts.</span>
        </div>
      )}
      {!account && highlightNotice && (
        <div className="pg-telegram-required-notice" role="alert">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M12 9v4m0 4h.01M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{highlightNotice}</span>
        </div>
      )}
      {message && <p className="pg-telegram-success" role="status">{message}</p>}
      {error && <p className="pg-telegram-error" role="alert">{error}</p>}
      {pendingLink && (
        <div className="pg-telegram-fallback">
          <a href={pendingLink} target="_blank" rel="noopener noreferrer" className="pg-ph-request-button pg-telegram-connect-btn pg-telegram-open-link">
            Open Telegram Bot ↗
          </a>
          <button type="button" className="btn-outline" onClick={copyPendingLink}>
            {copiedLink ? 'Copied!' : 'Copy Link'}
          </button>
          <button type="button" className="btn-outline" onClick={refresh} disabled={busy}>
            Refresh Status
          </button>
        </div>
      )}
      <div className="pg-telegram-actions">
        <button ref={connectBtnRef} type="button" className="pg-ph-request-button pg-telegram-connect-btn" onClick={connect} disabled={busy}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M21.4 4.6 18.2 19.6c-.24 1.07-.87 1.33-1.76.83l-4.86-3.58-2.34 2.26c-.26.26-.48.48-.98.48l.35-4.96 9.02-8.15c.39-.35-.08-.54-.6-.2L5.88 13.3 1.08 11.8c-1.04-.33-1.06-1.04.22-1.54L20.04 3.04c.87-.32 1.63.2 1.36 1.56Z" fill="currentColor" />
          </svg>
          {busy ? 'Please wait…' : account ? 'Connect / Reconnect Telegram' : 'Connect Telegram'}
        </button>
        {account && !notificationsEnabled && (
          <button type="button" className="pg-gold-button" onClick={() => toggleNotifications(true)} disabled={busy}>
            Turn On Notifications
          </button>
        )}
        {account && <button type="button" className="btn-outline" onClick={disconnect} disabled={busy}>Disconnect this UID</button>}
      </div>
    </section>
  );
}

function PhCommitmentPicker({ id, ariaLabel, value, min = 1, max = 10, disabled = false, onChange }) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0, width: 224 });
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const selected = Number(value || min);
  const options = Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i);

  const updatePos = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof window === "undefined") return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 10;
    const width = Math.min(248, Math.max(204, Math.min(rect.width + 24, vw - pad * 2)));
    const left = Math.max(pad, Math.min(vw - width - pad, rect.left + (rect.width - width) / 2));
    const estHeight = Math.ceil(options.length / 2) * 38 + 44;
    let top = rect.bottom + 6;
    if (top + estHeight > vh - pad && rect.top - estHeight - 6 >= pad) {
      top = rect.top - estHeight - 6;
    } else {
      top = Math.max(pad, Math.min(vh - estHeight - pad, top));
    }
    setMenuPos({ top, left, width });
  }, [options.length]);

  useEffect(() => {
    if (!open) return undefined;
    updatePos();
    const raf = window.requestAnimationFrame(updatePos);
    const onOutside = (e) => {
      if (triggerRef.current?.contains(e.target)) return;
      if (menuRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onKey = (e) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    document.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
      document.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, updatePos]);

  return (
    <>
      <button
        id={id}
        ref={triggerRef}
        type="button"
        className={`pg-ph-picker-trigger ${open ? "is-open" : ""}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => { if (!disabled) setOpen((v) => !v); }}
      >
        <span>{selected} PH{selected > 1 ? "s" : ""} daily</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="pg-ph-picker-chevron">
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div
          ref={menuRef}
          className="pg-ph-picker-popover"
          role="listbox"
          aria-label={ariaLabel}
          style={{ top: `${menuPos.top}px`, left: `${menuPos.left}px`, width: `${menuPos.width}px` }}
        >
          <div className="pg-ph-picker-header">
            <span>Select Daily PH</span>
            <button type="button" className="pg-ph-picker-close" aria-label="Close" onClick={() => setOpen(false)}>×</button>
          </div>
          <div className="pg-ph-picker-grid">
            {options.map((opt) => {
              const isSelected = opt === selected;
              return (
                <button
                  key={opt}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`pg-ph-picker-option ${isSelected ? "is-selected" : ""}`}
                  onClick={() => {
                    onChange?.(String(opt));
                    setOpen(false);
                  }}
                >
                  <strong>{opt}</strong>
                  <span>PH{opt > 1 ? "s" : ""}</span>
                </button>
              );
            })}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

function TelegramFloatingBubble({ isConnected = false, notificationsEnabled = false, statusReady = false, onOpenTelegram, onDismiss }) {
  const SIZE = 42;
  const EDGE_PAD = 10;
  const bubbleRef = useRef(null);
  const posRef = useRef({ x: 0, y: 0 });
  const openRef = useRef(onOpenTelegram);
  openRef.current = onOpenTelegram;
  const [dockSide, setDockSide] = useState("right");
  const [calloutHidden, setCalloutHidden] = useState(false);

  const isBotOff = statusReady && (!isConnected || !notificationsEnabled);

  useEffect(() => {
    if (!isBotOff) setCalloutHidden(false);
  }, [isBotOff]);

  useEffect(() => {
    const el = bubbleRef.current;
    if (!el || typeof window === "undefined") return undefined;

    const clampY = (y) => {
      const minY = 64;
      const bottomGap = window.innerWidth <= 900 ? 84 : 18;
      const maxY = Math.max(minY, window.innerHeight - SIZE - bottomGap);
      return Math.min(maxY, Math.max(minY, y));
    };

    const clampX = (x) => {
      const maxX = Math.max(EDGE_PAD, window.innerWidth - SIZE - EDGE_PAD);
      return Math.min(maxX, Math.max(EDGE_PAD, x));
    };

    const snapToEdge = (x, y) => {
      const snapRight = (x + SIZE / 2) >= (window.innerWidth / 2);
      const snappedX = snapRight ? Math.max(EDGE_PAD, window.innerWidth - SIZE - EDGE_PAD) : EDGE_PAD;
      setDockSide(snapRight ? "right" : "left");
      return { x: snappedX, y: clampY(y) };
    };

    const renderPos = (x, y) => {
      posRef.current = { x, y };
      el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    };

    // Place initially at bottom-right edge without animation
    el.classList.add("is-dragging");
    renderPos(
      Math.max(EDGE_PAD, window.innerWidth - SIZE - EDGE_PAD),
      clampY(window.innerHeight - SIZE - (window.innerWidth <= 900 ? 90 : 28))
    );
    window.requestAnimationFrame(() => el.classList.remove("is-dragging"));

    const drag = { active: false, startX: 0, startY: 0, origX: 0, origY: 0, moved: false, raf: 0, nextX: 0, nextY: 0 };

    const startDrag = (clientX, clientY, target) => {
      if (target?.closest?.(".pg-tg-bubble-close") || target?.closest?.(".pg-tg-bubble-callout")) return false;
      drag.active = true;
      drag.startX = clientX;
      drag.startY = clientY;
      drag.origX = posRef.current.x;
      drag.origY = posRef.current.y;
      drag.nextX = drag.origX;
      drag.nextY = drag.origY;
      drag.moved = false;
      el.classList.add("is-dragging");
      return true;
    };

    const moveDrag = (clientX, clientY) => {
      if (!drag.active) return;
      const dx = clientX - drag.startX;
      const dy = clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) >= 4) {
        drag.moved = true;
      }
      if (!drag.moved) return;
      drag.nextX = clampX(drag.origX + dx);
      drag.nextY = clampY(drag.origY + dy);
      if (!drag.raf) {
        drag.raf = window.requestAnimationFrame(() => {
          drag.raf = 0;
          renderPos(drag.nextX, drag.nextY);
        });
      }
    };

    const endDrag = () => {
      if (!drag.active) return;
      drag.active = false;
      if (drag.raf) {
        window.cancelAnimationFrame(drag.raf);
        drag.raf = 0;
        renderPos(drag.nextX, drag.nextY);
      }
      el.classList.remove("is-dragging");
      if (drag.moved) {
        const snapped = snapToEdge(posRef.current.x, posRef.current.y);
        renderPos(snapped.x, snapped.y);
      } else {
        openRef.current?.();
      }
    };

    const onTouchStart = (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!startDrag(t.clientX, t.clientY, e.target)) return;
    };
    const onTouchMove = (e) => {
      if (!drag.active || e.touches.length !== 1) return;
      e.preventDefault();
      const t = e.touches[0];
      moveDrag(t.clientX, t.clientY);
    };
    const onTouchEnd = (e) => {
      if (!drag.active) return;
      e.preventDefault();
      endDrag();
    };

    const onMouseDown = (e) => {
      if (e.button !== 0) return;
      if (!startDrag(e.clientX, e.clientY, e.target)) return;
      e.preventDefault();
      window.addEventListener("mousemove", onMouseMove);
      window.addEventListener("mouseup", onMouseUp);
    };
    const onMouseMove = (e) => {
      moveDrag(e.clientX, e.clientY);
    };
    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      endDrag();
    };

    const onResize = () => {
      const snapped = snapToEdge(posRef.current.x, posRef.current.y);
      renderPos(snapped.x, snapped.y);
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: false });
    el.addEventListener("touchcancel", endDrag, { passive: true });
    el.addEventListener("mousedown", onMouseDown);
    window.addEventListener("resize", onResize);

    return () => {
      if (drag.raf) window.cancelAnimationFrame(drag.raf);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", endDrag);
      el.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <div
      ref={bubbleRef}
      className={`pg-tg-floating-bubble is-dock-${dockSide} ${isConnected && notificationsEnabled ? "is-connected" : "is-unlinked"}`}
      role="button"
      tabIndex={0}
      aria-label={isConnected && notificationsEnabled ? "Telegram Bot connected — open Telegram settings in Profile" : "Telegram notifications are off — turn them on in Profile"}
      title={isConnected && notificationsEnabled ? "Telegram Bot Connected (Drag anywhere; snaps to left or right edge)" : "Telegram notifications are off — tap to turn on"}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpenTelegram?.();
        }
      }}
    >
      {isBotOff && !calloutHidden && (
        <div
          className={`pg-tg-bubble-callout is-dock-${dockSide}`}
          role="status"
          onTouchStart={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenTelegram?.();
          }}
        >
          <span>Telegram notifications are off. Please turn them on.</span>
          <button
            type="button"
            className="pg-tg-callout-close"
            aria-label="Dismiss notification alert"
            onTouchStart={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setCalloutHidden(true);
            }}
          >
            ×
          </button>
        </div>
      )}
      <span className="pg-tg-bubble-icon" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
          <path d="M21.4 4.6 18.2 19.6c-.24 1.07-.87 1.33-1.76.83l-4.86-3.58-2.34 2.26c-.26.26-.48.48-.98.48l.35-4.96 9.02-8.15c.39-.35-.08-.54-.6-.2L5.88 13.3 1.08 11.8c-1.04-.33-1.06-1.04.22-1.54L20.04 3.04c.87-.32 1.63.2 1.36 1.56Z" fill="currentColor" />
        </svg>
      </span>
      <span className="pg-tg-bubble-dot" aria-hidden="true" />
      <button
        type="button"
        className="pg-tg-bubble-close"
        aria-label="Hide Telegram bubble"
        title="Close"
        onTouchStart={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onDismiss?.();
        }}
      >
        ×
      </button>
    </div>
  );
}

export default function Dashboard({ user, onLogout, isGuestPreview = false, onOpenAuth, systemPersonalisation = null }) {
  const [localPersonalisation, setLocalPersonalisation] = useState(null);
  useEffect(() => {
    if (systemPersonalisation) return undefined;
    let active = true;
    apiRequest("/system-personalisation")
      .then((data) => {
        if (active && data?.personalisation) setLocalPersonalisation(data.personalisation);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [systemPersonalisation]);
  const activePersonalisation = systemPersonalisation || localPersonalisation;
  const tabMaintMap = {
    "PIN Shop": { key: "pinShop", label: "PIN Shop" },
    "Pin Wallet": { key: "pinWallet", label: "Pin Wallet" },
    "GH Activity": { key: "ghActivity", label: "GH Activity" },
    "My Team": { key: "myTeam", label: "My Team" },
    "Help & Support": { key: "helpSupport", label: "Help & Support" },
    "Profile": { key: "profileSettings", label: "Profile & Settings" },
    "Settings": { key: "profileSettings", label: "Profile & Settings" }
  };
  const { open: openWalletModal } = useAppKit();
  const { address: connectedWalletAddress, isConnected: isWalletConnected } = useAccount();
  const { disconnectAsync } = useDisconnect();
  useEffect(() => {
    const onAutoLogout = () => {
      disconnectAsync().catch(() => {});
    };
    window.addEventListener("pg-member-session-ended", onAutoLogout);
    return () => window.removeEventListener("pg-member-session-ended", onAutoLogout);
  }, [disconnectAsync]);
  const chainId = useChainId();
  const publicClient = usePublicClient();
  const { data: walletClient } = useWalletClient();
  const { signMessageAsync } = useSignMessage();
  const { switchChainAsync } = useSwitchChain();
  const memberPageStorageKey = `pg-member-active-page:${user?.userId || user?.id || user?.email || "session"}`;
  const streakRestoreStorageKey = `pg-streak-restore-tx:${user?.userId || user?.id || user?.email || "session"}`;
  const memberPages = ["Home", "GH Activity", "My Team", "PIN Shop", "Profile", "Pin Wallet", "Settings", "Help & Support", "Privacy Policy", "Terms & Conditions"];
  const [page, setPage] = useState(() => {
    try {
      const savedPage = sessionStorage.getItem(memberPageStorageKey);
      return memberPages.includes(savedPage) ? savedPage : "Home";
    } catch {
      return "Home";
    }
  });
  const changePage = (nextPage) => {
    if (!memberPages.includes(nextPage)) return;
    try { sessionStorage.setItem(memberPageStorageKey, nextPage); } catch { /* Storage may be unavailable in private browsing. */ }
    setPage(nextPage);
  };

  /* Original Dashboard State (100% preserved) */
  const [walletGuardMessage, setWalletGuardMessage] = useState("");
  const [telegramLinked, setTelegramLinked] = useState(null);
  const [telegramNotificationsEnabled, setTelegramNotificationsEnabled] = useState(false);
  const [telegramRequiredNotice, setTelegramRequiredNotice] = useState("");
  const [telegramAttention, setTelegramAttention] = useState(false);
  const [telegramBubbleVisible, setTelegramBubbleVisible] = useState(true);
  const telegramSectionRef = useRef(null);
  const telegramConnectBtnRef = useRef(null);
  const telegramHighlightTimerRef = useRef(null);

  useEffect(() => {
    if (isGuestPreview) {
      setTelegramLinked(false);
      setTelegramNotificationsEnabled(false);
      return undefined;
    }
    let active = true;
    apiRequest("/telegram/me")
      .then((data) => {
        if (!active) return;
        const linked = Boolean(data?.linked || data?.account);
        const enabled = linked && data?.notificationsEnabled !== false && data?.account?.notifications_enabled !== false;
        setTelegramLinked(linked);
        setTelegramNotificationsEnabled(enabled);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [isGuestPreview]);

  const handleTelegramStatusChange = useCallback((status) => {
    const isLinked = typeof status === "object" && status !== null ? Boolean(status.linked) : Boolean(status);
    const isEnabled = typeof status === "object" && status !== null ? Boolean(status.notificationsEnabled) : isLinked;
    setTelegramLinked(isLinked);
    setTelegramNotificationsEnabled(isLinked && isEnabled);
    if (isLinked && isEnabled) {
      setTelegramRequiredNotice("");
      setTelegramAttention(false);
    }
  }, []);

  const redirectToTelegramConnect = useCallback((noticeText = "", { showAlert = true } = {}) => {
    if (showAlert) {
      const msg = noticeText || "Connect the PeerOrbit Telegram Bot first to receive instant PH, GH, and streak alerts before submitting your first PH request.";
      setTelegramRequiredNotice(msg);
    }
    setTelegramAttention(true);
    if (telegramHighlightTimerRef.current) {
      window.clearTimeout(telegramHighlightTimerRef.current);
    }
    telegramHighlightTimerRef.current = window.setTimeout(() => {
      setTelegramAttention(false);
    }, 5000);
    if (page !== "Profile") {
      changePage("Profile");
    }
    window.setTimeout(() => {
      const target = telegramSectionRef.current || document.getElementById("pg-telegram-connect-section");
      if (target) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      window.setTimeout(() => {
        telegramConnectBtnRef.current?.focus?.({ preventScroll: true });
      }, 320);
    }, 140);
  }, [page]);

  useEffect(() => () => {
    if (telegramHighlightTimerRef.current) {
      window.clearTimeout(telegramHighlightTimerRef.current);
    }
  }, []);
  useEffect(() => {
    if (!walletGuardMessage) return undefined;
    const autoHide = window.setTimeout(() => setWalletGuardMessage(""), 10000);
    let attachTimer = 0;
    const onDocClick = (event) => {
      if (event.target?.closest?.(".pg-wallet-action-alert")) return;
      setWalletGuardMessage("");
    };
    attachTimer = window.setTimeout(() => {
      document.addEventListener("click", onDocClick);
    }, 0);
    return () => {
      window.clearTimeout(autoHide);
      window.clearTimeout(attachTimer);
      document.removeEventListener("click", onDocClick);
    };
  }, [walletGuardMessage]);
  const [pinQuantity, setPinQuantity] = useState(1);
  const [pinConfirmOpen, setPinConfirmOpen] = useState(false);
  const [pinMessage, setPinMessage] = useState("");
  const [pinPurchaseSuccess, setPinPurchaseSuccess] = useState(null);
  const [pinPaymentOrder, setPinPaymentOrder] = useState(null);
  const [pinPaymentBusy, setPinPaymentBusy] = useState(false);
  const [pinVerifyStep, setPinVerifyStep] = useState(0);
  const [pinCopiedKey, setPinCopiedKey] = useState("");
  // Synchronous checkout lock: React state alone cannot stop two clicks in the same render.
  const pinPurchaseLock = useRef(false);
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
  const [workingGhActivity, setWorkingGhActivity] = useState([]);
  const [workingGhHistory, setWorkingGhHistory] = useState([]);
  const [workingGhView, setWorkingGhView] = useState("Active");
  const [workingGhActivePage, setWorkingGhActivePage] = useState(1);
  const [workingIncomeInfoOpen, setWorkingIncomeInfoOpen] = useState(false);
  const [totalProfitUsdt, setTotalProfitUsdt] = useState(0);
  const [ghView, setGhView] = useState("Active");
  const [ghDetailsRow, setGhDetailsRow] = useState(null);
  const [ghTxCopied, setGhTxCopied] = useState("");
  const [ghQuantity, setGhQuantity] = useState(1);
  const [ghMessage, setGhMessage] = useState("");
  const [phSendRequest, setPhSendRequest] = useState(null);
  const [phRecipientsModal, setPhRecipientsModal] = useState(null);
  const [phVerifyStep, setPhVerifyStep] = useState(0);
  const [pendingPhBatchConfirmation, setPendingPhBatchConfirmation] = useState(() => {
    try { return JSON.parse(sessionStorage.getItem(PH_BATCH_PENDING_STORAGE_KEY) || "null"); } catch { return null; }
  });
  const [phMessage, setPhMessage] = useState("");
  const [phPinWarning, setPhPinWarning] = useState("");
  const [phBatchBusy, setPhBatchBusy] = useState(false);
  const phBatchLock = useRef(false);
  const [phFilter, setPhFilter] = useState("Pending");
  const [phTab, setPhTab] = useState("Activity");
  const [phStreakData, setPhStreakData] = useState({ streak: null, streakStarted: false, lockedDailyPhCommitment: null, history: [], cycleHistory: [], commitmentHistory: [], groups: [], allGroups: [], recentlyCompletedGroups: [], maxGroupStreakDays: 45, cycle: null, todayCycle: null, todayRequestedCount: 0, remainingPhToRequest: 0, streakReinstatementPending: false, streakReinstatementDeadline: null });
  const [streakGroupFilter, setStreakGroupFilter] = useState("");
  const [phStreakTab, setPhStreakTab] = useState("Activity");
  const [phStreakCommitment, setPhStreakCommitment] = useState("1");
  const [phStreakBusy, setPhStreakBusy] = useState(false);
  const [phStreakMessage, setPhStreakMessage] = useState("");
  const [streakInfoOpen, setStreakInfoOpen] = useState(false);
  const [streakInfoPos, setStreakInfoPos] = useState({ top: 16, left: 12, width: 300 });
  const streakInfoBtnRef = useRef(null);
  const streakInfoPopoverRef = useRef(null);
  const [showInitialCommitConfirm, setShowInitialCommitConfirm] = useState(false);
  const [showUpgradeCommitConfirm, setShowUpgradeCommitConfirm] = useState(false);
  const [selectedStreakTile, setSelectedStreakTile] = useState(null);
  const [showStreakRestoreModal, setShowStreakRestoreModal] = useState(false);
  const [pwCurrent, setPwCurrent] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwConfirm, setPwConfirm] = useState("");
  const [pwShowCurrent, setPwShowCurrent] = useState(false);
  const [pwShowNew, setPwShowNew] = useState(false);
  const [pwShowConfirm, setPwShowConfirm] = useState(false);
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState("");
  const [pwSuccess, setPwSuccess] = useState("");
  const [streakRestoreBusy, setStreakRestoreBusy] = useState(false);
  const [streakRestoreMessage, setStreakRestoreMessage] = useState("");
  const [streakRestoreSuccess, setStreakRestoreSuccess] = useState(false);
  const [streakRestorePaidFee, setStreakRestorePaidFee] = useState(null);
  const [streakRestoreVerifyStep, setStreakRestoreVerifyStep] = useState(0);
  const [streakRestoreReceiptTx, setStreakRestoreReceiptTx] = useState("");
  const [pendingStreakRestoreTxHash, setPendingStreakRestoreTxHash] = useState(() => { try { return sessionStorage.getItem(streakRestoreStorageKey) || ""; } catch { return ""; } });
  const [pendingStreakRestoreIntentId, setPendingStreakRestoreIntentId] = useState(() => { try { return sessionStorage.getItem(`${streakRestoreStorageKey}:intent`) || ""; } catch { return ""; } });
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
  const [pinWalletSummary, setPinWalletSummary] = useState({ available: 0, purchased: 0, transferred: 0, received: 0, used_burned: 0 });
  const [copiedWalletAddress, setCopiedWalletAddress] = useState("");
  const [pinWalletHistoryPage, setPinWalletHistoryPage] = useState(1);
  const [pinWalletHistoryHasMore, setPinWalletHistoryHasMore] = useState(false);
  const [pinWalletHistorySort, setPinWalletHistorySort] = useState("desc");
  const [phBatchQuantity, setPhBatchQuantity] = useState(1);
  const [phRequestsToday, setPhRequestsToday] = useState(0);
  const [pinPrice, setPinPrice] = useState(1);
  const [ghDueHours, setGhDueHours] = useState(24);
  const [availablePinCount, setAvailablePinCount] = useState(0);
  const [phLinks, setPhLinks] = useState([]);
  const [copiedPH, setCopiedPH] = useState("");
  const [istNow, setIstNow] = useState(() => new Date());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [walletAddress, setWalletAddress] = useState(user?.verifiedWalletAddress || "");
  const [walletMessage, setWalletMessage] = useState("");
  const [walletChangeTicket, setWalletChangeTicket] = useState(null);
  const [walletChangeBusy, setWalletChangeBusy] = useState(false);
  const [walletChangeMessage, setWalletChangeMessage] = useState("");
  const [walletChangeSuccess, setWalletChangeSuccess] = useState(false);
  const [incomeHistory, setIncomeHistory] = useState([]);
  const [incomeSummary, setIncomeSummary] = useState({ LEVEL_INCOME: 0 });
  const [teamOverview, setTeamOverview] = useState({
    team: { members: [], levels: [], totalMembers: 0, directMembers: 0, activeMembers: 0, unlockedLevels: 0 },
    income: { total_income: 0, today_income: 0, level_income: 0 }
  });
  const [teamReportLevel, setTeamReportLevel] = useState(null);
  const [teamReportSearch, setTeamReportSearch] = useState("");
  const [teamReportPage, setTeamReportPage] = useState(1);
  const [teamReportData, setTeamReportData] = useState({ members: [], total: 0, pages: 1, loading: false, error: "" });
  const [teamLoading, setTeamLoading] = useState(true);
  const [teamError, setTeamError] = useState("");
  const teamOverviewLoadedRef = useRef(false);
  const teamOverviewRequestRef = useRef(null);
  const teamOverviewLoadedAtRef = useRef(0);
  const autoVerifyBatchRef = useRef(false);
  const autoVerifySingleRef = useRef(false);
  const streakLoadedAtRef = useRef(0);
  const serverClockOffsetRef = useRef(0);
  const activityLoaderRef = useRef(createLatestLoader());
  const streakLoaderRef = useRef(createLatestLoader());
  // "" = confirmed, "checking" = waiting for the server, "unknown" = could not confirm.
  const [phSyncState, setPhSyncState] = useState("");
  const activityLoadedAtRef = useRef(0);
  const settingsLoadedAtRef = useRef(0);
  const incomeLoadedAtRef = useRef(0);
  const [phActivityPage, setPhActivityPage] = useState(1);
  const [phHistoryPage, setPhHistoryPage] = useState(1);
  const [ghActivePage, setGhActivePage] = useState(1);
  const [ghHistoryPage, setGhHistoryPage] = useState(1);
  const [pinPurchasePage, setPinPurchasePage] = useState(1);
  const [pinInventoryTab, setPinInventoryTab] = useState("AVAILABLE");
  const [pinAvailablePage, setPinAvailablePage] = useState(1);
  const [pinConsumedPage, setPinConsumedPage] = useState(1);
  const [pinTransferPage, setPinTransferPage] = useState(1);
  const [pinUsePage, setPinUsePage] = useState(1);
  const [pinReceivedPage, setPinReceivedPage] = useState(1);
  const [workingIncomeHistoryPage, setWorkingIncomeHistoryPage] = useState(1);
  const [incomeHistoryPage, setIncomeHistoryPage] = useState(1);
  const [incomeHistoryTotal, setIncomeHistoryTotal] = useState(0);

  /* Royal Neon UI-only state (does not affect backend or blockchain logic) */
  const [ycMode, setYcMode] = useState("level");
  const [chartTip, setChartTip] = useState(null);
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);
  const [ghLinkNotice, setGhLinkNotice] = useState(false);
  const [ghLinkRefreshing, setGhLinkRefreshing] = useState(false);
  const lastKnownLinkRef = useRef(null);
  const wasOfflineOrHiddenRef = useRef(false);

  const showToast = useCallback((msg, type = "saffron") => {
    setToast({ msg, type });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3800);
  }, []);

  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const refreshPhGhDataNow = async () => {
    if (ghLinkRefreshing) return;
    setGhLinkRefreshing(true);
    try {
      await Promise.all([
        loadMemberActivity(1, false, true).catch(() => {}),
        loadPHStreak(true).catch(() => {})
      ]);
      const pulse = await apiRequest("/member/ph-links/pulse").catch(() => null);
      if (pulse?.success) {
        lastKnownLinkRef.current = {
          activeLinkCount: Number(pulse.activeLinkCount || 0),
          latestLinkId: Number(pulse.latestLinkId || 0)
        };
      }
      setGhLinkNotice(false);
    } finally {
      setGhLinkRefreshing(false);
    }
  };

  useEffect(() => {
    if (isGuestPreview) return undefined;
    let active = true;
    const checkPulse = async ({ silentBaseline = false } = {}) => {
      if (!active || document.visibilityState !== "visible" || navigator.onLine === false) return;
      try {
        const data = await apiRequest("/member/ph-links/pulse");
        if (!active || !data?.success) return;
        const next = {
          activeLinkCount: Number(data.activeLinkCount || 0),
          latestLinkId: Number(data.latestLinkId || 0)
        };
        const prev = lastKnownLinkRef.current;
        if (!prev || silentBaseline) {
          lastKnownLinkRef.current = next;
          return;
        }
        if (next.latestLinkId > prev.latestLinkId || next.activeLinkCount > prev.activeLinkCount) {
          lastKnownLinkRef.current = next;
          setGhLinkNotice(true);
        } else if (next.activeLinkCount !== prev.activeLinkCount || next.latestLinkId !== prev.latestLinkId) {
          lastKnownLinkRef.current = next;
        }
      } catch {
        // Ignore transient network errors during background pulse.
      }
    };

    checkPulse({ silentBaseline: true });
    const interval = window.setInterval(() => {
      checkPulse({ silentBaseline: false });
    }, 18000);

    const handleReturn = async () => {
      if (!active) return;
      if (document.visibilityState !== "visible" || navigator.onLine === false) {
        wasOfflineOrHiddenRef.current = true;
        return;
      }
      if (wasOfflineOrHiddenRef.current) {
        wasOfflineOrHiddenRef.current = false;
        await refreshPhGhDataNow();
      }
    };
    const handleOffline = () => { wasOfflineOrHiddenRef.current = true; };

    document.addEventListener("visibilitychange", handleReturn);
    window.addEventListener("online", handleReturn);
    window.addEventListener("offline", handleOffline);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleReturn);
      window.removeEventListener("online", handleReturn);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const copyGeneric = async (value, label = "Copied to clipboard", type = "saffron") => {
    if (!value || value === "—") return;
    try {
      await navigator.clipboard.writeText(String(value));
      showToast(label, type);
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = String(value);
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        showToast(label, type);
      } catch {
        showToast("Clipboard unavailable — copy manually", "indigo");
      }
    }
  };

  const handleWalletLinked = useCallback((address) => setWalletAddress(address), []);

  // Approved wallet replacements are surfaced on the dashboard using a tiny
  // single-row endpoint instead of downloading 100 full tickets every 12 seconds.
  const loadApprovedWalletChange = useCallback(async () => {
    try {
      const result = await apiRequest("/support/wallet-change/pending");
      const pending = result.ticket || null;
      setWalletChangeTicket(pending);
      if (!pending) {
        setWalletChangeMessage("");
      }
    } catch {
      // Dashboard remains usable if Support Center is temporarily unavailable.
    }
  }, []);

  useEffect(() => {
    if (isGuestPreview) return undefined;
    let active = true;
    const refresh = async () => {
      if (!active || document.visibilityState !== "visible") return;
      await loadApprovedWalletChange();
    };
    loadApprovedWalletChange();
    const onVisibility = () => { if (document.visibilityState === "visible") refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadApprovedWalletChange, user?.id, user?.userId]);

  const connectApprovedReplacementWallet = () => {
    setWalletChangeMessage("");
    openWalletPicker();
  };

  const verifyApprovedReplacementWallet = async () => {
    if (!walletChangeTicket || walletChangeBusy) return;
    const approvedAddress = String(walletChangeTicket.proposedWallet || "").trim().toLowerCase();
    const connectedAddress = String(connectedWalletAddress || "").trim().toLowerCase();
    if (!isWalletConnected || !connectedAddress) {
      setWalletChangeMessage("Connect the approved replacement wallet to continue.");
      return;
    }
    if (connectedAddress !== approvedAddress) {
      setWalletChangeMessage("Incorrect wallet connected. Please connect the exact wallet address submitted and approved for this replacement.");
      return;
    }

    setWalletChangeBusy(true);
    setWalletChangeMessage("");
    try {
      if (chainId !== PEERGOLD_CHAIN_ID) {
        await switchChainAsync({ chainId: PEERGOLD_CHAIN_ID });
        setWalletChangeMessage(`Switched to ${PEERGOLD_NETWORK_LABEL}. Tap Verify & Complete again to sign and finish.`);
        return;
      }
      const challenge = await apiRequest(
        `/support/tickets/${walletChangeTicket.id}/wallet-challenge`,
        { method: "POST", body: JSON.stringify({ address: connectedWalletAddress }) }
      );
      const signature = await signMessageAsync({ message: challenge.message });
      const result = await apiRequest(
        `/support/tickets/${walletChangeTicket.id}/wallet-verify`,
        {
          method: "POST",
          body: JSON.stringify({ challengeId: challenge.challengeId, signature })
        }
      );
      setWalletChangeSuccess(true);
      setWalletChangeTicket(null);
      setWalletChangeMessage(result.message || "Your replacement wallet has been connected and verified successfully.");
      showToast("New wallet successfully changed and connected!", "saffron");
      await loadApprovedWalletChange();
    } catch (error) {
      setWalletChangeMessage(error?.message || "Wallet verification could not be completed. Please try again.");
    } finally {
      setWalletChangeBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    if (!isWalletConnected || !connectedWalletAddress) {
      setMockUsdtBalance("0.000000");
      return () => { active = false; };
    }
    peergoldReadClient.readContract({
      address: PEERGOLD_TOKEN_ADDRESS,
      abi: TOKEN_ABI,
      functionName: "balanceOf",
      args: [connectedWalletAddress]
    })
      .then((balance) => { if (active) setMockUsdtBalance(formatTokenUnits(balance, 6)); })
      .catch(() => { if (active) setMockUsdtBalance("0.000000"); });
    return () => { active = false; };
  }, [isWalletConnected, connectedWalletAddress, pinConfirmOpen, showStreakRestoreModal]);

  useEffect(() => {
    let active = true;

    if (
      !walletAddress ||
      !isWalletConnected ||
      !connectedWalletAddress ||
      walletAddress.toLowerCase() !== connectedWalletAddress.toLowerCase()
    ) {
      setSmartAccountAddress("");
      return () => { active = false; };
    }

    const loadSmartAccount = async () => {
      try {
        const result = await apiRequest("/wallet/contract-account");
        if (!active) return;
        setSmartAccountAddress(result.accountAddress || "");
      } catch (error) {
        if (active) {
          setSmartAccountMessage(error.message || "Unable to check your smart account.");
        }
      }
    };

    loadSmartAccount();
    return () => { active = false; };
  }, [walletAddress, isWalletConnected, connectedWalletAddress, publicClient]);

  useEffect(() => {
    if (teamReportLevel == null) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event) => { if (event.key === "Escape") setTeamReportLevel(null); };
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [teamReportLevel]);

  useEffect(() => {
    const closeOverlays = (event) => {
      if (event.key !== "Escape") return;
      if (streakInfoOpen) setStreakInfoOpen(false);
      if (selectedStreakTile) setSelectedStreakTile(null);
      if (drawerOpen) setDrawerOpen(false);
      if (pinConfirmOpen) cancelPinPurchase().catch(() => {});
      if (phSendRequest && !smartAccountBusy && phVerifyStep === 0 && !pendingPhBatchConfirmation?.txHash && !(pendingPhConfirmation && pendingPhConfirmation.id === phSendRequest.id)) setPhSendRequest(null);
      if (showStreakRestoreModal && !streakRestoreBusy) setShowStreakRestoreModal(false);
    };
    window.addEventListener("keydown", closeOverlays);
    return () => window.removeEventListener("keydown", closeOverlays);
  }, [streakInfoOpen, selectedStreakTile, showStreakRestoreModal, streakRestoreBusy, drawerOpen, pinConfirmOpen, phSendRequest]);

  const updateStreakInfoPosition = useCallback(() => {
    const btn = streakInfoBtnRef.current;
    if (!btn || typeof window === "undefined") return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const width = Math.min(310, Math.max(220, vw - margin * 2));
    const preferredLeft = rect.right - width;
    const left = Math.max(margin, Math.min(vw - width - margin, preferredLeft));
    const estHeight = streakInfoPopoverRef.current?.offsetHeight || 190;
    let top = rect.bottom + 8;
    if (top + estHeight > vh - margin && rect.top - estHeight - 8 >= margin) {
      top = rect.top - estHeight - 8;
    } else {
      top = Math.max(margin, Math.min(vh - estHeight - margin, top));
    }
    setStreakInfoPos({ top, left, width });
  }, []);

  useEffect(() => {
    if (!streakInfoOpen) return undefined;
    updateStreakInfoPosition();
    const raf = window.requestAnimationFrame(updateStreakInfoPosition);
    const handleOutside = (event) => {
      const target = event.target;
      if (streakInfoBtnRef.current?.contains(target)) return;
      if (streakInfoPopoverRef.current?.contains(target)) return;
      setStreakInfoOpen(false);
    };
    const handleResize = () => updateStreakInfoPosition();
    document.addEventListener("pointerdown", handleOutside, true);
    document.addEventListener("touchstart", handleOutside, true);
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleResize, true);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", handleOutside, true);
      document.removeEventListener("touchstart", handleOutside, true);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleResize, true);
    };
  }, [streakInfoOpen, updateStreakInfoPosition]);

  useEffect(() => {
    setStreakInfoOpen(false);
  }, [phStreakData.streakStarted, page]);

  useEffect(() => {
    const needed = Number(phStreakData.remainingPhToRequest || 0);
    if (phPinWarning && (needed < 1 || availablePinCount >= needed)) {
      setPhPinWarning("");
    }
  }, [phPinWarning, availablePinCount, phStreakData.remainingPhToRequest]);

  const openTeamMemberReport = (level) => {
    setTeamReportLevel(Number(level));
    setTeamReportSearch("");
    setTeamReportPage(1);
  };
  const walletConnected = Boolean(walletAddress);
  const openWalletPicker = () => openWalletModal({ view: "Connect", namespace: "eip155" });
  const handleWalletGuardAction = () => {
    if (isWalletConnected) {
      // Reuse the wallet control's own context-aware behavior: it opens
      // ownership verification for an unlinked wallet, or the wallet selector
      // when a different wallet is connected.
      document.querySelector(".pg-wallet-connect")?.click();
      return;
    }
    openWalletPicker();
  };
  const walletGuardActionLabel = !isWalletConnected
    ? "Connect Wallet"
    : !walletAddress
      ? "Verify Wallet"
      : String(connectedWalletAddress || "").toLowerCase() !== String(walletAddress || "").toLowerCase()
        ? "Switch to Linked Wallet"
        : "Review Wallet";

  const ensureWalletReadyForAction = async () => {
    setWalletGuardMessage("");
    if (!isWalletConnected || !connectedWalletAddress) {
      setWalletGuardMessage("Your wallet is not connected. Please connect your wallet to continue.");
      return false;
    }
    try {
      await apiRequest(`/wallet/check?address=${encodeURIComponent(connectedWalletAddress)}`);
    } catch (error) {
      setWalletGuardMessage(
        error.code === "WALLET_WHITELISTED_BY_ANOTHER_USER"
          ? "This wallet is associated with another user. Please switch wallets to continue."
          : "This wallet is not linked with your PEERORBIT account. Please switch wallets to continue."
      );
      return false;
    }
    if (!walletAddress) {
      setWalletGuardMessage("Your PEERORBIT account does not have a verified wallet yet. Please verify the connected wallet using the wallet control above.");
      return false;
    }
    if (connectedWalletAddress.toLowerCase() !== walletAddress.toLowerCase()) {
      setWalletGuardMessage("This wallet is not linked with your PEERORBIT account. Please switch to your linked wallet.");
      return false;
    }
    // Wallet ownership is permanently verified by the backend against the
    // authenticated member and the live connected address. Do not require the
    // obsolete short-lived peergold-wallet-session browser key here.
    return true;
  };

  useEffect(() => {
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const main = document.querySelector(".pg-main");
    if (main) main.scrollTop = 0;
  }, [page]);

  useEffect(() => {
    if (isGuestPreview || page !== "Home") return undefined;
    loadPHStreak(false).catch((error) => setPhStreakMessage(error.message || "Unable to load PH streak."));
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        loadPHStreak(false).catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [page]);

  /* 1-second local tick so dual SVG arc rings & payment countdown stay smooth */
  useEffect(() => {
    if (page !== "Home" && page !== "GH Activity" && page !== "My Team") return undefined;
    const timer = window.setInterval(() => setIstNow(new Date(Date.now() + serverClockOffsetRef.current)), 1000);
    return () => window.clearInterval(timer);
  }, [page]);

  const loadPHStreak = async (force = true) => {
    if (!force && streakLoadedAtRef.current && Date.now() - streakLoadedAtRef.current < 45_000) {
      return null;
    }
    return streakLoaderRef.current(force, () => apiRequest("/member/ph-streak"), (data) => {
        if (data.timer?.server_now) {
          const parsedServerMs = new Date(data.timer.server_now).getTime();
          if (Number.isFinite(parsedServerMs)) {
            serverClockOffsetRef.current = parsedServerMs - Date.now();
            setIstNow(new Date(Date.now() + serverClockOffsetRef.current));
          }
        }
        setPhStreakData({
          streak: data.streak || null,
          streakStarted: Boolean(data.streakStarted),
          hasSubmittedFirstPh: Boolean(data.hasSubmittedFirstPh),
          lockedDailyPhCommitment: data.lockedDailyPhCommitment || null,
          history: Array.isArray(data.history) ? data.history : [],
          cycleHistory: Array.isArray(data.cycleHistory) ? data.cycleHistory : [],
          commitmentHistory: Array.isArray(data.commitmentHistory) ? data.commitmentHistory : [],
          restorationHistory: Array.isArray(data.restorationHistory) ? data.restorationHistory : [],
          groups: Array.isArray(data.groups) ? data.groups : [],
          allGroups: Array.isArray(data.allGroups) ? data.allGroups : [],
          recentlyCompletedGroups: Array.isArray(data.recentlyCompletedGroups) ? data.recentlyCompletedGroups : [],
          maxGroupStreakDays: Number(data.maxGroupStreakDays || 45),
          cycle: data.cycle || null,
          todayCycle: data.todayCycle || null,
          todayStreakCompleted: Boolean(data.todayStreakCompleted),
          todayPhAlreadyRequested: Boolean(data.todayPhAlreadyRequested),
          graceCycleNeedsRequest: Boolean(data.graceCycleNeedsRequest),
          graceFreezeActive: Boolean(data.graceFreezeActive),
          graceRemainingToRequest: Number(data.graceRemainingToRequest || 0),
          graceHasUnpaidPh: Boolean(data.graceHasUnpaidPh),
          zeroStreakNoGrace: data.zeroStreakNoGrace,
          zeroStreakFreezeActive: Boolean(data.zeroStreakFreezeActive),
          todayRequestedCount: Number(data.todayRequestedCount || 0),
          remainingPhToRequest: Number(data.remainingPhToRequest ?? data.streak?.daily_ph_commitment ?? 0),
          gracePeriodActive: Boolean(data.gracePeriodActive),
          timer: data.timer || null,
          restoration: data.restoration || null,
          streakReinstatementPending: Boolean(data.streakReinstatementPending),
          streakReinstatementDeadline: data.streakReinstatementDeadline || null
        });
        const savedCommitment = data.streak?.daily_ph_commitment || data.lockedDailyPhCommitment;
        if (data.streak?.streak_active === false) {
          setPhStreakCommitment("1");
          setPhBatchQuantity(1);
        } else if (savedCommitment) {
          setPhStreakCommitment(String(savedCommitment));
          setPhBatchQuantity(Number(savedCommitment));
        }
        streakLoadedAtRef.current = Date.now();
    });
  };

  const restorePHStreak = async () => {
    if (streakRestoreBusy) return;
    if (!(await ensureWalletReadyForAction())) return;
    if (chainId !== PEERGOLD_CHAIN_ID) { try { await switchChainAsync({ chainId: PEERGOLD_CHAIN_ID }); } catch (error) { setStreakRestoreMessage(error.shortMessage || error.message || "Switch to BNB Smart Chain to continue."); } return; }
    if (!walletClient || !publicClient || !connectedWalletAddress) { setStreakRestoreMessage("Wallet provider is still loading. Please try again."); return; }
    setStreakRestoreBusy(true); setStreakRestoreMessage(""); setStreakRestoreVerifyStep(1);
    let paymentTxSubmitted = false;
    let feePaidForReceipt = Number(phStreakData.restoration?.fee || 5);
    try {
      let intentId = pendingStreakRestoreIntentId;
      let txHash = pendingStreakRestoreTxHash;
      if (!txHash || !intentId) {
        const intent = await apiRequest("/member/ph-streak/restore/prepare", { method: "POST", body: JSON.stringify({}) });
        feePaidForReceipt = Number(intent.amount || feePaidForReceipt);
        const decimals = Number(await peergoldReadClient.readContract({ address: intent.tokenAddress, abi: TOKEN_ABI, functionName: "decimals" }));
        const feeUnits = parseUnits(String(intent.amount), decimals);
        const balance = await peergoldReadClient.readContract({ address: intent.tokenAddress, abi: TOKEN_ABI, functionName: "balanceOf", args: [connectedWalletAddress] });
        if (balance < feeUnits) throw new Error(`Your wallet needs ${Number(intent.amount).toFixed(2)} BEP-20 USDT for streak restoration.`);
        setStreakRestoreMessage(`Confirm the ${Number(intent.amount).toFixed(2)} USDT transfer in your wallet…`);
        intentId = intent.intentId;
        txHash = await walletClient.writeContract({ account: connectedWalletAddress, address: intent.tokenAddress, abi: TOKEN_ABI, functionName: "transfer", args: [intent.recipientAddress, feeUnits] });
        paymentTxSubmitted = true;
        setPendingStreakRestoreTxHash(txHash); setPendingStreakRestoreIntentId(intentId);
        try { sessionStorage.setItem(streakRestoreStorageKey, txHash); sessionStorage.setItem(`${streakRestoreStorageKey}:intent`, intentId); } catch { /* Session storage is optional. */ }
      } else {
        paymentTxSubmitted = true;
        setStreakRestoreMessage("Retrying verification of your previously submitted payment. Do not send another payment.");
      }
      setStreakRestoreVerifyStep(2);
      setStreakRestoreMessage("Payment submitted. Waiting for BNB Smart Chain confirmation…");
      const receipt = await peergoldReadClient.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
      if (receipt.status !== "success") throw new Error("Restoration payment transaction failed on-chain.");
      setStreakRestoreVerifyStep(3);
      setStreakRestoreMessage("Verifying payment on BNB Smart Chain…");
      const result = await apiRequest("/member/ph-streak/restore", { method: "POST", body: JSON.stringify({ txHash, intentId }) });
      setStreakRestorePaidFee(Number(result?.feePaid || result?.amount || feePaidForReceipt));
      setStreakRestoreReceiptTx(txHash);
      setPendingStreakRestoreTxHash(""); setPendingStreakRestoreIntentId("");
      try { sessionStorage.removeItem(streakRestoreStorageKey); sessionStorage.removeItem(`${streakRestoreStorageKey}:intent`); } catch { /* Storage is optional. */ }
      await loadPHStreak();
      setStreakRestoreVerifyStep(0);
      setStreakRestoreSuccess(true);
      setStreakRestoreMessage(result.message || "Streak restored successfully.");
      showToast("Streak restored successfully!", "saffron");
    } catch (error) {
      setStreakRestoreVerifyStep(0);
      setStreakRestoreMessage(paymentTxSubmitted ? `Your transaction may already be sent. Do not pay again. Save the transaction hash and retry verification or contact support. ${error.message || ""}` : (error.message || "Unable to prepare restoration payment."));
    } finally { setStreakRestoreBusy(false); }
  };

  const commitPHStreak = async (commitmentOverride) => {
    if (phStreakBusy) return;
    const requestedCommitment = Number(commitmentOverride ?? phStreakCommitment);
    if (!isWalletConnected || !connectedWalletAddress || !walletAddress || connectedWalletAddress.toLowerCase() !== walletAddress.toLowerCase()) {
      await ensureWalletReadyForAction();
      return;
    }
    setPhStreakBusy(true);
    setPhStreakMessage("");
    try {
      const data = await apiRequest("/member/ph-streak/commit", {
        method: "POST",
        body: JSON.stringify({ dailyPhCommitment: requestedCommitment })
      });
      setPhStreakMessage(data.message || "PH commitment saved.");
      showToast("Daily PH commitment saved!", "saffron");
      // Immediately reflect the new commitment so the UI feels instant;
      // refresh the full streak state in the background without blocking.
      setPhStreakData((prev) => ({
        ...prev,
        streakStarted: true,
        lockedDailyPhCommitment: Number(data.dailyPhCommitment || requestedCommitment),
        streak: {
          ...(prev.streak || {}),
          daily_ph_commitment: Number(data.dailyPhCommitment || requestedCommitment),
          streak_active: true
        }
      }));
      loadPHStreak(true).catch(() => {});
    } catch (error) {
      const msg = error.message || "Unable to save PH commitment.";
      setPhStreakMessage(msg);
      showToast(msg, "warning");
    } finally {
      setPhStreakBusy(false);
    }
  };

  const loadMemberActivity = async (historyPage = 1, appendHistory = false, force = true) => {
    if (!force && !appendHistory && historyPage === 1 && activityLoadedAtRef.current && Date.now() - activityLoadedAtRef.current < 45_000) {
      return null;
    }
    const fetchActivity = () => Promise.all([
        apiRequest(`/member/activity?historyPage=${historyPage}&historyPageSize=50&historySort=${pinWalletHistorySort}`),
        apiRequest("/member/ph-requests/batch/pending").catch(() => ({ pendingBatch: null }))
      ]);
    const applyActivity = ([data, batchRecovery]) => {
      if (batchRecovery?.pendingBatch?.txHash) {
        const recovered = {
          mode: "batch",
          batchId: batchRecovery.pendingBatch.batchId,
          phRequestIds: batchRecovery.pendingBatch.phRequestIds || [],
          txHash: batchRecovery.pendingBatch.txHash,
          amount: (batchRecovery.pendingBatch.phRequestIds || []).length * 20,
          requestCount: (batchRecovery.pendingBatch.phRequestIds || []).length
        };
        setPendingPhBatchConfirmation(recovered);
        try { sessionStorage.setItem(PH_BATCH_PENDING_STORAGE_KEY, JSON.stringify(recovered)); } catch { /* ignore */ }
      }
      setPinRecords((data.pins || []).map((row) => ({
        id: row.id,
        quantity: Number(row.quantity || 1),
        amount: Number(row.amount || 0),
        status: row.status,
        createdAt: row.created_at,
        metadata: row.metadata || {}
      })));
      setPinTransfers((current) => appendHistory
        ? [...current, ...(Array.isArray(data.pinTransfers) ? data.pinTransfers : [])]
        : (Array.isArray(data.pinTransfers) ? data.pinTransfers : []));
      setPurchaseHistory((current) => appendHistory
        ? [...current, ...(Array.isArray(data.purchaseHistory) ? data.purchaseHistory : [])]
        : (Array.isArray(data.purchaseHistory) ? data.purchaseHistory : []));
      setPinUseHistory((current) => appendHistory
        ? [...current, ...(Array.isArray(data.pinUseHistory) ? data.pinUseHistory : [])]
        : (Array.isArray(data.pinUseHistory) ? data.pinUseHistory : []));
      setPhHistoryRows((current) => appendHistory
        ? [...current, ...(Array.isArray(data.phHistory) ? data.phHistory : [])]
        : (Array.isArray(data.phHistory) ? data.phHistory : []));
      setPinWalletHistoryPage(historyPage);
      const hp = data.historyPagination || {};
      setPinWalletHistoryHasMore(Boolean(hp.purchaseHasMore || hp.transferHasMore || hp.pinUseHasMore || hp.phHasMore));
      setPinWalletSummary(data.pinWalletSummary || { available: Number(data.availablePinCount || 0), purchased: 0, transferred: 0, received: 0, used_burned: 0 });
      setPhLinks(Array.isArray(data.matchedLinks) ? data.matchedLinks : []);
      setPhRequests((data.phRequests || []).filter((row) => row.status !== "Not Requested").map((row) => ({
        id: row.id,
        pinId: row.metadata?.pinId || "—",
        status: row.status,
        amount: Number(row.amount || 0),
        address: row.address || "",
        requestedAt: row.created_at,
        approvedAt: row.approved_at,
        sentAt: row.payment_sent_at || row.metadata?.simulatedPaymentSentAt || null,
        paymentDeadline: row.ph_payment_deadline_at,
        paymentRegularDeadline: row.streak_regular_deadline_at,
        paymentGraceDeadline: row.streak_grace_deadline_at,
        detailsVisibleAt: row.recipient_details_visible_at,
        expiredAt: row.expired_at,
        txHash: row.payment_tx_hash || "",
        zeroStreakNoGrace: Boolean(row.metadata?.zeroStreakNoGrace),
        demo: Boolean(row.metadata?.practiceMode || row.metadata?.simulatedPayment)
      })));
      setGhRequests((data.ghRequests || []).map((row) => ({
        id: row.id,
        amount: Number(row.requested_amount),
        unmatched: Number(row.unmatched_balance),
        status: row.status,
        createdAt: row.created_at
      })));
      setGhActivity(Array.isArray(data.ghActivity) ? data.ghActivity : []);
      setGhHistory(Array.isArray(data.ghHistory) ? data.ghHistory : []);
      setWorkingGhActivity(Array.isArray(data.workingIncomeGhActivity) ? data.workingIncomeGhActivity : []);
      setWorkingGhHistory(Array.isArray(data.workingIncomeGhHistory) ? data.workingIncomeGhHistory : []);
      setTotalProfitUsdt(Number(data.totalProfitUsdt || 0));
      setPhRequestsToday(Number(data.phRequestsToday ?? data.pinCountToday ?? 0));
      setPinPrice(Number(data.pinPrice || 1));
      setAvailablePinCount(Number(data.availablePinCount ?? (data.pins || []).filter((row) => row.status === "AVAILABLE").length));
      if (!appendHistory && historyPage === 1) activityLoadedAtRef.current = Date.now();
    };
    if (appendHistory || historyPage !== 1) return fetchActivity().then(applyActivity);
    return activityLoaderRef.current(force, fetchActivity, applyActivity);
  };

  useEffect(() => {
    if (isGuestPreview) return undefined;
    loadMemberActivity(1, false).catch((error) => {
      const msg = error?.message || "Unable to load member activity.";
      setPinMessage(msg);
      setPhMessage(msg);
      setGhMessage(msg);
    });
  }, [pinWalletHistorySort]);

  useEffect(() => {
    if (!pendingPhBatchConfirmation?.txHash) return undefined;
    let active = true;
    let attempts = 0;
    const runAutoVerify = async () => {
      if (!active || autoVerifyBatchRef.current || smartAccountBusy) return;
      attempts += 1;
      autoVerifyBatchRef.current = true;
      try {
        await verifyPendingPhBatchPayment(pendingPhBatchConfirmation);
      } finally {
        autoVerifyBatchRef.current = false;
      }
    };
    const initial = window.setTimeout(runAutoVerify, 1200);
    const timer = window.setInterval(() => {
      if (attempts >= 12) {
        window.clearInterval(timer);
        return;
      }
      runAutoVerify();
    }, 6000);
    return () => {
      active = false;
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [pendingPhBatchConfirmation?.txHash, smartAccountBusy]);

  useEffect(() => {
    let active = true;
    const refreshPlatformSettings = async () => {
      if (settingsLoadedAtRef.current && Date.now() - settingsLoadedAtRef.current < 120_000) return;
      try {
        const data = await apiRequest("/member/platform-settings");
        if (!active) return;
        const nextUsed = Number(data.phRequestsToday || 0);
        setPinPrice(Number(data.pinPrice || 1));
        setPhRequestsToday(nextUsed);
        if (Array.isArray(data.ghActivity)) setGhActivity(data.ghActivity);
        if (Number.isFinite(Number(data.ghDueHours))) setGhDueHours(Number(data.ghDueHours));
        settingsLoadedAtRef.current = Date.now();
      } catch { /* Keep the last successfully loaded platform settings during transient network errors. */ }
    };
    refreshPlatformSettings();
    return () => { active = false; };
  }, [page]);

  useEffect(() => {
    if (page !== "My Team" && page !== "Home" && incomeLoadedAtRef.current) return undefined;
    if (incomeHistoryPage === 1 && incomeLoadedAtRef.current && Date.now() - incomeLoadedAtRef.current < 60_000) return undefined;
    let active = true;
    apiRequest(`/member/income-history?page=${incomeHistoryPage}`)
      .then((data) => {
        if (!active) return;
        setIncomeHistory(data.history || []);
        setIncomeHistoryTotal(Number(data.total || 0));
        setIncomeSummary(data.summary || { LEVEL_INCOME: 0 });
        if (incomeHistoryPage === 1) incomeLoadedAtRef.current = Date.now();
      })
      .catch((error) => { if (active) setPinMessage(error.message); });
    return () => { active = false; };
  }, [incomeHistoryPage, page]);

  const loadTeamOverview = async (force = false) => {
    const forceFlag = force === true;
    if (!forceFlag && teamOverviewLoadedAtRef.current && Date.now() - teamOverviewLoadedAtRef.current < 120_000) return null;
    if (teamOverviewRequestRef.current) return teamOverviewRequestRef.current;
    const isInitialLoad = !teamOverviewLoadedRef.current;
    if (isInitialLoad) setTeamLoading(true);
    setTeamError("");
    const request = (async () => {
      try {
        const data = await apiRequest(`/member/team-overview${forceFlag ? "?refresh=1" : ""}`);
        setTeamOverview(data);
        teamOverviewLoadedRef.current = true;
        teamOverviewLoadedAtRef.current = Date.now();
      } catch (error) {
        setTeamError(error.message || "Unable to refresh team overview.");
      } finally {
        if (isInitialLoad) setTeamLoading(false);
        teamOverviewRequestRef.current = null;
      }
    })();
    teamOverviewRequestRef.current = request;
    return request;
  };

  useEffect(() => {
    if (isGuestPreview || teamReportLevel == null) return undefined;
    let active = true;
    setTeamReportData((prev) => ({ ...prev, loading: true, error: "" }));
    const timer = window.setTimeout(async () => {
      try {
        const q = new URLSearchParams({
          level: String(teamReportLevel),
          page: String(teamReportPage),
          pageSize: "50",
          ...(teamReportSearch.trim() ? { search: teamReportSearch.trim() } : {})
        });
        const data = await apiRequest(`/member/team-level-members?${q.toString()}`);
        if (!active) return;
        setTeamReportData({
          members: Array.isArray(data.members) ? data.members : [],
          total: Number(data.total || 0),
          pages: Math.max(1, Number(data.pages || 1)),
          loading: false,
          error: ""
        });
      } catch (error) {
        if (!active) return;
        setTeamReportData({
          members: [],
          total: 0,
          pages: 1,
          loading: false,
          error: error.message || "Unable to load level members."
        });
      }
    }, teamReportSearch.trim() ? 220 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [teamReportLevel, teamReportPage, teamReportSearch]);

  useEffect(() => {
    if (isGuestPreview) return undefined;
    if (page === "GH Activity") {
      loadMemberActivity(1, false, false).catch((error) => setGhMessage(error.message || "Unable to refresh GH activity."));
      return undefined;
    }
    if (page === "Home" || page === "My Team") {
      loadTeamOverview(false);
      loadMemberActivity(1, false, false).catch(() => {});
    }
    return undefined;
  }, [page, pinWalletHistorySort]);

  const pinTotal = pinQuantity * pinPrice;

  const copyPinField = async (key, value, label) => {
    if (!value || value === "—") return;
    await copyGeneric(value, label, "saffron");
    setPinCopiedKey(key);
    window.setTimeout(() => setPinCopiedKey((cur) => (cur === key ? "" : cur)), 1800);
  };

  const submitPinOrderPayment = async (order) => {
    if (!(await ensureWalletReadyForAction())) return;
    if (chainId !== PEERGOLD_CHAIN_ID) {
      try {
        await switchChainAsync({ chainId: PEERGOLD_CHAIN_ID });
        setPinMessage(`Switched to ${PEERGOLD_NETWORK_LABEL}. Click Confirm Purchase again to continue.`);
        return;
      } catch (error) { throw new Error(error.shortMessage || error.message || `Switch to ${PEERGOLD_NETWORK_LABEL} to continue.`); }
    }
    if (!walletClient || !publicClient || !connectedWalletAddress) throw new Error("Wallet provider is still loading. Please try again.");

    let txHash = String(order.txHash || "").trim();
    // A saved transaction hash must be reconciled against the actual BNB Smart Chain
    // receipt by the backend. Legacy/stale order chain metadata must not block
    // recovery of an already-broadcast payment. Never use this exception to send
    // a new payment: an unpaid order must still match the configured network.
    const staleUnpaidNetwork = !txHash && Number(order.chainId) !== PEERGOLD_CHAIN_ID;
    const staleUnpaidToken = !txHash && (!order.tokenAddress || String(order.tokenAddress).toLowerCase() !== PEERGOLD_TOKEN_ADDRESS.toLowerCase());
    if (staleUnpaidNetwork || staleUnpaidToken) {
      const orderStatus = String(order.status || "").toUpperCase();
      // PENDING is plainly unpaid. PAYMENT_AUTHORIZING is eligible only for the
      // backend's nonce-based recovery; it is never cancelled by the browser.
      if (!['PENDING', 'PAYMENT_AUTHORIZING'].includes(orderStatus)) {
        if (txHash || ['PAYMENT_SUBMITTED', 'COMPLETED'].includes(orderStatus)) {
          throw new Error("This PIN order has a submitted payment. Do not pay again; retry transaction verification or contact support for reconciliation.");
        }
        throw new Error("The server did not confirm this PIN order as unpaid. No payment was sent. Close this checkout and prepare a fresh order.");
      }
      setPinMessage(orderStatus === 'PAYMENT_AUTHORIZING'
        ? "Checking whether the previous wallet authorization was unused before refreshing this order…"
        : "Closing the outdated unpaid order and preparing fresh BNB Smart Chain payment details…");
      const refreshed = await apiRequest("/member/pins/prepare", {
        method: "POST",
        body: JSON.stringify({ quantity: Number(order.quantity || pinQuantity) })
      });
      if (!refreshed?.orderId || Number(refreshed.chainId) !== PEERGOLD_CHAIN_ID ||
          String(refreshed.tokenAddress || "").toLowerCase() !== PEERGOLD_TOKEN_ADDRESS.toLowerCase()) {
        throw new Error("A fresh BNB Smart Chain PIN order could not be validated. No payment was sent. Please retry or contact support.");
      }
      setPinVerifyStep(0);
      setPinPaymentOrder({ ...refreshed, txHash: "" });
      setPinQuantity(Number(refreshed.quantity || order.quantity || pinQuantity));
      setPinConfirmOpen(true);
      setPinMessage("The outdated order was safely recovered and refreshed. Review the new BNB Smart Chain payment details, then click Confirm Purchase again. No payment was sent.");
      return;
    }
    if (!txHash) {
      if (!order.tokenAddress || String(order.tokenAddress).toLowerCase() !== PEERGOLD_TOKEN_ADDRESS.toLowerCase()) {
        throw new Error(`This unpaid PIN order uses an older token contract. Do not pay it; close this order and start a fresh PIN purchase with the current ${PEERGOLD_TOKEN_LABEL} token.`);
      }
      const onChainDecimals = Number(await peergoldReadClient.readContract({ address: order.tokenAddress, abi: TOKEN_ABI, functionName: "decimals" }));
      if (onChainDecimals !== PEERGOLD_TOKEN_DECIMALS) {
        throw new Error(`${PEERGOLD_TOKEN_LABEL} returned ${onChainDecimals} decimals; PEERORBIT expects ${PEERGOLD_TOKEN_DECIMALS}. No payment was sent.`);
      }
      const amount = parseUnits(String(order.totalAmount), onChainDecimals);
      // Fast balance check: reuse loaded balance if sufficient; only query RPC if
      // balance looks unknown/low so the wallet popup opens without extra delay.
      const cachedBalance = Number(mockUsdtBalance || 0);
      if (!Number.isFinite(cachedBalance) || cachedBalance <= 0 || cachedBalance < Number(order.totalAmount)) {
        const balance = await peergoldReadClient.readContract({ address: order.tokenAddress, abi: TOKEN_ABI, functionName: "balanceOf", args: [connectedWalletAddress] });
        setMockUsdtBalance(formatTokenUnits(balance, 6));
        if (balance < amount) throw new Error(`Your wallet does not have enough BEP-20 USDT. Required: ${Number(order.totalAmount).toFixed(2)} USDT.`);
      }
      setPinVerifyStep(1);
      let checkoutToken = "";
      try {
        checkoutToken = sessionStorage.getItem("pg-pin-checkout-token") || "";
        if (!checkoutToken) { checkoutToken = window.crypto?.randomUUID?.() || `pg-checkout-${Date.now()}-${Math.random().toString(36).slice(2)}`; sessionStorage.setItem("pg-pin-checkout-token", checkoutToken); }
      } catch { checkoutToken = `pg-checkout-${Date.now()}-${Math.random().toString(36).slice(2)}`; }
      await apiRequest("/member/pins/claim", { method: "POST", body: JSON.stringify({ orderId: order.orderId, checkoutToken }) });
      setPinMessage("Confirm the USDT transfer in your connected wallet…");
      try {
        txHash = await walletClient.writeContract({ account: connectedWalletAddress, address: order.tokenAddress, abi: TOKEN_ABI, functionName: "transfer", args: [order.recipientAddress, amount] });
      } catch (walletError) {
        setPinVerifyStep(0);
        if (isExplicitWalletRejection(walletError)) {
          try {
            const released = await apiRequest("/member/pins/release", { method: "POST", body: JSON.stringify({ orderId: order.orderId, checkoutToken }) });
            if (released.released) {
              setPinConfirmOpen(false);
              setPinPaymentOrder(null);
              setPinMessage("Wallet payment cancelled. No PIN payment was made; you can start again.");
            }
          } catch { /* Keep the order protected if the wallet nonce cannot be reconciled. */ }
          throw walletError;
        }
        throw new Error("Wallet submission status is uncertain. Do not pay again or create another transfer. This checkout will be safely checked against the wallet transaction nonce before it is released.");
      }
      // Persist locally immediately; then persist server-side before waiting for the receipt.
      order = { ...order, txHash, checkoutToken };
      setPinPaymentOrder(order);
      try { sessionStorage.setItem(`pg-pin-purchase:${order.orderId}`, txHash); } catch { /* storage may be unavailable */ }
    }

    setPinVerifyStep(2);
    setPinMessage("Saving submitted transaction and checking its confirmation…");
    await apiRequest("/member/pins/submit", { method: "POST", body: JSON.stringify({ orderId: order.orderId, txHash, checkoutToken: order.checkoutToken || (() => { try { return sessionStorage.getItem("pg-pin-checkout-token") || ""; } catch { return ""; } })() }) });
    const receipt = await peergoldReadClient.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
    if (receipt.status !== "success") {
      await apiRequest("/member/pins/fail", { method: "POST", body: JSON.stringify({ orderId: order.orderId, txHash }) });
      try { sessionStorage.removeItem(`pg-pin-purchase:${order.orderId}`); } catch { /* storage may be unavailable */ }
      setPinVerifyStep(0);
      setPinPaymentOrder(null);
      setPinConfirmOpen(false);
      throw new Error("The USDT transfer reverted on BNB Smart Chain. The failed order is closed; you can start a new purchase.");
    }
    setPinVerifyStep(3);
    setPinMessage("Transfer confirmed. PEERORBIT is verifying the payment and issuing your PINs…");
    const result = await apiRequest("/member/pins/confirm", { method: "POST", timeoutMs: 90000, body: JSON.stringify({ orderId: order.orderId, txHash }) });
    setAvailablePinCount(Number(result.availablePinCount ?? availablePinCount + Number(result.quantity || order.quantity)));
    setMockUsdtBalance((current) => Math.max(0, Number(current || 0) - Number(result.totalAmount || order.totalAmount)).toFixed(6));
    try { sessionStorage.removeItem(`pg-pin-purchase:${order.orderId}`); } catch { /* storage may be unavailable */ }
    setPinVerifyStep(0);
    setPinConfirmOpen(false);
    setPinPaymentOrder(null);
    setPinMessage("");
    setPinPurchaseSuccess({ quantity:Number(result.quantity || order.quantity), totalAmount:Number(result.totalAmount || order.totalAmount), reference:result.orderId || order.orderId, transactionHash:txHash });
    setPinQuantity(1);
    loadMemberActivity(1, false, true).catch(() => {});
  };

  const preparePinPurchase = async () => {
    if (pinPurchaseLock.current) return;
    if (!isWalletConnected || !connectedWalletAddress || !walletAddress || connectedWalletAddress.toLowerCase() !== walletAddress.toLowerCase()) {
      await ensureWalletReadyForAction();
      return;
    }
    pinPurchaseLock.current = true;
    setPinPaymentBusy(true);
    try {
      setPinMessage("Preparing your PIN order…");
      // Single round trip: /pins/prepare already reuses or recovers any active order.
      const order = await apiRequest("/member/pins/prepare", { method: "POST", body: JSON.stringify({ quantity: pinQuantity }) });
      let locallySavedHash = "";
      try { locallySavedHash = sessionStorage.getItem(`pg-pin-purchase:${order.orderId}`) || ""; } catch { /* storage may be unavailable */ }
      const hydrated = { ...order, txHash: order.txHash || locallySavedHash || "" };
      setPinPaymentOrder(hydrated);
      setPinQuantity(Number(hydrated.quantity || pinQuantity));
      setPinMessage(hydrated.txHash
        ? "A transaction is already attached to this order. Retry verification; do not pay again."
        : hydrated.status === "PAYMENT_AUTHORIZING"
          ? "A previous wallet authorization is still being reconciled. Do not open another wallet prompt."
          : hydrated.status === "PAYMENT_SUBMITTED"
            ? "This order is awaiting transaction verification. Do not pay again."
            : (hydrated.reused ? "An existing unpaid order was found. Review it and continue or cancel it." : "Review your order details, then confirm to open your connected wallet."));
      setPinConfirmOpen(true);
    } catch (error) {
      setPinMessage(error.message || "Unable to prepare the PIN purchase.");
    } finally {
      pinPurchaseLock.current = false;
      setPinPaymentBusy(false);
    }
  };

  const payForPinOrder = async (orderOverride = pinPaymentOrder) => {
    if (pinPurchaseLock.current) return;
    if (!orderOverride) return;
    pinPurchaseLock.current = true;
    setPinPaymentBusy(true);
    setPinMessage("");
    try {
      const savedHash = orderOverride.txHash || (() => { try { return sessionStorage.getItem(`pg-pin-purchase:${orderOverride.orderId}`) || ""; } catch { return ""; } })();
      // Proceed directly to submit/claim: the backend atomically locks and
      // validates order status, network, token, recipient, and amount.
      const canonicalOrder = { ...orderOverride, txHash: orderOverride.txHash || savedHash || "" };
      setPinVerifyStep(canonicalOrder.txHash ? 3 : 1);
      await submitPinOrderPayment(canonicalOrder);
    } catch (error) {
      setPinVerifyStep(0);
      setPinMessage(isExplicitWalletRejection(error)
        ? "Wallet payment was cancelled. If the backend confirmed cancellation, you can start a new PIN purchase."
        : (error.message || "Payment could not be completed. If a transaction was submitted, retry verification instead of paying again."));
    } finally {
      pinPurchaseLock.current = false;
      setPinPaymentBusy(false);
    }
  };


  async function cancelPinPurchase() {
    if (pinPaymentBusy) return;
    const order = pinPaymentOrder;
    setPinVerifyStep(0);
    if (!order?.orderId) {
      setPinConfirmOpen(false);
      setPinPaymentOrder(null);
      setPinMessage("");
      return;
    }
    if (order.txHash) {
      setPinMessage("A transaction hash is already attached. Verify this payment before closing; do not pay again.");
      return;
    }
    setPinPaymentBusy(true);
    try {
      const result = await apiRequest("/member/pins/cancel", {
        method: "POST",
        body: JSON.stringify({ orderId: order.orderId })
      });
      if (!result.cancelled) {
        setPinMessage(result.message || "The order is still protected for payment reconciliation.");
        return;
      }
      try { sessionStorage.removeItem(`pg-pin-purchase:${order.orderId}`); } catch { /* storage may be unavailable */ }
      setPinConfirmOpen(false);
      setPinPaymentOrder(null);
      setPinMessage("Transaction cancelled. Your PIN order is closed; you can start a new purchase.");
    } catch (error) {
      setPinMessage(error.message || "Unable to cancel this PIN order safely.");
    } finally {
      setPinPaymentBusy(false);
    }
  }


  const requestPHBatch = async () => {
    if (phBatchLock.current) return;
    if (isGuestPreview) {
      onOpenAuth?.("login");
      return;
    }

    // Mandatory Telegram Bot connection before requesting PH (ensures users never miss PH/GH/streak alerts).
    let isTelegramConnected = telegramLinked;
    if (isTelegramConnected === null) {
      try {
        const tgData = await apiRequest("/telegram/me");
        isTelegramConnected = Boolean(tgData?.linked || tgData?.account);
        setTelegramLinked(isTelegramConnected);
      } catch {
        isTelegramConnected = false;
      }
    }
    if (!isTelegramConnected) {
      const tgMsg = "Connect the PeerOrbit Telegram Bot first to receive instant PH, GH, and streak notifications before submitting your PH request.";
      setPhMessage(tgMsg);
      showToast("Please connect Telegram Bot first before requesting PH.", "saffron");
      redirectToTelegramConnect(tgMsg);
      return;
    }

    const isRestorationLocked = Boolean(
      (phStreakData.cycle?.status === "RESTORATION" || phStreakData.streak?.status === "RESTORATION") &&
      !phStreakData.cycle?.restored_at
    );
    if (isRestorationLocked) {
      setPhMessage("Your streak is awaiting restoration. Complete restoration before requesting PH again.");
      return;
    }

    const committedQuantity = Number(phStreakData.streak?.daily_ph_commitment || 0);
    const quantity = Number(phStreakData.remainingPhToRequest || 0);
    setPhPinWarning("");

    if (!Number.isInteger(committedQuantity) || committedQuantity < 1) {
      setPhMessage("Commit your daily PH count before submitting PH requests.");
      return;
    }
    const graceNeedsReq = Boolean(phStreakData.graceCycleNeedsRequest && Number(phStreakData.graceRemainingToRequest || 0) > 0);
    const istHourNow = new Date(istNow.getTime() + 330 * 60 * 1000).getUTCHours();
    if ((isGraceActive || phStreakData.gracePeriodActive) && !graceNeedsReq) {
      setPhMessage("Your Grace Period PH is already requested. Complete that payment before 12:00 AM IST to save your streak.");
      return;
    }
    if ((isGraceActive || phStreakData.gracePeriodActive) && graceNeedsReq && (istHourNow === 23 || phStreakData.graceFreezeActive)) {
      setPhMessage("Grace Period PH requests are frozen from 11:00 PM to 12:00 AM IST. Request before 11:00 PM IST to save your streak.");
      return;
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      setPhMessage("All PH requests for your current daily commitment have already been submitted.");
      return;
    }
    if (quantity > availablePinCount) {
      setPhPinWarning(`You don't have enough PINs to request ${quantity} PH. Available: ${availablePinCount} PIN${availablePinCount === 1 ? "" : "s"}, required: ${quantity} PIN${quantity === 1 ? "" : "s"}.`);
      return;
    }

    if (!isWalletConnected || !connectedWalletAddress || !walletAddress || connectedWalletAddress.toLowerCase() !== walletAddress.toLowerCase()) {
      await ensureWalletReadyForAction();
      return;
    }

    phBatchLock.current = true;
    setPhBatchBusy(true);
    setPhMessage("");
    try {
      const result = await apiRequest("/member/ph-requests/request-batch", {
        method: "POST",
        body: JSON.stringify({ quantity })
      });

      const requestedCount = Number(result.requested || quantity);
      if (Number.isFinite(Number(result.availablePinCount))) {
        setAvailablePinCount(Number(result.availablePinCount));
      } else {
        setAvailablePinCount((prev) => Math.max(0, prev - requestedCount));
      }
      setPhRequestsToday(Number(result.phRequestsToday ?? phRequestsToday + requestedCount));
      setPhStreakData((prev) => ({
        ...prev,
        todayPhAlreadyRequested: true,
        todayRequestedCount: Number(prev.todayRequestedCount || 0) + requestedCount,
        remainingPhToRequest: Number(result.remainingPhToRequest ?? 0),
        graceCycleNeedsRequest: false,
        graceRemainingToRequest: 0,
        graceHasUnpaidPh: Boolean(prev.gracePeriodActive || isGraceActive || prev.graceHasUnpaidPh),
        streakReinstatementPending: false
      }));

      setPhRequestSuccess({
        quantity: requestedCount,
        requestId: result.requests?.[0]?.id || "",
        message: result.message || `${requestedCount} PH request(s) submitted successfully and released to Link Swap assignment.`
      });

      // Show the approved requests at once, then confirm with the server.
      const added = (result.requests || []).map((row) => ({
        id: row.id, pinId: row.metadata?.pinId || "—", status: row.status, amount: Number(row.amount || 0),
        address: "", requestedAt: row.created_at, approvedAt: row.created_at, sentAt: null, txHash: "",
        demo: false
      }));
      setPhRequests((current) => [...added, ...current.filter((item) => !added.some((row) => row.id === item.id))]);
      setPhFilter("Pending");
      await syncPhData();
    } catch (error) {
      const msg = error.message || "Unable to submit PH requests.";
      if (error?.code === "TELEGRAM_REQUIRED" || /telegram/i.test(msg)) {
        setTelegramLinked(false);
        setPhMessage(msg);
        showToast("Please connect Telegram Bot first before requesting PH.", "saffron");
        redirectToTelegramConnect(msg);
        return;
      }
      if (/pin/i.test(msg) && /available|insufficient|only \d+/i.test(msg)) {
        setPhPinWarning(msg);
      } else {
        setPhMessage(msg);
      }
      // The server may have saved it even though the reply failed: re-read before unlocking.
      const synced = await syncPhData();
      if (synced && /already been submitted/i.test(msg)) setPhMessage("Your PH request is already submitted. It is listed below.");
    } finally {
      phBatchLock.current = false;
      setPhBatchBusy(false);
    }
  };

  const syncPhData = async () => {
    setPhSyncState("checking");
    const ok = await syncWithRetry(() => Promise.all([loadMemberActivity(1, false, true), loadPHStreak(true)]));
    setPhSyncState(ok ? "" : "unknown");
    return ok;
  };

  const openSendAllPH = async () => {
    if (pendingPhBatchConfirmation?.txHash) {
      setPhVerifyStep(3);
      setPhSendRequest({ mode: "batch", id: "BATCH", amount: Number(pendingPhBatchConfirmation.amount || 0), phRequestIds: pendingPhBatchConfirmation.phRequestIds || [] });
      return;
    }
    if (!sendAllReadyPHRequests.length) return;
    if (!(await ensureWalletReadyForAction())) return;
    setPhVerifyStep(0);
    setPhMessage("");
    const phRequestIds = sendAllReadyPHRequests.map((request) => request.id);
    const batchLinks = sendAllReadyPHRequests.flatMap((request) => phLinks
      .filter((link) => link.ph_id === request.id && ["PENDING", "SLIP_UPLOADED", "CONFIRMED"].includes(String(link.status || "").toUpperCase()) && Number(link.amount) > 0)
      .map((link) => ({ phId: request.id, amount: Number(link.amount), address: link.receiver_wallet })));
    setPhSendRequest({ mode: "batch", id: "BATCH", amount: phRequestIds.length * 20, phRequestIds, requests: sendAllReadyPHRequests, links: batchLinks });
  };

  const copyPHAddress = async (request) => {
    try {
      await navigator.clipboard.writeText(request.address);
      setCopiedPH(request.id);
      showToast("Wallet address copied!");
      window.setTimeout(() => setCopiedPH(""), 1600);
    } catch {
      setPhMessage("Clipboard access is unavailable in this browser.");
    }
  };

  const shortWalletValue = (value) => value && value.length > 10 ? `${value.slice(0, 5)}…${value.slice(-5)}` : (value || "—");
  const isBscScanHash = (value) => /^0x[a-fA-F0-9]{64}$/.test(String(value || ""));
  const copyGhWallet = async (address) => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopiedWalletAddress(address);
      showToast("GH wallet copied!");
      window.setTimeout(() => setCopiedWalletAddress((current) => current === address ? "" : current), 1800);
    } catch {
      setPhMessage("Clipboard access is unavailable in this browser.");
    }
  };

  const phCounts = {
    all: phRequests.length,
    pending: phRequests.filter((item) => !["Completed", "COMPLETED", "Payment Sent"].includes(item.status) && item.status !== "EXPIRED" && item.status !== "Rejected By Admin").length,
    completed: phRequests.filter((item) => ["Completed", "COMPLETED", "Payment Sent", "EXPIRED", "Rejected By Admin"].includes(item.status)).length
  };
  const visiblePHRequests = phRequests.filter((request) => phFilter === "Completed"
    ? ["Completed", "COMPLETED", "Payment Sent", "EXPIRED", "Rejected By Admin"].includes(request.status)
    : !["Completed", "COMPLETED", "Payment Sent"].includes(request.status) && request.status !== "Rejected By Admin" && request.status !== "EXPIRED");
  const sendAllReadyPHRequests = phRequests
    .filter((request) => {
      if (["Completed", "COMPLETED", "Payment Sent", "EXPIRED", "Rejected By Admin", "Pending Approval", "Not Requested"].includes(request.status)) return false;
      if (request.sentAt || request.txHash) return false;
      const deadline = request.paymentDeadline ? new Date(request.paymentDeadline).getTime() : 0;
      if (!Number.isFinite(deadline) || deadline <= istNow.getTime()) return false;
      const links = phLinks.filter((link) => link.ph_id === request.id && ["PENDING", "SLIP_UPLOADED", "CONFIRMED"].includes(String(link.status || "").toUpperCase()) && Number(link.amount) > 0);
      const total = links.reduce((sum, link) => sum + Number(link.amount || 0), 0);
      const validSplit = (links.length === 1 && Math.abs(Number(links[0].amount) - 20) < 0.000001) ||
        (links.length === 2 && links.every((link) => Math.abs(Number(link.amount) - 10) < 0.000001));
      return validSplit && Math.abs(total - 20) < 0.000001 && links.every((link) => /^0x[a-fA-F0-9]{40}$/.test(String(link.receiver_wallet || "")));
    })
    .sort((a, b) => new Date(a.paymentDeadline) - new Date(b.paymentDeadline))
    .slice(0, 10);
  const sendAllPHAmount = sendAllReadyPHRequests.length * 20;
  const pagedPHRequests = visiblePHRequests.slice((phActivityPage - 1) * PAGE_SIZE, phActivityPage * PAGE_SIZE);
  const pagedPHHistoryRows = phHistoryRows.slice((phHistoryPage - 1) * PAGE_SIZE, phHistoryPage * PAGE_SIZE);
  const sortedGhActivity = [...ghActivity].sort((a, b) => new Date(b.createdAt || b.dueAt || 0) - new Date(a.createdAt || a.dueAt || 0));
  const sortedGhHistory = [...ghHistory].sort((a, b) => new Date(b.completedAt || 0) - new Date(a.completedAt || 0));
  const pagedGhActivity = sortedGhActivity.slice((ghActivePage - 1) * PAGE_SIZE, ghActivePage * PAGE_SIZE);
  const pagedGhHistory = sortedGhHistory.slice((ghHistoryPage - 1) * PAGE_SIZE, ghHistoryPage * PAGE_SIZE);
  const pagedPurchaseHistory = purchaseHistory.slice((pinPurchasePage - 1) * PAGE_SIZE, pinPurchasePage * PAGE_SIZE);
  const availablePinRecords = pinRecords.filter((pin) => String(pin.status || "").toUpperCase() === "AVAILABLE");
  const consumedPinRecords = pinRecords.filter((pin) => String(pin.status || "").toUpperCase() !== "AVAILABLE");
  const pagedAvailablePinRecords = availablePinRecords.slice((pinAvailablePage - 1) * PAGE_SIZE, pinAvailablePage * PAGE_SIZE);
  const pagedConsumedPinRecords = consumedPinRecords.slice((pinConsumedPage - 1) * PAGE_SIZE, pinConsumedPage * PAGE_SIZE);
  const sentPinTransfers = pinTransfers.filter((row) => row.direction === "SENT");
  const pagedPinTransfers = sentPinTransfers.slice((pinTransferPage - 1) * PAGE_SIZE, pinTransferPage * PAGE_SIZE);
  const pagedPinUseHistory = pinUseHistory.slice((pinUsePage - 1) * PAGE_SIZE, pinUsePage * PAGE_SIZE);
  const receivedPinTransfers = pinTransfers.filter((row) => row.direction === "RECEIVED");
  const pagedReceivedPinTransfers = receivedPinTransfers.slice((pinReceivedPage - 1) * PAGE_SIZE, pinReceivedPage * PAGE_SIZE);
  const workingIncomeHistory = teamOverview.workingIncome?.history || [];
  const pagedWorkingIncomeHistory = workingIncomeHistory.slice((workingIncomeHistoryPage - 1) * PAGE_SIZE, workingIncomeHistoryPage * PAGE_SIZE);
  const filteredIncomeHistory = incomeHistory;
  const pagedIncomeHistory = filteredIncomeHistory;
  const selectedTeamReportLevel = teamReportLevel == null ? null : teamOverview.team.levels.find((level) => Number(level.level) === Number(teamReportLevel));
  const teamReportPages = Math.max(1, Number(teamReportData.pages || 1));
  const pagedTeamReportRows = teamReportData.members || [];

  const verifyPendingPhBatchPayment = async (pending = pendingPhBatchConfirmation, options = {}) => {
    const phRequestIds = Array.isArray(pending?.phRequestIds) ? pending.phRequestIds : [];
    if (!pending?.txHash || phRequestIds.length < 1 || phRequestIds.length > 10) return;
    try {
      // Skip redundant receipt & submit-tx round trips when called right after waitForTransactionReceipt succeeded.
      if (!options.skipReceiptCheck) {
        try {
          const receipt = await peergoldReadClient.getTransactionReceipt({ hash: pending.txHash });
          if (receipt.status === "reverted") {
            await apiRequest("/member/ph-requests/batch/fail-tx", {
              method: "POST",
              body: JSON.stringify({ batchId: pending.batchId, phRequestIds, txHash: pending.txHash })
            });
            try { sessionStorage.removeItem(PH_BATCH_PENDING_STORAGE_KEY); } catch { /* ignore */ }
            setPendingPhBatchConfirmation(null);
            setPhVerifyStep(0);
            setPhMessage("The batch transaction reverted. No PH payment was completed; the PH requests are released and can be sent again.");
            return;
          }
        } catch { /* Pending/not-yet-indexed receipts continue to the normal reconciliation path. */ }
      }
      if (!options.skipSubmit) {
        try {
          await apiRequest("/member/ph-requests/batch/submit-tx", {
            method: "POST",
            body: JSON.stringify({ batchId: pending.batchId, phRequestIds, txHash: pending.txHash })
          });
        } catch (submitError) {
          if (submitError.status !== 409) {
            setPhMessage(`Batch transaction ${pending.txHash} is awaiting server-side reconciliation: ${submitError.message}. Do not send again.`);
          }
        }
      }
      setPhVerifyStep(3);
      const result = await apiRequest("/member/ph-requests/batch/confirm-payment", {
        method: "POST",
        timeoutMs: 90000,
        body: JSON.stringify({ batchId: pending.batchId, phRequestIds, txHash: pending.txHash })
      });
      try { sessionStorage.removeItem(PH_BATCH_PENDING_STORAGE_KEY); } catch { /* storage may be unavailable */ }
      setPendingPhBatchConfirmation(null);
      setPhVerifyStep(0);
      setPhSendRequest(null);
      setPhMessage("");
      const verifiedCount = Number(result.requestCount || phRequestIds.length);
      setPhPaymentSuccess({
        message: verifiedCount > 1
          ? `Your ${verifiedCount} PH requests were verified in one BNB Smart Chain transaction.`
          : "Your PH payment has been verified on BNB Smart Chain and recorded successfully.",
        amount: Number(result.amount || pending.amount || phRequestIds.length * 20),
        requestCount: verifiedCount,
        txHash: pending.txHash
      });
      Promise.all([loadMemberActivity(1, false, true), loadPHStreak(true)]).catch(() => {});
    } catch (error) {
      const status = Number(error?.status || 0);
      if (status >= 400 && status < 500) {
        setPhMessage(`Verification paused (${status}): ${error.message || "Please check this transaction in Reconciliation Queue."}`);
      } else {
        setPhMessage("Transaction submitted — verifying automatically. Please wait a moment.");
      }
    }
  };

  const verifyPendingPhPayment = async (pending = pendingPhConfirmation, options = {}) => {
    if (pending?.mode === "batch") return verifyPendingPhBatchPayment(pending, options);
    if (!pending?.id || !pending?.txHash) return;
    if (autoVerifySingleRef.current) return;
    autoVerifySingleRef.current = true;
    try {
      if (!options.skipSubmit) {
        try {
          await apiRequest(`/member/ph-requests/${encodeURIComponent(pending.id)}/submit-tx`, {
            method: "POST",
            body: JSON.stringify({ txHash: pending.txHash })
          });
        } catch (submitError) {
          if (submitError.status !== 409) {
            setPhMessage("Transaction submitted — verifying automatically. Please wait a moment.");
          }
        }
      }
      setPhVerifyStep(3);
      const result = await apiRequest(`/member/ph-requests/${encodeURIComponent(pending.id)}/confirm-payment`, {
        method: "POST",
        timeoutMs: 90000,
        body: JSON.stringify({ txHash: pending.txHash })
      });
      setPendingPhConfirmation(null);
      setPhVerifyStep(0);
      setPhSendRequest(null);
      setPhMessage("");
      setPhPaymentSuccess({
        message: "Your PH payment has been verified on BNB Smart Chain and recorded successfully.",
        amount: Number(result.amount || 20),
        requestCount: 1,
        requestId: pending.id,
        txHash: pending.txHash
      });
      Promise.all([loadMemberActivity(1, false, true), loadPHStreak(true)]).catch(() => {});
    } catch (error) {
      const status = Number(error?.status || 0);
      if (status >= 400 && status < 500) {
        setPhMessage(`Verification paused (${status}): ${error.message || "Please check this transaction in Reconciliation Queue."}`);
      } else {
        setPhMessage("Transaction submitted — verifying automatically. Please wait a moment.");
      }
    } finally {
      autoVerifySingleRef.current = false;
    }
  };

  const confirmBlockchainPHBatchSend = async () => {
    const phRequestIds = Array.isArray(phSendRequest?.phRequestIds) ? phSendRequest.phRequestIds : [];
    if (phRequestIds.length < 1 || phRequestIds.length > 10) return;
    if (pendingPhBatchConfirmation?.txHash) return verifyPendingPhBatchPayment(pendingPhBatchConfirmation);
    if (!(await ensureWalletReadyForAction())) return;
    if (chainId !== PEERGOLD_CHAIN_ID) {
      try { await switchChainAsync({ chainId: PEERGOLD_CHAIN_ID }); setPhMessage("Switched to BNB Smart Chain. Click Send All PH again to continue."); }
      catch (error) { setPhMessage(error.shortMessage || error.message || "Unable to switch to BNB Smart Chain."); }
      return;
    }
    if (!walletClient || !publicClient || !connectedWalletAddress) { setPhMessage("Wallet provider is still loading. Please try again."); return; }
    setSmartAccountBusy(true);
    setPhVerifyStep(1);
    let submittedTxHash = "";
    let approvalConfirmed = false;
    try {
      setPhMessage("Checking your wallet and preparing secure PH authorization…");
      const [runtime, rpcChainIdRaw, factoryToken, initialMappedAccount] = await Promise.all([
        apiRequest("/wallet/contract-account"),
        publicClient.getChainId(),
        peergoldReadClient.readContract({ address: PEERGOLD_FACTORY_ADDRESS, abi: FACTORY_ABI, functionName: "token" }),
        peergoldReadClient.readContract({ address: PEERGOLD_FACTORY_ADDRESS, abi: FACTORY_ABI, functionName: "accountOf", args: [connectedWalletAddress] })
      ]);
      const sameAddress = (a, b) => Boolean(a && b && String(a).toLowerCase() === String(b).toLowerCase());
      if (Number(runtime.chainId) !== PEERGOLD_CHAIN_ID) throw new Error(`Backend network mismatch: expected chain ${PEERGOLD_CHAIN_ID}, received ${runtime.chainId || "unknown"}. No approval or PH payment was sent.`);
      if (!sameAddress(runtime.factoryAddress, PEERGOLD_FACTORY_ADDRESS)) throw new Error(`Factory mismatch: frontend ${PEERGOLD_FACTORY_ADDRESS}; backend ${runtime.factoryAddress || "not configured"}. Update backend/.env and frontend deployment variables. No approval or PH payment was sent.`);
      if (!sameAddress(runtime.tokenAddress, PEERGOLD_TOKEN_ADDRESS)) throw new Error(`${PEERGOLD_TOKEN_LABEL} mismatch: frontend ${PEERGOLD_TOKEN_ADDRESS}; backend ${runtime.tokenAddress || "not configured"}. Update backend/.env and frontend deployment variables. No approval or PH payment was sent.`);
      const rpcChainId = Number(rpcChainIdRaw);
      if (rpcChainId !== PEERGOLD_CHAIN_ID) throw new Error(`Public RPC is connected to chain ${rpcChainId}; expected BNB Smart Chain ${PEERGOLD_CHAIN_ID}. No approval or PH payment was sent.`);
      if (!sameAddress(factoryToken, PEERGOLD_TOKEN_ADDRESS)) throw new Error(`On-chain Factory token mismatch: Factory uses ${factoryToken}, but the app expects ${PEERGOLD_TOKEN_ADDRESS}. No approval or PH payment was sent.`);

      let activeAccountAddress = runtime.accountAddress || "";
      let mappedAccount = initialMappedAccount;
      const zeroAddress = "0x0000000000000000000000000000000000000000";
      if (!mappedAccount || mappedAccount.toLowerCase() === zeroAddress) {
        if (activeAccountAddress) throw new Error("Backend has a saved individual account, but the new Factory has no account for this wallet. Verify the Factory migration before continuing.");
        setPhMessage("First PH batch: confirm individual account deployment in your wallet…");
        const deploymentHash = await walletClient.writeContract({ account: connectedWalletAddress, address: PEERGOLD_FACTORY_ADDRESS, abi: FACTORY_ABI, functionName: "createAccount" });
        const deploymentReceipt = await peergoldReadClient.waitForTransactionReceipt({ hash: deploymentHash });
        if (deploymentReceipt.status !== "success") throw new Error("Individual account deployment reverted. No PH payment was sent.");
        await apiRequest("/wallet/contract-account/confirm", { method: "POST", body: JSON.stringify({ txHash: deploymentHash }) });
        const refreshed = await apiRequest("/wallet/contract-account");
        activeAccountAddress = refreshed.accountAddress || "";
        mappedAccount = await peergoldReadClient.readContract({ address: PEERGOLD_FACTORY_ADDRESS, abi: FACTORY_ABI, functionName: "accountOf", args: [connectedWalletAddress] });
        if (!sameAddress(refreshed.factoryAddress, PEERGOLD_FACTORY_ADDRESS) || !sameAddress(refreshed.tokenAddress, PEERGOLD_TOKEN_ADDRESS)) {
          throw new Error("Backend contract configuration changed during account creation. No PH payment was sent.");
        }
      }
      if (!activeAccountAddress || !sameAddress(activeAccountAddress, mappedAccount)) {
        throw new Error(`Individual account mismatch: backend ${activeAccountAddress || "not linked"}; Factory ${mappedAccount || "not mapped"}. Refresh wallet/account linkage before sending PH.`);
      }
      const [accountOwner, accountToken, decimalsRaw, balance, allowance, gasBalance] = await Promise.all([
        peergoldReadClient.readContract({ address: activeAccountAddress, abi: USER_ACCOUNT_ABI, functionName: "owner" }),
        peergoldReadClient.readContract({ address: activeAccountAddress, abi: USER_ACCOUNT_ABI, functionName: "token" }),
        peergoldReadClient.readContract({ address: PEERGOLD_TOKEN_ADDRESS, abi: TOKEN_ABI, functionName: "decimals" }),
        peergoldReadClient.readContract({ address: PEERGOLD_TOKEN_ADDRESS, abi: TOKEN_ABI, functionName: "balanceOf", args: [connectedWalletAddress] }),
        peergoldReadClient.readContract({ address: PEERGOLD_TOKEN_ADDRESS, abi: TOKEN_ABI, functionName: "allowance", args: [connectedWalletAddress, activeAccountAddress] }),
        peergoldReadClient.getBalance({ address: connectedWalletAddress }).catch(() => null)
      ]);
      if (!sameAddress(accountOwner, connectedWalletAddress)) throw new Error(`Individual account owner mismatch: on-chain owner ${accountOwner} is not the connected wallet. No approval or PH payment was sent.`);
      if (!sameAddress(accountToken, PEERGOLD_TOKEN_ADDRESS)) throw new Error(`Individual account token mismatch: account uses ${accountToken}, not the configured ${PEERGOLD_TOKEN_LABEL} ${PEERGOLD_TOKEN_ADDRESS}. No approval or PH payment was sent.`);
      if (gasBalance === 0n) throw new Error(`Your wallet has 0 BNB for gas fees on ${PEERGOLD_NETWORK_LABEL}. Add a small amount of BNB and try again.`);
      setSmartAccountAddress(activeAccountAddress);

      const totalUnits = BigInt(phRequestIds.length) * PEERGOLD_PH_TOTAL_UNITS;
      const decimals = Number(decimalsRaw);
      if (decimals !== PEERGOLD_TOKEN_DECIMALS) throw new Error(`${PEERGOLD_TOKEN_LABEL} returned ${decimals} decimals; PEERORBIT requires ${PEERGOLD_TOKEN_DECIMALS}. No PH payment was sent.`);
      if (balance < totalUnits) throw new Error(`Your wallet needs ${formatTokenUnits(totalUnits, 2)} USDT for this batch.`);
      if (allowance < totalUnits) {
        setPhMessage(`Approve ${formatTokenUnits(totalUnits, 2)} USDT for your verified individual PEERORBIT account…`);
        const approvalHash = await walletClient.writeContract({ account: connectedWalletAddress, address: PEERGOLD_TOKEN_ADDRESS, abi: TOKEN_ABI, functionName: "approve", args: [activeAccountAddress, totalUnits] });
        const approvalReceipt = await peergoldReadClient.waitForTransactionReceipt({ hash: approvalHash });
        if (approvalReceipt.status !== "success") throw new Error(`${PEERGOLD_TOKEN_LABEL} approval transaction reverted. No PH batch was sent.`);
        approvalConfirmed = true;
      }

      // The deployment/account/token preflight is complete before approval. Obtain
      // the short-lived signed instructions only after allowance is ready.
      setPhMessage("Validating all matched PH requests and preparing individual authorizations…");
      const prepared = await apiRequest("/member/ph-requests/batch/prepare-payment", {
        method: "POST", body: JSON.stringify({ phRequestIds })
      });
      if (Number(prepared.phCount) !== phRequestIds.length || !Array.isArray(prepared.instructions) || prepared.instructions.length !== phRequestIds.length || Number(prepared.totalAmount) !== phRequestIds.length * 20) {
        throw new Error("The backend did not authorize every selected PH request. Refresh PH Activity and try again.");
      }
      if (!prepared.batchId || Number(prepared.chainId) !== PEERGOLD_CHAIN_ID ||
          !sameAddress(prepared.accountAddress, activeAccountAddress) ||
          !sameAddress(prepared.ownerAddress, connectedWalletAddress) ||
          !sameAddress(prepared.factoryAddress, PEERGOLD_FACTORY_ADDRESS) ||
          !sameAddress(prepared.tokenAddress, PEERGOLD_TOKEN_ADDRESS)) {
        throw new Error("Batch authorization configuration changed after preflight. No PH batch transaction was sent. Check backend/.env and deployment variables.");
      }
      const instructions = prepared.instructions;
      const contractIds = instructions.map((item) => item.phRequestBytes32);
      const recipients = instructions.flatMap((item) => [item.recipientA, item.recipientB]);
      const deadlines = instructions.map((item) => BigInt(item.deadline));
      const signatures = instructions.map((item) => item.signature);
      if (approvalConfirmed) {
        // Wait 3.5s so mobile wallets' own RPC nodes sync the new USDT allowance before simulation.
        await new Promise((resolve) => setTimeout(resolve, 3500));
      }
      setPhVerifyStep(2);
      setPhMessage(`Confirm transfer in your connected wallet: ${prepared.phCount} PH · ${formatTokenUnits(totalUnits, 2)} USDT`);
      const batchWriteParams = {
        account: connectedWalletAddress,
        address: activeAccountAddress,
        abi: USER_ACCOUNT_ABI,
        functionName: "executeBatchPH",
        args: [contractIds, recipients, deadlines, signatures]
      };
      try {
        const estimatedGas = await peergoldReadClient.estimateContractGas(batchWriteParams);
        batchWriteParams.gas = (estimatedGas * 12n) / 10n;
      } catch {
        // Let wallet estimate if read RPC estimation fails (e.g. still syncing allowance).
      }
      try {
        submittedTxHash = await walletClient.writeContract(batchWriteParams);
      } catch (writeErr) {
        if (isExplicitWalletRejection(writeErr) || !/unknown rpc error/i.test(String(writeErr?.shortMessage || writeErr?.message || ""))) {
          throw writeErr;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
        submittedTxHash = await walletClient.writeContract(batchWriteParams);
      }
      const pending = { mode: "batch", batchId: prepared.batchId, phRequestIds, txHash: submittedTxHash, amount: Number(prepared.totalAmount), requestCount: Number(prepared.phCount) };
      setPendingPhBatchConfirmation(pending);
      setPhVerifyStep(3);
      try { sessionStorage.setItem(PH_BATCH_PENDING_STORAGE_KEY, JSON.stringify(pending)); } catch { /* server-side transaction record remains authoritative */ }
      // Run submit-tx & receipt polling concurrently to cut verification latency.
      const submitPromise = apiRequest("/member/ph-requests/batch/submit-tx", {
        method: "POST",
        body: JSON.stringify({ batchId: prepared.batchId, phRequestIds, txHash: submittedTxHash })
      }).then(() => ({ ok: true })).catch((submitError) => ({ ok: false, error: submitError }));
      const [submitOutcome, receipt] = await Promise.all([
        submitPromise,
        peergoldReadClient.waitForTransactionReceipt({ hash: submittedTxHash, pollingInterval: 1000 })
      ]);
      const batchSubmittedOk = submitOutcome.ok;
      if (!batchSubmittedOk) {
        setPhMessage(`Batch transaction submitted, but the server has not recorded its hash yet: ${submitOutcome.error?.message || "retrying"}. Keep this transaction hash and do not send again.`);
      }
      if (receipt.status !== "success") {
        try { await apiRequest("/member/ph-requests/batch/fail-tx", { method: "POST", body: JSON.stringify({ batchId: prepared.batchId, phRequestIds, txHash: submittedTxHash }) }); } catch (releaseError) {
          setPhMessage(`The batch transaction reverted, but reservation release is still pending: ${releaseError.message}. Retry verification; do not send again yet.`);
          return;
        }
        try { sessionStorage.removeItem(PH_BATCH_PENDING_STORAGE_KEY); } catch { /* ignore */ }
        setPendingPhBatchConfirmation(null);
        setPhVerifyStep(0);
        throw new Error("The PH batch transaction reverted on BNB Smart Chain. No PH payments were completed; you can retry Send All PH.");
      }
      await verifyPendingPhBatchPayment(pending, { skipSubmit: batchSubmittedOk, skipReceiptCheck: true });
    } catch (error) {
      if (!submittedTxHash) setPhVerifyStep(0);
      const message = describeWalletRpcError(error);
      setPhMessage(approvalConfirmed && !submittedTxHash
        ? `${message} (Your confirmed transaction was only the USDT allowance approval; no PH payment was sent.)`
        : message);
    } finally {
      setSmartAccountBusy(false);
    }
  };

  const confirmBlockchainPHSend = async () => {
    if (phSendRequest?.mode === "batch") return confirmBlockchainPHBatchSend();
    if (!phSendRequest?.id) return;
    if (pendingPhConfirmation?.id === phSendRequest.id) return verifyPendingPhPayment(pendingPhConfirmation);
    if (!(await ensureWalletReadyForAction())) return;
    if (chainId !== PEERGOLD_CHAIN_ID) {
      try {
        await switchChainAsync({ chainId: PEERGOLD_CHAIN_ID });
        setPhMessage("Switched to BNB Smart Chain. Click Send 20 USDT again to continue.");
      } catch (error) {
        setPhMessage(error.shortMessage || error.message || "Unable to switch to BNB Smart Chain.");
      }
      return;
    }
    if (!walletClient || !publicClient) {
      setPhMessage("Wallet provider is still loading. Please try again.");
      return;
    }
    setSmartAccountBusy(true);
    setPhVerifyStep(1);
    let activeAccountAddress = smartAccountAddress;
    let submittedSingleTxHash = "";
    try {
      if (!activeAccountAddress) {
        setPhMessage("Checking your individual PEERORBIT account…");
        const onChainAccount = await peergoldReadClient.readContract({
          address: PEERGOLD_FACTORY_ADDRESS,
          abi: FACTORY_ABI,
          functionName: "accountOf",
          args: [connectedWalletAddress]
        });
        if (onChainAccount && onChainAccount !== "0x0000000000000000000000000000000000000000") {
          const synced = await apiRequest("/wallet/contract-account");
          activeAccountAddress = synced.accountAddress || onChainAccount;
        } else {
          setPhMessage("First PH: confirm individual account deployment in MetaMask…");
          const deploymentHash = await walletClient.writeContract({
            account: connectedWalletAddress,
            address: PEERGOLD_FACTORY_ADDRESS,
            abi: FACTORY_ABI,
            functionName: "createAccount"
          });
          const deploymentReceipt = await peergoldReadClient.waitForTransactionReceipt({ hash: deploymentHash });
          if (deploymentReceipt.status !== "success") throw new Error("Individual account deployment reverted. No PH payment was sent.");
          const verifiedAccount = await apiRequest("/wallet/contract-account/confirm", {
            method: "POST",
            body: JSON.stringify({ txHash: deploymentHash })
          });
          activeAccountAddress = verifiedAccount.accountAddress;
        }
        if (!activeAccountAddress) throw new Error("Backend could not verify your individual account. PH payment was not started.");
        setSmartAccountAddress(activeAccountAddress);
      }
      setPhMessage("Preparing your PH transfer authorization…");
      const [balance, allowance] = await Promise.all([
        peergoldReadClient.readContract({
          address: PEERGOLD_TOKEN_ADDRESS,
          abi: TOKEN_ABI,
          functionName: "balanceOf",
          args: [connectedWalletAddress]
        }),
        peergoldReadClient.readContract({
          address: PEERGOLD_TOKEN_ADDRESS,
          abi: TOKEN_ABI,
          functionName: "allowance",
          args: [connectedWalletAddress, activeAccountAddress]
        })
      ]);
      if (balance < PEERGOLD_PH_TOTAL_UNITS) throw new Error("Your wallet needs at least 20 USDT to complete this PH transfer.");
      let singleApprovalConfirmed = false;
      if (allowance < PEERGOLD_PH_TOTAL_UNITS) {
        setPhMessage("Please approve 20 USDT for your PEERORBIT account in your wallet…");
        const approvalHash = await walletClient.writeContract({
          account: connectedWalletAddress,
          address: PEERGOLD_TOKEN_ADDRESS,
          abi: TOKEN_ABI,
          functionName: "approve",
          args: [activeAccountAddress, PEERGOLD_PH_TOTAL_UNITS]
        });
        const approvalReceipt = await peergoldReadClient.waitForTransactionReceipt({ hash: approvalHash });
        if (approvalReceipt.status !== "success") throw new Error(`${PEERGOLD_TOKEN_LABEL} approval transaction reverted.`);
        singleApprovalConfirmed = true;
      }
      const prepared = await apiRequest(`/member/ph-requests/${encodeURIComponent(phSendRequest.id)}/prepare-payment`, {
        method: "POST",
        body: JSON.stringify({})
      });
      if (singleApprovalConfirmed) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
      setPhVerifyStep(2);
      setPhMessage("Confirm the 20 USDT PH transfer in your connected wallet…");
      const singleWriteParams = {
        account: connectedWalletAddress,
        address: activeAccountAddress,
        abi: USER_ACCOUNT_ABI,
        functionName: "executePH",
        args: [prepared.phRequestBytes32, prepared.recipientA, prepared.recipientB, BigInt(prepared.deadline), prepared.signature]
      };
      try {
        const estimatedGas = await peergoldReadClient.estimateContractGas(singleWriteParams);
        singleWriteParams.gas = (estimatedGas * 12n) / 10n;
      } catch {
        // Fallback to wallet estimate.
      }
      let txHash;
      try {
        txHash = await walletClient.writeContract(singleWriteParams);
      } catch (writeErr) {
        if (isExplicitWalletRejection(writeErr) || !/unknown rpc error/i.test(String(writeErr?.shortMessage || writeErr?.message || ""))) {
          throw writeErr;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
        txHash = await walletClient.writeContract(singleWriteParams);
      }
      submittedSingleTxHash = txHash;
      setPendingPhConfirmation({ id: phSendRequest.id, txHash });
      setPhVerifyStep(3);
      // Run submit-tx & receipt polling concurrently to cut verification latency.
      setPhMessage("PH transaction submitted. Verifying on BNB Smart Chain…");
      const singleSubmitPromise = apiRequest(`/member/ph-requests/${encodeURIComponent(phSendRequest.id)}/submit-tx`, {
        method: "POST",
        body: JSON.stringify({ txHash })
      }).then(() => ({ ok: true })).catch((submitError) => ({ ok: false, error: submitError }));
      const [singleSubmitOutcome, phReceipt] = await Promise.all([
        singleSubmitPromise,
        peergoldReadClient.waitForTransactionReceipt({ hash: txHash })
      ]);
      const submittedHashRecorded = singleSubmitOutcome.ok;
      if (!submittedHashRecorded) {
        setPhMessage(`Transaction submitted, but the server has not recorded its hash yet: ${singleSubmitOutcome.error?.message || "retrying"}. Keep this transaction hash and do not send again.`);
      }
      if (phReceipt.status !== "success") {
        await apiRequest(`/member/ph-requests/${encodeURIComponent(phSendRequest.id)}/fail-tx`, {
          method: "POST",
          body: JSON.stringify({ txHash })
        }).catch(() => {});
        setPendingPhConfirmation(null);
        setPhVerifyStep(0);
        throw new Error(`The PH transaction reverted on ${PEERGOLD_NETWORK_LABEL}. No PH payment was recorded.`);
      }
      await verifyPendingPhPayment({ id: phSendRequest.id, txHash }, { skipSubmit: submittedHashRecorded });
    } catch (error) {
      if (!submittedSingleTxHash) setPhVerifyStep(0);
      setPhMessage(describeWalletRpcError(error));
    } finally {
      setSmartAccountBusy(false);
    }
  };

  const lookupPinRecipient = async () => {
    const uid = pinTransferUserId.trim();
    setPinTransferRecipient(null);
    setPinTransferMessage("");
    if (!uid) { setPinTransferMessage("Enter a User ID first."); return; }
    setPinTransferLookupBusy(true);
    try {
      const result = await apiRequest(`/member/pins/recipient/${encodeURIComponent(uid)}`);
      setPinTransferRecipient(result.recipient ? { ...result.recipient, lookupValue: uid } : null);
      if (!result.recipient) setPinTransferMessage("User ID could not be verified.");
      else showToast("Recipient User ID verified!", "indigo");
    } catch (error) {
      setPinTransferMessage(error.message);
    } finally {
      setPinTransferLookupBusy(false);
    }
  };

  const transferPins = async (event) => {
    event.preventDefault();
    setPinTransferMessage("");
    if (pinTransferLock.current) return;
    if (!pinTransferRecipient || pinTransferRecipient.lookupValue.toUpperCase() !== pinTransferUserId.trim().toUpperCase()) {
      setPinTransferMessage("Verify the recipient User ID before transferring PINs.");
      return;
    }
    pinTransferLock.current = true;
    setPinTransferBusy(true);
    try {
      const result = await apiRequest("/member/pins/transfer", {
        method: "POST",
        body: JSON.stringify({
          recipientUserId: pinTransferUserId.trim(),
          quantity: Number(pinTransferQuantity),
          idempotencyKey: pinTransferIdempotencyKey
        })
      });
      setPinTransferMessage("");
      setPinTransferSuccess({
        quantity: Number(result.quantity ?? pinTransferQuantity),
        recipientName: result.recipientName || result.recipient?.fullName || pinTransferRecipient.fullName || "PEERORBIT member",
        recipientUserId: result.recipientUserId || result.recipient?.userId || pinTransferRecipient.userId || pinTransferUserId.trim(),
        transferId: result.transferId || result.transferBatchId || result.transfer?.transferId || ""
      });
      setPinTransferUserId("");
      setPinTransferQuantity(1);
      setPinTransferRecipient(null);
      const nextTransferKey = window.crypto?.randomUUID?.() || `pin-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem("pg-pin-transfer-idempotency-key", nextTransferKey);
      setPinTransferIdempotencyKey(nextTransferKey);
      await loadMemberActivity();
    } catch (error) {
      setPinTransferMessage(error.message);
    } finally {
      pinTransferLock.current = false;
      setPinTransferBusy(false);
    }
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
      await Promise.all([loadMemberActivity(1, false, true), loadTeamOverview(true)]);
      setGhMessage(result.message || "Working Income GH request created.");
      showToast(`Created ${ghQuantity} Working Income GH request(s)`);
      setGhQuantity(1);
    } catch (error) {
      setGhMessage(error.message);
    }
  };

  const getRemainingSeconds = (target) => {
    if (!target) return null;
    const ms = Math.max(0, new Date(target).getTime() - istNow.getTime());
    return Math.floor(ms / 1000);
  };

  const streakCountdown = (target) => {
    const total = getRemainingSeconds(target);
    if (total === null) return "—";
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  };

  const arcDashOffset = (target, cycleSeconds) => {
    const total = getRemainingSeconds(target);
    if (total === null || !cycleSeconds) return ARC_CIRCUMFERENCE;
    const ratio = Math.min(1, Math.max(0, (total % cycleSeconds) / cycleSeconds));
    return Number((ARC_CIRCUMFERENCE * (1 - ratio)).toFixed(1));
  };

  const getIstDateKey = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  };

  const buildStreakCohorts = (groups) => {
    const list = Array.isArray(groups) ? groups : [];
    const cohortMap = new Map();
    for (const group of list) {
      const dateKey = getIstDateKey(group.created_at) || `group-${group.group_number}`;
      const qty = Number(group.ph_quantity || 0);
      const count = Number(group.successful_streak_count || 0);
      const qualified = Boolean(group.qualified_at);
      const existing = cohortMap.get(dateKey);
      if (existing) {
        existing.phQuantity += qty;
        existing.successfulStreakCount = Math.min(existing.successfulStreakCount, count);
        existing.qualified = existing.qualified && qualified;
        existing.groupIds.push(group.id);
      } else {
        cohortMap.set(dateKey, {
          key: dateKey,
          dateKey,
          phQuantity: qty,
          successfulStreakCount: count,
          qualified,
          groupIds: [group.id]
        });
      }
    }
    const cohorts = Array.from(cohortMap.values());
    return { primary: cohorts[0] || null, upgrades: cohorts.slice(1) };
  };

  const streakCohorts = buildStreakCohorts(phStreakData.groups);
  const isRestoreWindowOpen = Boolean(
    phStreakData.cycle?.status === "RESTORATION" &&
    !phStreakData.cycle?.restored_at &&
    phStreakData.restoration?.availableAt &&
    phStreakData.restoration?.expiresAt &&
    istNow.getTime() >= new Date(phStreakData.restoration.availableAt).getTime() &&
    istNow.getTime() < new Date(phStreakData.restoration.expiresAt).getTime()
  );
  const isGraceActive = Boolean(
    phStreakData.timer?.grace_started_at &&
    phStreakData.timer?.grace_deadline_at &&
    istNow.getTime() >= new Date(phStreakData.timer.grace_started_at).getTime() &&
    istNow.getTime() < new Date(phStreakData.timer.grace_deadline_at).getTime()
  );
  const isTodayStreakDone = Boolean(
    (phStreakData.todayCycle?.status === "COMPLETED" || phStreakData.todayStreakCompleted) &&
    !isGraceActive
  );
  const [streakCelebrateOpen, setStreakCelebrateOpen] = useState(false);
  const [streakCelebrateDay, setStreakCelebrateDay] = useState(0);
  const platformStreakCount = Number(phStreakData?.streak?.successful_streak_count || 0);
  const todayStreakCelebrateKey =
    !isGuestPreview && isTodayStreakDone && platformStreakCount >= 1
      ? `pg-streak-celebrate-seen:${user?.userId || user?.id || user?.email || "session"}:${
          phStreakData?.todayCycle?.cycle_date ||
          phStreakData?.todayCycle?.id ||
          new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })
        }:${platformStreakCount}`
      : "";

  const streakPopupEnabled = activePersonalisation?.uiToggles?.streakCelebrationPopup !== false;
  useEffect(() => {
    if (!streakPopupEnabled || !todayStreakCelebrateKey || showStreakRestoreModal) return;
    try {
      if (localStorage.getItem(todayStreakCelebrateKey) === "1") return;
    } catch { /* Storage may be unavailable in private browsing. */ }
    setStreakCelebrateDay(platformStreakCount);
    setStreakCelebrateOpen(true);
  }, [streakPopupEnabled, todayStreakCelebrateKey, platformStreakCount, showStreakRestoreModal]);

  const dismissStreakCelebrate = useCallback(() => {
    setStreakCelebrateOpen(false);
    if (todayStreakCelebrateKey) {
      try { localStorage.setItem(todayStreakCelebrateKey, "1"); } catch { /* Storage may be unavailable. */ }
    }
  }, [todayStreakCelebrateKey]);
  const todayPhAlreadyRequested = Boolean(
    phStreakData.todayPhAlreadyRequested ||
    phStreakData.todayStreakCompleted ||
    Number(phStreakData.todayRequestedCount || 0) > 0 ||
    Number(phStreakData.todayCycle?.requested_count || 0) > 0 ||
    phStreakData.todayCycle?.status === "COMPLETED"
  );
  const hasUpcomingGrace = Boolean(
    phStreakData.timer?.grace_started_at &&
    istNow.getTime() < new Date(phStreakData.timer.grace_started_at).getTime()
  );
  const streakUpgradeNoteText = "Today's PH can be upgraded only before requesting PH. Once requested, upgrade unlocks again at 12:00 AM IST.";

  const copyReferral = async () => {
    const inviteUrl = `${window.location.origin}/?ref=${encodeURIComponent(user?.referralCode || "")}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      showToast("Invite link copied!");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      copyGeneric(inviteUrl, "Invite link copied!");
    }
  };

  /* Royal Neon Stat Card (preserves real props & values; adds sparkline + badge + 3D tilt on gold card) */
  const Stat = ({ label, value, note, icon, badge, badgeClass = "b-ind", stroke = "#725BFF", points = "2,20 28,17 54,12 82,13 112,7 138,3", gold = false }) => (
    <HaloShell
      as="article"
      halo={gold ? "saffron-dominant" : "indigo-saffron"}
      className={gold ? "pg-stat pg-stat-gold" : "pg-stat"}
      innerClassName={`pg-rn-stat-inner ${gold ? "sovereign-fill" : ""}`.trim()}
      tilt={gold}
      sweep={gold}
    >
      <div className="between">
        <span className={gold ? "" : "pg-eyebrow"} style={gold ? { fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.06em", color: "#FFFFFF" } : { margin: 0 }}>
          {label}
        </span>
        {badge ? (
          <span className={`badge ${gold ? "badge-sovereign" : badgeClass}`}>{badge}</span>
        ) : (
          <span className="pg-stat-icon"><Icon name={icon} size={16} /></span>
        )}
      </div>
      <div className="pg-rn-stat-val">{value}</div>
      <small className="pg-rn-stat-note">{note}</small>
    </HaloShell>
  );

  /* Retained unused helper from original Dashboard.jsx for backward compatibility */
  const DetailCard = ({ title, description, value, status }) => (
    <article className="inset-panel between">
      <div><span className="pg-eyebrow">{title}</span><h3>{value}</h3><p className="pg-subheading">{description}</p></div>
      <span className="badge b-ind">{status}</span>
    </article>
  );

  /* Interactive 10-level Yield SVG Chart (uses real teamOverview.team.levels data) */
  const renderTeamYieldChart = () => {
    const levels = Array.isArray(teamOverview.team?.levels) ? teamOverview.team.levels : [];
    if (!levels.length) {
      return (
        <div className="pg-empty-state" style={{ width: "100%", height: "100%", justifyContent: "center" }}>
          <b>No level income analytics yet</b>
          <p>Level-by-level income curve will appear once your 10-level data loads.</p>
        </div>
      );
    }
    const vals = ycMode === "level"
      ? levels.map((l) => Number(l.levelIncome || 0))
      : levels.map((_, i) => levels.slice(0, i + 1).reduce((a, b) => a + Number(b.levelIncome || 0), 0));
    const maxRaw = Math.max(...vals, 0);
    const maxV = maxRaw > 0 ? maxRaw * 1.15 : 10;
    const w = 520;
    const h = 180;
    const pl = 42;
    const pr = 14;
    const pt = 14;
    const pb = 26;
    const denom = Math.max(1, levels.length - 1);
    const pts = levels.map((lvl, i) => ({
      l: `L${lvl.level ?? i + 1}`,
      v: vals[i],
      x: pl + (i / denom) * (w - pl - pr),
      y: h - pb - (vals[i] / maxV) * (h - pt - pb)
    }));
    const lp = pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
    const ap = `${lp} L ${pts[pts.length - 1].x} ${h - pb} L ${pts[0].x} ${h - pb} Z`;

    return (
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", height: "100%", overflow: "visible" }} role="img" aria-label={ycMode === "level" ? "Level Income chart across levels" : "Cumulative Pool chart across levels"}>
        <defs>
          <linearGradient id="pg-rn-ty-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#725BFF" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#FFBA2B" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="pg-rn-ty-line" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#725BFF" />
            <stop offset="100%" stopColor="#FFBA2B" />
          </linearGradient>
        </defs>
        <path d={ap} fill="url(#pg-rn-ty-fill)" />
        <path d={lp} fill="none" stroke="url(#pg-rn-ty-line)" strokeWidth="3" strokeLinecap="round" />
        {pts.map((p) => (
          <g
            key={p.l}
            style={{ cursor: "pointer" }}
            onMouseMove={(e) => setChartTip({ text: `${p.l}: ${p.v.toFixed(2)} USDT`, x: e.clientX + 12, y: e.clientY - 32 })}
            onMouseLeave={() => setChartTip(null)}
          >
            <circle cx={p.x} cy={p.y} r="10" fill="transparent" />
            <circle cx={p.x} cy={p.y} r="4.5" fill="#09061A" stroke="#FFBA2B" strokeWidth="2.2" />
            <text x={p.x} y={h - 6} textAnchor="middle" fill="#8E84C2" fontSize="10" fontWeight="700">{p.l}</text>
          </g>
        ))}
      </svg>
    );
  };

  const displayWallet = walletAddress || user?.walletAddress || user?.wallet_address || "";
  const inviteUrl = `${window.location.origin}/?ref=${user?.referralCode || ""}`;
  const memberInitial = (user?.fullName || user?.name || "M").trim().slice(0, 1).toUpperCase();

  return (
    <div
      className="pg-shell"
      data-stage="dark"
      data-theme="midnight-indigo"
      data-border="antique-bronze"
      data-power="crisp"
      data-focus="all"
      data-rim="off"
      data-sweep="off"
      data-aura="on"
      data-halo="on"
      data-bevel="on"
    >
      {/* APPROVED WALLET REPLACEMENT — DASHBOARD VERIFICATION */}
      {(walletChangeTicket || walletChangeSuccess) && (
        <div className="pg-wallet-change-backdrop" role="presentation">
          <section className="pg-wallet-change-dialog" role="dialog" aria-modal="true" aria-labelledby="pg-wallet-change-title">
            {walletChangeSuccess ? (
              <>
                <div className="pg-wallet-change-success-icon"><Icon name="check" size={30} /></div>
                <p className="pg-eyebrow">WALLET SECURITY COMPLETE</p>
                <h2 id="pg-wallet-change-title">Wallet Successfully Changed!</h2>
                <p className="pg-wallet-change-copy">Your new wallet has been connected and its ownership verified successfully.</p>
                <div className="pg-wallet-change-address">
                  <span>ACTIVE WALLET</span>
                  <strong>{walletChangeTicket?.proposedWallet || connectedWalletAddress || walletAddress}</strong>
                  <em>Connected &amp; Verified</em>
                </div>
                <button type="button" className="pg-gold-button pg-wallet-change-primary" onClick={() => setWalletChangeSuccess(false)}>Done</button>
              </>
            ) : (
              <>
                <div className="pg-wallet-change-heading">
                  <span className="pg-wallet-change-shield"><Icon name="shield" size={22} /></span>
                  <span className="pg-wallet-change-approved">REQUEST APPROVED</span>
                </div>
                <h2 id="pg-wallet-change-title">Wallet Change Approved</h2>
                <p className="pg-wallet-change-copy">Connect your approved new wallet and verify ownership to complete the change.</p>
                <div className="pg-wallet-change-address">
                  <span>APPROVED NEW WALLET ADDRESS</span>
                  <strong>{walletChangeTicket.proposedWallet}</strong>
                  <button type="button" className="pg-wallet-change-copy-button" onClick={() => copyGeneric(walletChangeTicket.proposedWallet, "Approved wallet address copied!")}>Copy address</button>
                </div>
                <div className="pg-wallet-change-status">
                  <div className="is-complete"><Icon name="check" size={16} /><span>Admin approval completed</span></div>
                  <div className={isWalletConnected && String(connectedWalletAddress || "").toLowerCase() === String(walletChangeTicket.proposedWallet).toLowerCase() ? "is-complete" : ""}>
                    <Icon name="wallet" size={16} /><span>Connect approved replacement wallet</span>
                  </div>
                  <div><Icon name="shield" size={16} /><span>Verify wallet ownership</span></div>
                  <div><Icon name="check" size={16} /><span>Complete system verification</span></div>
                </div>
                {isWalletConnected && String(connectedWalletAddress || "").toLowerCase() !== String(walletChangeTicket.proposedWallet).toLowerCase() && (
                  <p className="pg-wallet-change-warning" role="alert">A different wallet is connected. Switch to the approved address shown above.</p>
                )}
                {walletChangeMessage && <p className="pg-wallet-change-message" role="alert">{walletChangeMessage}</p>}
                <div className="pg-wallet-change-actions">
                  <button type="button" className="btn-indigo pg-wallet-change-connect-btn" onClick={connectApprovedReplacementWallet} disabled={walletChangeBusy}>
                    <Icon name="wallet" size={16} />
                    <span>{isWalletConnected ? "Switch Wallet" : "Connect New Wallet"}</span>
                  </button>
                  <button
                    type="button"
                    className="pg-gold-button pg-wallet-change-verify-btn"
                    onClick={verifyApprovedReplacementWallet}
                    disabled={walletChangeBusy || !isWalletConnected || String(connectedWalletAddress || "").toLowerCase() !== String(walletChangeTicket.proposedWallet).toLowerCase()}
                  >
                    <Icon name="shield" size={16} />
                    <span>{walletChangeBusy ? "Verifying..." : "Verify & Complete"}</span>
                  </button>
                </div>
                <p className="pg-wallet-change-footnote">Only the exact approved wallet can complete this request. No funds are transferred by signing.</p>
              </>
            )}
          </section>
        </div>
      )}

      {/* PIN TRANSFER SUCCESS MODAL */}
      {pinTransferSuccess && (
        <div
          className="pg-transfer-success-backdrop"
          role="presentation"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setPinTransferSuccess(null); }}
        >
          <HaloShell
            halo="imperial-dual"
            className="pg-transfer-success-modal pg-rn-modal-host"
            innerClassName="pg-rn-modal-inner pg-rn-modal-center"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pg-transfer-success-title"
          >
            <button
              type="button"
              className="btn-outline btn-sm pg-rn-modal-close"
              aria-label="Close success message"
              onClick={() => setPinTransferSuccess(null)}
            >
              ×
            </button>
            <div className="pg-transfer-success-icon"><Icon name="check" size={30} /></div>
            <p className="pg-eyebrow" style={{ margin: 0 }}>PIN OWNERSHIP UPDATED</p>
            <h2 id="pg-transfer-success-title" className="pg-rn-h2">PIN Transfer Successful</h2>
            <p className="pg-subheading">Your PINs have been transferred successfully.</p>
            <div className="pg-transfer-success-details">
              <div><span>PINs transferred</span><strong>{pinTransferSuccess.quantity}</strong></div>
              <div><span>Recipient</span><strong>{pinTransferSuccess.recipientName}</strong></div>
              <div><span>Recipient User ID</span><strong>{pinTransferSuccess.recipientUserId}</strong></div>
              {pinTransferSuccess.transferId && (
                <div><span>Transfer ID</span><strong>{pinTransferSuccess.transferId}</strong></div>
              )}
            </div>
            <button type="button" className="pg-transfer-success-button" onClick={() => setPinTransferSuccess(null)}>Done</button>
          </HaloShell>
        </div>
      )}

      {/* STICKY TOPBAR */}
      <header className="pg-topbar">
        <div className="pg-brand" onClick={() => changePage("Home")} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") changePage("Home"); }}>
          <PeerOrbitIcon size={38} />
          <span className="pg-brand-text">
            <PeerOrbitWordmark height={24} />
          </span>
        </div>
        <div className="pg-top-actions">
          {isGuestPreview ? (
            <div className="pg-guest-header-btns">
              <button
                type="button"
                className="pg-guest-auth-pill is-signin"
                onClick={() => onOpenAuth?.("signin")}
              >
                Sign In
              </button>
              <button
                type="button"
                className="pg-guest-auth-pill is-signup"
                onClick={() => onOpenAuth?.("signup")}
              >
                Sign Up
              </button>
            </div>
          ) : (
            <WalletConnectControl onLinked={handleWalletLinked} />
          )}
          <button className="pg-icon-button" aria-label="Open menu" onClick={() => setDrawerOpen(true)}>
            <Icon name="menu" size={21} />
          </button>
        </div>
      </header>

      {walletMessage && <div className="pg-wallet-message" role="status" style={{ maxWidth: 1200, margin: "14px auto 0" }}>{walletMessage}</div>}
      {walletGuardMessage && (
        <div className="pg-wallet-action-alert" role="alert" aria-live="polite">
          <button
            type="button"
            className="pg-wallet-action-alert-close"
            aria-label="Dismiss wallet message"
            onClick={() => setWalletGuardMessage("")}
          >
            ×
          </button>
          <div className="pg-wallet-action-alert-copy">
            <strong>{walletGuardMessage}</strong>
          </div>
          <button type="button" onClick={handleWalletGuardAction}>{walletGuardActionLabel}</button>
        </div>
      )}

      {/* MAIN WORKSPACE */}
      <main className="pg-main">
        {activePersonalisation?.announcement?.enabled && activePersonalisation.announcement.text && (() => {
          const ann = activePersonalisation.announcement;
          const themeMap = {
            gold: { bg: "linear-gradient(90deg, rgba(161, 98, 7, 0.45), rgba(88, 28, 135, 0.45))", border: "rgba(250, 204, 21, 0.5)", color: "#fef3c7" },
            cyan: { bg: "linear-gradient(90deg, rgba(12, 74, 110, 0.55), rgba(30, 27, 75, 0.55))", border: "rgba(56, 189, 248, 0.5)", color: "#e0f2fe" },
            amber: { bg: "linear-gradient(90deg, rgba(146, 64, 14, 0.55), rgba(69, 26, 3, 0.55))", border: "rgba(251, 191, 36, 0.55)", color: "#ffedd5" },
            red: { bg: "linear-gradient(90deg, rgba(127, 29, 29, 0.62), rgba(76, 5, 25, 0.55))", border: "rgba(248, 113, 113, 0.58)", color: "#fee2e2" }
          };
          const st = themeMap[ann.theme] || themeMap.gold;
          return (
            <div
              role="status"
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "10px",
                padding: "11px 16px",
                borderRadius: "14px",
                marginBottom: "14px",
                background: st.bg,
                border: `1px solid ${st.border}`,
                color: st.color,
                fontSize: "0.84rem",
                fontWeight: 600,
                lineHeight: 1.4
              }}
            >
              <span>{ann.text}</span>
              {ann.linkLabel && ann.linkUrl && (
                <a
                  href={ann.linkUrl}
                  target={ann.linkUrl.startsWith("https://") ? "_blank" : undefined}
                  rel={ann.linkUrl.startsWith("https://") ? "noopener noreferrer" : undefined}
                  style={{ color: "#ffffff", fontWeight: 800, textDecoration: "underline", whiteSpace: "nowrap" }}
                >
                  {ann.linkLabel} &rarr;
                </a>
              )}
            </div>
          );
        })()}

        {page !== "Home" && (
          <div className="pg-welcome-row">
            <div>
              <p className="pg-eyebrow">MEMBER AREA</p>
              <h1>{page}</h1>
              {page !== "Profile" && <p className="pg-subheading">Manage your PEERORBIT account.</p>}
            </div>
          </div>
        )}

        {Boolean(tabMaintMap[page] && activePersonalisation?.pages?.[tabMaintMap[page].key]?.enabled) && (
          <MaintenanceTabCard
            pageLabel={tabMaintMap[page].label}
            title={activePersonalisation.pages[tabMaintMap[page].key].title}
            message={activePersonalisation.pages[tabMaintMap[page].key].message}
            eta={activePersonalisation.pages[tabMaintMap[page].key].eta}
            onBackHome={() => changePage("Home")}
          />
        )}

        {/* HOME PAGE */}
        {page === "Home" && (
          <>
            <HaloShell halo="indigo-saffron" className="pg-member-identity" innerClassName="between" tilt sweep>
              <div className="row" style={{ gap: 14, position: "relative", zIndex: 4 }}>
                <CrownBadge sizeClass="crown-badge-lg">
                  <span className="font-display" style={{ fontSize: "1.65rem", fontWeight: 800 }}>{memberInitial}</span>
                </CrownBadge>
                <div>
                  <p className="pg-eyebrow">MEMBER DASHBOARD</p>
                  <h1 className="pg-rn-h1">{user?.fullName || user?.name || "Member"}</h1>
                  <div className="row" style={{ marginTop: 6 }}>
                    <span className="badge b-ind mono pg-uid-badge">
                      <span>USER ID: {user?.publicId || user?.userId || user?.id || "—"}</span>
                      {(user?.publicId || user?.userId || user?.id) && (
                        <button
                          type="button"
                          className="pg-uid-copy-btn"
                          title="Copy User ID"
                          aria-label="Copy User ID"
                          onClick={() => copyGeneric(String(user?.publicId || user?.userId || user?.id || ""), "User ID copied!")}
                        >
                          <Icon name="copy" size={12} />
                        </button>
                      )}
                    </span>
                    <span className={`badge ${walletConnected ? "b-ok" : "b-warn"}`}>
                      <span className="vip-dot" />
                      {walletConnected ? "WALLET VERIFIED" : "WALLET PENDING"}
                    </span>
                  </div>
                </div>
              </div>
              <div className="inset-panel" style={{ position: "relative", zIndex: 4, minWidth: 210, textAlign: "right" }}>
                <p className="pg-eyebrow">WHITELISTED WALLET</p>
                <button
                  type="button"
                  className="pg-rn-wallet-copy"
                  title={displayWallet || "Not connected"}
                  onClick={() => copyGeneric(displayWallet, "Whitelisted wallet copied!")}
                >
                  {shortAddress(displayWallet)} {displayWallet && <Icon name="copy" size={14} />}
                </button>
              </div>
            </HaloShell>

            <HaloShell halo="saffron-indigo" className="pg-referral-card pg-home-invite-card" innerClassName="between" sweep sweepDelay="sweep-d1">
              <div style={{ position: "relative", zIndex: 4 }}>
                <p className="pg-eyebrow">GROW YOUR NETWORK</p>
                <h2 className="pg-rn-h2">Your invite link</h2>
                <p className="pg-subheading">Share your referral link to invite new members to PEERORBIT.</p>
              </div>
              <div className="inset-panel pg-rn-invite-box" style={{ position: "relative", zIndex: 4 }}>
                <span className="pg-rn-invite-url">{inviteUrl}</span>
                <button type="button" className="btn-saffron btn-sm" onClick={copyReferral}>
                  <Icon name="copy" size={14} /> {copied ? "Copied" : "Copy link"}
                </button>
              </div>
            </HaloShell>

            <section className="pg-stats-grid pg-rn-grid-4">
              <Stat
                label="TOTAL PROFIT"
                value={<span className="font-display">{money(totalProfitUsdt)}</span>}
                note="Total successfully received PH Streak GH"
                icon="chart"
                badge="Received"
                points="2,22 28,16 54,18 82,9 112,6 138,2"
                gold
              />
              <Stat
                label="TOTAL LEVEL INCOME"
                value={money(Number(teamOverview.income?.total_income ?? Number(incomeSummary.LEVEL_INCOME || 0)))}
                note="Level Income ledger total"
                icon="wallet"
                badge="Ledger"
                badgeClass="b-ind"
                stroke="#725BFF"
                points="2,20 28,17 54,12 82,13 112,7 138,3"
              />
              <Stat
                label="ACTIVE MEMBERS"
                value={String(Number(teamOverview.team?.activeMembers || 0))}
                note="Live active downline count"
                icon="users"
                badge="Live"
                badgeClass="b-ok"
                stroke="#FFBA2B"
                points="2,21 28,18 54,14 82,10 112,5 138,2"
              />
              <Stat
                label="PIN BALANCE"
                value={String(Number(availablePinCount || 0))}
                note="Live available PIN inventory"
                icon="shield"
                badge="Inventory"
                badgeClass="b-warn"
                stroke="#725BFF"
                points="2,18 28,14 54,16 82,11 112,8 138,4"
              />
            </section>

            <HaloShell halo="imperial-dual" className="pg-ph-streak-card" innerClassName="pg-rn-stack pg-rn-stack-lg" sweep sweepDelay="sweep-d2" aria-labelledby="pg-ph-streak-title">
              <div className="pg-ph-streak-header">
                <div className="pg-ph-streak-header-main">
                  <CrownBadge sizeClass="crown-badge-flame">
                    <FlameIcon size={26} />
                  </CrownBadge>
                  <div className="pg-ph-streak-header-copy">
                    <p className="pg-eyebrow">My Streak</p>
                    <h2 id="pg-ph-streak-title" className="pg-rn-h2">PH Streak</h2>
                    <p className="pg-subheading">Build your streak through successful completion of your committed PH count.</p>
                  </div>
                </div>
                <span className="badge b-warn pg-ph-streak-header-badge">
                  {Number(phStreakData.streak?.successful_streak_count || 0)} STREAKS
                </span>
              </div>

              <div className="pg-ph-tabs seg" role="tablist" aria-label="PH Streak views">
                <button
                  type="button"
                  role="tab"
                  aria-selected={phStreakTab === "Activity"}
                  className={phStreakTab === "Activity" ? "is-active" : ""}
                  onClick={() => setPhStreakTab("Activity")}
                >
                  Streak Activity
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={phStreakTab === "History"}
                  className={phStreakTab === "History" ? "is-active" : ""}
                  onClick={() => setPhStreakTab("History")}
                >
                  Streak History
                </button>
              </div>

              {phStreakTab === "Activity" && (
              <>
              {isRestoreWindowOpen ? (() => {
                const rFee = Number(phStreakData.restoration?.fee || 5);
                const rTotalStreak = Number(phStreakData.restoration?.totalStreak || phStreakData.restoration?.breakStage || phStreakData.streak?.successful_streak_count || 0);
                const rTotalPh = Number(phStreakData.streak?.total_ph_count ?? phStreakData.restoration?.totalPH ?? 0);
                const istHourNow = new Date(istNow.getTime() + 330 * 60 * 1000).getUTCHours();
                const isRestoreFreezeNow = istHourNow === 23;
                const rCutoffIso = phStreakData.restoration?.expiresAt
                  ? new Date(new Date(phStreakData.restoration.expiresAt).getTime() - 3600 * 1000).toISOString()
                  : null;
                const rRemainingSec = isRestoreFreezeNow ? 0 : getRemainingSeconds(rCutoffIso);
                const rCappedDisplay = isRestoreFreezeNow
                  ? "Frozen"
                  : rRemainingSec === null
                    ? "—"
                    : streakCountdown(new Date(istNow.getTime() + Math.min(rRemainingSec, 82800) * 1000).toISOString());
                return (
                  <div className="inset-panel pg-rn-stack" style={{ gap: 12 }} aria-label="Latest seven streak events">
                    <div className="between">
                      <div>
                        <strong>Streak paused</strong>{" "}
                        <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                          · Restore your streak to resume timers
                        </span>
                      </div>
                      <button type="button" className="btn-outline btn-sm" onClick={() => setPhStreakTab("History")}>
                        View history <Icon name="arrow-up-right" size={14} />
                      </button>
                    </div>
                    {isRestoreFreezeNow ? (
                      <div
                        className="pg-sr-box"
                        style={{
                          textAlign: "center",
                          gap: 10,
                          padding: "18px 14px",
                          borderColor: "rgba(255, 107, 122, 0.48)",
                          background:
                            "radial-gradient(90% 80% at 50% 0%, rgba(255, 107, 122, 0.14), transparent 70%), rgba(13, 18, 43, 0.85)"
                        }}
                      >
                        <div className="pg-sr-head" style={{ justifyContent: "center" }}>
                          <span
                            className="pg-sr-badge"
                            style={{
                              color: "#FFB3BA",
                              background: "rgba(255, 107, 122, 0.16)",
                              borderColor: "rgba(255, 107, 122, 0.45)"
                            }}
                          >
                            <FlameIcon size={15} />
                            <span>Your Streak Journey Ended</span>
                          </span>
                        </div>
                        <p
                          style={{
                            margin: 0,
                            fontSize: "0.84rem",
                            lineHeight: 1.45,
                            color: "#F8FAFF",
                            fontWeight: 600
                          }}
                        >
                          You lost <strong style={{ color: "#FFBA2B" }}>{rTotalStreak} {rTotalStreak === 1 ? "streak" : "streaks"}</strong>. Come tomorrow &amp; start New Streak Journey with PeerOrbit.
                        </p>
                        <div
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 6,
                            margin: "2px auto 0",
                            padding: "6px 12px",
                            borderRadius: 999,
                            background: "rgba(124, 138, 255, 0.14)",
                            border: "1px solid rgba(124, 138, 255, 0.35)",
                            color: "#C7D2FE",
                            fontSize: "0.72rem",
                            fontWeight: 700
                          }}
                        >
                          New cycle opens at 12:00 AM IST
                        </div>
                      </div>
                    ) : (
                      <div className="pg-sr-box">
                        <div className="pg-sr-head">
                          <span className="pg-sr-badge">
                            <FlameIcon size={15} />
                            <span>Restore Your Streak</span>
                          </span>
                          <small>Timers are paused until your streak is restored.</small>
                        </div>
                        <p className="pg-subheading" style={{ margin: 0, padding: "7px 10px", borderRadius: 8, background: "rgba(250, 204, 21, 0.12)", border: "1px solid rgba(250, 204, 21, 0.42)", color: "#FDE68A", fontSize: "0.71rem", fontWeight: 600 }}>
                          Restoration closes at 11:00 PM IST (frozen 11:00 PM – 12:00 AM IST). Restore before 11:00 PM IST to save your streak.
                        </p>
                        <div className="pg-sr-stats">
                          <div className="pg-sr-stat">
                            <small>Total Streak</small>
                            <strong className="mono">{rTotalStreak}</strong>
                          </div>
                          <div className="pg-sr-stat">
                            <small>Total PH Done</small>
                            <strong className="mono">{rTotalPh}</strong>
                          </div>
                          <div className="pg-sr-stat is-timer">
                            <small>Time Remaining (23h)</small>
                            <strong className="mono">{rCappedDisplay}</strong>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="pg-gold-button pg-sr-cta"
                          onClick={() => {
                            setStreakRestoreSuccess(false);
                            setStreakRestorePaidFee(null);
                            setStreakRestoreVerifyStep(0);
                            setStreakRestoreReceiptTx("");
                            setStreakRestoreMessage("");
                            setShowStreakRestoreModal(true);
                          }}
                        >
                          Restore Streak · {rFee.toFixed(2)} USDT
                        </button>
                      </div>
                    )}
                  </div>
                );
              })() : (
                <div className="pg-streak-split-row" aria-label="Latest seven streak events and streak arc">
                  <div className="inset-panel pg-streak-compact-panel">
                    <div className="pg-streak-compact-head">
                      <div>
                        <strong>Recent streak progress</strong>
                        <small>Latest 7 cycles</small>
                      </div>
                      <button type="button" className="btn-outline btn-sm pg-streak-view-btn" onClick={() => setPhStreakTab("History")}>
                        View all <Icon name="arrow-up-right" size={12} />
                      </button>
                    </div>
                    <div className="pg-streak-seven-track is-compact">
                      {Array.from({ length: 7 }, (_, i) => {
                        const event = phStreakData.cycleHistory[phStreakData.cycleHistory.length - 1 - i];
                        const eventDateSource = event?.completed_at || (event?.cycle_date ? `${String(event.cycle_date).slice(0, 10)}T00:00:00+05:30` : null);
                        const eventDateObj = eventDateSource ? new Date(eventDateSource) : null;
                        const eventDateValid = Boolean(eventDateObj && !Number.isNaN(eventDateObj.getTime()));
                        const shortEventDate = eventDateValid
                          ? eventDateObj.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" })
                          : "—";
                        const fullEventDate = eventDateValid
                          ? eventDateObj.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })
                          : "";
                        return (
                          <div
                            className={`pg-streak-day ${event ? "is-recorded" : ""}`}
                            key={event?.id || `streak-empty-${i}`}
                            title={event ? `${fullEventDate ? `${fullEventDate} · ` : ""}${event.status}` : "No recorded event"}
                          >
                            <span className="pg-streak-day-icon"><Icon name={event ? "check" : "minus"} size={11} /></span>
                            <b>{event ? `#${Number(event.successful_cycle_number || 0)}` : "—"}</b>
                            <small>{event ? shortEventDate : "Pending"}</small>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div className="pg-streak-arc-panel">
                    <StreakArcBadge
                      count={Number(phStreakData.streak?.successful_streak_count || 0)}
                      variant="gold"
                      onClick={() => setPhStreakTab("History")}
                    />
                  </div>
                </div>
              )}

              {!isRestoreWindowOpen && (
              <div className="pg-ph-timer-commit-grid">
                <div className={`inset-panel pg-rn-timer-card ${isGraceActive ? "pg-rn-timer-card-grace is-grace-active" : isTodayStreakDone ? "pg-rn-timer-card-done is-streak-done" : "pg-rn-timer-card-daily"}`}>
                  {isTodayStreakDone && (
                    <div className="pg-rn-comet-layer" aria-hidden="true">
                      <span className="pg-rn-comet-star" style={{ top: "20%", left: "16%", width: "2.5px", height: "2.5px", background: "#fcd34d" }} />
                      <span className="pg-rn-comet-star" style={{ top: "28%", right: "16%", width: "2px", height: "2px", background: "#fff1f2", animationDelay: "0.7s" }} />
                      <span className="pg-rn-comet-star" style={{ bottom: "18%", left: "14%", width: "2px", height: "2px", background: "#fda4af", animationDelay: "1.3s" }} />
                      <span className="pg-rn-comet-star" style={{ bottom: "22%", right: "14%", width: "2.5px", height: "2.5px", background: "#c084fc", animationDelay: "1.9s" }} />
                      <span className="pg-rn-comet-a" />
                      <span className="pg-rn-comet-b" />
                    </div>
                  )}
                  <div className="pg-rn-timer-copy">
                    {!isTodayStreakDone && (
                      <p className="pg-eyebrow">
                        {isGraceActive ? "PH GRACE PERIOD" : "DAILY PH CYCLE"}
                      </p>
                    )}
                    {isTodayStreakDone ? (
                      <div className="pg-rn-timer-clock pg-rn-streak-done-text">
                        Today&apos;s Streak Done
                      </div>
                    ) : (
                      <>
                        <div className="pg-rn-timer-clock" style={{ color: isGraceActive ? "#FF4D5E" : "#FFBA2B" }}>
                          {isGraceActive
                            ? streakCountdown(phStreakData.timer.grace_deadline_at)
                            : streakCountdown(phStreakData.timer?.regular_deadline_at)}
                        </div>
                        <small className={`pg-rn-timer-notice ${isGraceActive ? "is-grace" : ""}`}>
                          {isGraceActive
                            ? "Complete PH now to protect your streak"
                            : (hasUpcomingGrace ? "Resets 12:00 AM · Grace follows if missed" : "Resets daily at 12:00 AM IST")}
                        </small>
                      </>
                    )}
                  </div>
                  {isTodayStreakDone ? (
                    <div className="pg-rn-done-badge pg-rn-orbit-badge" aria-label="Today's streak completed">
                      <svg className="pg-rn-orbit-svg" viewBox="0 0 100 84" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                        <defs>
                          <radialGradient id="pg-orbit-planet-violet" cx="34%" cy="28%" r="72%">
                            <stop offset="0%" stopColor="#fff1f2" stopOpacity="0.92" />
                            <stop offset="22%" stopColor="#c084fc" stopOpacity="0.72" />
                            <stop offset="56%" stopColor="#33144f" />
                            <stop offset="100%" stopColor="#12061e" />
                          </radialGradient>
                          <linearGradient id="pg-orbit-ring-a" x1="10" y1="62" x2="90" y2="22" gradientUnits="userSpaceOnUse">
                            <stop offset="0%" stopColor="#c084fc" />
                            <stop offset="50%" stopColor="#fff1f2" />
                            <stop offset="100%" stopColor="#fda4af" />
                          </linearGradient>
                          <linearGradient id="pg-orbit-ring-b" x1="12" y1="58" x2="88" y2="26" gradientUnits="userSpaceOnUse">
                            <stop offset="0%" stopColor="#fda4af" stopOpacity="0.95" />
                            <stop offset="55%" stopColor="#fff1f2" stopOpacity="1" />
                            <stop offset="100%" stopColor="#c084fc" stopOpacity="0.9" />
                          </linearGradient>
                          <clipPath id="pg-orbit-front-clip">
                            <rect x="0" y="38" width="100" height="46" />
                          </clipPath>
                        </defs>
                        <circle className="pg-rn-orbit-star" cx="16" cy="20" r="1.2" fill="#fff1f2" />
                        <circle className="pg-rn-orbit-star" cx="85" cy="18" r="1.4" fill="#fda4af" style={{ animationDelay: "0.8s" }} />
                        <circle className="pg-rn-orbit-star" cx="88" cy="64" r="1.1" fill="#c084fc" style={{ animationDelay: "1.4s" }} />
                        <circle className="pg-rn-orbit-star" cx="20" cy="68" r="1" fill="#fff1f2" style={{ animationDelay: "0.4s" }} />
                        <g transform="rotate(-24 50 42)" className="pg-rn-orbit-ring-glow">
                          <ellipse cx="50" cy="42" rx="41" ry="13.5" stroke="url(#pg-orbit-ring-a)" strokeWidth="1.6" opacity="0.65" />
                          <ellipse cx="50" cy="42" rx="34.5" ry="10.5" stroke="url(#pg-orbit-ring-b)" strokeWidth="2.6" opacity="0.88" />
                        </g>
                        <circle cx="50" cy="42" r="20.5" fill="url(#pg-orbit-planet-violet)" stroke="#fda4af" strokeOpacity="0.48" strokeWidth="1" />
                        <path d="M34 32 A19 19 0 0 1 62 27" stroke="#fff1f2" strokeWidth="1.4" strokeLinecap="round" opacity="0.72" />
                        <g transform="rotate(-24 50 42)" clipPath="url(#pg-orbit-front-clip)" className="pg-rn-orbit-ring-glow">
                          <ellipse cx="50" cy="42" rx="41" ry="13.5" stroke="url(#pg-orbit-ring-a)" strokeWidth="1.8" opacity="0.9" />
                          <ellipse cx="50" cy="42" rx="34.5" ry="10.5" stroke="url(#pg-orbit-ring-b)" strokeWidth="3.1" />
                        </g>
                      </svg>
                    </div>
                  ) : (
                    <svg className={`pg-rn-timer-svg ${isGraceActive ? "is-grace-red" : "is-saffron"}`} width="62" height="62" viewBox="0 0 120 120" aria-hidden="true">
                      <circle cx="60" cy="60" r="46" fill="none" stroke="var(--track-bg)" strokeWidth="10" />
                      <circle
                        cx="60"
                        cy="60"
                        r="46"
                        fill="none"
                        stroke={isGraceActive ? "#FF4D5E" : "#FFBA2B"}
                        strokeWidth="10"
                        strokeLinecap="round"
                        strokeDasharray={ARC_CIRCUMFERENCE}
                        strokeDashoffset={isGraceActive
                          ? arcDashOffset(phStreakData.timer?.grace_deadline_at, 86400)
                          : arcDashOffset(phStreakData.timer?.regular_deadline_at, 86400)}
                      />
                    </svg>
                  )}
                </div>

                {!phStreakData.streakStarted ? (
                  <div className="inset-panel pg-ph-streak-commit-rn pg-ph-streak-upgrade pg-ph-streak-compact-commit pg-ph-streak-action-card">
                    <div className="pg-ph-streak-upgrade-heading">
                      <strong>{phStreakData.streak?.streak_active === false ? "Start a New PH Streak" : "Commit Your Daily PH Streak"}</strong>
                      <button
                        ref={streakInfoBtnRef}
                        type="button"
                        className={`pg-streak-info-btn ${streakInfoOpen ? "is-open" : ""}`}
                        aria-label="PH streak commitment information"
                        aria-expanded={streakInfoOpen}
                        title="More information"
                        onClick={() => setStreakInfoOpen((open) => !open)}
                      >
                        i
                      </button>
                    </div>
                    <div className="pg-ph-streak-commit-controls">
                      <PhCommitmentPicker
                        id="pg-ph-streak-count"
                        ariaLabel="PH per day"
                        value={phStreakCommitment}
                        min={1}
                        max={10}
                        disabled={phStreakBusy}
                        onChange={(val) => setPhStreakCommitment(val)}
                      />
                      <button type="button" className="pg-gold-button" onClick={() => setShowInitialCommitConfirm(true)} disabled={phStreakBusy || !Number.isInteger(Number(phStreakCommitment)) || Number(phStreakCommitment) < 1 || Number(phStreakCommitment) > 10}>
                        Commit PH Streak
                      </button>
                    </div>
                  </div>
                ) : Number(phStreakData.streak?.daily_ph_commitment || 0) >= 10 && !(Boolean(phStreakData.zeroStreakNoGrace) && !Boolean(phStreakData.hasSubmittedFirstPh) && !todayPhAlreadyRequested) ? (
                  <div className="inset-panel pg-ph-streak-commit-rn pg-ph-streak-upgrade pg-ph-streak-compact-commit pg-ph-streak-action-card pg-ph-streak-upgrade-card pg-ph-streak-max-card">
                    <div className="pg-ph-streak-upgrade-heading">
                      <strong>Max PH Limit</strong>
                      <button
                        ref={streakInfoBtnRef}
                        type="button"
                        className={`pg-streak-info-btn ${streakInfoOpen ? "is-open" : ""}`}
                        aria-label="PH streak commitment information"
                        aria-expanded={streakInfoOpen}
                        title="More information"
                        onClick={() => setStreakInfoOpen((open) => !open)}
                      >
                        i
                      </button>
                    </div>
                    <div className="pg-ph-streak-max-body">
                      <span className="pg-ph-streak-max-pill">10 / 10 PH DAILY · MAX</span>
                      <p className="pg-ph-streak-max-text">You have reached the maximum PH commitment limit.</p>
                    </div>
                  </div>
                ) : (() => {
                  const canAdjustFreely = Boolean(phStreakData.zeroStreakNoGrace) && !Boolean(phStreakData.hasSubmittedFirstPh) && !todayPhAlreadyRequested;
                  const currentCommit = Number(phStreakData.streak.daily_ph_commitment || 1);
                  const chosenCommit = Number(phStreakCommitment || currentCommit);
                  const isDowngrade = canAdjustFreely && chosenCommit < currentCommit;
                  const canSubmitChange = !todayPhAlreadyRequested && (canAdjustFreely ? chosenCommit !== currentCommit : chosenCommit > currentCommit);
                  return (
                  <div className="inset-panel pg-ph-streak-commit-rn pg-ph-streak-upgrade pg-ph-streak-compact-commit pg-ph-streak-action-card pg-ph-streak-upgrade-card">
                    <div className="pg-ph-streak-upgrade-heading">
                      <strong>{canAdjustFreely ? "Adjust Your PH Streak" : "Upgrade Your PH Streak"}</strong>
                      <button
                        ref={streakInfoBtnRef}
                        type="button"
                        className={`pg-streak-info-btn ${streakInfoOpen ? "is-open" : ""}`}
                        aria-label="PH streak upgrade information"
                        aria-expanded={streakInfoOpen}
                        title="More information"
                        onClick={() => setStreakInfoOpen((open) => !open)}
                      >
                        i
                      </button>
                    </div>
                    <div className="pg-ph-streak-commit-controls">
                      <PhCommitmentPicker
                        id="pg-ph-streak-count"
                        ariaLabel="New daily total"
                        value={phStreakCommitment}
                        min={canAdjustFreely ? 1 : currentCommit}
                        max={10}
                        disabled={todayPhAlreadyRequested}
                        onChange={(val) => setPhStreakCommitment(val)}
                      />
                      <button
                        type="button"
                        className={`pg-gold-button${todayPhAlreadyRequested ? " pg-upgrade-locked-btn" : ""}`}
                        onClick={() => {
                          if (todayPhAlreadyRequested) {
                            const lockedMsg = isTodayStreakDone
                              ? "Today's streak is already completed. PH commitment can be upgraded again at 12:00 AM IST."
                              : "Today's PH has already been requested. PH commitment can only be upgraded before requesting PH.";
                            setPhStreakMessage(lockedMsg);
                            showToast(lockedMsg, "warning");
                            return;
                          }
                          setShowUpgradeCommitConfirm(true);
                        }}
                        disabled={phStreakBusy || (!todayPhAlreadyRequested && !canSubmitChange)}
                      >
                        {todayPhAlreadyRequested ? "Locked Until 12 AM" : isDowngrade ? "Update Commitment" : "Upgrade Streak"}
                      </button>
                    </div>
                  </div>
                  );
                })()}
              </div>
              )}

              {streakInfoOpen && typeof document !== "undefined" && createPortal(
                <div
                  ref={streakInfoPopoverRef}
                  className="pg-streak-info-popover pg-streak-info-portal"
                  role="dialog"
                  aria-label="PH streak information"
                  style={{ top: `${streakInfoPos.top}px`, left: `${streakInfoPos.left}px`, width: `${streakInfoPos.width}px` }}
                >
                  {!phStreakData.streakStarted ? (
                    <div className="pg-streak-info-item">
                      <span className="pg-streak-info-num">1st</span>
                      <p>Choose a daily commitment from 1–10 PH. You can increase your commitment later, but cannot downgrade it. Each increase on a later day creates a separate seven-success qualification group. Previous PH and GH history remains preserved if a streak ends.</p>
                    </div>
                  ) : (
                    <div className="pg-streak-info-list">
                      <div className="pg-streak-info-item">
                        <span className="pg-streak-info-num">1st</span>
                        <p>PH commitment can only be upgraded before requesting today’s PH. Once today’s PH is requested, the upgrade button locks until 12:00 AM IST. Each increase adds an independent seven-success qualification group. Downgrades are not allowed.</p>
                      </div>
                      <div className="pg-streak-info-item">
                        <span className="pg-streak-info-num">2nd</span>
                        <p>{streakUpgradeNoteText}</p>
                      </div>
                    </div>
                  )}
                </div>,
                document.body
              )}

              {phStreakData.streakStarted && (
                <div className="pg-rn-stack" style={{ gap: 14 }}>
                  <div className="pg-rn-grid-2 pg-streak-commit-pair">
                    <div className="inset-panel">
                      <p className="pg-eyebrow">FIXED DAILY COMMITMENT</p>
                      <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800 }}>{Number(phStreakData.streak.daily_ph_commitment)} PH</div>
                    </div>
                    <div className="inset-panel">
                      <p className="pg-eyebrow">PH COMPLETED THIS CYCLE</p>
                      <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800, color: "#FFBA2B" }}>
                        {Number(phStreakData.streak.completed_ph_count || 0)} / {Number(phStreakData.todayCycle?.commitment_total || phStreakData.streak.daily_ph_commitment)}
                      </div>
                    </div>
                  </div>
                  <div className="inset-panel">
                    <div className="between" style={{ marginBottom: 8 }}>
                      <span className="pg-eyebrow" style={{ margin: 0 }}>
                        ACTIVE STREAK GROUPS · {Number(phStreakData.streak.daily_ph_commitment || 0)} PH/DAY
                      </span>
                      <span className="mono" style={{ fontSize: "0.78rem", fontWeight: 700, color: "#34D399" }}>
                        {(phStreakData.groups || []).length} ACTIVE {(phStreakData.groups || []).length === 1 ? "GROUP" : "GROUPS"}
                      </span>
                    </div>
                    {Array.isArray(phStreakData.recentlyCompletedGroups) && phStreakData.recentlyCompletedGroups.length > 0 && (
                      <div style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(52, 211, 153, 0.12)", border: "1px solid rgba(52, 211, 153, 0.35)", marginBottom: 10, fontSize: "0.76rem", color: "#d1fae5", lineHeight: 1.45 }}>
                        {phStreakData.recentlyCompletedGroups.map((cg) => (
                          <div key={cg.id}>
                            🏆 <strong>Group #{cg.group_number} ({cg.ph_quantity} PH/day)</strong> completed its <strong>{cg.successful_streak_count}/{cg.max_streak_days}</strong> streak! Your daily PH automatically adjusted to <strong>{Number(phStreakData.streak?.daily_ph_commitment || 0)} PH/day</strong>.
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="pg-rn-stack" style={{ gap: 10, marginTop: 6 }}>
                      {(phStreakData.groups || []).map((g) => {
                        const limit = Number(g.max_streak_days || phStreakData.maxGroupStreakDays || 45);
                        const count = Number(g.successful_streak_count || 0);
                        const remaining = Math.max(0, limit - count);
                        const maxGh = Math.max(0, limit - 6);
                        const releasedGh = Math.min(maxGh, Math.max(0, count - 6));
                        const qualified = count >= 7 || Boolean(g.qualified_at);
                        const pct = Math.min(100, Math.round((count / Math.max(1, limit)) * 100));
                        return (
                          <div key={g.id || g.group_number} style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(10, 14, 34, 0.55)", border: "1px solid rgba(148, 163, 210, 0.18)" }}>
                            <div className="between" style={{ gap: 8, marginBottom: 6 }}>
                              <span className="pg-eyebrow" style={{ margin: 0, color: "#eef2ff", fontWeight: 700 }}>
                                GROUP #{g.group_number} · {g.ph_quantity} PH/DAY
                              </span>
                              <span className="mono" style={{ fontSize: "0.74rem", fontWeight: 700, color: qualified ? "#34D399" : "#FFBA2B" }}>
                                DAY {count} / {limit}
                              </span>
                            </div>
                            <div className="pg-ph-streak-progress">
                              <span style={{ width: `${pct}%` }} />
                            </div>
                            <div className="between" style={{ gap: 8, marginTop: 6, fontSize: "0.7rem", color: "#9ba6c0" }}>
                              <span>{qualified ? `✅ GH Qualified (${releasedGh}/${maxGh} GH)` : `⏳ ${Math.min(7, count)}/7 days to GH`}</span>
                              <span className="mono">{remaining} {remaining === 1 ? "day" : "days"} left</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <p className="pg-ph-streak-lock-note">
                    <Icon name="lock" size={11} /> Each group runs independently up to {Number(phStreakData.maxGroupStreakDays || 45)} days. When a group completes {Number(phStreakData.maxGroupStreakDays || 45)}/{Number(phStreakData.maxGroupStreakDays || 45)}, it closes cleanly with zero penalty and your daily PH auto-adjusts.
                  </p>
                </div>
              )}
              </>
              )}

              {phStreakTab === "History" && (() => {
                const allGroupRows = Array.isArray(phStreakData.allGroups) ? phStreakData.allGroups : [];
                const activeGroupId = (streakGroupFilter && allGroupRows.some((g) => String(g.id) === String(streakGroupFilter)))
                  ? streakGroupFilter
                  : (allGroupRows[0]?.id || "");
                const rawCountedCycles = (phStreakData.cycleHistory || []).filter(
                  (c) => c && c.status === "COMPLETED" && c.completed_at && Number(c.successful_cycle_number || 0) > 0
                );
                const countedCycles = activeGroupId
                  ? rawCountedCycles.filter((c) => Array.isArray(c.cycle_groups) && c.cycle_groups.some((cg) => String(cg.groupId) === String(activeGroupId)))
                  : rawCountedCycles;
                const commitRows = Array.isArray(phStreakData.commitmentHistory) ? phStreakData.commitmentHistory : [];
                const restoreRows = Array.isArray(phStreakData.restorationHistory) ? phStreakData.restorationHistory : [];
                const formatCountedDate = (iso) => {
                  const d = new Date(iso);
                  if (Number.isNaN(d.getTime())) return "—";
                  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", timeZone: "Asia/Kolkata" });
                };
                const formatCompletedDateTime = (iso) => {
                  const d = new Date(iso);
                  if (Number.isNaN(d.getTime())) return "—";
                  const datePart = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
                  const timePart = d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase();
                  return `${datePart}, ${timePart}`;
                };
                const formatFullDate = (iso) => {
                  const d = new Date(iso);
                  if (Number.isNaN(d.getTime())) return "—";
                  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
                };
                const getTypeMeta = (raw) => {
                  const t = String(raw || "COMPLETED").toUpperCase();
                  if (t === "RESTORED") return { cls: "is-restored", label: "Restored", flame: "#E35A7A", inner: "#FECDD3" };
                  if (t === "GRACE") return { cls: "is-grace", label: "Grace Completed", flame: "#F08448", inner: "#FDE2C8" };
                  return { cls: "is-done", label: "Completed", flame: "#F5B83D", inner: "#FFF1B8" };
                };
                const renderFlame = (color, inner, size = 18) => (
                  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M12.6 2.5c.3 2.7-.8 4.4-2.1 5.8-.7.8-1.4 1.6-1.7 2.7-.7-.6-1-1.5-1.1-2.5C5.9 10.1 5 12.1 5 14.3 5 18.2 8.1 21.5 12 21.5s7-3.3 7-7.2c0-4.1-2.4-7.9-6.4-11.8z"
                      fill={color}
                      stroke={color}
                      strokeWidth="1.4"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M12 19.3c1.9 0 3.3-1.4 3.3-3.2 0-1.6-1.1-3-2.7-4.4-.2 1.2-.8 1.9-1.5 2.5-.6.5-1.1 1.1-1.1 2 0 1.7 1.1 3.1 2 3.1z"
                      fill={inner}
                    />
                  </svg>
                );

                const selectedGroupObj = activeGroupId
                  ? allGroupRows.find((g) => String(g.id) === String(activeGroupId)) || null
                  : null;

                return (
                  <div className="pg-sh-history-tab pg-rn-stack" style={{ gap: 14 }}>
                    <div className="inset-panel pg-sh-cal-panel">
                      <div className="between" style={{ gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
                        <div>
                          <strong className="pg-sh-subhead">Completed Streak</strong>
                          <small className="pg-sh-subhint">
                            {selectedGroupObj
                              ? `Group #${selectedGroupObj.group_number} (${selectedGroupObj.ph_quantity} PH/day) · ${selectedGroupObj.successful_streak_count}/${selectedGroupObj.max_streak_days || 45} days`
                              : "Tap any tile for details · Swipe sideways for more"}
                          </small>
                        </div>
                        <span className="badge b-warn">{countedCycles.length} {countedCycles.length === 1 ? "STREAK" : "STREAKS"}</span>
                      </div>

                      {allGroupRows.length > 0 && (
                        <div
                          role="tablist"
                          aria-label="Filter completed streaks by group"
                          style={{
                            display: "flex",
                            gap: 6,
                            overflowX: "auto",
                            paddingBottom: 8,
                            marginBottom: 8,
                            WebkitOverflowScrolling: "touch",
                            scrollbarWidth: "none"
                          }}
                        >
                          {allGroupRows.map((g) => {
                            const active = String(activeGroupId) === String(g.id);
                            const isDone = String(g.status || "").toUpperCase() === "COMPLETED";
                            return (
                              <button
                                key={g.id}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                onClick={() => setStreakGroupFilter(g.id)}
                                style={{
                                  flex: "0 0 auto",
                                  padding: "5px 11px",
                                  borderRadius: 999,
                                  fontSize: "0.72rem",
                                  fontWeight: 700,
                                  cursor: "pointer",
                                  border: active ? "1px solid #38BDF8" : isDone ? "1px solid rgba(52,211,153,0.38)" : "1px solid rgba(148,163,210,0.25)",
                                  background: active ? "linear-gradient(135deg, rgba(56,189,248,0.25), rgba(99,102,241,0.32))" : "rgba(10,14,34,0.7)",
                                  color: active ? "#ffffff" : isDone ? "#6EE7B7" : "#9ba6c0",
                                  whiteSpace: "nowrap"
                                }}
                              >
                                Group {g.group_number} · {g.ph_quantity} PH{isDone ? " ✓" : ""}
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {countedCycles.length > 0 ? (
                        <>
                          <div className="pg-sh-cal-slider-wrap">
                            <div
                              className={`pg-sh-cal-grid${countedCycles.length <= 4 ? " is-single-col" : ""}`}
                              role="list"
                              aria-label="Completed streak calendar"
                              style={{
                                gridTemplateRows: `repeat(${Math.min(4, countedCycles.length)}, minmax(60px, auto))`
                              }}
                            >
                              {countedCycles.map((cycle) => {
                                const meta = getTypeMeta(cycle.completion_type);
                                const matchedGroup = selectedGroupObj && Array.isArray(cycle.cycle_groups)
                                  ? cycle.cycle_groups.find((cg) => String(cg.groupId) === String(selectedGroupObj.id))
                                  : null;
                                const streakNum = matchedGroup && Number(matchedGroup.successNumber || 0) > 0
                                  ? Number(matchedGroup.successNumber)
                                  : Number(cycle.successful_cycle_number || 0);
                                const tileQty = matchedGroup
                                  ? Number(matchedGroup.phQuantity || selectedGroupObj.ph_quantity || 0)
                                  : Number(cycle.completed_quantity || cycle.commitment_total || 0);
                                const tileVal = matchedGroup
                                  ? tileQty * 20
                                  : Number(cycle.total_ph_value || (tileQty * 20));
                                return (
                                  <button
                                    key={`${cycle.id}-${streakGroupFilter}`}
                                    type="button"
                                    role="listitem"
                                    className={`pg-sh-cal-tile ${meta.cls}`}
                                    onClick={() => setSelectedStreakTile({
                                      streakNum,
                                      countedDate: formatFullDate(cycle.completed_at),
                                      completedAtText: formatCompletedDateTime(cycle.completed_at),
                                      quantity: tileQty,
                                      value: tileVal,
                                      meta
                                    })}
                                    aria-label={`Streak ${streakNum}, ${formatCountedDate(cycle.completed_at)}, ${meta.label}`}
                                  >
                                    <span className="pg-sh-cal-flame">{renderFlame(meta.flame, meta.inner, 18)}</span>
                                    <strong className="pg-sh-cal-num">#{streakNum}</strong>
                                    <small className="pg-sh-cal-date">{formatCountedDate(cycle.completed_at)}</small>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="pg-sh-cal-footer">
                            <div className="pg-sh-cal-legend">
                              <span><i className="is-done" />Completed</span>
                              <span><i className="is-grace" />Grace</span>
                              <span><i className="is-restored" />Restored</span>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="pg-empty-state">
                          <b>No counted streaks yet{selectedGroupObj ? ` for Group #${selectedGroupObj.group_number}` : ""}</b>
                        </div>
                      )}
                    </div>

                    <div className="inset-panel pg-sh-commit-panel">
                      <div className="between" style={{ gap: 8, marginBottom: 10 }}>
                        <div>
                          <strong className="pg-sh-subhead">Streak Groups (Active &amp; Completed)</strong>
                          <small className="pg-sh-subhint">Each group tracks its own {Number(phStreakData.maxGroupStreakDays || 45)}-day streak and GH progress</small>
                        </div>
                        <span className="badge b-ind">{allGroupRows.length} {allGroupRows.length === 1 ? "GROUP" : "GROUPS"}</span>
                      </div>
                      {allGroupRows.length > 0 ? (
                        <div className="pg-rn-stack" style={{ gap: 8 }}>
                          {allGroupRows.map((g) => {
                            const statusUpper = String(g.status || "ACTIVE").toUpperCase();
                            const limit = Number(g.max_streak_days || phStreakData.maxGroupStreakDays || 45);
                            const count = Number(g.successful_streak_count || 0);
                            const maxGh = Math.max(0, limit - 6);
                            const relGh = Math.min(maxGh, Math.max(0, count - 6));
                            const pillColor = statusUpper === "COMPLETED" ? "#34D399" : statusUpper === "ACTIVE" ? "#60A5FA" : "#9CA3AF";
                            return (
                              <div key={g.id} style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(10, 14, 34, 0.55)", border: "1px solid rgba(148, 163, 210, 0.16)" }}>
                                <div className="between" style={{ gap: 8, marginBottom: 4 }}>
                                  <strong style={{ fontSize: "0.82rem", color: "#eef2ff" }}>Group #{g.group_number} · {g.ph_quantity} PH/Day</strong>
                                  <span className="mono" style={{ fontSize: "0.7rem", fontWeight: 700, color: pillColor }}>
                                    {statusUpper === "COMPLETED" ? "🏆 COMPLETED" : statusUpper}
                                  </span>
                                </div>
                                <div className="between" style={{ gap: 8, fontSize: "0.72rem", color: "#9ba6c0" }}>
                                  <span>Streak: <b style={{ color: "#fff" }}>{count} / {limit}</b> · GH: <b style={{ color: "#fff" }}>{relGh} / {maxGh}</b></span>
                                  <span>{formatFullDate(g.created_at)}{g.completed_at ? ` → ${formatFullDate(g.completed_at)}` : ""}</span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="pg-empty-state"><b>No commitment groups yet</b></div>
                      )}
                    </div>

                    <div className="inset-panel pg-sh-commit-panel">
                      <div className="between" style={{ gap: 8, marginBottom: 10 }}>
                        <div>
                          <strong className="pg-sh-subhead">PH Commitment &amp; Upgrade History</strong>
                          <small className="pg-sh-subhint">Every initial commitment and daily PH upgrade</small>
                        </div>
                        <span className="badge b-ind">{commitRows.length} {commitRows.length === 1 ? "ENTRY" : "ENTRIES"}</span>
                      </div>

                      <div className="table-scroll pg-sh-commit-table-wrap">
                        <table className="pg-table pg-sh-commit-table">
                          <thead>
                            <tr>
                              <th>Sr. No.</th>
                              <th>PH Count</th>
                              <th>Status</th>
                              <th>Date &amp; Time</th>
                            </tr>
                          </thead>
                          <tbody>
                            {commitRows.length > 0 ? commitRows.map((row, idx) => {
                              const isUpgrade = String(row.action_type || "").toUpperCase() === "UPGRADE";
                              const addedPh = Number(row.added_ph || 0);
                              const dailyPh = Number(row.daily_commitment || addedPh || 0);
                              return (
                                <tr key={row.id || idx}>
                                  <td className="mono">{idx + 1}</td>
                                  <td className="mono">
                                    <strong>{dailyPh} PH</strong>
                                    {isUpgrade && addedPh > 0 && (
                                      <small className="pg-sh-commit-delta"> (+{addedPh})</small>
                                    )}
                                  </td>
                                  <td>
                                    <span className={`pg-sh-commit-pill ${isUpgrade ? "is-upgrade" : "is-commit"}`}>
                                      {isUpgrade ? "Upgrade" : "Commit"}
                                    </span>
                                  </td>
                                  <td>{formatCompletedDateTime(row.created_at)}</td>
                                </tr>
                              );
                            }) : (
                              <tr>
                                <td colSpan="4" style={{ textAlign: "center", color: "var(--text-muted)", padding: "18px" }}>
                                  Your PH commitment and upgrade records will appear here.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="inset-panel pg-sh-commit-panel">
                      <div className="between" style={{ gap: 8, marginBottom: 10 }}>
                        <div>
                          <strong className="pg-sh-subhead">Streak Restore History</strong>
                          <small className="pg-sh-subhint">Every 1st &amp; 2nd streak restoration payment</small>
                        </div>
                        <span className="badge b-warn">{restoreRows.length} {restoreRows.length === 1 ? "RESTORE" : "RESTORES"}</span>
                      </div>

                      <div className="table-scroll pg-sh-commit-table-wrap">
                        <table className="pg-table pg-sh-commit-table">
                          <thead>
                            <tr>
                              <th>Sr. No.</th>
                              <th>Restore</th>
                              <th>Amount Paid</th>
                              <th>Date &amp; Time</th>
                            </tr>
                          </thead>
                          <tbody>
                            {restoreRows.length > 0 ? restoreRows.map((row, idx) => {
                              const attempt = Number(row.attempt_number || 1);
                              const attemptLabel = attempt === 1 ? "1st Restore" : attempt === 2 ? "2nd Restore" : `${attempt}th Restore`;
                              return (
                                <tr key={row.id || idx}>
                                  <td className="mono">{idx + 1}</td>
                                  <td>
                                    <span className={`pg-sh-commit-pill ${attempt === 1 ? "is-commit" : "is-upgrade"}`}>
                                      {attemptLabel}
                                    </span>
                                  </td>
                                  <td className="mono" style={{ color: "#FFBA2B", fontWeight: 700 }}>
                                    {Number(row.amount || 0).toFixed(2)} USDT
                                  </td>
                                  <td>{formatCompletedDateTime(row.created_at)}</td>
                                </tr>
                              );
                            }) : (
                              <tr>
                                <td colSpan="4" style={{ textAlign: "center", color: "var(--text-muted)", padding: "18px" }}>
                                  No streak restoration payments recorded yet.
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </HaloShell>

            {showInitialCommitConfirm && (
              <div className="pg-streak-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !phStreakBusy) setShowInitialCommitConfirm(false); }}>
                <div className="pg-rn-modal-host pg-streak-restore-modal" role="dialog" aria-modal="true" aria-labelledby="pg-ph-initial-confirm-title">
                  <div className="pg-rn-modal-inner pg-rn-stack">
                    <div className="between">
                      <div>
                        <p className="pg-eyebrow">PH STREAK · COMMITMENT</p>
                        <h3 id="pg-ph-initial-confirm-title" className="pg-rn-h2">Confirm Your Daily Commitment</h3>
                      </div>
                      <button type="button" className="btn-outline btn-sm" onClick={() => setShowInitialCommitConfirm(false)} disabled={phStreakBusy}>Cancel</button>
                    </div>
                    <div className="pg-modal-line"><span>Daily PH commitment</span><strong>{Number(phStreakCommitment)} PH{Number(phStreakCommitment) === 1 ? "" : "s"}</strong></div>
                    <p className="pg-subheading">Please confirm this daily PH quantity. Your streak commitment will begin with this amount.</p>
                    <button type="button" className="pg-gold-button" disabled={phStreakBusy} onClick={async () => { setShowInitialCommitConfirm(false); await commitPHStreak(Number(phStreakCommitment)); }}>
                      {phStreakBusy ? "Saving…" : "Confirm Commitment"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {showUpgradeCommitConfirm && (
              <div className="pg-streak-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !phStreakBusy) setShowUpgradeCommitConfirm(false); }}>
                <div className="pg-rn-modal-host pg-streak-restore-modal" role="dialog" aria-modal="true" aria-labelledby="pg-ph-upgrade-confirm-title">
                  <div className="pg-rn-modal-inner pg-rn-stack">
                    <div className="between">
                      <div>
                        <p className="pg-eyebrow">PH STREAK · UPGRADE</p>
                        <h3 id="pg-ph-upgrade-confirm-title" className="pg-rn-h2">Confirm Streak Upgrade</h3>
                      </div>
                      <button type="button" className="btn-outline btn-sm" onClick={() => setShowUpgradeCommitConfirm(false)} disabled={phStreakBusy}>Cancel</button>
                    </div>
                    {(() => {
                      const currentCommit = Number(phStreakData.streak?.daily_ph_commitment || 0);
                      const chosenCommit = Number(phStreakCommitment || 0);
                      const canAdjustFreely = Boolean(phStreakData.zeroStreakNoGrace) && !Boolean(phStreakData.hasSubmittedFirstPh);
                      const isDowngrade = canAdjustFreely && chosenCommit < currentCommit;
                      return (
                        <>
                          <div className="pg-modal-line"><span>Current daily commitment</span><strong>{currentCommit} PH</strong></div>
                          <div className="pg-modal-line"><span>New daily commitment</span><strong>{chosenCommit} PH</strong></div>
                          {!isDowngrade && (
                            <div className="pg-modal-line"><span>Additional PH commitment</span><strong>{Math.max(0, chosenCommit - currentCommit)} PH</strong></div>
                          )}
                          <p className="pg-subheading">
                            {isDowngrade
                              ? "You haven't requested your first PH yet, so you can adjust your daily PH commitment."
                              : "Do you want to increase your daily PH streak commitment?"}
                          </p>
                          <div className="pg-rn-stack" style={{ gap: 8, alignItems: "center" }}>
                            <button
                              type="button"
                              className="pg-gold-button"
                              style={{ width: "100%", maxWidth: 320 }}
                              disabled={phStreakBusy || (canAdjustFreely ? chosenCommit === currentCommit : chosenCommit <= currentCommit)}
                              onClick={async () => { setShowUpgradeCommitConfirm(false); await commitPHStreak(chosenCommit); }}
                            >
                              {phStreakBusy ? "Updating…" : isDowngrade ? "Confirm Update" : "Confirm Upgrade"}
                            </button>
                            <small style={{ color: "var(--text-muted)", textAlign: "center", maxWidth: 340 }}>
                              {canAdjustFreely
                                ? "Once your first PH is requested, commitment can only be upgraded and cannot be reduced."
                                : "Once upgraded, your commitment cannot be reduced or changed back."}
                            </small>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>
            )}

            {showStreakRestoreModal && createPortal((() => {
              const rFee = Number(phStreakData.restoration?.fee || 5);
              const rBal = Number(mockUsdtBalance || 0);
              const rSufficient = rBal >= rFee;
              const rShortfall = Math.max(0, rFee - rBal);
              const rMeterWidth = !rSufficient
                ? "100%"
                : `${Math.min(100, Math.max(4, rBal > 0 ? (rFee / rBal) * 100 : 4)).toFixed(1)}%`;
              const rWallet = connectedWalletAddress || walletAddress || "";
              const rTx = streakRestoreReceiptTx || pendingStreakRestoreTxHash || "";
              const isVerifyingView = streakRestoreVerifyStep > 0 && !streakRestoreSuccess;
              const blastPalette = ["#FCD34D", "#34D399", "#A78BFA", "#22D3EE", "#FB7185", "#FB923C", "#F472B6", "#60A5FA"];
              const rStepClass = (n) => streakRestoreVerifyStep > n ? "pg-ps-track-step is-done" : streakRestoreVerifyStep === n ? "pg-ps-track-step is-active" : "pg-ps-track-step";
              const rStepCheck = (n) => streakRestoreVerifyStep > n ? (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
              ) : null;

              return (
                <div
                  className="pg-modal-backdrop pg-pin-purchase-backdrop pg-ps-backdrop"
                  onClick={() => { if (!streakRestoreBusy && !isVerifyingView) setShowStreakRestoreModal(false); }}
                >
                  <div
                    className={`pg-ps-modal ${streakRestoreSuccess ? "pg-sr-modal-success" : ""}`}
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="pg-streak-restore-title"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {streakRestoreSuccess ? (
                      <section className="pg-ps-view">
                        <div className="pg-sr-blast-layer" aria-hidden="true">
                          {Array.from({ length: 28 }, (_, i) => {
                            const angle = (i / 28) * 360;
                            const dist = 78 + (i % 4) * 28;
                            const dx = `${Math.round(Math.cos((angle * Math.PI) / 180) * dist)}px`;
                            const dy = `${Math.round(Math.sin((angle * Math.PI) / 180) * dist)}px`;
                            return (
                              <span
                                key={i}
                                className="pg-sr-confetti"
                                style={{
                                  background: blastPalette[i % blastPalette.length],
                                  "--dx": dx,
                                  "--dy": dy,
                                  "--delay": `${(i % 6) * 0.04}s`
                                }}
                              />
                            );
                          })}
                        </div>
                        <div className="pg-ps-success-hero">
                          <div className="pg-ps-check-stage">
                            <div className="pg-ps-check-aura" />
                            <div className="pg-ps-check-circle">
                              <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                                <polyline className="pg-ps-check-path" points="20 6 9 17 4 12" />
                              </svg>
                            </div>
                          </div>
                          <div className="pg-ps-eyebrow">PH Streak Recovery</div>
                          <h2 id="pg-streak-restore-title" className="pg-ps-modal-title">Streak Restore Completed!</h2>
                          <p className="pg-ps-success-sub">Your streak and qualification progress have resumed right where you left off.</p>
                        </div>

                        <div className="pg-ps-grouped-card">
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">Action</span>
                            <span className="pg-ps-gc-val pg-ps-rcpt-gold">Streak Restoration</span>
                          </div>
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">Fee Paid</span>
                            <span className="pg-ps-gc-val pg-ps-rcpt-gold pg-ps-tabular">
                              <UsdtCoinIcon size={15} />
                              <span>{formatUsdtAmount(streakRestorePaidFee ?? rFee)} USDT</span>
                            </span>
                          </div>
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">Network</span>
                            <span className="pg-ps-gc-val">
                              <BnbChainIcon size={15} />
                              <span>BNB Smart Chain</span>
                            </span>
                          </div>
                          {rTx && (
                            <div className="pg-ps-gc-row">
                              <span className="pg-ps-gc-label">Transaction</span>
                              <span className="pg-ps-gc-val">
                                <span className="pg-ps-mono pg-ps-rcpt-gold" style={{ fontSize: "12px" }}>{shortAddress(rTx)}</span>
                                {isBscScanHash(rTx) && (
                                  <a className="pg-ps-inline-icon-btn" href={`${PEERGOLD_EXPLORER_URL}/tx/${rTx}`} target="_blank" rel="noopener noreferrer" title="View on BSCScan">
                                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></svg>
                                  </a>
                                )}
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="pg-ps-verified-pill">
                          <span className="pg-ps-pulse-dot-green" />
                          <span>ON-CHAIN RESTORATION VERIFIED · BNB SMART CHAIN</span>
                        </div>

                        <div className="pg-ps-btn-row">
                          <button type="button" className="pg-ps-btn-gold" style={{ flex: 1 }} onClick={() => setShowStreakRestoreModal(false)}>
                            Continue
                          </button>
                        </div>
                      </section>
                    ) : isVerifyingView ? (
                      <section className="pg-ps-view pg-ps-verify-center">
                        <div className="pg-ps-halo-stage" aria-hidden="true">
                          <div className="pg-ps-halo-glow" />
                          <div className="pg-ps-halo-ring" />
                          <div className="pg-ps-halo-ring pg-ps-halo-ring-inner" />
                          <UsdtCoinIcon size={48} style={{ position: "relative", zIndex: 2, filter: "drop-shadow(0 6px 18px rgba(38,161,123,0.45))" }} />
                        </div>

                        <div className="pg-ps-eyebrow">On-Chain Verification</div>
                        <h2 className="pg-ps-modal-title pg-ps-verify-title" id="pg-streak-restore-title">
                          {streakRestoreVerifyStep === 1 ? "Waiting for Wallet..." : streakRestoreVerifyStep === 2 ? "Scanning Transaction..." : "Verifying Restoration..."}
                        </h2>

                        <div className="pg-ps-verify-pill pg-ps-mono">
                          Streak Restoration · {formatUsdtAmount(rFee)} USDT · BNB Smart Chain
                        </div>

                        <div className="pg-ps-tracker" role="status" aria-live="polite">
                          <div className={rStepClass(1)}>
                            <span className="pg-ps-step-ind">{rStepCheck(1)}</span>
                            <span className="pg-ps-step-text">Opening connected wallet ({shortAddress(rWallet)})</span>
                          </div>
                          <div className={rStepClass(2)}>
                            <span className="pg-ps-step-ind">{rStepCheck(2)}</span>
                            <span className="pg-ps-step-text">Confirming USDT transfer signature</span>
                          </div>
                          <div className={rStepClass(3)}>
                            <span className="pg-ps-step-ind">{rStepCheck(3)}</span>
                            <span className="pg-ps-step-text">Verifying block on BNB Smart Chain</span>
                          </div>
                        </div>

                        {pendingStreakRestoreTxHash && (
                          <a className="pg-ps-tx-track-link pg-ps-mono" href={`${PEERGOLD_EXPLORER_URL}/tx/${pendingStreakRestoreTxHash}`} target="_blank" rel="noopener noreferrer">
                            TX: {shortAddress(pendingStreakRestoreTxHash)} ↗
                          </a>
                        )}

                        {streakRestoreMessage && <p className="pg-ps-verify-note">{streakRestoreMessage}</p>}
                      </section>
                    ) : (
                      <section className="pg-ps-view">
                        <div className="pg-ps-modal-header">
                          <div className="pg-ps-eyebrow">Streak Recovery</div>
                          <h2 className="pg-ps-modal-title" id="pg-streak-restore-title">Confirm Streak Restoration</h2>
                        </div>

                        <div className="pg-ps-grouped-card">
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">Service</span>
                            <span className="pg-ps-gc-val">
                              <FlameIcon size={15} />
                              <span>Streak Restoration</span>
                            </span>
                          </div>
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">Network</span>
                            <span className="pg-ps-gc-val">
                              <BnbChainIcon size={15} />
                              <span>BNB Smart Chain</span>
                            </span>
                          </div>
                          <div className="pg-ps-gc-row pg-ps-gc-total">
                            <span className="pg-ps-gc-total-label">Total</span>
                            <span className="pg-ps-gc-total-val pg-ps-tabular">
                              <UsdtCoinIcon size={19} />
                              <span>{formatUsdtAmount(rFee)} USDT</span>
                            </span>
                          </div>
                        </div>

                        <div className={`pg-ps-wallet-card ${rSufficient ? "" : "is-insufficient"}`}>
                          <div className="pg-ps-wallet-top">
                            <div className="pg-ps-wallet-eyebrow">Available USDT Balance</div>
                            <span className={`pg-ps-status-line ${rSufficient ? "" : "is-error"}`}>
                              <span className="pg-ps-status-dot" />
                              <span>{rSufficient ? "Sufficient balance" : "Insufficient balance"}</span>
                            </span>
                          </div>

                          <div className="pg-ps-wallet-bal pg-ps-tabular">
                            <span>{formatUsdtAmount(rBal)}</span>
                            <span className="pg-ps-unit">USDT</span>
                            {!rSufficient && (
                              <span className="pg-ps-shortfall-note">Shortfall: {formatUsdtAmount(rShortfall)} USDT</span>
                            )}
                          </div>

                          <div className="pg-ps-meter-track" aria-hidden="true">
                            <div
                              className="pg-ps-meter-fill"
                              style={{
                                width: rMeterWidth,
                                background: rSufficient
                                  ? "linear-gradient(90deg, #10B981, #34D399)"
                                  : "linear-gradient(90deg, #EF4444, #F87171)"
                              }}
                            />
                          </div>

                          <div className="pg-ps-wallet-divider" />

                          <div className="pg-ps-wallet-addr-row">
                            <span className="pg-ps-wallet-addr-label">Connected Wallet</span>
                            <div className="pg-ps-wallet-addr-right">
                              <span className="pg-ps-addr-pill" title={rWallet || "Not connected"}>
                                <span className="pg-ps-addr-dot" />
                                <span className="pg-ps-addr-text">{shortAddress(rWallet)}</span>
                              </span>
                              <button
                                type="button"
                                className={`pg-ps-inline-icon-btn ${pinCopiedKey === "restore-wallet" ? "is-copied" : ""}`}
                                title="Copy wallet address"
                                aria-label="Copy wallet address"
                                disabled={!rWallet}
                                onClick={() => copyPinField("restore-wallet", rWallet, "Wallet address copied!")}
                              >
                                {pinCopiedKey === "restore-wallet" ? (
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                                ) : (
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
                                )}
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className={`pg-ps-callout ${pendingStreakRestoreTxHash ? "is-warning" : ""}`} role={streakRestoreMessage ? "status" : undefined}>
                          {streakRestoreMessage || "Confirm to open your connected wallet and pay the restoration fee. Your streak resumes right after on-chain verification."}
                        </div>

                        <div className="pg-ps-btn-row">
                          <button type="button" className="pg-ps-btn-cancel" onClick={() => setShowStreakRestoreModal(false)} disabled={streakRestoreBusy}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="pg-ps-btn-gold"
                            onClick={restorePHStreak}
                            disabled={streakRestoreBusy || !phStreakData.restoration?.walletAddress || (!rSufficient && !pendingStreakRestoreTxHash)}
                          >
                            {pendingStreakRestoreTxHash ? "Retry Verification" : !rSufficient ? "Insufficient USDT" : `Confirm · ${formatUsdtAmount(rFee)} USDT`}
                          </button>
                        </div>
                      </section>
                    )}
                  </div>
                </div>
              );
            })(), document.querySelector(".pg-shell") || document.body)}
            {selectedStreakTile && typeof document !== "undefined" && createPortal(
              <div
                className="pg-sh-modal-backdrop"
                role="presentation"
                onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedStreakTile(null); }}
              >
                <div className={`pg-sh-modal-card ${selectedStreakTile.meta.cls}`} role="dialog" aria-modal="true" aria-labelledby="pg-sh-modal-title">
                  <button
                    type="button"
                    className="pg-sh-modal-close"
                    aria-label="Close streak details"
                    onClick={() => setSelectedStreakTile(null)}
                  >
                    ×
                  </button>
                  <p className="pg-sh-modal-eyebrow">STREAK DETAILS</p>
                  <div className="pg-sh-modal-inner">
                    <div className="pg-sh-modal-head">
                      <div className="pg-sh-modal-head-left">
                        <span className={`pg-sh-modal-icon ${selectedStreakTile.meta.cls}`}>
                          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path
                              d="M12.6 2.5c.3 2.7-.8 4.4-2.1 5.8-.7.8-1.4 1.6-1.7 2.7-.7-.6-1-1.5-1.1-2.5C5.9 10.1 5 12.1 5 14.3 5 18.2 8.1 21.5 12 21.5s7-3.3 7-7.2c0-4.1-2.4-7.9-6.4-11.8z"
                              fill={selectedStreakTile.meta.flame}
                              stroke={selectedStreakTile.meta.flame}
                              strokeWidth="1.4"
                              strokeLinejoin="round"
                            />
                            <path
                              d="M12 19.3c1.9 0 3.3-1.4 3.3-3.2 0-1.6-1.1-3-2.7-4.4-.2 1.2-.8 1.9-1.5 2.5-.6.5-1.1 1.1-1.1 2 0 1.7 1.1 3.1 2 3.1z"
                              fill={selectedStreakTile.meta.inner}
                            />
                          </svg>
                        </span>
                        <div>
                          <h3 id="pg-sh-modal-title">Streak #{selectedStreakTile.streakNum}</h3>
                          <small>{selectedStreakTile.countedDate}</small>
                        </div>
                      </div>
                      <span className={`pg-sh-modal-pill ${selectedStreakTile.meta.cls}`}>
                        {selectedStreakTile.meta.label}
                      </span>
                    </div>

                    <div className="pg-sh-modal-grid">
                      <div className="pg-sh-modal-stat">
                        <span>PH Quantity</span>
                        <strong>{selectedStreakTile.quantity} PH</strong>
                      </div>
                      <div className="pg-sh-modal-stat">
                        <span>PH Value</span>
                        <strong className={`pg-sh-modal-val ${selectedStreakTile.meta.cls}`}>
                          {selectedStreakTile.value.toFixed(2)} USDT
                        </strong>
                      </div>
                      <div className="pg-sh-modal-stat is-full">
                        <span>Completed</span>
                        <strong>{selectedStreakTile.completedAtText}</strong>
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="pg-sh-modal-done"
                    onClick={() => setSelectedStreakTile(null)}
                  >
                    Done
                  </button>
                </div>
              </div>,
              document.body
            )}

            <HaloShell halo="indigo-saffron" className="pg-section-block pg-special-ph" innerClassName="pg-rn-stack">
              <div className="between">
                <div className="row" style={{ gap: 12 }}>
                  <CrownBadge>
                    <Icon name="shield" size={22} />
                  </CrownBadge>
                  <div>
                    <p className="pg-eyebrow">SPECIAL PH CENTRE</p>
                    <h2 className="pg-rn-h2">PH Activity</h2>
                    <p className="pg-subheading">Use available PINs to submit PH requests based on your daily commitment.</p>
                  </div>
                </div>
                <span className="pg-demo-tag">{phRequests.length} TOTAL REQUESTS</span>
              </div>

              <div className="pg-ph-tabs seg" role="tablist" aria-label="PH views">
                <button type="button" className={phTab === "Activity" ? "is-active" : ""} onClick={() => setPhTab("Activity")}>PH Activity</button>
                <button type="button" className={phTab === "History" ? "is-active" : ""} onClick={() => setPhTab("History")}>PH History</button>
              </div>

              {phTab === "Activity" && (
                <>
                  <div className="pg-rn-grid-3">
                    <div className="inset-panel">
                      <p className="pg-eyebrow">Available PINs</p>
                      <div className="mono" style={{ fontSize: "1.3rem", fontWeight: 800 }}>{availablePinCount}</div>
                    </div>
                    <div className="inset-panel">
                      <p className="pg-eyebrow">PH requests today</p>
                      <div className="mono" style={{ fontSize: "1.3rem", fontWeight: 800, color: "#FFBA2B" }}>{phRequestsToday}</div>
                    </div>
                    <div className="inset-panel">
                      <p className="pg-eyebrow">PH completed</p>
                      <div className="mono" style={{ fontSize: "1.3rem", fontWeight: 800, color: "#34D399" }}>{phCounts.completed}</div>
                    </div>
                  </div>

                  <div className="inset-panel pg-ph-commitment-panel">
                    {(() => {
                      const isZeroStreakUser =
                        Number(phStreakData?.streak?.successful_streak_count || 0) === 0 &&
                        Number(phStreakData?.streak?.total_ph_count || 0) === 0 &&
                        !phStreakData?.streakReinstatementPending &&
                        Boolean(phStreakData?.zeroStreakNoGrace ?? true);
                      const istHourNow = new Date(istNow.getTime() + 330 * 60 * 1000).getUTCHours();
                      const isZeroStreakFreezeNow = isZeroStreakUser && (istHourNow === 23 || Boolean(phStreakData?.zeroStreakFreezeActive));
                      const isRestorationLocked = Boolean(
                        (phStreakData.cycle?.status === "RESTORATION" || phStreakData.streak?.status === "RESTORATION") &&
                        !phStreakData.cycle?.restored_at
                      );
                      const isGraceNow = Boolean(!isRestorationLocked && (isGraceActive || phStreakData.gracePeriodActive));
                      const graceNeedsReq = Boolean(!isRestorationLocked && phStreakData.graceCycleNeedsRequest && Number(phStreakData.graceRemainingToRequest || 0) > 0);
                      const graceFreezeNow = Boolean(isGraceNow && (istHourNow === 23 || phStreakData.graceFreezeActive));
                      const remainingReqCount = isRestorationLocked ? 0 : Number(phStreakData.remainingPhToRequest || 0);
                      const reqDisabled = phBatchBusy || phSyncState === "checking" || (phSyncState !== "unknown" && (
                        isRestorationLocked
                        || isZeroStreakFreezeNow
                        || (graceNeedsReq ? graceFreezeNow : isGraceNow)
                        || isTodayStreakDone
                        || !phStreakData.streak
                        || remainingReqCount < 1
                      ));
                      const reqLabel = phBatchBusy
                        ? "Submitting…"
                        : phSyncState === "checking"
                          ? "Checking…"
                          : phSyncState === "unknown"
                            ? "Check request status"
                            : isRestorationLocked
                              ? "Restore Streak First"
                              : isZeroStreakFreezeNow
                                ? "Opens at 12:00 AM"
                                : (graceNeedsReq && graceFreezeNow)
                                  ? "Frozen (11 PM–12 AM)"
                                  : (graceNeedsReq && remainingReqCount > 0)
                                    ? `Request ${remainingReqCount} Grace PH`
                                    : isGraceNow
                                      ? "Complete Grace PH First"
                                      : isTodayStreakDone
                                        ? "Streak Done · Opens 12 AM"
                                        : remainingReqCount > 0
                                          ? `Request ${remainingReqCount} Remaining PH`
                                          : "All PH Requested";
                      return (
                        <>
                          {isGraceNow && !isZeroStreakFreezeNow && (
                            <p className="pg-subheading" style={{ margin: "0 0 8px", padding: "7px 10px", borderRadius: 8, background: "rgba(250, 204, 21, 0.12)", border: "1px solid rgba(250, 204, 21, 0.42)", color: "#FDE68A", fontSize: "0.71rem", fontWeight: 600 }}>
                              {graceFreezeNow
                                ? "Grace Period Request PH is frozen from 11:00 PM to 12:00 AM IST."
                                : "Grace Period active: Request PH will freeze from 11:00 PM to 12:00 AM IST. Request before 11:00 PM IST to save your streak."}
                            </p>
                          )}
                          <div className="between pg-ph-commit-row" style={{ width: "100%", gap: 10 }}>
                            <div style={{ flex: 1, minWidth: 180 }}>
                              <p className="pg-eyebrow" style={{ marginBottom: 3 }}>DAILY PH COMMITMENT</p>
                              <strong className="pg-ph-commit-text">
                                {phStreakData.streak ? `Committed: ${Number(phStreakData.streak.daily_ph_commitment)} PH · Requested today: ${Number(phStreakData.todayRequestedCount || 0)} · Remaining: ${(isGraceNow && !graceNeedsReq) ? 0 : remainingReqCount}` : "PH streak commitment required"}
                              </strong>
                              {isRestorationLocked && (
                                <p className="pg-subheading" style={{ margin: "3px 0 0", color: "#FFBCC3", fontSize: "0.7rem" }}>
                                  Your streak is awaiting restoration. Complete restoration before requesting PH again.
                                </p>
                              )}
                              {!isRestorationLocked && isZeroStreakFreezeNow && (
                                <p className="pg-subheading" style={{ margin: "3px 0 0", color: "#FCD34D", fontSize: "0.7rem" }}>
                                  Zero-streak requests are paused from 11:00 PM to 12:00 AM IST. Reopens at 12:00 AM.
                                </p>
                              )}
                              {!isZeroStreakFreezeNow && isGraceNow && !graceNeedsReq && (
                                <p className="pg-subheading" style={{ margin: "3px 0 0", color: "#FFBCC3", fontSize: "0.7rem" }}>
                                  Complete your pending Grace Period PH first to count your streak and unlock new PH requests.
                                </p>
                              )}
                            </div>
                            <div className="row pg-ph-commit-actions">
                              <span className="badge b-warn mono pg-ph-commit-badge">
                                {phStreakData.streak ? Number(phStreakData.streak.daily_ph_commitment) : "—"}
                              </span>
                              <button
                                type="button"
                                className="pg-ph-request-button pg-ph-request-button-lg"
                                onClick={phSyncState === "unknown" ? syncPhData : requestPHBatch}
                                disabled={reqDisabled}
                              >
                                <Icon name="arrow" size={16} /> {reqLabel}
                              </button>
                            </div>
                          </div>
                        </>
                      );
                    })()}
                    {phPinWarning && (
                      <div className="pg-ph-pin-warning" role="alert">
                        <Icon name="shield" size={16} />
                        <span>{phPinWarning}</span>
                      </div>
                    )}
                  </div>

                  <div className="pg-ph-send-all-panel inset-panel">
                    <div className="pg-ph-send-all-copy">
                      <p className="pg-eyebrow">ALL MATCHED PH PAYMENTS</p>
                      <strong>All PH USDT value</strong>
                      <small>{pendingPhBatchConfirmation?.txHash ? "Confirming your batch transaction automatically…" : `${sendAllReadyPHRequests.length} fully matched PH request(s) ready · Maximum 10 per transaction`}</small>
                    </div>
                    <div className="pg-ph-send-all-action">
                      <strong className="pg-ph-send-all-total">{money(pendingPhBatchConfirmation?.txHash ? pendingPhBatchConfirmation.amount : sendAllPHAmount)}</strong>
                      <button type="button" className="pg-gold-button pg-ph-send-all-button"
                        onClick={openSendAllPH}
                        disabled={smartAccountBusy || Boolean(pendingPhBatchConfirmation?.txHash) || !sendAllReadyPHRequests.length || !walletAddress || !isWalletConnected}>
                        {pendingPhBatchConfirmation?.txHash ? "Verifying…" : "Send All PH"}
                      </button>
                    </div>
                  </div>

                  <div className="between">
                    <div>
                      <h3 className="pg-rn-h3">Request history</h3>
                      <p className="pg-subheading">Each selected PIN creates one PH request and cannot be reused.</p>
                    </div>
                    <div className="row" role="group" aria-label="Filter PH requests">
                      {["Pending", "Completed"].map((filter) => (
                        <button
                          key={filter}
                          type="button"
                          className={phFilter === filter ? "pg-ph-filter is-active" : "pg-ph-filter"}
                          onClick={() => { setPhFilter(filter); setPhActivityPage(1); }}
                        >
                          {filter} <span>{filter === "Pending" ? phCounts.pending : phCounts.completed}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pg-rn-stack" style={{ gap: 12 }} aria-live="polite">
                    {pagedPHRequests.length ? pagedPHRequests.map((request, index) => {
                      const statusKey = getPhStatusKey(request.status);
                      const isComplete = ["Completed", "COMPLETED", "Payment Sent"].includes(request.status);
                      const isActiveAssigned = ["Awaiting PH Payment", "Matched", "Approved", "PARTIALLY_MATCHED"].includes(request.status);
                      const activeLinks = isActiveAssigned
                        ? phLinks.filter((link) => link.ph_id === request.id && link.status !== "EXPIRED" && link.status !== "SWAPPED")
                        : [];
                      const hasAssignedLink = activeLinks.length > 0;
                      const displayStatusLabel = request.status === "Not Requested"
                        ? "Not requested"
                        : request.status === "Pending Approval"
                          ? "Pending approval"
                          : isComplete
                            ? "Completed"
                            : request.status === "EXPIRED"
                              ? "Cancelled · PIN burned"
                              : request.status === "Rejected By Admin"
                                ? "Cancelled"
                                : (isActiveAssigned && hasAssignedLink)
                                  ? "Awaiting PH Payment"
                                  : request.status;
                      return (
                        <article className={`inset-panel pg-ph-request-card-rn pg-ph-card-tight status-${statusKey}`} key={request.id}>
                          <div className="between pg-ph-card-head">
                            <div className="row" style={{ gap: 9, minWidth: 0 }}>
                              <span className="badge b-ind mono pg-ph-serial">{String((phActivityPage - 1) * PAGE_SIZE + index + 1).padStart(2, "0")}</span>
                              <div style={{ minWidth: 0 }}>
                                <div className="mono pg-ph-pin-id">{request.pinId}</div>
                                <div className="mono pg-ph-req-id">{request.id}{request.demo ? " · DEMO" : ""}</div>
                              </div>
                            </div>
                            <span className={`pg-ph-status status-${statusKey}`}>
                              <i />
                              {displayStatusLabel}
                            </span>
                          </div>

                          <div className="pg-ph-timestamps pg-ph-timestamps-inline">
                            <span><b>Requested</b>{formatPHDate(request.requestedAt)}</span>
                            {isComplete && (
                              <span><b>Completed</b>{formatPHDate(request.sentAt)}</span>
                            )}
                            {!isComplete && (request.status === "EXPIRED" || request.status === "Rejected By Admin") && (() => {
                              const cancelledAt = request.status === "EXPIRED"
                                ? (request.zeroStreakNoGrace
                                  ? (request.paymentRegularDeadline || request.paymentDeadline || request.expiredAt)
                                  : (request.paymentGraceDeadline || request.paymentDeadline || request.expiredAt))
                                : (request.expiredAt || request.paymentDeadline);
                              return cancelledAt ? <span><b>Cancelled</b>{formatPHDate(cancelledAt)}</span> : null;
                            })()}
                          </div>

                          {request.status === "Not Requested" && (
                            <p className="pg-subheading" style={{ margin: 0 }}>This PIN is available. Select it through the bulk PH request control above.</p>
                          )}
                          {request.status === "Pending Approval" && (
                            <div className="pg-ph-pending-note">
                              <span className="pg-ph-spinner" />
                              <div>
                                <strong>Queued for Link Swap assignment</strong>
                                <p>Your PH is automatically confirmed. Recipient details will appear after a GH link is assigned.</p>
                              </div>
                            </div>
                          )}
                          {isActiveAssigned && (() => {
                            const first = activeLinks[0];
                            const isZeroNoGrace = Boolean(request.zeroStreakNoGrace);
                            const legacyDeadline = request.paymentDeadline ? new Date(request.paymentDeadline).getTime() : null;
                            const regularDeadline = request.paymentRegularDeadline ? new Date(request.paymentRegularDeadline).getTime() : null;
                            const graceDeadline = isZeroNoGrace
                              ? (regularDeadline || legacyDeadline)
                              : (request.paymentGraceDeadline ? new Date(request.paymentGraceDeadline).getTime() : legacyDeadline);
                            const graceActive = Boolean(!isZeroNoGrace && regularDeadline && istNow.getTime() >= regularDeadline && graceDeadline && istNow.getTime() < graceDeadline);
                            const activeDeadline = regularDeadline && !graceActive ? regularDeadline : (graceDeadline || legacyDeadline);
                            const phaseLabel = isZeroNoGrace
                              ? "MIDNIGHT CUTOFF"
                              : graceActive
                                ? "PH GRACE PERIOD"
                                : (regularDeadline ? "STREAK CLOCK" : "PAYMENT WINDOW");
                            const phaseDescription = isZeroNoGrace
                              ? "Complete before 12:00 AM IST (no grace period for first streak)."
                              : graceActive
                                ? "Complete PH before 12:00 AM IST to protect your streak."
                                : (regularDeadline
                                  ? "Uses the existing daily streak countdown until 12:00 AM IST."
                                  : "Uses saved payment deadline.");
                            const remaining = activeDeadline ? Math.max(0, activeDeadline - istNow.getTime()) : null;
                            const totalSeconds = remaining === null ? null : Math.floor(remaining / 1000);
                            const countdown = totalSeconds === null ? "—" : `${String(Math.floor(totalSeconds / 3600)).padStart(2, "0")}:${String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, "0")}:${String(totalSeconds % 60).padStart(2, "0")}`;
                            return (
                              <div className="pg-ph-payment-details-rn pg-ph-payment-tight">
                                <div style={{ flex: 1, minWidth: 200 }}>
                                  <p className="pg-eyebrow" style={{ marginBottom: 4 }}>ASSIGNED GH RECIPIENTS ({money(request.amount || 20)})</p>
                                  {first && request.paymentDeadline ? (
                                    <div className="pg-ph-recipient-details pg-ph-recipient-tight">
                                      {activeLinks.map((link, linkIdx) => (
                                        <span key={link.id || `${link.receiver_wallet}-${linkIdx}`}>
                                          Transfer {linkIdx + 1}: <b>{money(link.amount)}</b> · <span className="mono">{link.receiver_user_id || "—"}</span>
                                          <br />
                                          <small className="mono" style={{ color: "var(--text-muted)" }}>Wallet: {link.receiver_wallet || "Unavailable"}</small>
                                        </span>
                                      ))}
                                    </div>
                                  ) : (
                                    <div className="pg-ph-simulation-note">
                                      <Icon name="clock" size={16} />
                                      <div>
                                        <strong>Waiting for link assignment</strong>
                                        <small>Recipient details appear after the full 20 USDT is assigned.</small>
                                      </div>
                                    </div>
                                  )}
                                </div>
                                <div className="pg-ph-payment-action-stack">
                                  {request.paymentDeadline && (
                                    <div className={`pg-ph-payment-timer${graceActive ? " is-grace-period" : ""}`}>
                                      <span>{phaseLabel}{graceActive && <b className="pg-ph-grace-tag">GRACE</b>}</span>
                                      <strong>{remaining > 0 ? countdown : "EXPIRED"}</strong>
                                      <small>{phaseDescription}</small>
                                    </div>
                                  )}
                                  {first && request.paymentDeadline && remaining > 0 && (
                                    <button
                                      type="button"
                                      className="pg-gold-button pg-ph-send-button"
                                      disabled={smartAccountBusy || !walletAddress || !isWalletConnected}
                                      onClick={async () => {
                                        if (await ensureWalletReadyForAction()) {
                                          setPhSendRequest({
                                            id: request.id,
                                            amount: 20,
                                            links: activeLinks.map((link) => ({ amount: Number(link.amount), address: link.receiver_wallet }))
                                          });
                                        }
                                      }}
                                    >
                                      Send 20 USDT
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })()}
                          {request.status === "EXPIRED" && (
                            <div className="pg-ph-simulation-note">
                              <Icon name="clock" size={16} />
                              <div>
                                <strong>PH request expired — PIN burned</strong>
                                <small>{request.zeroStreakNoGrace ? "The 12:00 AM IST midnight cutoff passed without payment. This PIN is burned." : "The payment deadline passed. This PIN cannot be reused or transferred."}</small>
                              </div>
                            </div>
                          )}
                        </article>
                      );
                    }) : (
                      <div className="pg-empty-state">
                        <span><Icon name="shield" size={25} /></span>
                        <b>{phRequests.length ? "No requests in this category" : "No PH requests yet"}</b>
                      </div>
                    )}
                  </div>
                  <Pagination page={phActivityPage} total={visiblePHRequests.length} onChange={setPhActivityPage} />
                </>
              )}

              {phTab === "History" && (
                <div className="pg-rn-stack">
                  <div className="between">
                    <div>
                      <h3 className="pg-rn-h3">Completed PH History</h3>
                      <p className="pg-subheading">Completed PH requests with their assigned GH recipient and payment reference.</p>
                    </div>
                    <div className="row">
                      <span className="pg-demo-tag">{phHistoryRows.length} RECORDS</span>
                      <select aria-label="Sort PH history" value={pinWalletHistorySort} onChange={(e) => setPinWalletHistorySort(e.target.value)}>
                        <option value="desc">Newest first</option>
                        <option value="asc">Oldest first</option>
                      </select>
                    </div>
                  </div>
                  {phHistoryRows.length ? (
                    <div className="table-scroll pg-ph-history-table-wrap">
                      <table className="pg-table pg-ph-history-table">
                        <thead>
                          <tr>
                            <th>Sr. No.</th>
                            <th>PH ID</th>
                            <th>Amount</th>
                            <th>Date &amp; Time (IST)</th>
                            <th>Transaction Hash</th>
                            <th>Status</th>
                            <th>GH Recipient Details</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pagedPHHistoryRows.map((row, index) => {
                            const recipients = Array.isArray(row.gh_recipients) ? row.gh_recipients : [];
                            const txHash = row.payment_tx_hash || "";
                            return (
                              <tr key={row.ph_id}>
                                <td>{(phHistoryPage - 1) * PAGE_SIZE + index + 1}</td>
                                <td className="mono">{row.ph_id}</td>
                                <td className="mono">{money(row.amount)}</td>
                                <td>{formatPHDate(row.payment_sent_at)}</td>
                                <td>
                                  {isBscScanHash(txHash) ? (
                                    <a className="mono" href={`${PEERGOLD_EXPLORER_URL}/tx/${txHash}`} target="_blank" rel="noopener noreferrer" title="Open transaction on BscScan">
                                      {shortWalletValue(txHash)} <Icon name="arrow-up-right" size={12} />
                                    </a>
                                  ) : (
                                    <span style={{ color: "var(--text-muted)", fontSize: "0.74rem" }}>
                                      {row.metadata?.practiceMode ? "No transaction hash" : "Not available"}
                                    </span>
                                  )}
                                </td>
                                <td><span className="pg-ph-status status-complete"><i />Completed</span></td>
                                <td>
                                  <button
                                    type="button"
                                    className="pg-ghr-view-btn"
                                    onClick={() => setPhRecipientsModal({ phId: row.ph_id, amount: row.amount, recipients })}
                                  >
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                                      <circle cx="12" cy="12" r="3" />
                                    </svg>
                                    <span>View</span>
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="pg-empty-state">
                      <b>No successful PH records yet</b>
                    </div>
                  )}
                  <Pagination page={phHistoryPage} total={phHistoryRows.length} onChange={setPhHistoryPage} />
                </div>
              )}

              {phRecipientsModal && createPortal((
                <div className="pg-ghr-modal-backdrop" onClick={() => setPhRecipientsModal(null)}>
                  <div className="pg-ghr-modal" role="dialog" aria-modal="true" aria-labelledby="pg-ph-recip-title" onClick={(e) => e.stopPropagation()}>
                    <div className="pg-ghr-modal-head">
                      <div>
                        <div className="pg-ghr-modal-title-row">
                          <Icon name="handshake" size={16} />
                          <h3 id="pg-ph-recip-title">GH Recipient Details</h3>
                        </div>
                        <div className="pg-ghr-modal-meta mono">
                          <span>PH: <b>{phRecipientsModal.phId}</b></span>
                          <span>Total: <b className="pg-ghr-amount">{money(phRecipientsModal.amount || 20)}</b></span>
                        </div>
                      </div>
                      <button type="button" className="pg-ghr-modal-close" aria-label="Close recipient details" onClick={() => setPhRecipientsModal(null)}>
                        <Icon name="close" size={15} />
                      </button>
                    </div>

                    <div className="pg-ghr-table-scroll">
                      <table className="pg-ghr-table">
                        <thead>
                          <tr>
                            <th>#</th>
                            <th>GH User ID</th>
                            <th>Amount</th>
                            <th>Wallet Address</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(phRecipientsModal.recipients || []).length ? (phRecipientsModal.recipients || []).map((r, i) => (
                            <tr key={`${r.linkId || r.ghUserId}-${i}`}>
                              <td className="mono">{i + 1}</td>
                              <td className="mono">{r.ghUserId || "—"}</td>
                              <td className="mono pg-ghr-amount">{money(r.amount || 10)}</td>
                              <td className="mono">
                                {r.walletAddress ? (
                                  <button type="button" className="pg-ph-copy-link" onClick={() => copyGhWallet(r.walletAddress)} title="Click to copy wallet address">
                                    {shortWalletValue(r.walletAddress)} <Icon name="copy" size={12} />
                                    {copiedWalletAddress === r.walletAddress ? <small>Copied</small> : null}
                                  </button>
                                ) : "—"}
                              </td>
                            </tr>
                          )) : (
                            <tr><td colSpan={4} className="pg-ghr-table-empty">Recipient details pending.</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>

                    <div className="pg-ghr-modal-foot">
                      <span className="pg-ghr-modal-note">Each 10 USDT GH link is listed separately.</span>
                      <button type="button" className="pg-ghr-view-btn" onClick={() => setPhRecipientsModal(null)}>Close</button>
                    </div>
                  </div>
                </div>
              ), document.querySelector(".pg-shell") || document.body)}

              {phMessage && <p className="pg-wallet-message" role="status">{phMessage}</p>}
            </HaloShell>

            {phSendRequest && createPortal((() => {
              const isBatchMode = phSendRequest.mode === "batch";
              const phCount = isBatchMode ? Math.max(1, phSendRequest.phRequestIds?.length || 1) : 1;
              const phTotalVal = Number(phSendRequest.amount || phCount * 20);
              const phBal = Number(mockUsdtBalance || 0);
              const phSufficient = phBal >= phTotalVal;
              const phShortfall = Math.max(0, phTotalVal - phBal);
              const phMeterWidth = !phSufficient
                ? "100%"
                : `${Math.min(100, Math.max(4, phBal > 0 ? (phTotalVal / phBal) * 100 : 4)).toFixed(1)}%`;
              const phWallet = connectedWalletAddress || walletAddress || "";
              const activeTxHash = isBatchMode
                ? String(pendingPhBatchConfirmation?.txHash || "").trim()
                : String((pendingPhConfirmation && pendingPhConfirmation.id === phSendRequest.id ? pendingPhConfirmation.txHash : "") || "").trim();
              const isAutoVerifying = Boolean(activeTxHash) || phVerifyStep > 0;
              const currentStep = activeTxHash ? 3 : phVerifyStep;
              const beamPct = currentStep >= 3 ? "92%" : currentStep === 2 ? "56%" : "22%";

              const phStepClass = (num) => {
                if (currentStep > num) return "pg-ps-track-step is-done";
                if (currentStep === num) return "pg-ps-track-step is-active";
                return "pg-ps-track-step";
              };
              const phStepCheck = (num) => currentStep > num ? (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : null;

              return (
                <div
                  className="pg-modal-backdrop pg-pin-purchase-backdrop pg-ps-backdrop"
                  onClick={() => { if (!smartAccountBusy && !isAutoVerifying) setPhSendRequest(null); }}
                >
                  <div
                    className="pg-ps-modal pg-phv-modal"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="pg-ph-send-title"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {!isAutoVerifying ? (
                      <section className="pg-ps-view">
                        <div className="pg-ps-modal-header">
                          <div className="pg-ps-eyebrow">PH Transfer Summary</div>
                          <h2 className="pg-ps-modal-title" id="pg-ph-send-title">
                            {isBatchMode ? "Confirm Send All PH" : "Confirm PH Send"}
                          </h2>
                        </div>

                        <div className="pg-ps-grouped-card">
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">{isBatchMode ? "Total PH Count" : "PH Quantity"}</span>
                            <span className="pg-ps-gc-val pg-ps-tabular">{phCount} PH{phCount > 1 ? "s" : ""}</span>
                          </div>
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">Network</span>
                            <span className="pg-ps-gc-val">
                              <BnbChainIcon size={15} />
                              <span>BNB Smart Chain</span>
                            </span>
                          </div>
                          <div className="pg-ps-gc-row pg-ps-gc-total">
                            <span className="pg-ps-gc-total-label">Total Value</span>
                            <span className="pg-ps-gc-total-val pg-ps-tabular">
                              <UsdtCoinIcon size={19} />
                              <span>{formatUsdtAmount(phTotalVal)} USDT</span>
                            </span>
                          </div>
                        </div>

                        <div className={`pg-ps-wallet-card ${phSufficient ? "" : "is-insufficient"}`}>
                          <div className="pg-ps-wallet-top">
                            <div className="pg-ps-wallet-eyebrow">Available USDT Balance</div>
                            <span className={`pg-ps-status-line ${phSufficient ? "" : "is-error"}`}>
                              <span className="pg-ps-status-dot" />
                              <span>{phSufficient ? "Sufficient balance" : "Insufficient balance"}</span>
                            </span>
                          </div>

                          <div className="pg-ps-wallet-bal pg-ps-tabular">
                            <span>{formatUsdtAmount(phBal)}</span>
                            <span className="pg-ps-unit">USDT</span>
                            {!phSufficient && (
                              <span className="pg-ps-shortfall-note">Shortfall: {formatUsdtAmount(phShortfall)} USDT</span>
                            )}
                          </div>

                          <div className="pg-ps-meter-track" aria-hidden="true">
                            <div
                              className="pg-ps-meter-fill"
                              style={{
                                width: phMeterWidth,
                                background: phSufficient
                                  ? "linear-gradient(90deg, #10B981, #34D399)"
                                  : "linear-gradient(90deg, #EF4444, #F87171)"
                              }}
                            />
                          </div>

                          <div className="pg-ps-wallet-divider" />

                          <div className="pg-ps-wallet-addr-row">
                            <span className="pg-ps-wallet-addr-label">Connected Wallet</span>
                            <div className="pg-ps-wallet-addr-right">
                              <span className="pg-ps-addr-pill" title={phWallet || "Not connected"}>
                                <span className="pg-ps-addr-dot" />
                                <span className="pg-ps-addr-text">{shortAddress(phWallet)}</span>
                              </span>
                              <button
                                type="button"
                                className={`pg-ps-inline-icon-btn ${pinCopiedKey === "ph-wallet" ? "is-copied" : ""}`}
                                title="Copy wallet address"
                                aria-label="Copy wallet address"
                                disabled={!phWallet}
                                onClick={() => copyPinField("ph-wallet", phWallet, "Wallet address copied!")}
                              >
                                {pinCopiedKey === "ph-wallet" ? (
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="20 6 9 17 4 12" />
                                  </svg>
                                ) : (
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                  </svg>
                                )}
                              </button>
                            </div>
                          </div>
                        </div>

                        <p className="pg-ps-info-text">
                          Confirm to open your connected wallet and approve the USDT transfer. Verification completes automatically on BNB Smart Chain.
                        </p>

                        <div className="pg-ps-callout" role={phMessage ? "status" : undefined}>
                          {phMessage || (isBatchMode ? `Ready to execute ${phCount} PH request${phCount > 1 ? "s" : ""} in one secure wallet transaction.` : "Review the amount and confirm to send your PH transfer.")}
                        </div>

                        <div className="pg-ps-btn-row">
                          <button
                            type="button"
                            className="pg-ps-btn-cancel"
                            onClick={() => setPhSendRequest(null)}
                            disabled={smartAccountBusy}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="pg-ps-btn-gold"
                            onClick={confirmBlockchainPHSend}
                            disabled={smartAccountBusy || !phSufficient}
                          >
                            {smartAccountBusy ? "Processing…" : !phSufficient ? "Insufficient USDT" : isBatchMode ? "Send All PH" : `Send ${formatUsdtAmount(phTotalVal)} USDT`}
                          </button>
                        </div>
                      </section>
                    ) : (
                      <section className="pg-ps-view pg-ps-verify-center">
                        <div className="pg-phv-stage" aria-hidden="true">
                          <span className="pg-phv-sonar" />
                          <span className="pg-phv-sonar is-delayed" />
                          <div className="pg-phv-reticle" />
                          <div className="pg-phv-sweep" />
                          <div className="pg-phv-core">
                            <UsdtCoinIcon size={44} style={{ filter: "drop-shadow(0 6px 16px rgba(38,161,123,0.52))" }} />
                          </div>
                        </div>

                        <div className="pg-ps-eyebrow">BNB Smart Chain · Live Verification</div>
                        <h2 className="pg-ps-modal-title pg-ps-verify-title" id="pg-ph-send-title">
                          {currentStep === 1 ? "Preparing Authorization..." : currentStep === 2 ? "Confirming in Wallet..." : "Verifying On-Chain..."}
                        </h2>

                        <div className="pg-ps-verify-pill pg-ps-mono">
                          {phCount} PH{phCount > 1 ? "s" : ""} · {formatUsdtAmount(phTotalVal)} USDT · BNB Smart Chain
                        </div>

                        <div className="pg-phv-beam-wrap" aria-hidden="true">
                          <div className="pg-phv-beam-track">
                            <div className="pg-phv-beam-fill" style={{ width: beamPct }} />
                          </div>
                          <div className="pg-phv-beam-labels">
                            <span className={currentStep >= 1 ? "is-on" : ""}>Authorize</span>
                            <span className={currentStep >= 2 ? "is-on" : ""}>Confirm</span>
                            <span className={currentStep >= 3 ? "is-on" : ""}>Verify</span>
                          </div>
                        </div>

                        <div className="pg-ps-tracker" role="status" aria-live="polite">
                          <div className={phStepClass(1)}>
                            <span className="pg-ps-step-ind">{phStepCheck(1)}</span>
                            <span className="pg-ps-step-text">Preparing secure PH authorization</span>
                          </div>
                          <div className={phStepClass(2)}>
                            <span className="pg-ps-step-ind">{phStepCheck(2)}</span>
                            <span className="pg-ps-step-text">Confirming transfer in wallet</span>
                          </div>
                          <div className={phStepClass(3)}>
                            <span className="pg-ps-step-ind">{phStepCheck(3)}</span>
                            <span className="pg-ps-step-text">Verifying transfer on BNB Smart Chain</span>
                          </div>
                        </div>

                        {activeTxHash && (
                          <a
                            className="pg-ps-tx-track-link pg-ps-mono"
                            href={`${PEERGOLD_EXPLORER_URL}/tx/${activeTxHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            TX: {shortAddress(activeTxHash)} ↗
                          </a>
                        )}

                        {phMessage && <p className="pg-ps-verify-note">{phMessage}</p>}
                      </section>
                    )}
                  </div>
                </div>
              );
            })(), document.querySelector(".pg-shell") || document.body)}
          </>
        )}

        {/* GH ACTIVITY PAGE */}
        {page === "GH Activity" && !activePersonalisation?.pages?.ghActivity?.enabled && (
          <HaloShell halo="imperial-dual" className="pg-gh-activity-page" innerClassName="pg-rn-stack pg-rn-stack-lg" sweep aria-labelledby="pg-gh-activity-title">
            <div className="between">
              <div className="row" style={{ gap: 12 }}>
                <CrownBadge><Icon name="clock" size={22} /></CrownBadge>
                <div>
                  <p className="pg-eyebrow">GET HELP TRACKER</p>
                  <h2 id="pg-gh-activity-title" className="pg-rn-h2">GH Activity</h2>
                  <p className="pg-subheading">Track GH entitlements released after successful PH streak completion.</p>
                </div>
              </div>
            </div>

            <div className="pg-rn-grid-3">
              <div className="inset-panel">
                <p className="pg-eyebrow">ACTIVE GH</p>
                <div className="mono" style={{ fontSize: "1.4rem", fontWeight: 800 }}>{ghActivity.length}</div>
                <small style={{ color: "var(--text-muted)" }}>Upcoming · Due · Matched</small>
              </div>
              <div className="inset-panel">
                <p className="pg-eyebrow">COMPLETED GH</p>
                <div className="mono" style={{ fontSize: "1.4rem", fontWeight: 800, color: "#34D399" }}>{ghHistory.length}</div>
                <small style={{ color: "var(--text-muted)" }}>Verified payment records</small>
              </div>
              <div className="inset-panel">
                <p className="pg-eyebrow">GH RELEASE RULE</p>
                <div className="mono" style={{ fontSize: "1.4rem", fontWeight: 800, color: "#FFBA2B" }}>12–24h</div>
                <small style={{ color: "var(--text-muted)" }}>After successful streak PH completion</small>
              </div>
            </div>

            <div className="pg-ghr-shell">
              <div className="pg-ghr-head">
                <div className="pg-ghr-head-left">
                  <span className="pg-ghr-head-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="12 2 2 7 12 12 22 7 12 2" />
                      <polyline points="2 12 12 17 22 12" />
                      <polyline points="2 17 12 22 22 17" />
                    </svg>
                  </span>
                  <div>
                    <h3 className="pg-ghr-title">GH Records</h3>
                    <p className="pg-ghr-sub">Track GH by group, assign, amount, received date and status.</p>
                  </div>
                </div>
                <div className="pg-gh-tabs seg" role="tablist" aria-label="GH activity views">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ghView === "Active"}
                    className={ghView === "Active" ? "is-active" : ""}
                    onClick={() => { setGhView("Active"); setGhActivePage(1); }}
                  >
                    ACTIVE <b>{ghActivity.length}</b>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={ghView === "History"}
                    className={ghView === "History" ? "is-active" : ""}
                    onClick={() => { setGhView("History"); setGhHistoryPage(1); }}
                  >
                    HISTORY <b>{ghHistory.length}</b>
                  </button>
                </div>
              </div>

              {(() => {
                const isActiveTab = ghView === "Active";
                const list = isActiveTab ? ghActivity : ghHistory;
                const pagedList = isActiveTab ? pagedGhActivity : pagedGhHistory;
                const currentPage = isActiveTab ? ghActivePage : ghHistoryPage;
                const setCurrentPage = isActiveTab ? setGhActivePage : setGhHistoryPage;

                if (!list.length) {
                  return (
                    <div className="pg-gh-empty-state">
                      <span><Icon name={isActiveTab ? "calendar-check" : "history"} size={24} /></span>
                      <strong>{isActiveTab ? "No active GH schedules" : "No completed GH yet"}</strong>
                    </div>
                  );
                }

                return (
                  <>
                    <div className="pg-ghr-scroll">
                      <div className="pg-ghr-list">
                        {pagedList.map((row, index) => {
                          const serial = String(row.recordNumber ?? ((currentPage - 1) * PAGE_SIZE + index + 1));
                          const statusKey = String(row.status || "PENDING").toUpperCase();
                          const isCompleted = statusKey === "COMPLETED";
                          const isMatched = statusKey === "MATCHED" || statusKey === "PARTIAL";
                          const statusClass = isCompleted ? "is-completed" : isMatched ? "is-matched" : "is-pending";
                          const statusLabel = isCompleted ? "Completed" : statusKey === "PARTIAL" ? "Partial" : statusKey === "MATCHED" ? "Matched" : "Pending";
                          const displayGhId = row.masterGhId || row.id || "—";
                          const displayPhId = row.phId || "—";
                          const receivedDisplay = formatDateTimeNoTz(isCompleted ? (row.completedAt || row.receivedAt) : row.receivedAt);
                          const releasedDisplay = formatDateTimeNoTz(row.createdAt || row.dueAt);
                          return (
                            <article className={`pg-ghr-card ${statusClass}`} key={`${row.id}-${row.phId}-${index}`}>
                              <span className="pg-ghr-num mono">{serial}</span>

                              <div className="pg-ghr-panel">
                                <div className="pg-ghr-row-top">
                                  <div className="pg-ghr-cell pg-ghr-streak-cell">
                                    <span className="pg-ghr-flame" aria-hidden="true"><FlameIcon size={14} /></span>
                                    <strong>{row.streakBased ? (row.groupNumber ? `Group ${row.groupNumber} · GH #${row.groupGhNumber || row.sourceStreakNumber || "—"}` : `GH #${row.groupGhNumber || row.sourceStreakNumber || "—"}`) : "GH Record"}</strong>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-cell pg-ghr-ph-cell">
                                    <svg className="pg-ghr-ic pg-ghr-ic-gold" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                      <circle cx="12" cy="12" r="10" />
                                      <polyline points="12 6 12 12 16 14" />
                                    </svg>
                                    <div className="pg-ghr-ph-stack">
                                      <small className="pg-ghr-ph-date">Released</small>
                                      <span className="pg-ghr-ph-id mono">{releasedDisplay}</span>
                                    </div>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-cell pg-ghr-ghid-cell">
                                    <svg className="pg-ghr-ic pg-ghr-ic-cyan" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                      <polygon points="12 2 2 7 12 12 22 7 12 2" />
                                      <polyline points="2 12 12 17 22 12" />
                                      <polyline points="2 17 12 22 22 17" />
                                    </svg>
                                    <span className="pg-ghr-gh-id mono">{displayGhId}</span>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-cell pg-ghr-status-cell">
                                    <span className={`pg-ghr-status ${statusClass}`}>
                                      {isCompleted ? (
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                                          <circle cx="12" cy="12" r="10" />
                                          <polyline points="8.5 12.5 11 15 16 9.5" />
                                        </svg>
                                      ) : (
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                          <circle cx="12" cy="12" r="10" />
                                          <polyline points="12 6 12 12 16 14" />
                                        </svg>
                                      )}
                                      <span>{statusLabel}</span>
                                    </span>
                                  </div>
                                </div>

                                <div className="pg-ghr-hdiv" aria-hidden="true" />

                                <div className="pg-ghr-row-bottom">
                                  <div className="pg-ghr-metric">
                                    <svg className="pg-ghr-ic pg-ghr-ic-violet" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                      <circle cx="12" cy="8" r="4" />
                                      <path d="M5 20a7 7 0 0 1 14 0" />
                                    </svg>
                                    <div>
                                      <small>GH Assign</small>
                                      <strong>{row.assignLabel || (isCompleted ? "Completed" : "Waiting")}</strong>
                                    </div>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-metric">
                                    <svg className="pg-ghr-ic pg-ghr-ic-white" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                      <ellipse cx="12" cy="5" rx="8" ry="3" />
                                      <path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
                                      <path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
                                    </svg>
                                    <div>
                                      <small>GH Amount</small>
                                      <strong className="mono pg-ghr-amount">{Number(row.amount || 0).toFixed(2)} USDT</strong>
                                    </div>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-metric">
                                    <svg className="pg-ghr-ic pg-ghr-ic-violet" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                      <rect x="3" y="4" width="18" height="18" rx="3" />
                                      <line x1="16" y1="2" x2="16" y2="6" />
                                      <line x1="8" y1="2" x2="8" y2="6" />
                                      <line x1="3" y1="10" x2="21" y2="10" />
                                    </svg>
                                    <div>
                                      <small>Received Date</small>
                                      <strong className="pg-ghr-date">{receivedDisplay}</strong>
                                    </div>
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                className="pg-ghr-view-btn"
                                onClick={() => setGhDetailsRow(row)}
                              >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                                <span>View Details</span>
                              </button>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                    <Pagination page={currentPage} total={list.length} onChange={setCurrentPage} />
                  </>
                );
              })()}
            </div>

            {ghMessage && <p className="pg-wallet-message" role="status">{ghMessage}</p>}
            <p className="pg-notice">
              <Icon name="shield" size={15} /> GH eligibility is linked to verified PH streak completion. New GH entitlements follow the seven-day initial PH streak and six-success release cycle.
            </p>
          </HaloShell>
        )}

        {/* MY TEAM PAGE */}
        {page === "My Team" && !activePersonalisation?.pages?.myTeam?.enabled && (
          <div className="pg-team-page">
            {teamError && <p className="pg-wallet-message" role="alert">{teamError}</p>}

            <HaloShell halo="indigo-saffron" innerClassName="pg-rn-stack" >
              <div className="between" style={{ gap: 10 }}>
                <div>
                  <p className="pg-eyebrow">NETWORK OVERVIEW</p>
                  <h2 className="pg-rn-h2">My team</h2>
                  <p className="pg-subheading">Track your downline, level unlock progress and Level Income.</p>
                </div>
                <button type="button" className="pg-admin-outline" onClick={() => loadTeamOverview(true)}>Refresh</button>
              </div>

              <div className="pg-rn-grid-3">
                <div className="inset-panel">
                  <p className="pg-eyebrow">DIRECT MEMBERS</p>
                  <div className="mono" style={{ fontSize: "1.4rem", fontWeight: 800 }}>{teamOverview.team.directMembers}</div>
                  <small style={{ color: "var(--text-muted)" }}>Personally referred members</small>
                </div>
                <div className="inset-panel">
                  <p className="pg-eyebrow">TOTAL DOWNLINE</p>
                  <div className="mono" style={{ fontSize: "1.4rem", fontWeight: 800 }}>{teamOverview.team.totalMembers}</div>
                  <small style={{ color: "var(--text-muted)" }}>Members across 10 levels</small>
                </div>
                <div className="inset-panel">
                  <p className="pg-eyebrow">ACTIVE MEMBERS</p>
                  <div className="mono" style={{ fontSize: "1.4rem", fontWeight: 800, color: "#34D399" }}>{teamOverview.team.activeMembers}</div>
                  <small style={{ color: "var(--text-muted)" }}>Currently active team</small>
                </div>
                <div className="inset-panel">
                  <p className="pg-eyebrow">LEVELS UNLOCKED</p>
                  <div className="mono" style={{ fontSize: "1.4rem", fontWeight: 800, color: "#FFBA2B" }}>{teamOverview.team.unlockedLevels}/10</div>
                </div>
                <div className="inset-panel">
                  <p className="pg-eyebrow">TODAY'S LEVEL INCOME</p>
                  <div className="mono" style={{ fontSize: "1.4rem", fontWeight: 800 }}>{money(teamOverview.income.today_income || 0)}</div>
                  <small style={{ color: "var(--text-muted)" }}>Level Income credits today</small>
                </div>
                <div className="inset-panel">
                  <p className="pg-eyebrow">TOTAL LEVEL INCOME</p>
                  <div className="mono" style={{ fontSize: "1.4rem", fontWeight: 800, color: "#FFBA2B" }}>{money(teamOverview.income.total_income || 0)}</div>
                  <small style={{ color: "var(--text-muted)" }}>All-time Level Income credits</small>
                </div>
              </div>
            </HaloShell>

            <HaloShell halo="saffron-dominant" innerClassName="pg-rn-stack" sweep sweepDelay="sweep-d1">
              <div className="between">
                <div>
                  <p className="pg-eyebrow">WORKING INCOME</p>
                  <div className="row" style={{ gap: 8, alignItems: "center" }}>
                    <h3 className="pg-rn-h2" style={{ margin: 0 }}>Working Income Withdrawal</h3>
                    <button
                      type="button"
                      className={`pg-streak-info-btn ${workingIncomeInfoOpen ? "is-open" : ""}`}
                      aria-label="Working income withdrawal info"
                      aria-expanded={workingIncomeInfoOpen}
                      title="More information"
                      onClick={() => setWorkingIncomeInfoOpen((open) => !open)}
                    >
                      i
                    </button>
                  </div>
                  <p className="pg-subheading">Every 20 USDT of eligible income unlocks one working GH request.</p>
                </div>
                <span className="pg-demo-tag">20 USDT / REQUEST</span>
              </div>
              {workingIncomeInfoOpen && (
                <div className="inset-panel" style={{ fontSize: "0.78rem", color: "var(--text-muted)", lineHeight: 1.45 }}>
                  Admin Link Swap splits each 20 USDT Working Income GH request into two 10 USDT GH records. PH-linked streak GH entitlements are tracked separately in GH Activity.
                </div>
              )}
              <div className="pg-rn-grid-4">
                <div className="inset-panel">
                  <p className="pg-eyebrow">TOTAL WORKING INCOME</p>
                  <div className="mono" style={{ fontSize: "1.25rem", fontWeight: 800 }}>{money(teamOverview.workingIncome?.earned || 0)}</div>
                </div>
                <div className="inset-panel">
                  <p className="pg-eyebrow">USED / REQUESTED</p>
                  <div className="mono" style={{ fontSize: "1.25rem", fontWeight: 800 }}>{money(teamOverview.workingIncome?.used || 0)}</div>
                </div>
                <div className="inset-panel">
                  <p className="pg-eyebrow">AVAILABLE</p>
                  <div className="mono" style={{ fontSize: "1.25rem", fontWeight: 800, color: "#34D399" }}>{money(teamOverview.workingIncome?.available || 0)}</div>
                </div>
                <div className="inset-panel">
                  <p className="pg-eyebrow">ELIGIBLE GH REQ</p>
                  <div className="mono" style={{ fontSize: "1.25rem", fontWeight: 800, color: "#FFBA2B" }}>{teamOverview.workingIncome?.eligibleRequests || 0}</div>
                </div>
              </div>
              <form className="inset-panel between" onSubmit={createGHRequest}>
                <div className="row" style={{ gap: 12 }}>
                  <label className="pg-eyebrow" htmlFor="gh-quantity" style={{ margin: 0 }}>GH REQUESTS</label>
                  <input
                    id="gh-quantity"
                    type="number"
                    min="1"
                    max={Math.max(1, teamOverview.workingIncome?.eligibleRequests || 1)}
                    step="1"
                    style={{ width: 92 }}
                    value={ghQuantity}
                    onChange={(e) => setGhQuantity(Math.max(1, Number(e.target.value) || 1))}
                  />
                  <small style={{ color: "var(--text-muted)" }}>Max eligible: {teamOverview.workingIncome?.eligibleRequests || 0}</small>
                </div>
                <div className="row" style={{ gap: 12 }}>
                  <span className="mono" style={{ fontWeight: 800, color: "#FFBA2B" }}>{money(Number(ghQuantity) * 20)}</span>
                  <button type="submit" className="pg-gold-button" disabled={!(teamOverview.workingIncome?.eligibleRequests > 0) || ghQuantity > (teamOverview.workingIncome?.eligibleRequests || 0)}>
                    Request GH
                  </button>
                </div>
              </form>
              {ghMessage && <p className="pg-wallet-message" role="status">{ghMessage}</p>}
            </HaloShell>

            <HaloShell halo="imperial-dual" innerClassName="pg-rn-stack">
              <div>
                <p className="pg-eyebrow">10-LEVEL NETWORK</p>
                <h3 className="pg-rn-h2">Team Chart</h3>
              </div>
              {teamLoading && !teamOverviewLoadedRef.current ? (
                <p className="pg-notice">Loading your downline...</p>
              ) : !teamOverviewLoadedRef.current && teamError ? (
                <p className="pg-notice">{teamError}</p>
              ) : (
                <div className="table-scroll pg-team-chart-scroll" aria-label="Scrollable 10-level team chart">
                  <table className="pg-table pg-team-chart-table">
                    <thead>
                      <tr>
                        <th className="pg-team-chart-sticky">Level</th>
                        <th>Total Members</th>
                        <th>Active Members</th>
                        <th>PH Qty</th>
                        <th>Total PH (USDT)</th>
                        <th>Level Income Earned (USDT)</th>
                        <th>View</th>
                      </tr>
                    </thead>
                    <tbody>
                      {teamOverview.team.levels.map((level) => (
                        <tr key={level.level}>
                          <td className="pg-team-chart-sticky"><span className="pg-team-chart-level">L{level.level}</span></td>
                          <td>{level.memberCount}</td>
                          <td>{level.activeMembers}</td>
                          <td>{level.totalPHQty || 0}</td>
                          <td className="pg-team-chart-ph">{money(level.totalPH || 0)}</td>
                          <td className="pg-team-chart-income">{money(level.levelIncome || 0)}</td>
                          <td><button type="button" className="pg-team-chart-view" onClick={() => openTeamMemberReport(level.level)}>VIEW</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </HaloShell>

            <HaloShell halo="indigo-saffron" innerClassName="pg-rn-stack">
              <div>
                <h3 className="pg-rn-h2">Level Income History</h3>
                <p className="pg-subheading">Detailed records of Level Income credited to your account.</p>
              </div>
              <div className="table-scroll pg-team-chart-scroll">
                <table className="pg-table pg-team-chart-table">
                  <thead><tr><th>Member Name</th><th>Level</th><th>PH Qty</th><th>PH Value</th><th>Date &amp; Time</th><th>Income Credited (USDT)</th></tr></thead>
                  <tbody>
                    {pagedIncomeHistory.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <strong>{row.source_member_name || row.metadata?.sourceMemberName || "Member"}</strong>
                          <small className="pg-admin-subline mono" style={{ display: "block", fontSize: "0.66rem", opacity: 0.78, marginTop: 2 }}>{row.source_member_user_id || row.metadata?.sourceMemberId || "—"}</small>
                        </td>
                        <td>Level {row.metadata?.level || row.metadata?.generation || "—"}</td>
                        <td>{row.ph_quantity || 1}</td>
                        <td className="mono">{money(row.ph_value || row.metadata?.phAmount || row.metadata?.baseAmount || 0)}</td>
                        <td>{formatPHDate(row.earned_at)}</td>
                        <td className="pg-team-chart-income">{money(row.amount)}</td>
                      </tr>
                    ))}
                    {!filteredIncomeHistory.length && <tr className="pg-history-empty-row"><td colSpan={6}>No Level Income records yet.</td></tr>}
                  </tbody>
                </table>
              </div>
              <Pagination page={incomeHistoryPage} total={incomeHistoryTotal} onChange={setIncomeHistoryPage} />
            </HaloShell>

            <HaloShell halo="indigo-saffron" className="pg-section-block" innerClassName="pg-rn-stack">
            <div className="pg-ghr-shell">
              <div className="pg-ghr-head">
                <div className="pg-ghr-head-left">
                  <span className="pg-ghr-head-icon" aria-hidden="true">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <polygon points="12 2 2 7 12 12 22 7 12 2" />
                      <polyline points="2 12 12 17 22 12" />
                      <polyline points="2 17 12 22 22 17" />
                    </svg>
                  </span>
                  <div>
                    <h3 className="pg-ghr-title">Working Income Withdrawal History</h3>
                    <p className="pg-ghr-sub">Each 20 USDT GH request is shown as 1 card with 2 split payment records in View Details.</p>
                  </div>
                </div>
                <div className="pg-gh-tabs seg" role="tablist" aria-label="Working income GH views">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={workingGhView === "Active"}
                    className={workingGhView === "Active" ? "is-active" : ""}
                    onClick={() => { setWorkingGhView("Active"); setWorkingGhActivePage(1); }}
                  >
                    ACTIVE <b>{workingGhActivity.length}</b>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={workingGhView === "History"}
                    className={workingGhView === "History" ? "is-active" : ""}
                    onClick={() => { setWorkingGhView("History"); setWorkingIncomeHistoryPage(1); }}
                  >
                    HISTORY <b>{workingGhHistory.length}</b>
                  </button>
                </div>
              </div>

              {(() => {
                const isActiveTab = workingGhView === "Active";
                const list = isActiveTab ? workingGhActivity : workingGhHistory;
                const currentPage = isActiveTab ? workingGhActivePage : workingIncomeHistoryPage;
                const setCurrentPage = isActiveTab ? setWorkingGhActivePage : setWorkingIncomeHistoryPage;
                const sortedList = [...list].sort((a, b) =>
                  new Date((isActiveTab ? b.createdAt : (b.completedAt || b.createdAt)) || 0) -
                  new Date((isActiveTab ? a.createdAt : (a.completedAt || a.createdAt)) || 0)
                );
                const pagedList = sortedList.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

                if (!sortedList.length) {
                  return (
                    <div className="pg-gh-empty-state">
                      <span><Icon name={isActiveTab ? "calendar-check" : "history"} size={24} /></span>
                      <strong>{isActiveTab ? "No active Working Income GH requests" : "No completed Working Income GH yet"}</strong>
                    </div>
                  );
                }

                return (
                  <>
                    <div className="pg-ghr-scroll">
                      <div className="pg-ghr-list">
                        {pagedList.map((row, index) => {
                          const serial = String(row.recordNumber ?? ((currentPage - 1) * PAGE_SIZE + index + 1));
                          const statusKey = String(row.status || "PENDING").toUpperCase();
                          const isCompleted = statusKey === "COMPLETED";
                          const isMatched = statusKey === "MATCHED" || statusKey === "PARTIAL";
                          const statusClass = isCompleted ? "is-completed" : isMatched ? "is-matched" : "is-pending";
                          const statusLabel = isCompleted ? "Completed" : statusKey === "PARTIAL" ? "Partial" : statusKey === "MATCHED" ? "Matched" : "Pending";
                          const displayGhId = row.masterGhId || row.id || "—";
                          const receivedDisplay = formatDateTimeNoTz(isCompleted ? (row.completedAt || row.receivedAt) : row.receivedAt);
                          const requestedDisplay = row.createdAt ? formatDateTimeNoTz(row.createdAt) : "";
                          return (
                            <article className={`pg-ghr-card ${statusClass}`} key={`wi-${row.id}-${index}`}>
                              <span className="pg-ghr-num mono">{serial}</span>

                              <div className="pg-ghr-panel">
                                <div className="pg-ghr-row-top">
                                  <div className="pg-ghr-cell pg-ghr-streak-cell">
                                    <span className="pg-ghr-flame" aria-hidden="true"><Icon name="wallet" size={13} /></span>
                                    <strong>Working Income GH</strong>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-cell pg-ghr-ph-cell">
                                    <div className="pg-ghr-ph-stack">
                                      <span className="pg-ghr-ph-id mono">2 Splits</span>
                                      {requestedDisplay && <small className="pg-ghr-ph-date">{requestedDisplay}</small>}
                                    </div>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-cell pg-ghr-ghid-cell">
                                    <svg className="pg-ghr-ic pg-ghr-ic-cyan" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                      <polygon points="12 2 2 7 12 12 22 7 12 2" />
                                      <polyline points="2 12 12 17 22 12" />
                                      <polyline points="2 17 12 22 22 17" />
                                    </svg>
                                    <span className="pg-ghr-gh-id mono">{displayGhId}</span>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-cell pg-ghr-status-cell">
                                    <span className={`pg-ghr-status ${statusClass}`}>
                                      {isCompleted ? (
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                                          <circle cx="12" cy="12" r="10" />
                                          <polyline points="8.5 12.5 11 15 16 9.5" />
                                        </svg>
                                      ) : (
                                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                                          <circle cx="12" cy="12" r="10" />
                                          <polyline points="12 6 12 12 16 14" />
                                        </svg>
                                      )}
                                      <span>{statusLabel}</span>
                                    </span>
                                  </div>
                                </div>

                                <div className="pg-ghr-hdiv" aria-hidden="true" />

                                <div className="pg-ghr-row-bottom">
                                  <div className="pg-ghr-metric">
                                    <svg className="pg-ghr-ic pg-ghr-ic-violet" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                      <circle cx="12" cy="8" r="4" />
                                      <path d="M5 20a7 7 0 0 1 14 0" />
                                    </svg>
                                    <div>
                                      <small>GH Assign</small>
                                      <strong>{row.assignLabel || (isCompleted ? "Completed" : "Waiting")}</strong>
                                    </div>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-metric">
                                    <svg className="pg-ghr-ic pg-ghr-ic-white" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                      <ellipse cx="12" cy="5" rx="8" ry="3" />
                                      <path d="M4 5v6c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
                                      <path d="M4 11v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
                                    </svg>
                                    <div>
                                      <small>GH Amount</small>
                                      <strong className="mono pg-ghr-amount">{Number(row.amount || 0).toFixed(2)} USDT</strong>
                                    </div>
                                  </div>

                                  <div className="pg-ghr-vdiv" aria-hidden="true" />

                                  <div className="pg-ghr-metric">
                                    <svg className="pg-ghr-ic pg-ghr-ic-violet" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                                      <rect x="3" y="4" width="18" height="18" rx="3" />
                                      <line x1="16" y1="2" x2="16" y2="6" />
                                      <line x1="8" y1="2" x2="8" y2="6" />
                                      <line x1="3" y1="10" x2="21" y2="10" />
                                    </svg>
                                    <div>
                                      <small>Received Date</small>
                                      <strong className="pg-ghr-date">{receivedDisplay}</strong>
                                    </div>
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                className="pg-ghr-view-btn"
                                onClick={() => setGhDetailsRow(row)}
                              >
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                                  <circle cx="12" cy="12" r="3" />
                                </svg>
                                <span>View Details</span>
                              </button>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                    <Pagination page={currentPage} total={sortedList.length} onChange={setCurrentPage} />
                  </>
                );
              })()}
            </div>
            </HaloShell>

            {teamReportLevel != null && selectedTeamReportLevel && (
              <div className="pg-team-report-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setTeamReportLevel(null); }}>
                <HaloShell halo="imperial-dual" className="pg-rn-modal-wide" innerClassName="pg-rn-modal-inner" role="dialog" aria-modal="true" aria-labelledby="pg-team-report-title">
                  <header className="between">
                    <div>
                      <p className="pg-eyebrow">LEVEL {teamReportLevel} REPORT</p>
                      <h3 id="pg-team-report-title" className="pg-rn-h2">Level {teamReportLevel} — Member Report</h3>
                      <p className="pg-subheading">
                        {selectedTeamReportLevel.memberCount} members · {selectedTeamReportLevel.totalPHQty || 0} PH qty · {money(selectedTeamReportLevel.levelIncome || 0)} level income
                      </p>
                    </div>
                    <button type="button" className="btn-outline btn-sm" onClick={() => setTeamReportLevel(null)} aria-label="Close member report">
                      <Icon name="close" size={16} /> Close
                    </button>
                  </header>
                  <div className="pg-rn-grid-3">
                    <div className="inset-panel"><p className="pg-eyebrow">Total Members</p><div className="mono" style={{ fontWeight: 800 }}>{selectedTeamReportLevel.memberCount}</div></div>
                    <div className="inset-panel"><p className="pg-eyebrow">PH Quantity</p><div className="mono" style={{ fontWeight: 800 }}>{selectedTeamReportLevel.totalPHQty || 0}</div></div>
                    <div className="inset-panel"><p className="pg-eyebrow">Level Income</p><div className="mono" style={{ fontWeight: 800, color: "#34D399" }}>{money(selectedTeamReportLevel.levelIncome || 0)}</div></div>
                  </div>
                  <input
                    type="search"
                    value={teamReportSearch}
                    onChange={(event) => { setTeamReportSearch(event.target.value); setTeamReportPage(1); }}
                    placeholder="Search member ID, name or wallet..."
                    aria-label="Search level members"
                    style={{ width: "100%" }}
                  />
                  <div className="table-scroll pg-team-report-table-wrap" style={{ maxHeight: 340 }}>
                    <table className="pg-table pg-team-report-table">
                      <thead>
                        <tr>
                          <th>Sr. No.</th>
                          <th>User ID</th>
                          <th>Full Name</th>
                          <th>Wallet Address</th>
                          <th>PH Qty</th>
                          <th>PH Paid (USDT)</th>
                          <th>PIN Holding</th>
                          <th>Income Earned (USDT)</th>
                          <th>Joining Date &amp; Time (IST)</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {teamReportData.loading ? (
                          <tr><td colSpan="10" style={{ textAlign: "center", color: "var(--text-muted)", padding: 20 }}>Loading level {teamReportLevel} members…</td></tr>
                        ) : teamReportData.error ? (
                          <tr><td colSpan="10" style={{ textAlign: "center", color: "#FF9BA5", padding: 20 }}>{teamReportData.error}</td></tr>
                        ) : pagedTeamReportRows.map((member, index) => (
                          <tr key={member.id}>
                            <td>{(teamReportPage - 1) * 50 + index + 1}</td>
                            <td className="mono">{member.user_id || "—"}</td>
                            <td>{member.full_name || "—"}</td>
                            <td className="mono">{member.wallet_address ? shortAddress(member.wallet_address) : "Not registered"}</td>
                            <td>{member.ph_qty || 0}</td>
                            <td className="mono">{money(member.total_ph || 0)}</td>
                            <td>{member.pin_holding || 0}</td>
                            <td className="pg-team-chart-income">{money(member.level_income || 0)}</td>
                            <td>{formatPHDate(member.created_at)}</td>
                            <td><span className={`pg-team-member-status ${member.status === "active" ? "active" : "inactive"}`}>{member.status}</span></td>
                          </tr>
                        ))}
                        {!teamReportData.loading && !teamReportData.error && !pagedTeamReportRows.length && (
                          <tr><td colSpan="10" style={{ textAlign: "center", color: "var(--text-muted)", padding: 20 }}>No members found for this search or filter.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                  <footer className="pg-team-report-footer">
                    <span>Page {teamReportPage} of {teamReportPages} · {teamReportData.total} members</span>
                    <div>
                      <button type="button" className="btn-outline btn-sm" disabled={teamReportPage <= 1} onClick={() => setTeamReportPage((p) => Math.max(1, p - 1))}>← Previous</button>
                      <button type="button" className="btn-outline btn-sm" disabled={teamReportPage >= teamReportPages} onClick={() => setTeamReportPage((p) => Math.min(teamReportPages, p + 1))}>Next →</button>
                    </div>
                  </footer>
                </HaloShell>
              </div>
            )}
          </div>
        )}

        {/* PIN SHOP PAGE */}
        {page === "PIN Shop" && !activePersonalisation?.pages?.pinShop?.enabled && (
          <>
            <HaloShell halo="saffron-indigo" className="pg-pin-shop pg-pin-shop-master pg-pin-shop-buy-master" innerClassName="pg-rn-stack pg-rn-stack-lg" sweep>
            <div className="between">
              <div>
                <h2 className="pg-rn-h2">Buy PIN</h2>
              </div>
              <span className="pg-demo-tag">BNB SMART CHAIN · USDT</span>
            </div>

            <section className="pg-pin-shop-buy-section">
              <div className="pg-rn-grid-2">
              <div className="inset-panel">
                <p className="pg-eyebrow">PRICE PER PIN</p>
                <div className="mono" style={{ fontSize: "1.45rem", fontWeight: 800, color: "#FFBA2B" }}>{pinPrice.toFixed(2)} USDT</div>
              </div>
              <div className="inset-panel">
                <p className="pg-eyebrow">AVAILABLE PINs</p>
                <div className="mono" style={{ fontSize: "1.45rem", fontWeight: 800 }}>{availablePinCount}</div>
              </div>
            </div>

            <div className="inset-panel pg-rn-stack">
              <div className="between">
                <div className="row" style={{ gap: 12 }}>
                  <CrownBadge aura={false}><Icon name="pin" size={20} /></CrownBadge>
                  <div>
                    <h3 className="pg-rn-h3">Standard PIN</h3>
                    <p className="pg-subheading">Each PIN is priced at {pinPrice.toFixed(2)} USDT.</p>
                  </div>
                </div>
                <div className="row">
                  <button type="button" className="btn-outline btn-sm" aria-label="Decrease quantity" onClick={() => setPinQuantity((q) => Math.max(1, q - 1))} disabled={pinQuantity <= 1}>
                    <Icon name="minus" size={14} />
                  </button>
                  <input
                    aria-label="PIN purchase quantity"
                    type="number"
                    min="1"
                    max="5000"
                    step="1"
                    style={{ width: 78, textAlign: "center" }}
                    value={pinQuantity}
                    onChange={(e) => setPinQuantity(Math.min(5000, Math.max(1, Number.parseInt(e.target.value, 10) || 1)))}
                  />
                  <button type="button" className="btn-outline btn-sm" aria-label="Increase quantity" onClick={() => setPinQuantity((q) => Math.min(5000, q + 1))} disabled={pinQuantity >= 5000}>
                    <Icon name="plus" size={14} />
                  </button>
                </div>
              </div>
              <div className="between" style={{ paddingTop: 12, borderTop: "1px solid var(--border-soft)" }}>
                <div>
                  <p className="pg-eyebrow">TOTAL PAYMENT</p>
                  <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800, color: "#FFBA2B" }}>{money(pinTotal)}</div>
                </div>
                <button
                  type="button"
                  className="pg-gold-button"
                  onClick={preparePinPurchase}
                  disabled={pinPaymentBusy || pinQuantity < 1 || pinQuantity > 5000}
                >
                  Purchase PIN <Icon name="arrow" size={16} />
                </button>
              </div>
              <p className="pg-notice"><Icon name="shield" size={16} /> Secure on-chain checkout. PINs are credited only after the on-chain USDT transfer is verified.</p>
              </div>
            </section>

            {pinMessage && <p className="pg-wallet-message" role="status">{pinMessage}</p>}
            </HaloShell>

            <HaloShell halo="indigo-saffron" className="pg-pin-shop pg-pin-shop-master pg-pin-shop-transfer-master" innerClassName="pg-rn-stack" sweep>
            <div className="between">
              <h2 className="pg-rn-h2">Transfer PIN</h2>
            </div>
            <section className="pg-pin-shop-transfer-section">
            <div className="inset-panel pg-rn-stack">
              <form className="pg-rn-transfer-form" onSubmit={transferPins}>
                <label style={{ flex: 1, minWidth: 180 }}>
                  Recipient User ID
                  <input
                    value={pinTransferUserId}
                    onChange={(e) => { setPinTransferUserId(e.target.value); setPinTransferRecipient(null); }}
                    placeholder="Enter User ID"
                    required
                  />
                </label>
                <button className="pg-pin-verify-button" type="button" onClick={lookupPinRecipient} disabled={pinTransferLookupBusy || !pinTransferUserId.trim()}>
                  {pinTransferLookupBusy ? "Checking…" : "Verify User ID"}
                </button>
                <label style={{ width: 110 }}>
                  PIN quantity
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={pinTransferQuantity}
                    onChange={(e) => setPinTransferQuantity(Math.max(1, Number(e.target.value) || 1))}
                    required
                  />
                </label>
                <button className="pg-gold-button" type="submit" disabled={!pinTransferRecipient || pinTransferBusy}>
                  {pinTransferBusy ? "Transferring…" : "Transfer PINs"}
                </button>
              </form>
              {pinTransferRecipient && (
                <div className="badge b-ok" style={{ width: "fit-content" }}>
                  <Icon name="check" size={14} /> VERIFIED: {pinTransferRecipient.fullName} ({pinTransferRecipient.userId})
                </div>
              )}
              <p className="pg-subheading" style={{ margin: 0 }}>Only unused PINs can be transferred. Requested, consumed or burned PINs cannot be transferred.</p>
              {pinTransferMessage && <p className="pg-wallet-message" role="status">{pinTransferMessage}</p>}

            </div>
            </section>
            </HaloShell>

            <HaloShell halo="imperial-dual" className="pg-pin-shop pg-pin-shop-master pg-pin-shop-history-master" innerClassName="pg-rn-stack" sweep>
            <div className="between">
              <h2 className="pg-rn-h2">PIN Purchase History</h2>
            </div>
            <div>
              {purchaseHistory.length ? (
                <div className="table-scroll pg-pin-wallet-table-wrap">
                  <table className="pg-table pg-pin-wallet-table">
                    <thead>
                      <tr>
                        <th>Sr. No.</th>
                        <th>Order ID</th>
                        <th>Quantity</th>
                        <th>Value</th>
                        <th>Date &amp; Time</th>
                        <th>Transaction Hash</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedPurchaseHistory.map((row, i) => (
                        <tr key={row.tx_id}>
                          <td>{(pinPurchasePage - 1) * PAGE_SIZE + i + 1}</td>
                          <td className="mono">{row.tx_id}</td>
                          <td>{row.quantity}</td>
                          <td className="mono">{money(row.total_amount)}</td>
                          <td>{formatPHDate(row.created_at)}</td>
                          <td className="mono">
                            {row.transaction_hash && isBscScanHash(row.transaction_hash) ? (
                              <a href={`${PEERGOLD_EXPLORER_URL}/tx/${row.transaction_hash}`} target="_blank" rel="noopener noreferrer">
                                {shortWalletValue(row.transaction_hash)}
                              </a>
                            ) : (row.practice_reference || "—")}
                          </td>
                          <td><span className="badge b-ok">{row.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="pg-subheading">No purchase orders recorded yet.</p>
              )}
              <Pagination page={pinPurchasePage} total={purchaseHistory.length} onChange={setPinPurchasePage} />
            </div>

            <div>
              <div className="between" style={{ marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
                <div>
                  <p className="pg-eyebrow">YOUR PIN INVENTORY</p>
                  <h2 className="pg-rn-h2">My PINs</h2>
                </div>
                <div className="pg-gh-tabs seg" role="tablist" aria-label="PIN inventory views">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={pinInventoryTab === "AVAILABLE"}
                    className={pinInventoryTab === "AVAILABLE" ? "is-active" : ""}
                    onClick={() => setPinInventoryTab("AVAILABLE")}
                  >
                    AVAILABLE <b>{availablePinRecords.length}</b>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={pinInventoryTab === "CONSUMED"}
                    className={pinInventoryTab === "CONSUMED" ? "is-active" : ""}
                    onClick={() => setPinInventoryTab("CONSUMED")}
                  >
                    CONSUMED <b>{consumedPinRecords.length}</b>
                  </button>
                </div>
              </div>
              {(() => {
                const isAvailableTab = pinInventoryTab === "AVAILABLE";
                const tabRows = isAvailableTab ? availablePinRecords : consumedPinRecords;
                const pagedRows = isAvailableTab ? pagedAvailablePinRecords : pagedConsumedPinRecords;
                const activePage = isAvailableTab ? pinAvailablePage : pinConsumedPage;
                const setActivePage = isAvailableTab ? setPinAvailablePage : setPinConsumedPage;
                return tabRows.length ? (
                  <>
                    <div className="table-scroll pg-pin-wallet-table-wrap">
                      <table className="pg-table pg-pin-wallet-table">
                        <thead>
                          <tr>
                            <th>PIN ID</th>
                            <th>Date &amp; Time</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pagedRows.map((pin) => {
                            const upperStatus = String(pin.status || "").toUpperCase();
                            const badgeClass = upperStatus === "AVAILABLE" ? "badge b-ok" : "badge b-warn";
                            return (
                              <tr key={pin.id}>
                                <td className="mono">{pin.id}</td>
                                <td>{pin.createdAt ? formatPHDate(pin.createdAt) : "—"}</td>
                                <td><span className={badgeClass}>{pin.status}</span></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <Pagination page={activePage} total={tabRows.length} onChange={setActivePage} />
                  </>
                ) : (
                  <div className="pg-empty-state">
                    <span><Icon name="pin" size={25} /></span>
                    <b>{isAvailableTab ? "No available PINs" : "No consumed PINs yet"}</b>
                    <p>{isAvailableTab ? "Your available PINs will appear here after purchase or transfer." : "Used, requested, or burned PINs will appear here."}</p>
                  </div>
                );
              })()}
            </div>

            {pinConfirmOpen && createPortal((() => {
              const modalQty = Number(pinPaymentOrder?.quantity ?? pinQuantity);
              const modalUnitPrice = Number(pinPaymentOrder?.unitPrice ?? pinPrice);
              const modalTotal = Number(pinPaymentOrder?.totalAmount ?? pinTotal);
              const modalBal = Number(mockUsdtBalance || 0);
              const modalSufficient = modalBal >= modalTotal;
              const modalShortfall = Math.max(0, modalTotal - modalBal);
              const modalMeterWidth = !modalSufficient
                ? "100%"
                : `${Math.min(100, Math.max(4, modalBal > 0 ? (modalTotal / modalBal) * 100 : 4)).toFixed(1)}%`;
              const modalWallet = connectedWalletAddress || walletAddress || "";
              const modalTxHash = String(pinPaymentOrder?.txHash || "").trim();
              const modalStatus = String(pinPaymentOrder?.status || "").toUpperCase();
              const isVerifyingView = pinVerifyStep > 0;
              const confirmDisabled = pinPaymentBusy
                || ((modalStatus === "PAYMENT_AUTHORIZING" || modalStatus === "PAYMENT_SUBMITTED") && !modalTxHash)
                || (!modalSufficient && !modalTxHash);
              const confirmLabel = pinPaymentBusy
                ? "Processing…"
                : modalTxHash
                  ? "Retry Verification"
                  : !modalSufficient
                    ? "Insufficient USDT"
                    : "Confirm Purchase";

              const stepClass = (stepNum) => {
                if (pinVerifyStep > stepNum) return "pg-ps-track-step is-done";
                if (pinVerifyStep === stepNum) return "pg-ps-track-step is-active";
                return "pg-ps-track-step";
              };
              const stepCheck = (stepNum) => pinVerifyStep > stepNum ? (
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              ) : null;

              return (
                <div
                  className="pg-modal-backdrop pg-pin-purchase-backdrop pg-ps-backdrop"
                  onClick={() => { if (!pinPaymentBusy && !isVerifyingView && !modalTxHash) cancelPinPurchase().catch(() => {}); }}
                >
                  <div
                    className="pg-ps-modal"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="pg-pin-confirm-title"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {!isVerifyingView ? (
                      <section className="pg-ps-view">
                        <div className="pg-ps-modal-header">
                          <div className="pg-ps-eyebrow">Order Summary</div>
                          <h2 className="pg-ps-modal-title" id="pg-pin-confirm-title">Confirm PIN Purchase</h2>
                        </div>

                        <div className="pg-ps-grouped-card">
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">Quantity</span>
                            <span className="pg-ps-gc-val pg-ps-tabular">{modalQty} PIN{modalQty > 1 ? "s" : ""}</span>
                          </div>
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">Price per PIN</span>
                            <span className="pg-ps-gc-val pg-ps-tabular">
                              <UsdtCoinIcon size={15} />
                              <span>{formatUsdtAmount(modalUnitPrice)} USDT</span>
                            </span>
                          </div>
                          <div className="pg-ps-gc-row">
                            <span className="pg-ps-gc-label">Network</span>
                            <span className="pg-ps-gc-val">
                              <BnbChainIcon size={15} />
                              <span>BNB Smart Chain</span>
                            </span>
                          </div>
                          <div className="pg-ps-gc-row pg-ps-gc-total">
                            <span className="pg-ps-gc-total-label">Total</span>
                            <span className="pg-ps-gc-total-val pg-ps-tabular">
                              <UsdtCoinIcon size={19} />
                              <span>{formatUsdtAmount(modalTotal)} USDT</span>
                            </span>
                          </div>
                        </div>

                        <div className={`pg-ps-wallet-card ${modalSufficient ? "" : "is-insufficient"}`}>
                          <div className="pg-ps-wallet-top">
                            <div className="pg-ps-wallet-eyebrow">Available USDT Balance</div>
                            <span className={`pg-ps-status-line ${modalSufficient ? "" : "is-error"}`}>
                              <span className="pg-ps-status-dot" />
                              <span>{modalSufficient ? "Sufficient balance" : "Insufficient balance"}</span>
                            </span>
                          </div>

                          <div className="pg-ps-wallet-bal pg-ps-tabular">
                            <span>{formatUsdtAmount(modalBal)}</span>
                            <span className="pg-ps-unit">USDT</span>
                            {!modalSufficient && (
                              <span className="pg-ps-shortfall-note">Shortfall: {formatUsdtAmount(modalShortfall)} USDT</span>
                            )}
                          </div>

                          <div className="pg-ps-meter-track" aria-hidden="true">
                            <div
                              className="pg-ps-meter-fill"
                              style={{
                                width: modalMeterWidth,
                                background: modalSufficient
                                  ? "linear-gradient(90deg, #10B981, #34D399)"
                                  : "linear-gradient(90deg, #EF4444, #F87171)"
                              }}
                            />
                          </div>

                          <div className="pg-ps-wallet-divider" />

                          <div className="pg-ps-wallet-addr-row">
                            <span className="pg-ps-wallet-addr-label">Connected Wallet</span>
                            <div className="pg-ps-wallet-addr-right">
                              <span className="pg-ps-addr-pill" title={modalWallet || "Not connected"}>
                                <span className="pg-ps-addr-dot" />
                                <span className="pg-ps-addr-text">{shortAddress(modalWallet)}</span>
                              </span>
                              <button
                                type="button"
                                className={`pg-ps-inline-icon-btn ${pinCopiedKey === "wallet" ? "is-copied" : ""}`}
                                title="Copy wallet address"
                                aria-label="Copy wallet address"
                                disabled={!modalWallet}
                                onClick={() => copyPinField("wallet", modalWallet, "Wallet address copied!")}
                              >
                                {pinCopiedKey === "wallet" ? (
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="20 6 9 17 4 12" />
                                  </svg>
                                ) : (
                                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                  </svg>
                                )}
                              </button>
                            </div>
                          </div>
                        </div>

                        <p className="pg-ps-info-text">
                          Confirm your order to open your connected wallet. Review the transaction amount and approve the USDT transfer in your wallet. PINs are credited after on-chain verification.
                        </p>

                        <div className={`pg-ps-callout ${modalTxHash ? "is-warning" : ""}`} role={pinMessage ? "status" : undefined}>
                          {pinMessage || "Review your order details, then confirm to open your connected wallet."}
                        </div>

                        <div className="pg-ps-btn-row">
                          <button
                            type="button"
                            className="pg-ps-btn-cancel"
                            onClick={cancelPinPurchase}
                            disabled={pinPaymentBusy || Boolean(modalTxHash)}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="pg-ps-btn-gold"
                            onClick={() => payForPinOrder()}
                            disabled={confirmDisabled}
                          >
                            {confirmLabel}
                          </button>
                        </div>
                      </section>
                    ) : (
                      <section className="pg-ps-view pg-ps-verify-center">
                        <div className="pg-ps-halo-stage" aria-hidden="true">
                          <div className="pg-ps-halo-glow" />
                          <div className="pg-ps-halo-ring" />
                          <div className="pg-ps-halo-ring pg-ps-halo-ring-inner" />
                          <UsdtCoinIcon
                            size={48}
                            style={{ position: "relative", zIndex: 2, filter: "drop-shadow(0 6px 18px rgba(38,161,123,0.45))" }}
                          />
                        </div>

                        <div className="pg-ps-eyebrow">On-Chain Verification</div>
                        <h2 className="pg-ps-modal-title pg-ps-verify-title" id="pg-pin-confirm-title">
                          {pinVerifyStep === 1 ? "Waiting for Wallet..." : pinVerifyStep === 2 ? "Scanning Transaction..." : "Verifying Payment..."}
                        </h2>

                        <div className="pg-ps-verify-pill pg-ps-mono">
                          {modalQty} PIN{modalQty > 1 ? "s" : ""} · {formatUsdtAmount(modalTotal)} USDT · BNB Smart Chain
                        </div>

                        <div className="pg-ps-tracker" role="status" aria-live="polite">
                          <div className={stepClass(1)}>
                            <span className="pg-ps-step-ind">{stepCheck(1)}</span>
                            <span className="pg-ps-step-text">Opening connected wallet ({shortAddress(modalWallet)})</span>
                          </div>
                          <div className={stepClass(2)}>
                            <span className="pg-ps-step-ind">{stepCheck(2)}</span>
                            <span className="pg-ps-step-text">Confirming USDT transfer signature</span>
                          </div>
                          <div className={stepClass(3)}>
                            <span className="pg-ps-step-ind">{stepCheck(3)}</span>
                            <span className="pg-ps-step-text">Verifying block on BNB Smart Chain</span>
                          </div>
                        </div>

                        {modalTxHash && (
                          <a
                            className="pg-ps-tx-track-link pg-ps-mono"
                            href={`${PEERGOLD_EXPLORER_URL}/tx/${modalTxHash}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            TX: {shortAddress(modalTxHash)} ↗
                          </a>
                        )}

                        {pinMessage && <p className="pg-ps-verify-note">{pinMessage}</p>}

                        {!pinPaymentBusy && !modalTxHash && (
                          <button type="button" className="pg-ps-subtle-link" onClick={cancelPinPurchase}>
                            Cancel &amp; Return
                          </button>
                        )}
                      </section>
                    )}
                  </div>
                </div>
              );
            })(), document.querySelector(".pg-shell") || document.body)}

            {pinPurchaseSuccess && createPortal((() => {
              const rcptTx = String(pinPurchaseSuccess.transactionHash || "");
              const rcptRef = String(pinPurchaseSuccess.reference || "");
              const copyFullReceipt = () => {
                const text = [
                  "PeerOrbit PIN Shop — Payment Confirmed",
                  `Quantity: ${pinPurchaseSuccess.quantity} PIN(s)`,
                  `Order value: ${formatUsdtAmount(pinPurchaseSuccess.totalAmount)} USDT`,
                  `Order ID: ${rcptRef}`,
                  `Transaction: ${rcptTx}`,
                  "Network: BNB Smart Chain"
                ].join("\n");
                copyPinField("receipt", text, "Receipt copied to clipboard!");
              };
              return (
                <div className="pg-modal-backdrop pg-pin-purchase-backdrop pg-ps-backdrop" onClick={() => setPinPurchaseSuccess(null)}>
                  <div
                    className="pg-ps-modal"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="pg-pin-success-title"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <section className="pg-ps-view">
                      <div className="pg-ps-success-hero">
                        <div className="pg-ps-check-stage">
                          <div className="pg-ps-check-aura" />
                          <div className="pg-ps-check-circle">
                            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                              <polyline className="pg-ps-check-path" points="20 6 9 17 4 12" />
                            </svg>
                          </div>
                          {PIN_SUCCESS_SPARKLES.map((s) => (
                            <span
                              key={s.key}
                              className="pg-ps-sparkle is-burst"
                              aria-hidden="true"
                              style={{ background: s.color, "--dx": s.dx, "--dy": s.dy }}
                            />
                          ))}
                        </div>
                        <div className="pg-ps-eyebrow">PIN Shop · Payment Confirmed</div>
                        <h2 id="pg-pin-success-title" className="pg-ps-modal-title">PIN Successfully Purchased!</h2>
                        <p className="pg-ps-success-sub">Your USDT payment has been verified and your PINs are now available.</p>
                      </div>

                      <div className="pg-ps-grouped-card">
                        <div className="pg-ps-gc-row">
                          <span className="pg-ps-gc-label">Quantity</span>
                          <span className="pg-ps-gc-val pg-ps-rcpt-gold pg-ps-tabular">{pinPurchaseSuccess.quantity} PIN(s)</span>
                        </div>
                        <div className="pg-ps-gc-row">
                          <span className="pg-ps-gc-label">Order value</span>
                          <span className="pg-ps-gc-val pg-ps-rcpt-gold pg-ps-tabular">
                            <UsdtCoinIcon size={15} />
                            <span>{formatUsdtAmount(pinPurchaseSuccess.totalAmount)} USDT</span>
                          </span>
                        </div>
                        <div className="pg-ps-gc-row">
                          <span className="pg-ps-gc-label">Order ID</span>
                          <span className="pg-ps-gc-val">
                            <span className="pg-ps-mono pg-ps-rcpt-ref-text" title={rcptRef}>{rcptRef}</span>
                            <button
                              type="button"
                              className={`pg-ps-inline-icon-btn ${pinCopiedKey === "ref" ? "is-copied" : ""}`}
                              title="Copy Order ID"
                              aria-label="Copy Order ID"
                              onClick={() => copyPinField("ref", rcptRef, "Order ID copied!")}
                            >
                              {pinCopiedKey === "ref" ? (
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="20 6 9 17 4 12" />
                                </svg>
                              ) : (
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                </svg>
                              )}
                            </button>
                          </span>
                        </div>
                        <div className="pg-ps-gc-row">
                          <span className="pg-ps-gc-label">Transaction</span>
                          <span className="pg-ps-gc-val">
                            <span className="pg-ps-mono pg-ps-rcpt-gold pg-ps-ellipsis-text" style={{ fontSize: "12px" }} title={rcptTx}>
                              {shortAddress(rcptTx)}
                            </span>
                            <button
                              type="button"
                              className={`pg-ps-inline-icon-btn ${pinCopiedKey === "tx" ? "is-copied" : ""}`}
                              title="Copy Transaction Hash"
                              aria-label="Copy Transaction Hash"
                              disabled={!rcptTx}
                              onClick={() => copyPinField("tx", rcptTx, "Transaction hash copied!")}
                            >
                              {pinCopiedKey === "tx" ? (
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="20 6 9 17 4 12" />
                                </svg>
                              ) : (
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                                </svg>
                              )}
                            </button>
                            {isBscScanHash(rcptTx) && (
                              <a
                                className="pg-ps-inline-icon-btn"
                                href={`${PEERGOLD_EXPLORER_URL}/tx/${rcptTx}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                title={`View on ${PEERGOLD_IS_MAINNET ? "BscScan" : "BSC Testnet Explorer"}`}
                                aria-label={`View on ${PEERGOLD_IS_MAINNET ? "BscScan" : "BSC Testnet Explorer"}`}
                              >
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                                  <polyline points="15 3 21 3 21 9" />
                                  <line x1="10" y1="14" x2="21" y2="3" />
                                </svg>
                              </a>
                            )}
                          </span>
                        </div>
                      </div>

                      <div className="pg-ps-verified-pill">
                        <span className="pg-ps-pulse-dot-green" />
                        <span>ON-CHAIN PAYMENT VERIFIED · BNB SMART CHAIN</span>
                      </div>

                      <div className="pg-ps-success-actions">
                        <button type="button" className="pg-ps-btn-cancel" onClick={copyFullReceipt}>
                          {pinCopiedKey === "receipt" ? "Copied!" : "Copy Receipt"}
                        </button>
                        <button type="button" className="pg-ps-btn-gold" onClick={() => setPinPurchaseSuccess(null)}>
                          Continue
                        </button>
                      </div>
                    </section>
                  </div>
                </div>
              );
            })(), document.querySelector(".pg-shell") || document.body)}
          </HaloShell>
          </>
        )}

        {/* SETTINGS PAGE */}
        {page === "Settings" && !activePersonalisation?.pages?.profileSettings?.enabled && (
          <HaloShell halo="indigo-saffron" className="pg-settings-card" innerClassName="pg-rn-stack pg-rn-stack-lg">
            <div className="between" style={{ gap: 12 }}>
              <div className="row" style={{ gap: 12, flexWrap: "nowrap" }}>
                <CrownBadge>
                  <Icon name="lock" size={20} />
                </CrownBadge>
                <div>
                  <p className="pg-eyebrow" style={{ marginBottom: 2 }}>ACCOUNT SECURITY</p>
                  <h2 className="pg-rn-h2">Change Password</h2>
                  <p className="pg-subheading">Update your login password securely. Use 8–16 characters.</p>
                </div>
              </div>
            </div>

            <form
              className="pg-settings-pw-form"
              onSubmit={async (e) => {
                e.preventDefault();
                setPwError("");
                setPwSuccess("");
                if (!pwCurrent || !pwNew || !pwConfirm) {
                  setPwError("Fill in current password, new password, and confirm password.");
                  return;
                }
                if (pwNew.length < 8 || pwNew.length > 16) {
                  setPwError("New password must be between 8 and 16 characters.");
                  return;
                }
                if (pwNew !== pwConfirm) {
                  setPwError("New password and confirm password do not match.");
                  return;
                }
                if (pwCurrent === pwNew) {
                  setPwError("New password must be different from your current password.");
                  return;
                }
                setPwBusy(true);
                try {
                  const data = await apiRequest("/auth/change-password", {
                    method: "POST",
                    body: JSON.stringify({
                      currentPassword: pwCurrent,
                      newPassword: pwNew,
                      confirmPassword: pwConfirm
                    })
                  });
                  setPwCurrent("");
                  setPwNew("");
                  setPwConfirm("");
                  setPwShowCurrent(false);
                  setPwShowNew(false);
                  setPwShowConfirm(false);
                  const msg = data.message || "Password changed successfully.";
                  setPwSuccess(msg);
                  showToast(msg, "saffron");
                } catch (err) {
                  setPwError(err?.message || "Unable to change password. Please try again.");
                } finally {
                  setPwBusy(false);
                }
              }}
            >
              <label className="pg-settings-field">
                <span>Current Password</span>
                <div className="pg-settings-pw-input-wrap">
                  <input
                    type={pwShowCurrent ? "text" : "password"}
                    value={pwCurrent}
                    onChange={(e) => setPwCurrent(e.target.value)}
                    placeholder="Enter current password"
                    autoComplete="current-password"
                    disabled={pwBusy}
                  />
                  <button
                    type="button"
                    className="pg-settings-eye-btn"
                    aria-label={pwShowCurrent ? "Hide current password" : "Show current password"}
                    onClick={() => setPwShowCurrent((v) => !v)}
                  >
                    {pwShowCurrent ? "Hide" : "Show"}
                  </button>
                </div>
              </label>

              <label className="pg-settings-field">
                <span>New Password</span>
                <div className="pg-settings-pw-input-wrap">
                  <input
                    type={pwShowNew ? "text" : "password"}
                    value={pwNew}
                    onChange={(e) => setPwNew(e.target.value)}
                    placeholder="Enter new password (8–16 characters)"
                    maxLength={16}
                    autoComplete="new-password"
                    disabled={pwBusy}
                  />
                  <button
                    type="button"
                    className="pg-settings-eye-btn"
                    aria-label={pwShowNew ? "Hide new password" : "Show new password"}
                    onClick={() => setPwShowNew((v) => !v)}
                  >
                    {pwShowNew ? "Hide" : "Show"}
                  </button>
                </div>
              </label>

              <label className="pg-settings-field">
                <span>Confirm Password</span>
                <div className="pg-settings-pw-input-wrap">
                  <input
                    type={pwShowConfirm ? "text" : "password"}
                    value={pwConfirm}
                    onChange={(e) => setPwConfirm(e.target.value)}
                    placeholder="Re-enter new password"
                    autoComplete="new-password"
                    disabled={pwBusy}
                  />
                  <button
                    type="button"
                    className="pg-settings-eye-btn"
                    aria-label={pwShowConfirm ? "Hide confirm password" : "Show confirm password"}
                    onClick={() => setPwShowConfirm((v) => !v)}
                  >
                    {pwShowConfirm ? "Hide" : "Show"}
                  </button>
                </div>
              </label>

              {pwError && <p className="pg-settings-msg is-error" role="alert">{pwError}</p>}
              {pwSuccess && <p className="pg-settings-msg is-success" role="status">{pwSuccess}</p>}

              <div className="pg-settings-actions">
                <button type="submit" className="pg-gold-button" disabled={pwBusy}>
                  {pwBusy ? "Updating…" : "Update Password"}
                </button>
              </div>
            </form>
          </HaloShell>
        )}

        {/* SUPPORT CENTER */}
        {page === "Help & Support" && !activePersonalisation?.pages?.helpSupport?.enabled && (
          isGuestPreview ? (
            <HaloShell halo="indigo-dominant" innerClassName="pg-rn-stack pg-rn-stack-lg">
              <div style={{ textAlign: "center", padding: "24px 12px" }}>
                <p className="pg-eyebrow">HELP &amp; SUPPORT</p>
                <h2 className="pg-rn-h1">Sign In Required</h2>
                <p className="pg-subheading" style={{ margin: "8px auto 16px", maxWidth: 420 }}>
                  Create an account or sign in to submit support tickets and view ticket replies.
                </p>
                <button type="button" className="pg-guest-auth-pill" onClick={() => onOpenAuth?.("signup")}>
                  Sign In / Sign Up
                </button>
              </div>
            </HaloShell>
          ) : (
            <SupportCenter user={user} />
          )
        )}

        {/* PRIVACY POLICY & TERMS AND CONDITIONS */}
        {page === "Privacy Policy" && <LegalDocumentPage type="privacy" />}
        {page === "Terms & Conditions" && <LegalDocumentPage type="terms" />}

        {/* PROFILE PAGE */}
        {page === "Profile" && !activePersonalisation?.pages?.profileSettings?.enabled && (
          <HaloShell halo="indigo-dominant" innerClassName="pg-rn-stack pg-rn-stack-lg">
            <div className="row" style={{ gap: 16 }}>
              <CrownBadge sizeClass="crown-badge-xl">
                <span className="font-display" style={{ fontSize: "2rem", fontWeight: 800 }}>{memberInitial}</span>
              </CrownBadge>
              <div>
                <p className="pg-eyebrow">ACCOUNT INFORMATION</p>
                <h2 className="pg-rn-h1">{user?.fullName || "Member"}</h2>
                <p className="pg-subheading">{user?.email || "—"}</p>
              </div>
            </div>
            <div className="pg-rn-grid-2">
              {[
                ["User ID", user?.userId || user?.publicId || user?.id || "—"],
                ["Sponsor ID", user?.sponsorCode || "—"],
                ["Referral ID", user?.referralCode || "—"],
                ["Email", user?.email || "—"],
                ["Verified account wallet", walletConnected ? walletAddress : "Not verified"],
                ["Joined since", user?.createdAt ? new Date(user.createdAt).toLocaleDateString("en-IN") : "—"]
              ].map(([k, v]) => (
                <div className="inset-panel between" key={k}>
                  <div style={{ minWidth: 0 }}>
                    <p className="pg-eyebrow">{k}</p>
                    <div className="mono" style={{ fontSize: "0.84rem", wordBreak: "break-all" }}>{v}</div>
                  </div>
                  {k !== "Joined since" && (
                    <button
                      type="button"
                      className="btn-outline btn-sm"
                      aria-label={`Copy ${k}`}
                      onClick={() => copyGeneric(v, `${k} copied!`)}
                      disabled={!v || v === "—" || v === "Not verified"}
                    >
                      <Icon name="copy" size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <TelegramConnectCard
              isGuestPreview={isGuestPreview}
              onOpenAuth={onOpenAuth}
              onStatusChange={handleTelegramStatusChange}
              sectionRef={telegramSectionRef}
              connectBtnRef={telegramConnectBtnRef}
              highlightNotice={telegramRequiredNotice}
              isHighlighted={telegramAttention}
            />
            <p className="pg-notice"><Icon name="shield" size={17} /> Account details and verified wallet are loaded from your PEERORBIT member profile.</p>
          </HaloShell>
        )}

        {/* PIN WALLET PAGE */}
        {page === "Pin Wallet" && !activePersonalisation?.pages?.pinWallet?.enabled && (
          <HaloShell halo="saffron-indigo" className="pg-pin-wallet-page" innerClassName="pg-rn-stack pg-rn-stack-lg">
            <div className="between">
              <div>
                <p className="pg-eyebrow">PEERORBIT PIN LEDGER</p>
                <h2 className="pg-rn-h2">Pin Wallet</h2>
                <p className="pg-subheading">A clear record of PIN purchases, received PINs and PH usage.</p>
              </div>
              <div className="row">
                <span className="pg-demo-tag">LIVE DATABASE RECORDS</span>
                <select aria-label="Sort Pin Wallet history" value={pinWalletHistorySort} onChange={(e) => setPinWalletHistorySort(e.target.value)}>
                  <option value="desc">Newest first</option>
                  <option value="asc">Oldest first</option>
                </select>
              </div>
            </div>

            <div className="pg-rn-grid-4">
              <div className="inset-panel">
                <p className="pg-eyebrow">Available PINs</p>
                <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800, color: "#FFBA2B" }}>{Number(pinWalletSummary.available || 0)}</div>
                <small style={{ color: "var(--text-muted)" }}>Ready to use or transfer</small>
              </div>
              <div className="inset-panel">
                <p className="pg-eyebrow">Purchased PINs</p>
                <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800 }}>{Number(pinWalletSummary.purchased || 0)}</div>
                <small style={{ color: "var(--text-muted)" }}>Total purchased</small>
              </div>
              <div className="inset-panel">
                <p className="pg-eyebrow">Transferred PINs</p>
                <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800 }}>{Number(pinWalletSummary.transferred || 0)}</div>
                <small style={{ color: "var(--text-muted)" }}>Sent to other members</small>
              </div>
              <div className="inset-panel">
                <p className="pg-eyebrow">Received PINs</p>
                <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800, color: "#34D399" }}>{Number(pinWalletSummary.received || 0)}</div>
                <small style={{ color: "var(--text-muted)" }}>Received from members &amp; admin</small>
              </div>
              <div className="inset-panel">
                <p className="pg-eyebrow">Used / Burned</p>
                <div className="mono" style={{ fontSize: "1.35rem", fontWeight: 800, color: "#FDA4AF" }}>{Number(pinWalletSummary.used_burned || 0)}</div>
                <small style={{ color: "var(--text-muted)" }}>Permanently consumed</small>
              </div>
            </div>

            <div>
              <div style={{ marginBottom: 8 }}>
                <p className="pg-eyebrow">PH ALLOCATION LEDGER</p>
                <h3 className="pg-rn-h3">PINs Used for PH</h3>
                <p className="pg-subheading">Each allocated PIN is linked to its own PH request and cannot be reused.</p>
              </div>
              {
                <div className="table-scroll pg-pin-wallet-table-wrap">
                  <table className="pg-table pg-pin-wallet-table">
                    <thead>
                      <tr>
                        <th>Sr. No.</th>
                        <th>PIN ID</th>
                        <th>PH ID</th>
                        <th>Date &amp; Time</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedPinUseHistory.map((row, i) => (
                        <tr key={`${row.pin_id}-${row.ph_id}`}>
                          <td>{(pinUsePage - 1) * PAGE_SIZE + i + 1}</td>
                          <td className="mono">{row.pin_id}</td>
                          <td className="mono">{row.ph_id || "—"}</td>
                          <td>{formatPHDate(row.event_at)}</td>
                          <td>
                            <span className={`pg-pin-use-status ${row.display_status === "BURNED" ? "is-burned" : row.display_status === "USED" ? "is-used" : ""}`}>
                              {row.display_status === "REQUESTED" ? "ALLOCATED" : row.display_status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    {!pinUseHistory.length && <tr className="pg-history-empty-row"><td colSpan={5}>No history records yet.</td></tr>}
                    </tbody>
                  </table>
                </div>
              }
              <Pagination page={pinUsePage} total={pinUseHistory.length} onChange={setPinUsePage} />
            </div>

            <div>
              <div style={{ marginBottom: 8 }}>
                
                <h3 className="pg-rn-h3">PIN Transfer History</h3>
                <p className="pg-subheading">A permanent record of PINs sent to other members.</p>
              </div>
              <div className="table-scroll pg-pin-transfer-history-wrap">
                <table className="pg-table pg-pin-wallet-table">
                  <thead>
                    <tr>
                      <th>Sr. No.</th>
                      <th>Recipient UID</th>
                      <th>Name</th>
                      <th>Quantity</th>
                      <th>Date &amp; Time</th>
                      <th>Transfer ID</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedPinTransfers.map((row, i) => (
                      <tr key={row.transfer_id || row.id}>
                        <td>{(pinTransferPage - 1) * PAGE_SIZE + i + 1}</td>
                        <td className="mono">{row.counterparty_user_id || "—"}</td>
                        <td>{row.counterparty_name || "Member"}</td>
                        <td>{Number(row.quantity || 0)}</td>
                        <td>{formatPHDate(row.transferred_at)}</td>
                        <td className="mono">{row.transfer_id || row.id || "—"}</td>
                        <td>{row.status || "SUCCESS"}</td>
                      </tr>
                    ))}
                    {!sentPinTransfers.length && <tr className="pg-history-empty-row"><td colSpan={7}>No transfer records yet.</td></tr>}
                  </tbody>
                </table>
              </div>
              <Pagination page={pinTransferPage} total={sentPinTransfers.length} onChange={setPinTransferPage} />
            </div>

            <div>
              <div style={{ marginBottom: 8 }}>
                
                <h3 className="pg-rn-h3">PIN Received History</h3>
                <p className="pg-subheading">PINs received from other PEERORBIT members.</p>
              </div>
              <div className="table-scroll pg-pin-transfer-history-wrap">
                <table className="pg-table pg-pin-wallet-table">
                  <thead><tr><th>Sr. No.</th><th>Sender UID</th><th>Sender Name</th><th>Quantity</th><th>Date &amp; Time</th><th>Transfer ID</th><th>Status</th></tr></thead>
                  <tbody>
                    {pagedReceivedPinTransfers.map((row, i) => (
                      <tr key={row.transfer_id || row.id}>
                        <td>{(pinReceivedPage - 1) * PAGE_SIZE + i + 1}</td>
                        <td className="mono">{row.counterparty_user_id || "—"}</td>
                        <td>{row.counterparty_name || "Member"}</td>
                        <td>{Number(row.quantity || 0)}</td>
                        <td>{formatPHDate(row.transferred_at)}</td>
                        <td className="mono">{row.transfer_id || row.id || "—"}</td>
                        <td>{row.status || "SUCCESS"}</td>
                      </tr>
                    ))}
                    {!receivedPinTransfers.length && <tr className="pg-history-empty-row"><td colSpan={7}>No PINs received yet.</td></tr>}
                  </tbody>
                </table>
              </div>
              <Pagination page={pinReceivedPage} total={receivedPinTransfers.length} onChange={setPinReceivedPage} />
            </div>

            <p className="pg-notice">
              <Icon name="shield" size={17} /> Available PIN balance is calculated from your individual PIN records. Purchase payments are verified on BNB Smart Chain before PINs are issued.
            </p>
          </HaloShell>
        )}
      </main>

      {/* FLOATING GLASS BOTTOM NAVIGATION */}
      <nav className="pg-bottom-nav" aria-label="Main navigation">
        {nav.map((item) => (
          <button
            type="button"
            key={item.label}
            className={page === item.label ? "pg-nav-item pg-active" : "pg-nav-item"}
            onClick={() => changePage(item.label)}
          >
            <Icon name={item.icon} size={19} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      {/* SLIDE-OUT DRAWER */}
      {drawerOpen && (
        <div className="pg-drawer-backdrop" onClick={() => setDrawerOpen(false)}>
          <aside className="pg-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="pg-drawer-head">
              <div>
                <p className="pg-eyebrow">QUICK MENU</p>
                <h2>Navigation &amp; more</h2>
              </div>
              <button type="button" className="btn-outline btn-sm" onClick={() => setDrawerOpen(false)} aria-label="Close menu">Close</button>
            </div>
            <p className="pg-drawer-section-label">NAVIGATION</p>
            {[...nav, { label: "Profile", icon: "user" }].map((item) => (
              <button
                type="button"
                className={`pg-drawer-link${page === item.label ? " is-current" : ""}`}
                key={item.label}
                onClick={() => { changePage(item.label); setDrawerOpen(false); }}
              >
                <Icon name={item.icon} size={17} />
                <span>{item.label}</span>
                {page === item.label ? <span className="pg-drawer-current">CURRENT</span> : <Icon name="arrow" size={14} />}
              </button>
            ))}
            <p className="pg-drawer-section-label">MORE</p>
            {[["settings", "Settings"], ["help", "Help & Support"], ["shield", "Privacy Policy"], ["help", "Terms & Conditions"]].map(([icon, label]) => (
              <button
                type="button"
                className={`pg-drawer-link${page === label ? " is-current" : ""}`}
                key={label}
                onClick={() => {
                  setDrawerOpen(false);
                  changePage(label);
                }}
              >
                <Icon name={icon} size={17} />
                <span>{label}</span>
                {page === label ? <span className="pg-drawer-current">CURRENT</span> : <Icon name="arrow" size={14} />}
              </button>
            ))}
            <button
              type="button"
              className="pg-drawer-link pg-logout-link"
              onClick={async () => {
                setDrawerOpen(false);
                if (isGuestPreview) {
                  onOpenAuth?.("signup");
                  return;
                }
                try { await disconnectAsync(); } catch { /* wallet disconnect is best-effort */ }
                try {
                  sessionStorage.removeItem("peergold-connected-wallet");
                  localStorage.removeItem("wagmi.recentConnectorId");
                } catch { /* storage may be unavailable */ }
                if (onLogout) onLogout();
                else window.location.reload();
              }}
            >
              <Icon name="logout" size={17} />
              <span>{isGuestPreview ? "Sign In / Sign Up" : "Logout"}</span>
              <Icon name="arrow" size={14} />
            </button>
            <div className="pg-drawer-foot">PEERORBIT • MEMBER MENU</div>
          </aside>
        </div>
      )}

      {/* PH REQUEST SUCCESS MODAL */}
      {phRequestSuccess && (
        <div className="pg-modal-backdrop" onClick={() => setPhRequestSuccess(null)}>
          <HaloShell halo="imperial-dual" className="pg-rn-modal-host" innerClassName="pg-rn-modal-inner pg-rn-modal-center" role="dialog" aria-modal="true" aria-labelledby="pg-ph-success-title" onClick={(e) => e.stopPropagation()}>
            <div className="pg-success-mark"><Icon name="check" size={34} /></div>
            <p className="pg-eyebrow" style={{ margin: 0 }}>PROVIDE HELP · REQUEST CONFIRMATION</p>
            <h2 id="pg-ph-success-title" className="pg-rn-h2">PH Successfully Requested!</h2>
            <p className="pg-subheading">{phRequestSuccess.message}</p>
            <div className="pg-success-details">
              <span>Requests submitted <b>{phRequestSuccess.quantity}</b></span>
              {phRequestSuccess.requestId && <span>First request ID <b>{phRequestSuccess.requestId}</b></span>}
              <span>Next step <b>Link Swap Assignment</b></span>
            </div>
            <span className="pg-success-practice-tag">BNB SMART CHAIN · 20 USDT PH</span>
            <button type="button" className="pg-gold-button" onClick={() => setPhRequestSuccess(null)}>Continue</button>
          </HaloShell>
        </div>
      )}

      {/* PH PAYMENT SUCCESS MODAL */}
      {phPaymentSuccess && createPortal((() => {
        const sentCount = Number(phPaymentSuccess.requestCount || 1);
        const sentTx = String(phPaymentSuccess.txHash || "");
        const copyPhReceipt = () => {
          const text = [
            "PeerOrbit PH Transfer — Payment Verified",
            `PH Quantity: ${sentCount} PH${sentCount > 1 ? "s" : ""}`,
            `Total Value: ${formatUsdtAmount(phPaymentSuccess.amount)} USDT`,
            ...(sentTx ? [`Transaction: ${sentTx}`] : []),
            "Network: BNB Smart Chain"
          ].join("\n");
          copyPinField("ph-receipt", text, "Receipt copied to clipboard!");
        };
        return (
          <div className="pg-modal-backdrop pg-pin-purchase-backdrop pg-ps-backdrop" onClick={() => setPhPaymentSuccess(null)}>
            <div
              className="pg-ps-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="pg-ph-payment-success-title"
              onClick={(e) => e.stopPropagation()}
            >
              <section className="pg-ps-view">
                <div className="pg-ps-success-hero">
                  <div className="pg-ps-check-stage">
                    <div className="pg-ps-check-aura" />
                    <div className="pg-ps-check-circle">
                      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline className="pg-ps-check-path" points="20 6 9 17 4 12" />
                      </svg>
                    </div>
                    {PIN_SUCCESS_SPARKLES.map((s) => (
                      <span
                        key={s.key}
                        className="pg-ps-sparkle is-burst"
                        aria-hidden="true"
                        style={{ background: s.color, "--dx": s.dx, "--dy": s.dy }}
                      />
                    ))}
                  </div>
                  <div className="pg-ps-eyebrow">PH Transfer · Payment Confirmed</div>
                  <h2 id="pg-ph-payment-success-title" className="pg-ps-modal-title">PH Sent Successfully!</h2>
                  <p className="pg-ps-success-sub">{phPaymentSuccess.message}</p>
                </div>

                <div className="pg-ps-grouped-card">
                  <div className="pg-ps-gc-row">
                    <span className="pg-ps-gc-label">{sentCount > 1 ? "Total PH Count" : "PH Quantity"}</span>
                    <span className="pg-ps-gc-val pg-ps-rcpt-gold pg-ps-tabular">{sentCount} PH{sentCount > 1 ? "s" : ""}</span>
                  </div>
                  <div className="pg-ps-gc-row">
                    <span className="pg-ps-gc-label">Total Sent</span>
                    <span className="pg-ps-gc-val pg-ps-rcpt-gold pg-ps-tabular">
                      <UsdtCoinIcon size={15} />
                      <span>{formatUsdtAmount(phPaymentSuccess.amount)} USDT</span>
                    </span>
                  </div>
                  {sentTx && (
                    <div className="pg-ps-gc-row">
                      <span className="pg-ps-gc-label">Transaction</span>
                      <span className="pg-ps-gc-val">
                        <span className="pg-ps-mono pg-ps-rcpt-gold pg-ps-ellipsis-text" style={{ fontSize: "12px" }} title={sentTx}>
                          {shortAddress(sentTx)}
                        </span>
                        <button
                          type="button"
                          className={`pg-ps-inline-icon-btn ${pinCopiedKey === "ph-tx" ? "is-copied" : ""}`}
                          title="Copy Transaction Hash"
                          aria-label="Copy Transaction Hash"
                          onClick={() => copyPinField("ph-tx", sentTx, "Transaction hash copied!")}
                        >
                          {pinCopiedKey === "ph-tx" ? (
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="20 6 9 17 4 12" />
                            </svg>
                          ) : (
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                            </svg>
                          )}
                        </button>
                        {isBscScanHash(sentTx) && (
                          <a
                            className="pg-ps-inline-icon-btn"
                            href={`${PEERGOLD_EXPLORER_URL}/tx/${sentTx}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={`View on ${PEERGOLD_IS_MAINNET ? "BscScan" : "BSC Testnet Explorer"}`}
                            aria-label={`View on ${PEERGOLD_IS_MAINNET ? "BscScan" : "BSC Testnet Explorer"}`}
                          >
                            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                              <polyline points="15 3 21 3 21 9" />
                              <line x1="10" y1="14" x2="21" y2="3" />
                            </svg>
                          </a>
                        )}
                      </span>
                    </div>
                  )}
                </div>

                <div className="pg-ps-verified-pill">
                  <span className="pg-ps-pulse-dot-green" />
                  <span>ON-CHAIN PAYMENT VERIFIED · BNB SMART CHAIN</span>
                </div>

                <div className="pg-ps-success-actions">
                  <button type="button" className="pg-ps-btn-cancel" onClick={copyPhReceipt}>
                    {pinCopiedKey === "ph-receipt" ? "Copied!" : "Copy Receipt"}
                  </button>
                  <button type="button" className="pg-ps-btn-gold" onClick={() => setPhPaymentSuccess(null)}>
                    Continue
                  </button>
                </div>
              </section>
            </div>
          </div>
        );
      })(), document.querySelector(".pg-shell") || document.body)}

      {/* SHARED GH DETAILS MODAL (works from both GH Activity and My Team -> Working Income Withdrawal History) */}
      {ghDetailsRow && createPortal((() => {
        const payments = Array.isArray(ghDetailsRow.payments) ? ghDetailsRow.payments : [];
        const copyHash = async (hash) => {
          try {
            await navigator.clipboard.writeText(hash);
            setGhTxCopied(hash);
            showToast("Transaction hash copied!");
            window.setTimeout(() => setGhTxCopied(""), 1800);
          } catch { /* ignore */ }
        };
        const isCompleted = String(ghDetailsRow.status || "").toUpperCase() === "COMPLETED";
        const isWorking = Boolean(ghDetailsRow.isWorkingIncome);
        return (
          <div className="pg-ghr-modal-backdrop" onClick={() => setGhDetailsRow(null)}>
            <div className="pg-ghr-modal" role="dialog" aria-modal="true" aria-labelledby="pg-ghr-modal-title" onClick={(e) => e.stopPropagation()}>
              <div className="pg-ghr-modal-head">
                <div>
                  <div className="pg-ghr-modal-title-row">
                    {isWorking ? <Icon name="wallet" size={16} /> : <FlameIcon size={16} />}
                    <h3 id="pg-ghr-modal-title">
                      {isWorking
                        ? "Working Income GH Splits"
                        : (ghDetailsRow.streakBased ? (ghDetailsRow.groupNumber ? `Group ${ghDetailsRow.groupNumber} · GH #${ghDetailsRow.groupGhNumber || ghDetailsRow.sourceStreakNumber || "—"}` : `GH #${ghDetailsRow.groupGhNumber || ghDetailsRow.sourceStreakNumber || "—"}`) : "GH Payment Details")}
                    </h3>
                  </div>
                  <div className="pg-ghr-modal-meta mono">
                    {!isWorking && <span>Released: <b>{formatDateTimeNoTz(ghDetailsRow.createdAt || ghDetailsRow.dueAt)}</b></span>}
                    <span>GH: <b>{ghDetailsRow.masterGhId || ghDetailsRow.id || "—"}</b></span>
                    <span>Total: <b className="pg-ghr-amount">{Number(ghDetailsRow.amount || 0).toFixed(2)} USDT</b></span>
                  </div>
                </div>
                <button type="button" className="pg-ghr-modal-close" aria-label="Close details" onClick={() => setGhDetailsRow(null)}>
                  <Icon name="close" size={16} />
                </button>
              </div>

              <div className="pg-ghr-table-scroll">
                <table className="pg-ghr-table">
                  <thead>
                    <tr>
                      {isWorking && <th>Split</th>}
                      <th>PH User ID</th>
                      <th>Amount</th>
                      <th>Date &amp; Time Received</th>
                      <th>Transaction Hash</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payments.length ? payments.map((p, idx) => {
                      const hasHash = isBscScanHash(p.txHash);
                      const pStatus = String(p.status || "MATCHED").toUpperCase();
                      return (
                        <tr key={`${p.linkId || p.phUserId}-${p.txHash || idx}`}>
                          {isWorking && <td className="mono">#{Number(p.splitPart || idx + 1)}</td>}
                          <td className="mono">{p.phUserId || "—"}</td>
                          <td className="mono pg-ghr-amount">{Number(p.amount || 0).toFixed(2)} USDT</td>
                          <td>{formatDateTimeNoTz(p.receivedAt)}</td>
                          <td className="mono">
                            {hasHash ? (
                              <span className="pg-ghr-hash-wrap">
                                <a href={`${PEERGOLD_EXPLORER_URL}/tx/${p.txHash}`} target="_blank" rel="noopener noreferrer">
                                  {shortWalletValue(p.txHash)}
                                </a>
                                <button type="button" className="pg-ghr-copy-btn" onClick={() => copyHash(p.txHash)} aria-label="Copy transaction hash">
                                  {ghTxCopied === p.txHash ? <Icon name="check" size={12} /> : <Icon name="copy" size={12} />}
                                </button>
                              </span>
                            ) : (p.txHash ? shortWalletValue(p.txHash) : "—")}
                          </td>
                          <td>
                            <span className={`pg-ghr-status ${pStatus === "COMPLETED" ? "is-completed" : pStatus === "SUBMITTED" ? "is-matched" : "is-pending"}`}>
                              {pStatus === "COMPLETED" ? "Completed" : pStatus === "SUBMITTED" ? "Sent" : "Matched"}
                            </span>
                          </td>
                        </tr>
                      );
                    }) : (
                      <tr>
                        <td colSpan={isWorking ? 6 : 5} className="pg-ghr-table-empty">
                          Waiting for PH assignment · Remaining: {Number(ghDetailsRow.unmatchedAmount || ghDetailsRow.amount || 0).toFixed(2)} USDT
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="pg-ghr-modal-foot">
                <span className="pg-ghr-modal-note">
                  {isCompleted
                    ? "All payments were automatically verified on-chain by wallet address and transaction hash."
                    : "GH completes automatically once BNB Smart Chain verifies the receiver wallet address and transaction hash."}
                </span>
                <button type="button" className="pg-ghr-view-btn" onClick={() => setGhDetailsRow(null)}>
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })(), document.querySelector(".pg-shell") || document.body)}

      {/* CHART HOVER TOOLTIP */}
      {chartTip && (
        <div className="chart-tip" style={{ left: chartTip.x, top: chartTip.y, opacity: 1 }}>
          {chartTip.text}
        </div>
      )}

      {/* NEW GH LINK ASSIGNED NOTIFICATION */}
      {ghLinkNotice && (
        <div
          className="toast-box"
          role="status"
          aria-live="polite"
          style={{
            gap: "10px",
            borderColor: "rgba(255, 186, 43, 0.72)",
            boxShadow: "0 0 22px rgba(255, 186, 43, 0.35), 0 8px 24px rgba(0, 0, 0, 0.7)",
            padding: "9px 12px 9px 14px",
            maxWidth: "calc(100vw - 24px)",
            zIndex: 170
          }}
        >
          <span
            className="toast-dot"
            style={{ background: "#22C55E", boxShadow: "0 0 8px #22C55E" }}
          />
          <span>GH links assigned — Please refresh</span>
          <button
            type="button"
            onClick={refreshPhGhDataNow}
            disabled={ghLinkRefreshing}
            aria-label="Refresh GH links"
            title="Refresh GH links"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: "28px",
              height: "28px",
              borderRadius: "999px",
              border: "1px solid rgba(255, 186, 43, 0.65)",
              background: "rgba(255, 186, 43, 0.16)",
              color: "#FFBA2B",
              cursor: ghLinkRefreshing ? "wait" : "pointer",
              flexShrink: 0
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={ghLinkRefreshing ? { animation: "spin 0.8s linear infinite" } : undefined}
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <polyline points="21 3 21 9 15 9" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setGhLinkNotice(false)}
            aria-label="Dismiss notification"
            style={{
              background: "transparent",
              border: "none",
              color: "rgba(255,255,255,0.65)",
              fontSize: "15px",
              lineHeight: 1,
              cursor: "pointer",
              padding: "2px 4px",
              flexShrink: 0
            }}
          >
            ×
          </button>
        </div>
      )}

      {/* MOVABLE TELEGRAM FLOATING BUBBLE */}
      {telegramBubbleVisible && (
        <TelegramFloatingBubble
          isConnected={Boolean(telegramLinked)}
          notificationsEnabled={Boolean(telegramNotificationsEnabled)}
          statusReady={!isGuestPreview && telegramLinked !== null}
          onOpenTelegram={() => redirectToTelegramConnect("", { showAlert: false })}
          onDismiss={() => setTelegramBubbleVisible(false)}
        />
      )}

      {/* DAILY PLATFORM STREAK CELEBRATION POPUP */}
      <StreakCompletedPopup
        open={streakCelebrateOpen}
        streakDay={streakCelebrateDay || platformStreakCount}
        onClose={dismissStreakCelebrate}
        onToast={(msg) => showToast(msg)}
      />

      {/* TOAST FEEDBACK */}
      {toast && (
        <div className={`toast-box${toast.type === "indigo" ? " indigo" : ""}`} role="status" aria-live="polite">
          <span
            className="toast-dot"
            style={{
              background: toast.type === "indigo" ? "#725BFF" : "#FFBA2B",
              boxShadow: `0 0 8px ${toast.type === "indigo" ? "#725BFF" : "#FFBA2B"}`
            }}
          />
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
