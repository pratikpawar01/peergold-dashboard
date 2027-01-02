const { pool } = require('../db');

const SETTINGS_KEY = 'system_personalisation';
// Always read fresh from PostgreSQL primary key (~0.2ms) so updates apply
// instantly across all PM2 cluster workers and Vercel serverless instances.
const CACHE_TTL_MS = 0;

const PAGE_DEFINITIONS = {
  pinShop: {
    label: 'PIN Shop',
    defaultTitle: 'PIN Shop Under Maintenance',
    defaultMessage: 'We are upgrading the PIN Shop experience. Please check back shortly — your existing PINs remain completely safe.',
    defaultEta: ''
  },
  pinWallet: {
    label: 'Pin Wallet',
    defaultTitle: 'Pin Wallet Under Maintenance',
    defaultMessage: 'Pin Wallet ledger & transfers are temporarily paused for maintenance. Your unused PIN balance is safe.',
    defaultEta: ''
  },
  ghActivity: {
    label: 'GH Activity',
    defaultTitle: 'GH Activity Under Maintenance',
    defaultMessage: 'GH payout tracking is temporarily undergoing maintenance. All active entitlements and payouts remain protected.',
    defaultEta: ''
  },
  myTeam: {
    label: 'My Team',
    defaultTitle: 'My Team Under Maintenance',
    defaultMessage: 'Team tree & Working Income view is temporarily paused for maintenance. Your referrals and earnings remain intact.',
    defaultEta: ''
  },
  helpSupport: {
    label: 'Help & Support',
    defaultTitle: 'Support Center Under Maintenance',
    defaultMessage: 'Our Support Center is temporarily offline for maintenance. Existing tickets are preserved and will resume shortly.',
    defaultEta: ''
  },
  profileSettings: {
    label: 'Profile & Settings',
    defaultTitle: 'Profile & Settings Under Maintenance',
    defaultMessage: 'Profile and account settings are temporarily paused for maintenance. Your account security stays active.',
    defaultEta: ''
  }
};

const ACTION_DEFINITIONS = {
  registration: {
    label: 'New Member Registration',
    defaultMessage: 'New member registrations are temporarily paused for maintenance. Please try again shortly.'
  },
  pinPurchase: {
    label: 'Buy PIN Orders',
    defaultMessage: 'New PIN purchase orders are temporarily paused for maintenance. Existing on-chain orders will continue verifying.'
  },
  pinTransfer: {
    label: 'PIN Transfers',
    defaultMessage: 'PIN transfers between members are temporarily paused for maintenance. Your PIN balance is safe.'
  },
  phRequests: {
    label: 'New PH Requests & Upgrades',
    defaultMessage: 'New PH requests and daily commitment upgrades are temporarily paused for maintenance. Already-submitted PH payments are unaffected.'
  },
  workingGhWithdraw: {
    label: 'Working Income GH Withdrawals',
    defaultMessage: 'Working Income GH withdrawals are temporarily paused for maintenance. Your unclaimed balance remains safe.'
  },
  walletChangeRequests: {
    label: 'Wallet Change Requests',
    defaultMessage: 'New wallet change requests are temporarily paused for maintenance. Existing approved requests can still be verified.'
  },
  supportTickets: {
    label: 'New Support Tickets',
    defaultMessage: 'New support ticket submissions are temporarily paused for maintenance. Existing tickets remain open.'
  }
};

const ALLOWED_SITE_MODES = ['LIVE', 'OPENING_SOON', 'MAINTENANCE'];
const ALLOWED_THEMES = ['gold', 'cyan', 'amber', 'red'];
const PAGE_KEYS = Object.keys(PAGE_DEFINITIONS);
const ACTION_KEYS = Object.keys(ACTION_DEFINITIONS);

function buildDefaultPersonalisation() {
  const pages = {};
  for (const key of PAGE_KEYS) {
    const def = PAGE_DEFINITIONS[key];
    pages[key] = {
      enabled: false,
      title: def.defaultTitle,
      message: def.defaultMessage,
      eta: def.defaultEta
    };
  }
  const actions = {};
  for (const key of ACTION_KEYS) {
    const def = ACTION_DEFINITIONS[key];
    actions[key] = {
      enabled: true,
      message: def.defaultMessage
    };
  }
  return {
    siteMode: {
      mode: 'LIVE',
      headline: 'PeerOrbit is Updating',
      message: 'We are performing a scheduled upgrade to make PeerOrbit even faster and safer. Please check back soon.',
      launchAt: '',
      eta: '',
      bypassUids: []
    },
    pages,
    actions,
    announcement: {
      enabled: false,
      theme: 'gold',
      text: '',
      linkLabel: '',
      linkUrl: ''
    },
    uiToggles: {
      streakCelebrationPopup: true
    },
    updatedAt: null,
    updatedBy: ''
  };
}

function clampText(val, maxLen, fallback = '') {
  if (val === undefined || val === null) return fallback;
  const s = String(val).replace(/\s+/g, ' ').trim();
  return s.slice(0, maxLen);
}

function clampMultiline(val, maxLen, fallback = '') {
  if (val === undefined || val === null) return fallback;
  const s = String(val).replace(/\r\n/g, '\n').trim();
  return s.slice(0, maxLen);
}

function sanitizeSafeUrl(val) {
  const raw = String(val || '').trim();
  if (!raw) return '';
  if (/^\/(?!\/)[^\s]*$/.test(raw)) return raw.slice(0, 300);
  if (/^https:\/\/[^\s]+$/i.test(raw)) return raw.slice(0, 300);
  return '';
}

function sanitizeBypassUids(input) {
  let list = [];
  if (Array.isArray(input)) {
    list = input;
  } else if (typeof input === 'string') {
    list = input.split(/[\s,;]+/);
  }
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const cleaned = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleaned.length < 3 || cleaned.length > 32) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 25) break;
  }
  return out;
}

function sanitizeLaunchAt(val) {
  const raw = String(val || '').trim();
  if (!raw) return '';
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toISOString();
}

function normalizeStored(raw) {
  const base = buildDefaultPersonalisation();
  if (!raw || typeof raw !== 'object') return base;

  const sm = raw.siteMode && typeof raw.siteMode === 'object' ? raw.siteMode : {};
  const modeCandidate = String(sm.mode || 'LIVE').toUpperCase();
  base.siteMode = {
    mode: ALLOWED_SITE_MODES.includes(modeCandidate) ? modeCandidate : 'LIVE',
    headline: clampText(sm.headline, 120, base.siteMode.headline),
    message: clampMultiline(sm.message, 400, base.siteMode.message),
    launchAt: sanitizeLaunchAt(sm.launchAt),
    eta: clampText(sm.eta, 80, ''),
    bypassUids: sanitizeBypassUids(sm.bypassUids)
  };

  const inPages = raw.pages && typeof raw.pages === 'object' ? raw.pages : {};
  for (const key of PAGE_KEYS) {
    const p = inPages[key] && typeof inPages[key] === 'object' ? inPages[key] : {};
    base.pages[key] = {
      enabled: Boolean(p.enabled),
      title: clampText(p.title, 120, base.pages[key].title) || base.pages[key].title,
      message: clampMultiline(p.message, 400, base.pages[key].message) || base.pages[key].message,
      eta: clampText(p.eta, 80, '')
    };
  }

  const inActions = raw.actions && typeof raw.actions === 'object' ? raw.actions : {};
  for (const key of ACTION_KEYS) {
    const a = inActions[key] && typeof inActions[key] === 'object' ? inActions[key] : {};
    base.actions[key] = {
      enabled: a.enabled === undefined ? true : Boolean(a.enabled),
      message: clampMultiline(a.message, 400, base.actions[key].message) || base.actions[key].message
    };
  }

  const ann = raw.announcement && typeof raw.announcement === 'object' ? raw.announcement : {};
  const themeCandidate = String(ann.theme || 'gold').toLowerCase();
  base.announcement = {
    enabled: Boolean(ann.enabled),
    theme: ALLOWED_THEMES.includes(themeCandidate) ? themeCandidate : 'gold',
    text: clampMultiline(ann.text, 280, ''),
    linkLabel: clampText(ann.linkLabel, 40, ''),
    linkUrl: sanitizeSafeUrl(ann.linkUrl)
  };

  const ui = raw.uiToggles && typeof raw.uiToggles === 'object' ? raw.uiToggles : {};
  base.uiToggles = {
    streakCelebrationPopup: ui.streakCelebrationPopup === undefined ? true : Boolean(ui.streakCelebrationPopup)
  };

  base.updatedAt = raw.updatedAt || null;
  base.updatedBy = clampText(raw.updatedBy, 160, '');
  return base;
}

function sanitizePersonalisation(input, existing, actorEmail = '') {
  const prev = normalizeStored(existing);
  const src = input && typeof input === 'object' ? input : {};
  const merged = {
    siteMode: src.siteMode !== undefined ? { ...prev.siteMode, ...src.siteMode } : prev.siteMode,
    pages: { ...prev.pages },
    actions: { ...prev.actions },
    announcement: src.announcement !== undefined ? { ...prev.announcement, ...src.announcement } : prev.announcement,
    uiToggles: src.uiToggles !== undefined ? { ...prev.uiToggles, ...src.uiToggles } : prev.uiToggles,
    updatedAt: new Date().toISOString(),
    updatedBy: String(actorEmail || prev.updatedBy || '').trim().slice(0, 160)
  };
  if (src.pages && typeof src.pages === 'object') {
    for (const key of PAGE_KEYS) {
      if (src.pages[key] && typeof src.pages[key] === 'object') {
        merged.pages[key] = { ...prev.pages[key], ...src.pages[key] };
      }
    }
  }
  if (src.actions && typeof src.actions === 'object') {
    for (const key of ACTION_KEYS) {
      if (src.actions[key] && typeof src.actions[key] === 'object') {
        merged.actions[key] = { ...prev.actions[key], ...src.actions[key] };
      }
    }
  }
  return normalizeStored(merged);
}

let _cache = null;
let _cacheAt = 0;

function invalidatePersonalisationCache() {
  _cache = null;
  _cacheAt = 0;
}

async function getSystemPersonalisation({ forceRefresh = false } = {}) {
  if (!forceRefresh && _cache && Date.now() - _cacheAt < CACHE_TTL_MS) {
    return _cache;
  }
  try {
    const r = await pool.query('SELECT value FROM app_settings WHERE key=$1', [SETTINGS_KEY]);
    const normalized = normalizeStored(r.rows[0]?.value || null);
    _cache = normalized;
    _cacheAt = Date.now();
    return normalized;
  } catch (error) {
    console.error('[SYSTEM PERSONALISATION] Read failed, using safe defaults:', error?.message || error);
    return _cache || buildDefaultPersonalisation();
  }
}

function summarizePersonalisation(cfg) {
  const pausedPages = PAGE_KEYS.filter((k) => cfg.pages[k]?.enabled);
  const pausedActions = ACTION_KEYS.filter((k) => cfg.actions[k]?.enabled === false);
  return {
    siteMode: cfg.siteMode.mode,
    pausedPagesCount: pausedPages.length,
    totalPagesCount: PAGE_KEYS.length,
    pausedPages,
    pausedActionsCount: pausedActions.length,
    totalActionsCount: ACTION_KEYS.length,
    pausedActions,
    announcementEnabled: Boolean(cfg.announcement.enabled && cfg.announcement.text),
    streakCelebrationPopup: cfg.uiToggles.streakCelebrationPopup !== false
  };
}

async function saveSystemPersonalisation(input, actorEmail = '') {
  const existing = await getSystemPersonalisation({ forceRefresh: true });
  const next = sanitizePersonalisation(input, existing, actorEmail);
  await pool.query(
    `INSERT INTO app_settings(key, value) VALUES($1, $2::jsonb)
     ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
    [SETTINGS_KEY, JSON.stringify(next)]
  );
  _cache = next;
  _cacheAt = Date.now();
  return next;
}

async function resumeAllSystemPersonalisation(actorEmail = '') {
  const existing = await getSystemPersonalisation({ forceRefresh: true });
  const defaults = buildDefaultPersonalisation();
  const next = normalizeStored({
    ...existing,
    siteMode: {
      ...existing.siteMode,
      mode: 'LIVE',
      eta: ''
    },
    pages: Object.fromEntries(
      PAGE_KEYS.map((k) => [k, { ...existing.pages[k], enabled: false, eta: '' }])
    ),
    actions: Object.fromEntries(
      ACTION_KEYS.map((k) => [k, { ...existing.actions[k], enabled: true }])
    ),
    announcement: existing.announcement || defaults.announcement,
    uiToggles: existing.uiToggles || defaults.uiToggles,
    updatedAt: new Date().toISOString(),
    updatedBy: String(actorEmail || '').trim().slice(0, 160)
  });
  await pool.query(
    `INSERT INTO app_settings(key, value) VALUES($1, $2::jsonb)
     ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
    [SETTINGS_KEY, JSON.stringify(next)]
  );
  _cache = next;
  _cacheAt = Date.now();
  return next;
}

function buildPublicPersonalisation(cfg, memberCodes = []) {
  const normalized = normalizeStored(cfg);
  const bypassSet = new Set((normalized.siteMode.bypassUids || []).map((u) => String(u).toUpperCase()));
  const codes = Array.isArray(memberCodes) ? memberCodes : [memberCodes];
  const bypassed = codes.some((c) => {
    const clean = String(c || '').trim().toUpperCase();
    return clean && bypassSet.has(clean);
  });

  // Never leak bypassUids list publicly!
  return {
    siteMode: {
      mode: normalized.siteMode.mode,
      headline: normalized.siteMode.headline,
      message: normalized.siteMode.message,
      launchAt: normalized.siteMode.launchAt,
      eta: normalized.siteMode.eta,
      bypassed: Boolean(bypassed)
    },
    pages: normalized.pages,
    actions: normalized.actions,
    announcement: normalized.announcement,
    uiToggles: normalized.uiToggles,
    updatedAt: normalized.updatedAt
  };
}

async function checkActionMaintenance(actionKey) {
  if (!ACTION_KEYS.includes(actionKey)) return { blocked: false };
  const cfg = await getSystemPersonalisation();
  const action = cfg.actions[actionKey];
  if (action && action.enabled === false) {
    return {
      blocked: true,
      message: action.message || ACTION_DEFINITIONS[actionKey].defaultMessage
    };
  }
  return { blocked: false };
}

module.exports = {
  SETTINGS_KEY,
  PAGE_KEYS,
  ACTION_KEYS,
  PAGE_DEFINITIONS,
  ACTION_DEFINITIONS,
  buildDefaultPersonalisation,
  sanitizePersonalisation,
  getSystemPersonalisation,
  saveSystemPersonalisation,
  resumeAllSystemPersonalisation,
  invalidatePersonalisationCache,
  buildPublicPersonalisation,
  summarizePersonalisation,
  checkActionMaintenance
};
