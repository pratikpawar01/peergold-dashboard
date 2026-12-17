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

  const response = await fetch(`${API}${path}`, { ...options, headers });
  const responseText = response.status === 204 ? "" : await response.text();
  let data = {};

  if (responseText) {
    try {
      data = JSON.parse(responseText);
    } catch {
      const contentType = response.headers.get("content-type") || "unknown content type";
      const message = contentType.includes("text/html")
        ? `The server returned an HTML page instead of API JSON (HTTP ${response.status}). Check the Vercel deployment and API routing.`
        : `The server returned an invalid API response (HTTP ${response.status}; ${contentType}).`;
      const error = new Error(message);
      error.status = response.status;
      error.responseType = contentType;
      throw error;
    }
  }

  if (!response.ok) {
    const error = new Error(data.message || data.error || `Request failed (${response.status}).`);
    error.status = response.status;
    error.code = data.code;
    throw error;
  }
  return data;
}
