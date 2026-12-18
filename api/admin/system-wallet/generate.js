// Explicit Vercel function for POST /api/admin/system-wallet/generate.
// The shared Express app retains authentication, authorization and business logic.
import app from "../../../backend/app.js";

export default app;
