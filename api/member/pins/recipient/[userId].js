// Explicit Vercel function for PIN recipient verification.
// Preserve the complete request URL so Express matches
// GET /api/member/pins/recipient/:userId in backend/routes/member.js.
import app from "../../../../backend/app.js";

export default app;
