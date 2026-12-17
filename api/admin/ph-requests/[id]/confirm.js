// Explicit Vercel function for admin PH confirmation.
// Vercel must expose this exact path; Express then handles the original URL
// through backend/routes/admin.js (POST /api/admin/ph-requests/:id/confirm).
import app from "../../../../backend/app.js";

export default app;
