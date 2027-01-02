export const ADMIN_SESSION_KEY = "pg-admin-session";
export const ADMIN_SESSION_TTL_MS = 12 * 60 * 60 * 1000; // Strict 12-hour admin session (matches backend JWT).

function readJwtExpMs(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    const exp = Number(payload?.exp || 0);
    return Number.isFinite(exp) && exp > 0 ? exp * 1000 : null;
  } catch {
    return null;
  }
}

export function clearAdminSession() {
  try { localStorage.removeItem(ADMIN_SESSION_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem(ADMIN_SESSION_KEY); } catch { /* ignore */ }
}

export function saveAdminSession(session) {
  if (!session?.token) return null;
  const expiresAt = readJwtExpMs(session.token) || (Date.now() + ADMIN_SESSION_TTL_MS);
  const record = { ...session, expiresAt };
  try { localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(record)); } catch { /* ignore */ }
  try { sessionStorage.removeItem(ADMIN_SESSION_KEY); } catch { /* ignore */ }
  return record;
}

export function readAdminSession() {
  let saved = null;
  let migratedFromSession = false;

  try {
    saved = JSON.parse(localStorage.getItem(ADMIN_SESSION_KEY) || "null");
  } catch {
    saved = null;
  }

  if (!saved?.token) {
    try {
      const legacy = JSON.parse(sessionStorage.getItem(ADMIN_SESSION_KEY) || "null");
      if (legacy?.token) {
        saved = legacy;
        migratedFromSession = true;
      }
    } catch {
      saved = null;
    }
  }

  if (!saved?.token) return null;

  const expMs = readJwtExpMs(saved.token) || Number(saved.expiresAt || 0);
  if (expMs > 0 && Date.now() >= expMs) {
    clearAdminSession();
    return null;
  }

  if (migratedFromSession) {
    saveAdminSession(saved);
  }
  return saved;
}

export function getAdminAuthHeaders() {
  const saved = readAdminSession();
  return saved?.token ? { Authorization: `Bearer ${saved.token}` } : {};
}
