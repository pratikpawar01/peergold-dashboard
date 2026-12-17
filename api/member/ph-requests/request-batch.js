// Explicit Vercel function for POST /api/member/ph-requests/request-batch.
// Reuse the existing Express app so authentication and PH logic stay centralized.
import app from "../../../backend/app.js";

export default app;
