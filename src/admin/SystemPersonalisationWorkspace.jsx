import React, { useEffect, useMemo, useState } from "react";
import {
  Globe,
  LayoutGrid,
  ShieldAlert,
  Megaphone,
  FileCheck2,
  Save,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Wrench,
  CheckCircle2,
  RefreshCw
} from "lucide-react";
import { API } from "../lib/api";
import SiteGateScreen from "../components/SiteGateScreen";
import MaintenanceTabCard from "../components/MaintenanceTabCard";
import "./SystemPersonalisation.css";

function adminHeaders() {
  try {
    const saved = JSON.parse(sessionStorage.getItem("pg-admin-session") || "null");
    return saved?.token ? { Authorization: `Bearer ${saved.token}` } : {};
  } catch {
    return {};
  }
}

const PAGE_META = [
  {
    key: "pinShop",
    label: "PIN Shop",
    impact: "Replaces the PIN Shop tab with your Maintenance card so members cannot browse or start new PIN purchases.",
    safeNote: "Existing purchased PINs & already-broadcast on-chain orders continue verifying automatically."
  },
  {
    key: "pinWallet",
    label: "Pin Wallet",
    impact: "Hides the Pin Wallet ledger and transfer form behind your Maintenance card.",
    safeNote: "Unused PIN balances and past transfer records stay completely untouched."
  },
  {
    key: "ghActivity",
    label: "GH Activity",
    impact: "Displays your Maintenance card on the GH Activity tab.",
    safeNote: "Scheduled GH releases, matched links & payout history remain active and protected."
  },
  {
    key: "myTeam",
    label: "My Team",
    impact: "Displays your Maintenance card on the My Team & Working Income tab.",
    safeNote: "Referral codes, upline/downline tree & 10-level income calculations continue normally."
  },
  {
    key: "helpSupport",
    label: "Help & Support",
    impact: "Replaces the member Support Center with your Maintenance card.",
    safeNote: "Existing open tickets, uploaded proofs & admin replies remain preserved."
  },
  {
    key: "profileSettings",
    label: "Profile & Settings",
    impact: "Shows your Maintenance card on both the Profile and Settings tabs.",
    safeNote: "Member login sessions, wallet verification & Telegram bot alerts keep working."
  }
];

const ACTION_META = [
  {
    key: "registration",
    label: "New Member Registration",
    blocks: "Blocks POST /api/auth/register even if someone calls the API directly (works instantly without editing VPS .env).",
    safeNote: "Existing members can still sign in and access their dashboards normally."
  },
  {
    key: "pinPurchase",
    label: "Buy PIN Orders",
    blocks: "Blocks creating new PIN purchase orders (POST /api/member/pins/prepare).",
    safeNote: "In-flight orders that already sent USDT on BSC continue confirming cleanly."
  },
  {
    key: "pinTransfer",
    label: "PIN Transfers",
    blocks: "Blocks member-to-member PIN transfers (POST /api/member/pins/transfer).",
    safeNote: "All existing PIN balances and prior transfer batches remain intact."
  },
  {
    key: "phRequests",
    label: "New PH Requests & Upgrades",
    blocks: "Blocks committing/upgrading daily PH and submitting new PH batches (POST /ph-streak/commit & /ph-requests/request-batch).",
    safeNote: "Already-assigned PH payments, tx confirmations & streak counters are NEVER interrupted."
  },
  {
    key: "workingGhWithdraw",
    label: "Working Income GH Withdrawals",
    blocks: "Blocks creating new 20 USDT Working Income GH withdrawals (POST /api/member/gh-requests).",
    safeNote: "Earned level income keeps accumulating in member_income_ledger safely."
  },
  {
    key: "walletChangeRequests",
    label: "Wallet Change Requests",
    blocks: "Blocks submitting new WALLET_CHANGE tickets in Support.",
    safeNote: "Already-approved wallet changes can still be signed & completed by the user."
  },
  {
    key: "supportTickets",
    label: "New Support Tickets",
    blocks: "Blocks creating new general support tickets.",
    safeNote: "Existing ticket threads and admin replies remain completely accessible."
  }
];

const SUBTABS = [
  { id: "gate", label: "Site Gate & Launch", icon: Globe },
  { id: "pages", label: "Page Maintenance", icon: LayoutGrid },
  { id: "actions", label: "Feature Switches", icon: ShieldAlert },
  { id: "ui", label: "Announcement & UI", icon: Megaphone },
  { id: "summary", label: "Safety & Summary", icon: FileCheck2 }
];

const ANNOUNCE_THEMES = [
  { id: "gold", label: "Gold Promo" },
  { id: "cyan", label: "Info Cyan" },
  { id: "amber", label: "Warning Amber" },
  { id: "red", label: "Alert Red" }
];

function toLocalDateTimeValue(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalDateTimeValue(val) {
  if (!val) return "";
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

export default function SystemPersonalisationWorkspace() {
  const [subTab, setSubTab] = useState("gate");
  const [config, setConfig] = useState(null);
  const [savedSnapshot, setSavedSnapshot] = useState("");
  const [bypassText, setBypassText] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resuming, setResuming] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const applyServerConfig = (nextCfg) => {
    setConfig(nextCfg);
    setBypassText((nextCfg?.siteMode?.bypassUids || []).join(", "));
    setSavedSnapshot(JSON.stringify(nextCfg));
  };

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const r = await fetch(`${API}/admin/system-personalisation`, { headers: adminHeaders() });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.message || "Could not load system personalisation settings.");
      applyServerConfig(d.personalisation);
    } catch (e) {
      setError(e?.message || "Failed to load settings.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const currentPayload = useMemo(() => {
    if (!config) return null;
    const uids = bypassText
      .split(/[\s,;]+/)
      .map((s) => s.trim().toUpperCase())
      .filter((s) => s.length >= 3);
    return {
      ...config,
      siteMode: {
        ...config.siteMode,
        bypassUids: [...new Set(uids)]
      }
    };
  }, [config, bypassText]);

  const isDirty = useMemo(() => {
    if (!currentPayload || !savedSnapshot) return false;
    return JSON.stringify(currentPayload) !== savedSnapshot;
  }, [currentPayload, savedSnapshot]);

  const counts = useMemo(() => {
    if (!config) return { pausedPages: 0, pausedActions: 0, siteMode: "LIVE" };
    const pausedPages = PAGE_META.filter((p) => Boolean(config.pages?.[p.key]?.enabled)).length;
    const pausedActions = ACTION_META.filter((a) => config.actions?.[a.key]?.enabled === false).length;
    return { pausedPages, pausedActions, siteMode: config.siteMode?.mode || "LIVE" };
  }, [config]);

  const updateSiteMode = (patch) => {
    setConfig((prev) => ({
      ...prev,
      siteMode: { ...prev.siteMode, ...patch }
    }));
  };

  const updatePage = (key, patch) => {
    setConfig((prev) => ({
      ...prev,
      pages: {
        ...prev.pages,
        [key]: { ...prev.pages[key], ...patch }
      }
    }));
  };

  const updateAction = (key, patch) => {
    setConfig((prev) => ({
      ...prev,
      actions: {
        ...prev.actions,
        [key]: { ...prev.actions[key], ...patch }
      }
    }));
  };

  const updateAnnouncement = (patch) => {
    setConfig((prev) => ({
      ...prev,
      announcement: { ...prev.announcement, ...patch }
    }));
  };

  const updateUi = (patch) => {
    setConfig((prev) => ({
      ...prev,
      uiToggles: { ...prev.uiToggles, ...patch }
    }));
  };

  const handleSave = async () => {
    if (!currentPayload || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(`${API}/admin/system-personalisation`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify(currentPayload)
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.message || "Could not save personalisation settings.");
      applyServerConfig(d.personalisation);
      setNotice("Saved live! Changes take effect immediately with zero server restart.");
    } catch (e) {
      setError(e?.message || "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleResumeAll = async () => {
    if (resuming) return;
    const ok = window.confirm(
      "Resume ALL pages, actions, and switch the whole site back to LIVE immediately?"
    );
    if (!ok) return;
    setResuming(true);
    setError("");
    setNotice("");
    try {
      const r = await fetch(`${API}/admin/system-personalisation/resume-all`, {
        method: "POST",
        headers: adminHeaders()
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.message || "Could not resume services.");
      applyServerConfig(d.personalisation);
      setNotice("All services resumed! Site, all 6 tabs, and all 7 actions are LIVE.");
    } catch (e) {
      setError(e?.message || "Resume failed.");
    } finally {
      setResuming(false);
    }
  };

  if (loading) {
    return (
      <div className="pg-admin-panel pg-bl-section" style={{ padding: 28 }}>
        Loading System Personalisation controls...
      </div>
    );
  }

  if (!config) {
    return (
      <div className="pg-admin-panel pg-bl-section" style={{ padding: 28 }}>
        <div className="pg-sp-notice is-error">{error || "Settings unavailable."}</div>
        <button type="button" className="pg-admin-outline" style={{ marginTop: 12 }} onClick={load}>
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  return (
    <div className="pg-sp-root">
      {/* Top Hero */}
      <section className="pg-sp-hero">
        <div>
          <p className="pg-admin-kicker">CONTROL CENTRE / SYSTEM PERSONALISATION</p>
          <h2>System Personalisation</h2>
          <p>
            Pause any individual member tab or backend action for maintenance, switch the whole site to{" "}
            <strong>Opening Soon</strong> or <strong>Full Site Maintenance</strong>, broadcast top announcements, and toggle
            celebration popups — all saved live in PostgreSQL with <strong>zero server restart</strong>.
          </p>
          <div className="pg-sp-chips">
            <span
              className={`pg-sp-chip ${
                counts.siteMode === "LIVE" ? "is-live" : counts.siteMode === "OPENING_SOON" ? "is-soon" : "is-warn"
              }`}
            >
              Site: {counts.siteMode.replace("_", " ")}
            </span>
            <span className={`pg-sp-chip ${counts.pausedPages > 0 ? "is-warn" : "is-live"}`}>
              Paused Pages: {counts.pausedPages} / {PAGE_META.length}
            </span>
            <span className={`pg-sp-chip ${counts.pausedActions > 0 ? "is-warn" : "is-live"}`}>
              Paused Actions: {counts.pausedActions} / {ACTION_META.length}
            </span>
            {isDirty && <span className="pg-sp-chip is-warn">Unsaved Changes</span>}
          </div>
        </div>

        <div className="pg-sp-hero-actions">
          <button type="button" className="pg-sp-btn-resume" onClick={handleResumeAll} disabled={resuming || saving}>
            <RotateCcw size={15} />
            <span>{resuming ? "Resuming..." : "Resume All Services"}</span>
          </button>
          <button
            type="button"
            className={`pg-sp-btn-save${isDirty ? " is-dirty" : ""}`}
            onClick={handleSave}
            disabled={saving || resuming}
          >
            <Save size={15} />
            <span>{saving ? "Saving..." : isDirty ? "Save Live Changes" : "Saved"}</span>
          </button>
        </div>
      </section>

      {notice && <div className="pg-sp-notice">{notice}</div>}
      {error && <div className="pg-sp-notice is-error">{error}</div>}

      {/* Sub-Tabs */}
      <div className="pg-sp-tabs" role="tablist" aria-label="System personalisation sections">
        {SUBTABS.map((tab) => {
          const IconComp = tab.icon;
          const badge =
            tab.id === "pages" && counts.pausedPages > 0
              ? counts.pausedPages
              : tab.id === "actions" && counts.pausedActions > 0
              ? counts.pausedActions
              : null;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={subTab === tab.id}
              className={`pg-sp-tab${subTab === tab.id ? " active" : ""}`}
              onClick={() => setSubTab(tab.id)}
            >
              <IconComp size={15} />
              <span>{tab.label}</span>
              {badge !== null && <span className="pg-sp-tab-badge">{badge}</span>}
            </button>
          );
        })}
      </div>

      {/* SUBTAB 1: SITE GATE & LAUNCH MODE */}
      {subTab === "gate" && (
        <div className="pg-sp-root">
          <div className="pg-sp-section-note">
            <strong>How Site Gate works:</strong> Choose whether public visitors see the normal PeerOrbit site, an{" "}
            <strong>Opening Soon countdown</strong>, or a <strong>Full Site Maintenance</strong> screen.{" "}
            <strong>/admin ALWAYS stays unlocked</strong>, and any Tester UIDs listed below can sign in to bypass the gate
            and test live safely.
          </div>

          <div className="pg-sp-mode-grid">
            {[
              {
                id: "LIVE",
                title: "Live Mode (Normal)",
                desc: "All visitors and members can browse normally. Individual page/action switches still apply.",
                icon: CheckCircle2
              },
              {
                id: "OPENING_SOON",
                title: "Opening Soon Countdown",
                desc: "Shows a full-screen countdown timer to your launch date/time. Great before public launch.",
                icon: Sparkles
              },
              {
                id: "MAINTENANCE",
                title: "Full Site Maintenance",
                desc: "Shows a full-screen scheduled maintenance notice with optional ETA for emergency or upgrade windows.",
                icon: Wrench
              }
            ].map((opt) => {
              const IconComp = opt.icon;
              const selected = config.siteMode.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`pg-sp-mode-card${selected ? " is-selected" : ""}`}
                  onClick={() => updateSiteMode({ mode: opt.id })}
                >
                  <IconComp size={20} color={selected ? "#facc15" : "#94a3b8"} />
                  <strong>{opt.title}</strong>
                  <p>{opt.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="pg-sp-grid-2">
            <div className="pg-sp-card">
              <div className="pg-sp-card-head">
                <div>
                  <h4>Gate Screen Content</h4>
                  <p>Text shown to public visitors when Opening Soon or Full Site Maintenance is active.</p>
                </div>
              </div>

              <div className="pg-sp-field">
                <label>Headline</label>
                <input
                  value={config.siteMode.headline || ""}
                  maxLength={120}
                  onChange={(e) => updateSiteMode({ headline: e.target.value })}
                  placeholder="PeerOrbit is Launching Soon"
                />
              </div>

              <div className="pg-sp-field">
                <label>Message</label>
                <textarea
                  value={config.siteMode.message || ""}
                  maxLength={400}
                  onChange={(e) => updateSiteMode({ message: e.target.value })}
                  placeholder="Write a clear message for visitors..."
                />
              </div>

              <div className="pg-sp-field">
                <label>Launch Date &amp; Time (Used for Opening Soon Countdown)</label>
                <input
                  type="datetime-local"
                  value={toLocalDateTimeValue(config.siteMode.launchAt)}
                  onChange={(e) => updateSiteMode({ launchAt: fromLocalDateTimeValue(e.target.value) })}
                />
                <small>Uses your device timezone and saves as exact UTC so everyone worldwide sees the same countdown.</small>
              </div>

              <div className="pg-sp-field">
                <label>Estimated Return / ETA (Optional)</label>
                <input
                  value={config.siteMode.eta || ""}
                  maxLength={80}
                  onChange={(e) => updateSiteMode({ eta: e.target.value })}
                  placeholder="e.g. Back at 4:30 PM IST"
                />
              </div>

              <div className="pg-sp-field">
                <label>Founder / Tester Bypass UIDs (Comma Separated)</label>
                <input
                  value={bypassText}
                  onChange={(e) => setBypassText(e.target.value)}
                  placeholder="ORB29DO7, ORB166N0"
                />
                <small>
                  Hidden from public visitors. These UIDs can click "Tester Sign In" on the gate screen to use the full live
                  dashboard while the public stays gated.
                </small>
              </div>
            </div>

            <div className="pg-sp-card">
              <div className="pg-sp-card-head">
                <div>
                  <h4>Live Visitor Preview</h4>
                  <p>Exact preview of what public visitors will see when the gate is turned ON.</p>
                </div>
              </div>
              <SiteGateScreen
                siteMode={{
                  ...config.siteMode,
                  mode: config.siteMode.mode === "LIVE" ? "OPENING_SOON" : config.siteMode.mode
                }}
                preview
              />
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 2: PER-PAGE MAINTENANCE */}
      {subTab === "pages" && (
        <div className="pg-sp-root">
          <div className="pg-sp-section-note">
            <strong>Per-Page Maintenance:</strong> Pause any single member tab independently. Users stay logged in and all
            other tabs work normally — only the paused tab shows your Maintenance Window card.
          </div>

          <div className="pg-sp-grid-2">
            {PAGE_META.map((meta) => {
              const p = config.pages[meta.key] || { enabled: false, title: "", message: "", eta: "" };
              const paused = Boolean(p.enabled);
              return (
                <div key={meta.key} className={`pg-sp-card${paused ? " is-paused" : ""}`}>
                  <div className="pg-sp-card-head">
                    <div>
                      <h4>{meta.label}</h4>
                      <p>{meta.impact}</p>
                    </div>
                    <button
                      type="button"
                      className={`pg-sp-switch${paused ? " is-paused" : ""}`}
                      onClick={() => updatePage(meta.key, { enabled: !paused })}
                    >
                      {paused ? "IN MAINTENANCE" : "LIVE"}
                    </button>
                  </div>

                  <div className="pg-sp-safe-line">
                    <ShieldCheck size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{meta.safeNote}</span>
                  </div>

                  <div className="pg-sp-field">
                    <label>Maintenance Card Title</label>
                    <input
                      value={p.title || ""}
                      maxLength={120}
                      onChange={(e) => updatePage(meta.key, { title: e.target.value })}
                    />
                  </div>

                  <div className="pg-sp-field">
                    <label>Maintenance Message</label>
                    <textarea
                      value={p.message || ""}
                      maxLength={400}
                      onChange={(e) => updatePage(meta.key, { message: e.target.value })}
                    />
                  </div>

                  <div className="pg-sp-field">
                    <label>ETA / Return Time (Optional)</label>
                    <input
                      value={p.eta || ""}
                      maxLength={80}
                      onChange={(e) => updatePage(meta.key, { eta: e.target.value })}
                      placeholder="e.g. Back by 3:00 PM IST"
                    />
                  </div>

                  {paused && (
                    <div>
                      <small style={{ color: "#fde68a", fontWeight: 700, display: "block", marginBottom: 6 }}>
                        Live Preview of Paused Tab Card:
                      </small>
                      <MaintenanceTabCard
                        pageLabel={meta.label}
                        title={p.title}
                        message={p.message}
                        eta={p.eta}
                        compact
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUBTAB 3: FEATURE & ACTION SWITCHES */}
      {subTab === "actions" && (
        <div className="pg-sp-root">
          <div className="pg-sp-section-note">
            <strong>Backend-Enforced Action Switches:</strong> Pausing any action here blocks its server API directly (returns
            HTTP 503 with your message), so even direct API calls cannot bypass maintenance. Turning any switch off{" "}
            <strong>never cancels in-flight blockchain transactions</strong>.
          </div>

          <div className="pg-sp-grid-2">
            {ACTION_META.map((meta) => {
              const a = config.actions[meta.key] || { enabled: true, message: "" };
              const active = a.enabled !== false;
              return (
                <div key={meta.key} className={`pg-sp-card${!active ? " is-paused" : ""}`}>
                  <div className="pg-sp-card-head">
                    <div>
                      <h4>{meta.label}</h4>
                      <p>{meta.blocks}</p>
                    </div>
                    <button
                      type="button"
                      className={`pg-sp-switch${!active ? " is-paused" : ""}`}
                      onClick={() => updateAction(meta.key, { enabled: !active })}
                    >
                      {active ? "ACTIVE" : "PAUSED"}
                    </button>
                  </div>

                  <div className="pg-sp-safe-line">
                    <ShieldCheck size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{meta.safeNote}</span>
                  </div>

                  <div className="pg-sp-field">
                    <label>User Message Shown When Paused</label>
                    <textarea
                      value={a.message || ""}
                      maxLength={400}
                      onChange={(e) => updateAction(meta.key, { message: e.target.value })}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUBTAB 4: ANNOUNCEMENT & UI TOGGLES */}
      {subTab === "ui" && (
        <div className="pg-sp-grid-2">
          <div className="pg-sp-card">
            <div className="pg-sp-card-head">
              <div>
                <h4>Global Top Announcement Bar</h4>
                <p>Displays a clean notice banner at the top of every member's dashboard.</p>
              </div>
              <button
                type="button"
                className={`pg-sp-switch${config.announcement.enabled ? "" : " is-paused"}`}
                onClick={() => updateAnnouncement({ enabled: !config.announcement.enabled })}
              >
                {config.announcement.enabled ? "VISIBLE" : "HIDDEN"}
              </button>
            </div>

            <div className="pg-sp-field">
              <label>Banner Color Theme</label>
              <div className="pg-sp-theme-row">
                {ANNOUNCE_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`pg-sp-theme-btn${config.announcement.theme === t.id ? " active" : ""}`}
                    onClick={() => updateAnnouncement({ theme: t.id })}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pg-sp-field">
              <label>Announcement Text</label>
              <textarea
                value={config.announcement.text || ""}
                maxLength={280}
                onChange={(e) => updateAnnouncement({ text: e.target.value })}
                placeholder="e.g. PIN Shop maintenance scheduled tonight 2:00–2:15 AM IST."
              />
            </div>

            <div className="pg-sp-grid-2">
              <div className="pg-sp-field">
                <label>Optional Button Label</label>
                <input
                  value={config.announcement.linkLabel || ""}
                  maxLength={40}
                  onChange={(e) => updateAnnouncement({ linkLabel: e.target.value })}
                  placeholder="Learn More"
                />
              </div>
              <div className="pg-sp-field">
                <label>Optional Link URL (https:// or /path)</label>
                <input
                  value={config.announcement.linkUrl || ""}
                  maxLength={300}
                  onChange={(e) => updateAnnouncement({ linkUrl: e.target.value })}
                  placeholder="https://peerorbit.org"
                />
              </div>
            </div>

            <div>
              <small style={{ color: "#cbd5e1", fontWeight: 700, display: "block", marginBottom: 6 }}>
                Live Announcement Preview:
              </small>
              <div className={`pg-sp-announce-preview theme-${config.announcement.theme || "gold"}`}>
                <span>{config.announcement.text || "Your announcement text will appear here."}</span>
                {config.announcement.linkLabel && (
                  <span style={{ textDecoration: "underline", fontWeight: 800 }}>
                    {config.announcement.linkLabel} &rarr;
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="pg-sp-card">
            <div className="pg-sp-card-head">
              <div>
                <h4>Daily PH Streak Celebration Popup</h4>
                <p>
                  Master ON/OFF switch for the neon <strong>PH Streak Completed!</strong> popup shown once per day when a
                  member completes today's Platform Streak.
                </p>
              </div>
              <button
                type="button"
                className={`pg-sp-switch${config.uiToggles.streakCelebrationPopup !== false ? "" : " is-paused"}`}
                onClick={() =>
                  updateUi({ streakCelebrationPopup: !(config.uiToggles.streakCelebrationPopup !== false) })
                }
              >
                {config.uiToggles.streakCelebrationPopup !== false ? "ENABLED" : "DISABLED"}
              </button>
            </div>

            <div className="pg-sp-safe-line">
              <ShieldCheck size={14} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>
                Turning this popup OFF only hides the dashboard popup modal. Telegram Bot streak banner notifications keep
                delivering normally.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* SUBTAB 5: SAFETY RULES & LIVE SUMMARY */}
      {subTab === "summary" && (
        <div className="pg-sp-grid-2">
          <div className="pg-sp-card">
            <div className="pg-sp-card-head">
              <div>
                <h4>Active Overrides Summary</h4>
                <p>
                  Last saved:{" "}
                  <strong>
                    {config.updatedAt ? new Date(config.updatedAt).toLocaleString() : "Using default live settings"}
                  </strong>
                  {config.updatedBy ? ` by ${config.updatedBy}` : ""}
                </p>
              </div>
            </div>

            <div className="pg-sp-summary-list">
              <div className="pg-sp-summary-row">
                <span>Site Gate Mode</span>
                <strong>{config.siteMode.mode.replace("_", " ")}</strong>
              </div>
              <div className="pg-sp-summary-row">
                <span>Paused Member Tabs</span>
                <strong>
                  {counts.pausedPages === 0
                    ? "None (All 6 Live)"
                    : PAGE_META.filter((p) => config.pages[p.key]?.enabled)
                        .map((p) => p.label)
                        .join(", ")}
                </strong>
              </div>
              <div className="pg-sp-summary-row">
                <span>Paused Backend Actions</span>
                <strong>
                  {counts.pausedActions === 0
                    ? "None (All 7 Active)"
                    : ACTION_META.filter((a) => config.actions[a.key]?.enabled === false)
                        .map((a) => a.label)
                        .join(", ")}
                </strong>
              </div>
              <div className="pg-sp-summary-row">
                <span>Top Announcement Bar</span>
                <strong>{config.announcement.enabled && config.announcement.text ? "VISIBLE" : "HIDDEN"}</strong>
              </div>
              <div className="pg-sp-summary-row">
                <span>Daily Streak Celebration Popup</span>
                <strong>{config.uiToggles.streakCelebrationPopup !== false ? "ENABLED" : "DISABLED"}</strong>
              </div>
              <div className="pg-sp-summary-row">
                <span>Tester Bypass UIDs</span>
                <strong>{config.siteMode.bypassUids?.length ? config.siteMode.bypassUids.join(", ") : "None"}</strong>
              </div>
            </div>
          </div>

          <div className="pg-sp-card">
            <div className="pg-sp-card-head">
              <div>
                <h4>Built-In Safety Guarantees</h4>
                <p>What System Personalisation protects automatically at all times.</p>
              </div>
            </div>
            <div className="pg-sp-summary-list">
              {[
                "/admin console is NEVER locked out by Site Gate or Maintenance mode.",
                "In-flight on-chain USDT payments (PIN & PH verification) keep completing even while actions are paused.",
                "Every Save and Resume All action is recorded in the Admin Audit Log.",
                "Tester Bypass UIDs are checked server-side and never leaked to public visitors.",
                "Zero server restart or rebuild needed — updates apply immediately across all PM2 workers."
              ].map((line) => (
                <div key={line} className="pg-sp-safe-line">
                  <ShieldCheck size={14} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{line}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
