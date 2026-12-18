// PEERGOLD single API gateway for Vercel.
// Every /api/* request is handled by the same Express application used locally
// and later on the VPS. Keep business logic in backend/routes/*, never here.
import app from "../backend/app.js";

export default app;
