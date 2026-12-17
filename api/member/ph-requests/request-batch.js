// Explicit Vercel function for POST /api/member/ph-requests/request-batch.
// Keep the Express app as the single source of truth for auth and PH logic.
import app from "../../../../backend/app.js";

export default app;
