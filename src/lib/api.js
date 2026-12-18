// Local development talks to the local Express server. Vercel uses the same
// origin so desktop and mobile browsers never point at their own localhost.
const API_BASE_URL = (import.meta.env.DEV ? "http://localhost:5000/api" : "/api").replace(/\/+$/, "");

export const API = API_BASE_URL;
export const MEMBER_SESSION_KEY = "peergold-member-session";

export function readMemberSession() {
  try {
    const value = JSON.parse(localStorage.getItem(MEMBER_SESSION_KEY) || "null");
    return value?.token && value?.user ? value : null;
  } catch {
    return null;
  }
}

export function saveMemberSession(session) {
  localStorage.setItem(MEMBER_SESSION_KEY, JSON.stringify(session));
}

export function clearMemberSession() {
  localStorage.removeItem(MEMBER_SESSION_KEY);
}

export async function apiRequest(path, options = {}) {
  const session = readMemberSession();
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;
  const connectedWallet = sessionStorage.getItem("peergold-connected-wallet");
  if (connectedWallet && !headers["X-Connected-Wallet"]) headers["X-Connected-Wallet"] = connectedWallet;
  const walletSession = sessionStorage.getItem("peergold-wallet-session");
  if (walletSession && !headers["X-Wallet-Session"]) headers["X-Wallet-Session"] = walletSession;
  const response = await fetch(`${API}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || `Request failed (${response.status}).`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}
