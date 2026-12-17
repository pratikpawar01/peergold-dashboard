// Dedicated Vercel function for Link Swap endpoints.
// Keep the original /api/admin/link-swap/... URL intact so Express routes
// in backend/routes/admin.js can match queues, intercept, swap, audit,
// mark-payment-sent, and system-gh requests.
import app from "../../../backend/app.js";

export default app;
