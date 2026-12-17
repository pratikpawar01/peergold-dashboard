// Vercel's Express entry point. Keep all API routes and middleware in the
// existing backend application so local and deployed requests share one router.
import app from "./backend/app.js";

export default app;
