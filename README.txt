PEERGOLD ADMIN ROUTE 404 FIX

Root cause found in the supplied project:
- src/App.jsx already renders AdminPanel when window.location.pathname starts with /admin.
- vercel.json only rewrote /api/* requests and had no frontend SPA fallback.
- A direct request to /admin could therefore receive Vercel's 404 before React loaded.

PATCH:
Replace the project's root vercel.json with the included vercel.json.
The existing centralized /api rewrite is preserved and kept before the frontend fallback.
The fallback sends other frontend paths to /index.html so React can handle /admin.

No backend routes, API entry points, database schema, or business logic are changed.

DEPLOY:
1. Extract this patch ZIP.
2. Copy its vercel.json into the PEERGOLD project root, replacing the existing file.
3. From the project root run:
   git add vercel.json
   git commit -m "Fix Vercel admin SPA route"
   git push origin main
4. Wait for the Vercel deployment to finish, then test:
   https://peergold-dashboard.vercel.app/admin

If your Git branch is not main, push your actual deployment branch instead.
