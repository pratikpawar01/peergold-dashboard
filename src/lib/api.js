// Local development uses the local Express server.
// Production (including Vercel and mobile browsers) uses the same site's /api route.
const API_BASE_URL = (
  import.meta.env.DEV
    ? "http://localhost:5000/api"
    : "/api"
).replace(/\/+$/, "");

export const API = API_BASE_URL;
