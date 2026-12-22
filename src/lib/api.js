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
  const { timeoutMs = 30000, ...fetchOptions } = options;
  const session = readMemberSession();
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;
  const connectedWallet = sessionStorage.getItem("peergold-connected-wallet");
  if (connectedWallet && !headers["X-Connected-Wallet"]) headers["X-Connected-Wallet"] = connectedWallet;
  const controller = new AbortController();
  const externalSignal = fetchOptions.signal;
  let timedOut = false;
  const timeoutId = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs)
    : null;
  const abortFromCaller = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", abortFromCaller, { once: true });
  }
  let response;
  try {
    response = await fetch(`${API}${path}`, { ...fetchOptions, headers, signal: controller.signal });
  } catch (error) {
    if (timedOut) {
      const timeoutError = new Error("The server is taking longer than expected. Please try again.");
      timeoutError.code = "API_TIMEOUT";
      throw timeoutError;
    }
    if (error?.name === "AbortError") throw new Error("Request cancelled.");
    throw error;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener("abort", abortFromCaller);
  }
  const contentType = response.headers.get("content-type") || "";
  const raw = await response.text();
  let data = {};
  if (contentType.includes("application/json")) {
    try { data = raw ? JSON.parse(raw) : {}; }
    catch { throw new Error("The server returned invalid JSON. Please refresh and try again."); }
  } else if (raw.trim()) {
    throw new Error("The API returned a non-JSON response. Check the API deployment and route configuration.");
  }
  if (!response.ok || data.success === false) {
    const statusMessages = {
      401: "Your session has expired. Please sign in again.",
      403: "You do not have permission to perform this action.",
      404: "The requested API route was not found. Please refresh after the latest deployment.",
      422: "Some submitted values are invalid. Review them and try again.",
      429: "Too many requests. Wait a moment and try again.",
      500: "The server could not complete the request. Please try again later."
    };
    const error = new Error(data.message || statusMessages[response.status] || `Request failed (${response.status}).`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}
