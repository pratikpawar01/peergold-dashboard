// PEERORBIT centralized Vercel API entry point.
// Vercel rewrites /api/* here; restore the original Express URL so the
// same backend/app.js routes work on Vercel and on a VPS.
import app from "../backend/app.js";

const INTERNAL_PATH_PARAM = "_peergold_api_path";

export default function handler(req, res) {
  try {
    const requestUrl = new URL(req.url || "/", `https://${req.headers.host || "localhost"}`);
    const capturedPath =
      (typeof req.query?.[INTERNAL_PATH_PARAM] === "string" && req.query[INTERNAL_PATH_PARAM]) ||
      requestUrl.searchParams.get(INTERNAL_PATH_PARAM);

    if (capturedPath !== null && capturedPath !== undefined) {
      const normalizedPath = String(capturedPath).replace(/^\/+/, "");

      // Reject malformed paths rather than allowing a rewrite parameter to
      // escape the /api namespace.
      if (
        !normalizedPath ||
        normalizedPath.split("/").some((segment) => segment === "." || segment === "..") ||
        normalizedPath.includes("\\")
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid API route."
        });
      }

      requestUrl.searchParams.delete(INTERNAL_PATH_PARAM);
      const remainingQuery = requestUrl.searchParams.toString();
      req.url = `/api/${normalizedPath}${remainingQuery ? `?${remainingQuery}` : ""}`;
    }

    return app(req, res);
  } catch (error) {
    console.error("PEERORBIT Vercel API gateway error:", error.message);
    return res.status(500).json({
      success: false,
      message: "API gateway error."
    });
  }
}
