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

let sessionEndDispatched = false;
export function notifyMemberSessionEnded({ code = "SESSION_EXPIRED", message = "Your session has expired. Please sign in again." } = {}) {
  const hadSession = Boolean(readMemberSession());
  clearMemberSession();
  try {
    sessionStorage.removeItem("peergold-connected-wallet");
    localStorage.removeItem("wagmi.recentConnectorId");
  } catch { /* storage may be unavailable */ }
  if (!hadSession || sessionEndDispatched) return;
  sessionEndDispatched = true;
  try {
    window.dispatchEvent(new CustomEvent("pg-member-session-ended", { detail: { code, message } }));
  } finally {
    window.setTimeout(() => { sessionEndDispatched = false; }, 1200);
  }
}

const SKIP_AUTO_LOGOUT_PATHS = ["/auth/login", "/auth/signup", "/auth/verify-otp", "/auth/forgot-password", "/auth/change-password", "/auth/logout", "/admin/"];

const inflightGetRequests = new Map();

export async function apiRequest(path, options = {}) {
  const { timeoutMs = 20000, skipDedupe = false, ...fetchOptions } = options;
  const method = String(fetchOptions.method || "GET").toUpperCase();
  const isGet = method === "GET" && !fetchOptions.body;
  const session = readMemberSession();
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (session?.token) headers.Authorization = `Bearer ${session.token}`;
  const connectedWallet = sessionStorage.getItem("peergold-connected-wallet");
  if (connectedWallet && !headers["X-Connected-Wallet"]) headers["X-Connected-Wallet"] = connectedWallet;

  // Deduplicate identical concurrent GET requests so rapid re-renders or
  // overlapping hooks share one network call instead of choking the pool.
  const dedupeKey = isGet && !skipDedupe && !fetchOptions.signal
    ? `${session?.token || ""}:${connectedWallet || ""}:${path}`
    : null;
  if (dedupeKey && inflightGetRequests.has(dedupeKey)) {
    return inflightGetRequests.get(dedupeKey);
  }

  const execute = async (allowRetry) => {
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
        if (isGet && allowRetry && !externalSignal?.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 350));
          return execute(false);
        }
        const timeoutError = new Error("Unable to complete the request right now. Please try again.");
        timeoutError.code = "API_TIMEOUT";
        throw timeoutError;
      }
      if (error?.name === "AbortError") throw new Error("Request cancelled.");
      if (isGet && allowRetry && !externalSignal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        return execute(false);
      }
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
      catch { throw new Error("Unable to read the response. Please refresh and try again."); }
    } else if (raw.trim()) {
      throw new Error("Unexpected response received. Please refresh and try again.");
    }
    if (!response.ok || data.success === false) {
      if (isGet && allowRetry && !externalSignal?.aborted && (response.status === 503 && data.code === "DB_CONNECTION_RETRY")) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        return execute(false);
      }
      const statusMessages = {
        401: "Your session has expired. Please sign in again.",
        403: "You do not have permission to perform this action.",
        404: "The requested resource was not found. Please refresh and try again.",
        422: "Some submitted values are invalid. Review them and try again.",
        429: "Too many requests. Please wait a moment and try again.",
        500: "Unable to complete the request right now. Please try again."
      };
      const error = new Error(data.message || statusMessages[response.status] || `Request failed (${response.status}).`);
      error.status = response.status;
      error.code = data.code;
      const shouldAutoLogout =
        response.status === 401 &&
        Boolean(session?.token) &&
        !SKIP_AUTO_LOGOUT_PATHS.some((prefix) => String(path || "").startsWith(prefix));
      if (shouldAutoLogout) {
        notifyMemberSessionEnded({
          code: data.code || "SESSION_EXPIRED",
          message: error.message || "Your session has expired. Please sign in again."
        });
      }
      throw error;
    }
    return data;
  };

  const promise = execute(isGet);
  if (dedupeKey) {
    inflightGetRequests.set(dedupeKey, promise);
    promise.finally(() => {
      if (inflightGetRequests.get(dedupeKey) === promise) inflightGetRequests.delete(dedupeKey);
    });
  }
  return promise;
}
