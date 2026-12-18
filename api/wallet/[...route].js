// Dedicated Vercel function for wallet-linking endpoints.
// Keep the original /api/wallet/... URL intact so Express can match
// /status, /check, /nonce, and /verify in backend/routes/wallet.js.
import app from "../../backend/app.js";

export default app;
