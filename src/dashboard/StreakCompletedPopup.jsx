import React, { useEffect, useId, useRef, useState } from "react";

export default function StreakCompletedPopup({ open, streakDay, onClose, onToast }) {
  const imgRef = useRef(null);
  const [busyAction, setBusyAction] = useState("");
  const uid = useId().replace(/:/g, "");

  const dayCount = Math.max(0, Math.floor(Number(streakDay) || 0));

  useEffect(() => {
    if (!open || dayCount < 1) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, dayCount, onClose]);

  if (!open || dayCount < 1) return null;

  const renderCleanCardBlob = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");

    let img = imgRef.current;
    if (!img || !img.complete || !img.naturalWidth) {
      img = new Image();
      img.src = "/streak-completed-banner.jpg";
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
      });
    }

    ctx.drawImage(img, 0, 0, 1280, 720);

    // Match the exact sleek approved pill proportions (NO X button on share card)
    const dayStr = String(dayCount);
    ctx.font = "italic 900 40px 'Segoe UI', system-ui, sans-serif";
    const wDay = ctx.measureText("Day ").width;
    ctx.font = "italic 900 56px 'Segoe UI', system-ui, sans-serif";
    const wNum = ctx.measureText(dayStr).width;
    ctx.font = "italic 900 40px 'Segoe UI', system-ui, sans-serif";
    const wStreak = ctx.measureText(" Streak").width;

    const flameW = 48;
    const gap = 15;
    const contentW = flameW + gap + wDay + wNum + wStreak;
    const pillW = Math.max(440, contentW + 96);
    const pillH = 62;
    const cx = 640;
    const cy = 521;
    const x0 = cx - pillW / 2;
    const y0 = cy - pillH / 2;
    const notch = 24;

    const drawHex = (pad) => {
      const lx = x0 + pad;
      const rx = x0 + pillW - pad;
      const ty = y0 + pad;
      const by = y0 + pillH - pad;
      ctx.beginPath();
      ctx.moveTo(lx + notch, ty);
      ctx.lineTo(rx - notch, ty);
      ctx.lineTo(rx, cy);
      ctx.lineTo(rx - notch, by);
      ctx.lineTo(lx + notch, by);
      ctx.lineTo(lx, cy);
      ctx.closePath();
    };

    ctx.save();
    ctx.shadowColor = "rgba(192, 132, 252, 0.85)";
    ctx.shadowBlur = 22;
    drawHex(0);
    const fillGrad = ctx.createLinearGradient(0, y0, 0, y0 + pillH);
    fillGrad.addColorStop(0, "rgba(26, 14, 54, 0.92)");
    fillGrad.addColorStop(1, "rgba(10, 8, 26, 0.95)");
    ctx.fillStyle = fillGrad;
    ctx.fill();

    const strokeGrad = ctx.createLinearGradient(x0, cy, x0 + pillW, cy);
    strokeGrad.addColorStop(0, "#38bdf8");
    strokeGrad.addColorStop(0.5, "#c084fc");
    strokeGrad.addColorStop(1, "#f472b6");
    ctx.lineWidth = 5;
    ctx.strokeStyle = strokeGrad;
    ctx.stroke();
    ctx.restore();

    drawHex(8);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.stroke();

    let cursorX = cx - contentW / 2;

    // Flame icon
    ctx.save();
    ctx.translate(cursorX, cy - 25);
    ctx.scale(0.8, 0.8);
    ctx.shadowColor = "rgba(255, 166, 43, 0.95)";
    ctx.shadowBlur = 12;
    const fOuter = ctx.createLinearGradient(32, 4, 32, 58);
    fOuter.addColorStop(0, "#fef08a");
    fOuter.addColorStop(0.45, "#fb923c");
    fOuter.addColorStop(1, "#dc2626");
    ctx.fillStyle = fOuter;
    ctx.fill(
      new Path2D(
        "M34 4c2 11 16 18 16 32 0 12.2-8.2 22-18 22S14 48.2 14 36c0-7.5 4.2-14.2 8.2-18.8-.2 4.8 1.8 7.5 4.2 8.8C26 17.5 29 10.5 34 4z"
      )
    );
    const fInner = ctx.createLinearGradient(32, 24, 32, 52);
    fInner.addColorStop(0, "#ffffff");
    fInner.addColorStop(0.55, "#fde047");
    fInner.addColorStop(1, "#f97316");
    ctx.fillStyle = fInner;
    ctx.fill(
      new Path2D(
        "M32 24c4.5 5 9 9.6 9 16.5C41 47.4 37 52 32 52s-9-4.6-9-11.5c0-4.2 2.2-7.8 4.4-10.2.2 2.8 1.6 4.4 3.1 4.7-.1-4 .4-7.6 1.5-11z"
      )
    );
    ctx.restore();

    cursorX += flameW + gap;
    ctx.textBaseline = "middle";
    ctx.font = "italic 900 40px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = "#ffffff";
    ctx.fillText("Day ", cursorX, cy + 2);
    cursorX += wDay;

    ctx.save();
    ctx.font = "italic 900 56px 'Segoe UI', system-ui, sans-serif";
    ctx.shadowColor = "rgba(255, 193, 7, 0.85)";
    ctx.shadowBlur = 14;
    ctx.fillStyle = "#ffe047";
    ctx.fillText(dayStr, cursorX, cy + 1);
    ctx.restore();
    cursorX += wNum;

    ctx.font = "italic 900 40px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = "#ffffff";
    ctx.fillText(" Streak", cursorX, cy + 2);

    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) reject(new Error("Could not generate streak image."));
        else resolve(blob);
      }, "image/png");
    });
  };

  const triggerDownload = (blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `PeerOrbit-Day-${dayCount}-Streak.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleDownload = async () => {
    if (busyAction) return;
    setBusyAction("download");
    try {
      const blob = await renderCleanCardBlob();
      triggerDownload(blob);
      onToast?.(`Saved Day ${dayCount} Streak card!`);
    } catch {
      onToast?.("Could not export card image. Please try again.");
    } finally {
      setBusyAction("");
    }
  };

  const handleShare = async () => {
    if (busyAction) return;
    setBusyAction("share");
    const origin = typeof window !== "undefined" ? window.location.origin : "https://peerorbit.org";
    const caption = `🔥 Day ${dayCount} Platform Streak completed on PeerOrbit! 100% P2P on BNB Smart Chain. ${origin}`;
    try {
      const blob = await renderCleanCardBlob();
      const file = new File([blob], `PeerOrbit-Day-${dayCount}-Streak.png`, { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `PeerOrbit — Day ${dayCount} Streak`,
          text: caption,
          files: [file]
        });
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(caption).catch(() => {});
      }
      triggerDownload(blob);
      onToast?.("Caption copied & card downloaded! Ready to share.");
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(caption).catch(() => {});
      }
      onToast?.("Caption copied! Ready to paste on Telegram / WhatsApp.");
    } finally {
      setBusyAction("");
    }
  };

  return (
    <div
      className="pg-streak-celebrate-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`PH Streak Completed! Day ${dayCount} Streak`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="pg-streak-celebrate-wrap">
        <div className="pg-streak-celebrate-stage">
          <img
            ref={imgRef}
            src="/streak-completed-banner.jpg"
            alt="PeerOrbit PH Streak Completed"
            className="pg-streak-celebrate-bg"
            draggable={false}
          />

          <button
            type="button"
            className="pg-streak-celebrate-close"
            onClick={() => onClose?.()}
            aria-label="Close streak celebration popup"
            title="Close"
          >
            <svg viewBox="0 0 100 100" aria-hidden="true">
              <defs>
                <linearGradient id={`pg-sc-x-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#67e8f9" />
                  <stop offset="50%" stopColor="#38bdf8" />
                  <stop offset="100%" stopColor="#c084fc" />
                </linearGradient>
              </defs>
              <polygon
                points="28,7 72,7 95,50 72,93 28,93 5,50"
                fill="rgba(11, 14, 38, 0.9)"
                stroke={`url(#pg-sc-x-${uid})`}
                strokeWidth="6.5"
                strokeLinejoin="round"
              />
              <path
                d="M36 36 L64 64 M64 36 L36 64"
                stroke="#ffffff"
                strokeWidth="8.5"
                strokeLinecap="round"
              />
            </svg>
          </button>

          <div className="pg-streak-celebrate-pill" aria-live="polite">
            <svg
              className="pg-streak-celebrate-pill-svg"
              viewBox="0 0 560 72"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={`pg-sc-ps-${uid}`} x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#38bdf8" />
                  <stop offset="48%" stopColor="#c084fc" />
                  <stop offset="100%" stopColor="#f472b6" />
                </linearGradient>
                <linearGradient id={`pg-sc-pf-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="rgba(26, 14, 54, 0.92)" />
                  <stop offset="100%" stopColor="rgba(10, 8, 26, 0.95)" />
                </linearGradient>
              </defs>
              <polygon
                points="26,3 534,3 557,36 534,69 26,69 3,36"
                fill={`url(#pg-sc-pf-${uid})`}
                stroke={`url(#pg-sc-ps-${uid})`}
                strokeWidth="4"
                strokeLinejoin="round"
              />
              <polygon
                points="31,9 529,9 548,36 529,63 31,63 12,36"
                fill="none"
                stroke="rgba(255, 255, 255, 0.16)"
                strokeWidth="1.1"
                strokeLinejoin="round"
              />
            </svg>

            <svg className="pg-streak-celebrate-flame" viewBox="0 0 64 64" aria-hidden="true">
              <defs>
                <linearGradient id={`pg-sc-fo-${uid}`} x1="50%" y1="0%" x2="50%" y2="100%">
                  <stop offset="0%" stopColor="#fef08a" />
                  <stop offset="42%" stopColor="#fb923c" />
                  <stop offset="100%" stopColor="#dc2626" />
                </linearGradient>
                <linearGradient id={`pg-sc-fi-${uid}`} x1="50%" y1="0%" x2="50%" y2="100%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="55%" stopColor="#fde047" />
                  <stop offset="100%" stopColor="#f97316" />
                </linearGradient>
              </defs>
              <path
                d="M34 4c2 11 16 18 16 32 0 12.2-8.2 22-18 22S14 48.2 14 36c0-7.5 4.2-14.2 8.2-18.8-.2 4.8 1.8 7.5 4.2 8.8C26 17.5 29 10.5 34 4z"
                fill={`url(#pg-sc-fo-${uid})`}
              />
              <path
                d="M32 24c4.5 5 9 9.6 9 16.5C41 47.4 37 52 32 52s-9-4.6-9-11.5c0-4.2 2.2-7.8 4.4-10.2.2 2.8 1.6 4.4 3.1 4.7-.1-4 .4-7.6 1.5-11z"
                fill={`url(#pg-sc-fi-${uid})`}
              />
            </svg>

            <span className="pg-streak-celebrate-text">
              <span>Day</span>
              <span className="pg-streak-celebrate-num">{dayCount}</span>
              <span>Streak</span>
            </span>
          </div>
        </div>

        <div className="pg-streak-celebrate-actions">
          <button
            type="button"
            className="pg-streak-celebrate-btn pg-streak-celebrate-btn-download"
            onClick={handleDownload}
            disabled={busyAction !== ""}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            <span>{busyAction === "download" ? "Saving..." : "Download Card"}</span>
          </button>

          <button
            type="button"
            className="pg-streak-celebrate-btn pg-streak-celebrate-btn-share"
            onClick={handleShare}
            disabled={busyAction !== ""}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="18" cy="5" r="3" />
              <circle cx="6" cy="12" r="3" />
              <circle cx="18" cy="19" r="3" />
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
            </svg>
            <span>{busyAction === "share" ? "Preparing..." : "Share Streak"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
