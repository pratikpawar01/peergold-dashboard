import React, { useEffect, useId, useState } from "react";

function fallbackCopyText(text) {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

export default function StreakCompletedPopup({ open, streakDay, onClose, onToast }) {
  const [busyAction, setBusyAction] = useState("");
  const [shareOpen, setShareOpen] = useState(false);
  const [galleryMode, setGalleryMode] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const uid = useId().replace(/:/g, "");

  const dayCount = Math.max(0, Math.floor(Number(streakDay) || 0));

  useEffect(() => {
    if (!open || dayCount < 1) return undefined;
    setShareOpen(false);
    setGalleryMode(false);
    setStatusMsg("");
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, dayCount, onClose]);

  if (!open || dayCount < 1) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : "https://peerorbit.org";
  const inlineCardUrl = `/api/streak-card/${dayCount}.png`;
  const downloadCardUrl = `/api/streak-card/${dayCount}.png?download=1`;
  const captionNoUrl = `🔥 Day ${dayCount} Platform Streak completed on PeerOrbit! 100% P2P on BNB Smart Chain.`;
  const captionFull = `${captionNoUrl} ${origin}`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(captionFull)}`;
  const telegramUrl = `https://t.me/share/url?url=${encodeURIComponent(origin)}&text=${encodeURIComponent(captionNoUrl)}`;

  const showInlineStatus = (msg) => {
    setStatusMsg(msg);
    onToast?.(msg);
  };

  const handleDownload = () => {
    if (busyAction) return;
    setBusyAction("download");
    try {
      // Real HTTPS attachment download (works in Android wallet WebViews where blob: fails).
      const a = document.createElement("a");
      a.href = downloadCardUrl;
      a.download = `PeerOrbit-Day-${dayCount}-Streak.png`;
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setGalleryMode(true);
      showInlineStatus(`Downloading Day ${dayCount} HD card… You can also press & hold the image below to save.`);
    } catch {
      setGalleryMode(true);
      showInlineStatus("Press & hold the card below to save it to your Gallery.");
    } finally {
      window.setTimeout(() => setBusyAction(""), 600);
    }
  };

  const handleCopyCaption = async () => {
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(captionFull);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) copied = fallbackCopyText(captionFull);
    showInlineStatus(copied ? "Caption copied! Ready to paste on WhatsApp / Telegram." : "Use WhatsApp or Telegram button below to share.");
  };

  const handleShare = async () => {
    if (busyAction) return;
    setBusyAction("share");
    try {
      // Native mobile browsers (Chrome/Safari): attach the real HD PNG file directly.
      if (typeof navigator !== "undefined" && typeof navigator.share === "function" && typeof File === "function") {
        const resp = await fetch(inlineCardUrl, { cache: "force-cache" });
        if (resp.ok) {
          const blob = await resp.blob();
          const file = new File([blob], `PeerOrbit-Day-${dayCount}-Streak.png`, { type: "image/png" });
          if (navigator.canShare && navigator.canShare({ files: [file] })) {
            await navigator.share({
              title: `PeerOrbit — Day ${dayCount} Streak`,
              text: captionFull,
              files: [file]
            });
            return;
          }
        }
      }
      // Wallet DApp WebViews & Desktop: reveal crisp 1-tap WhatsApp / Telegram / Copy bar.
      setShareOpen(true);
      showInlineStatus("Choose WhatsApp, Telegram, or Copy Text below to share!");
    } catch (err) {
      if (err && err.name === "AbortError") return;
      setShareOpen(true);
      showInlineStatus("Choose WhatsApp, Telegram, or Copy Text below to share!");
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
          {galleryMode ? (
            <img
              src={inlineCardUrl}
              alt={`PeerOrbit Day ${dayCount} Streak Card — press and hold to save`}
              className="pg-streak-celebrate-bg pg-streak-celebrate-saveable"
            />
          ) : (
            <>
              <img
                src="/streak-completed-banner.jpg"
                alt="PeerOrbit PH Streak Completed"
                className="pg-streak-celebrate-bg"
                draggable={false}
              />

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
            </>
          )}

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
            <span>{busyAction === "download" ? "Starting..." : "Download Card"}</span>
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
            <span>{busyAction === "share" ? "Opening..." : "Share Streak"}</span>
          </button>
        </div>

        {shareOpen && (
          <div className="pg-streak-celebrate-sharebar" role="group" aria-label="Share options">
            <a
              className="pg-streak-celebrate-chip pg-streak-celebrate-chip-wa"
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              WhatsApp
            </a>
            <a
              className="pg-streak-celebrate-chip pg-streak-celebrate-chip-tg"
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Telegram
            </a>
            <button
              type="button"
              className="pg-streak-celebrate-chip"
              onClick={handleCopyCaption}
            >
              Copy Text
            </button>
            <a
              className="pg-streak-celebrate-chip"
              href={inlineCardUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              Open HD Image
            </a>
          </div>
        )}

        {statusMsg && (
          <div className="pg-streak-celebrate-status" role="status" aria-live="polite">
            {statusMsg}
          </div>
        )}
      </div>
    </div>
  );
}
