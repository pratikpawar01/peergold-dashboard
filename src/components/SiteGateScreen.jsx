import React, { useEffect, useState } from "react";
import { Clock3, RefreshCw, ShieldCheck, Wrench, Sparkles, Lock } from "lucide-react";
import PeerOrbitIcon from "./PeerOrbitIcon";
import PeerOrbitWordmark from "./PeerOrbitWordmark";

function computeCountdown(launchAtIso) {
  if (!launchAtIso) return null;
  const target = Date.parse(launchAtIso);
  if (!Number.isFinite(target)) return null;
  const diff = Math.max(0, target - Date.now());
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  const minutes = Math.floor((diff % 3600000) / 60000);
  const seconds = Math.floor((diff % 60000) / 1000);
  return {
    expired: diff <= 0,
    days: String(days).padStart(2, "0"),
    hours: String(hours).padStart(2, "0"),
    minutes: String(minutes).padStart(2, "0"),
    seconds: String(seconds).padStart(2, "0")
  };
}

export default function SiteGateScreen({
  siteMode,
  onRefresh = null,
  onOpenTesterLogin = null,
  preview = false
}) {
  const mode = String(siteMode?.mode || "MAINTENANCE").toUpperCase();
  const isOpeningSoon = mode === "OPENING_SOON";
  const headline = String(
    siteMode?.headline || (isOpeningSoon ? "PeerOrbit is Launching Soon" : "PeerOrbit is Under Maintenance")
  ).trim();
  const message = String(
    siteMode?.message ||
      (isOpeningSoon
        ? "Get ready for 100% P2P decentralized PH/GH cycles on BNB Smart Chain."
        : "We are upgrading our systems for better speed and security. Please check back soon.")
  ).trim();
  const eta = String(siteMode?.eta || "").trim();
  const [countdown, setCountdown] = useState(() => computeCountdown(siteMode?.launchAt));

  useEffect(() => {
    setCountdown(computeCountdown(siteMode?.launchAt));
    if (!isOpeningSoon || !siteMode?.launchAt) return undefined;
    const id = window.setInterval(() => {
      setCountdown(computeCountdown(siteMode.launchAt));
    }, 1000);
    return () => window.clearInterval(id);
  }, [isOpeningSoon, siteMode?.launchAt]);

  return (
    <div
      style={{
        minHeight: preview ? "360px" : "100vh",
        width: "100%",
        borderRadius: preview ? "18px" : "0",
        padding: preview ? "28px 18px" : "32px 18px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background:
          "radial-gradient(circle at 20% 18%, rgba(124, 58, 237, 0.28), transparent 45%), radial-gradient(circle at 82% 16%, rgba(250, 204, 21, 0.16), transparent 40%), radial-gradient(circle at 50% 92%, rgba(56, 189, 248, 0.18), transparent 46%), #080614",
        color: "#f8fafc",
        border: preview ? "1px solid rgba(168, 85, 247, 0.35)" : "none",
        boxSizing: "border-box"
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: "620px",
          textAlign: "center",
          borderRadius: "24px",
          padding: preview ? "26px 18px" : "42px 28px",
          background: "linear-gradient(160deg, rgba(20, 13, 40, 0.94), rgba(10, 7, 24, 0.97))",
          border: `1px solid ${isOpeningSoon ? "rgba(56, 189, 248, 0.42)" : "rgba(250, 204, 21, 0.38)"}`,
          boxShadow: "0 26px 70px rgba(0, 0, 0, 0.58), inset 0 1px 0 rgba(255, 255, 255, 0.08)"
        }}
      >
        <div style={{ display: "inline-flex", alignItems: "center", gap: "10px", marginBottom: "18px" }}>
          <PeerOrbitIcon size={preview ? 34 : 44} />
          <PeerOrbitWordmark height={preview ? 24 : 30} />
        </div>

        <div style={{ display: "flex", justifyContent: "center", marginBottom: "14px" }}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "7px",
              padding: "6px 14px",
              borderRadius: "999px",
              fontSize: "11px",
              fontWeight: 800,
              letterSpacing: "0.09em",
              textTransform: "uppercase",
              color: isOpeningSoon ? "#bae6fd" : "#fde68a",
              background: isOpeningSoon ? "rgba(56, 189, 248, 0.14)" : "rgba(250, 204, 21, 0.14)",
              border: `1px solid ${isOpeningSoon ? "rgba(56, 189, 248, 0.45)" : "rgba(250, 204, 21, 0.42)"}`
            }}
          >
            {isOpeningSoon ? <Sparkles size={14} /> : <Wrench size={14} />}
            <span>{isOpeningSoon ? "Opening Soon" : "Scheduled Maintenance"}</span>
          </span>
        </div>

        <h1
          style={{
            margin: "0 0 12px",
            fontSize: preview ? "1.35rem" : "clamp(1.65rem, 4vw, 2.35rem)",
            fontWeight: 900,
            lineHeight: 1.18,
            color: "#ffffff"
          }}
        >
          {headline}
        </h1>

        <p
          style={{
            margin: "0 auto 22px",
            maxWidth: "500px",
            fontSize: preview ? "0.84rem" : "0.98rem",
            lineHeight: 1.55,
            color: "rgba(226, 232, 240, 0.86)",
            whiteSpace: "pre-line"
          }}
        >
          {message}
        </p>

        {isOpeningSoon && countdown && !countdown.expired && (
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
              gap: preview ? "8px" : "12px",
              maxWidth: "420px",
              margin: "0 auto 22px"
            }}
          >
            {[
              ["Days", countdown.days],
              ["Hours", countdown.hours],
              ["Mins", countdown.minutes],
              ["Secs", countdown.seconds]
            ].map(([label, val]) => (
              <div
                key={label}
                style={{
                  borderRadius: "14px",
                  padding: preview ? "10px 6px" : "14px 8px",
                  background: "rgba(255, 255, 255, 0.05)",
                  border: "1px solid rgba(192, 132, 252, 0.34)"
                }}
              >
                <div
                  style={{
                    fontSize: preview ? "1.2rem" : "1.6rem",
                    fontWeight: 900,
                    color: "#facc15",
                    fontVariantNumeric: "tabular-nums",
                    lineHeight: 1.1
                  }}
                >
                  {val}
                </div>
                <div
                  style={{
                    fontSize: "10.5px",
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "rgba(203, 213, 225, 0.72)",
                    marginTop: "4px"
                  }}
                >
                  {label}
                </div>
              </div>
            ))}
          </div>
        )}

        {eta && (
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "7px",
              padding: "8px 14px",
              borderRadius: "12px",
              marginBottom: "18px",
              background: "rgba(56, 189, 248, 0.12)",
              border: "1px solid rgba(56, 189, 248, 0.38)",
              color: "#bae6fd",
              fontSize: "0.84rem",
              fontWeight: 700
            }}
          >
            <Clock3 size={15} />
            <span>ETA: {eta}</span>
          </div>
        )}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "8px",
            padding: "10px 14px",
            borderRadius: "12px",
            margin: "0 auto 20px",
            maxWidth: "440px",
            background: "rgba(16, 185, 129, 0.1)",
            border: "1px solid rgba(16, 185, 129, 0.3)",
            color: "#a7f3d0",
            fontSize: "0.8rem",
            fontWeight: 600
          }}
        >
          <ShieldCheck size={15} style={{ flexShrink: 0 }} />
          <span>100% P2P on BNB Smart Chain &bull; Smart contracts &amp; funds are unaffected.</span>
        </div>

        {!preview && (
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "10px" }}>
            <button
              type="button"
              onClick={() => (onRefresh ? onRefresh() : window.location.reload())}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                padding: "11px 22px",
                borderRadius: "999px",
                border: "none",
                background: "linear-gradient(135deg, #facc15, #f59e0b)",
                color: "#160c24",
                fontSize: "0.88rem",
                fontWeight: 800,
                cursor: "pointer"
              }}
            >
              <RefreshCw size={15} />
              <span>Refresh Status</span>
            </button>

            {onOpenTesterLogin && (
              <button
                type="button"
                onClick={onOpenTesterLogin}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "7px",
                  padding: "11px 18px",
                  borderRadius: "999px",
                  border: "1px solid rgba(148, 163, 184, 0.38)",
                  background: "rgba(255, 255, 255, 0.06)",
                  color: "#e2e8f0",
                  fontSize: "0.84rem",
                  fontWeight: 700,
                  cursor: "pointer"
                }}
              >
                <Lock size={14} />
                <span>Tester Sign In</span>
              </button>
            )}
          </div>
        )}

        {!preview && (
          <div style={{ marginTop: "18px" }}>
            <a
              href="/admin"
              style={{
                fontSize: "0.76rem",
                color: "rgba(186, 230, 253, 0.65)",
                textDecoration: "none"
              }}
            >
              Admin Console &rarr;
            </a>
          </div>
        )}
      </div>
    </div>
  );
}
