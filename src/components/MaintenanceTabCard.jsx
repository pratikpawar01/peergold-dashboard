import React from "react";
import { ShieldCheck, Wrench, Clock3, ArrowLeft } from "lucide-react";

export default function MaintenanceTabCard({
  pageLabel = "This Feature",
  title = "",
  message = "",
  eta = "",
  onBackHome = null,
  compact = false
}) {
  const displayTitle = String(title || `${pageLabel} Under Maintenance`).trim();
  const displayMessage = String(
    message || "We are currently upgrading this section. Please check back shortly."
  ).trim();
  const displayEta = String(eta || "").trim();

  return (
    <section
      className={`pg-maint-card${compact ? " is-compact" : ""}`}
      role="status"
      aria-live="polite"
      style={{
        position: "relative",
        overflow: "hidden",
        borderRadius: compact ? "16px" : "22px",
        padding: compact ? "22px 18px" : "44px 28px",
        textAlign: "center",
        background:
          "radial-gradient(circle at 50% 0%, rgba(250, 204, 21, 0.14), transparent 52%), radial-gradient(circle at 85% 95%, rgba(124, 58, 237, 0.22), transparent 50%), linear-gradient(160deg, rgba(21, 14, 42, 0.96), rgba(11, 8, 26, 0.98))",
        border: "1px solid rgba(250, 204, 21, 0.34)",
        boxShadow: "0 20px 48px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
        maxWidth: compact ? "100%" : "680px",
        margin: compact ? "0" : "24px auto"
      }}
    >
      <div
        style={{
          width: compact ? "46px" : "64px",
          height: compact ? "46px" : "64px",
          borderRadius: "18px",
          margin: "0 auto 14px",
          display: "grid",
          placeItems: "center",
          background: "linear-gradient(135deg, rgba(250, 204, 21, 0.22), rgba(168, 85, 247, 0.22))",
          border: "1px solid rgba(250, 204, 21, 0.48)",
          color: "#facc15",
          boxShadow: "0 0 26px rgba(250, 204, 21, 0.22)"
        }}
      >
        <Wrench size={compact ? 22 : 28} />
      </div>

      <div
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "6px",
          padding: "5px 12px",
          borderRadius: "999px",
          fontSize: "11px",
          fontWeight: 800,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "#fde68a",
          background: "rgba(250, 204, 21, 0.14)",
          border: "1px solid rgba(250, 204, 21, 0.38)",
          marginBottom: "12px"
        }}
      >
        <span
          style={{
            width: "7px",
            height: "7px",
            borderRadius: "50%",
            background: "#facc15",
            boxShadow: "0 0 8px #facc15"
          }}
        />
        <span>{pageLabel} &bull; Under Maintenance</span>
      </div>

      <h2
        style={{
          margin: "0 0 10px",
          fontSize: compact ? "1.05rem" : "1.55rem",
          fontWeight: 800,
          color: "#ffffff",
          lineHeight: 1.25
        }}
      >
        {displayTitle}
      </h2>

      <p
        style={{
          margin: "0 auto 18px",
          maxWidth: "520px",
          fontSize: compact ? "0.82rem" : "0.95rem",
          lineHeight: 1.55,
          color: "rgba(226, 232, 240, 0.86)",
          whiteSpace: "pre-line"
        }}
      >
        {displayMessage}
      </p>

      {displayEta && (
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "7px",
            padding: "8px 15px",
            borderRadius: "12px",
            marginBottom: "16px",
            background: "rgba(56, 189, 248, 0.12)",
            border: "1px solid rgba(56, 189, 248, 0.38)",
            color: "#bae6fd",
            fontSize: compact ? "0.78rem" : "0.85rem",
            fontWeight: 700
          }}
        >
          <Clock3 size={15} />
          <span>Estimated Return: {displayEta}</span>
        </div>
      )}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "8px",
          padding: compact ? "9px 12px" : "11px 16px",
          borderRadius: "12px",
          margin: "0 auto",
          maxWidth: "460px",
          background: "rgba(16, 185, 129, 0.1)",
          border: "1px solid rgba(16, 185, 129, 0.32)",
          color: "#a7f3d0",
          fontSize: compact ? "0.74rem" : "0.8rem",
          fontWeight: 600
        }}
      >
        <ShieldCheck size={15} style={{ flexShrink: 0 }} />
        <span>Your funds, PINs, referrals &amp; active streak remain 100% safe.</span>
      </div>

      {onBackHome && !compact && (
        <div style={{ marginTop: "22px" }}>
          <button
            type="button"
            onClick={onBackHome}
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
              cursor: "pointer",
              boxShadow: "0 10px 26px rgba(245, 158, 11, 0.34)"
            }}
          >
            <ArrowLeft size={16} />
            <span>Back to Home</span>
          </button>
        </div>
      )}
    </section>
  );
}
