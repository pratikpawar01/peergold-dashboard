# PEERGOLD production Admin Panel patch

This patch makes the `/api/admin/*` routes explicit on Vercel, adds production-only admin credentials stored on the server, and makes the login screen show the real HTTP/API error instead of incorrectly saying to start the local backend.

## Files in this patch

- `api/admin/[...route].js` — explicit Vercel function route for nested admin endpoints.
- `backend/routes/admin.js` — keeps the development demo login, adds production admin login, and retains JWT-protected admin data routes.
- `src/admin/AdminPanel.jsx` — hides demo credentials in production and displays useful API errors.

## Vercel environment variables

In Vercel → Project → Settings → Environment Variables:

1. Keep `APP_MODE=production` for **Production**. Keep `APP_MODE=development` for Preview/Development if you still want the simulator there.
2. Keep `DATABASE_URL` set to your Neon connection string for Production.
3. Keep `JWT_SECRET` set to a random private value of at least 32 characters for Production. Do not use a frontend `VITE_` variable.
4. Add `ADMIN_EMAIL` for Production, with the email you will use to sign in to the live admin panel.
5. Add `ADMIN_PASSWORD` for Production. Use a unique password of at least 16 characters. It is stored as a Vercel secret; never put it in React code or GitHub.

You do not need to add `ADMIN_EMAIL` or `ADMIN_PASSWORD` to Preview/Development unless you want production-style admin authentication there. Development continues to use `DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_PASSWORD` (or the existing demo defaults).

After saving/changing variables, redeploy the Production deployment so the function receives them.

## Deploy

Copy the three files above into the same paths in the project, replacing the existing files where applicable. Then from the project root:

```bash
npm run build
git add api/admin/[...route].js backend/routes/admin.js src/admin/AdminPanel.jsx README-ADMIN-VERCEL-PATCH.md
git commit -m "Fix production admin API routing and login"
git push origin main
```

Wait for the Vercel Production deployment to become Ready.

## Verify

- Open `https://YOUR-DOMAIN/api/health` and confirm `success: true` and `database: "Connected"`.
- Open the Admin Panel and sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD` configured above.
- If login fails, the page now displays the actual JSON message or HTTP status. A `503` means production admin environment variables are missing; `401` means credentials do not match; `404` means the admin function route still is not deployed/reached; `500` indicates a server-side error.

The admin token expires after 12 hours. Admin overview, members and PH request endpoints continue to require the signed admin token.
