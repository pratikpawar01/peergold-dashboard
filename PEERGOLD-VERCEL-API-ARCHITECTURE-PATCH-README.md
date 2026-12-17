# PEERGOLD — Single Express API entry point (Vercel + local)

This patch changes the deployment architecture, not the PH/PIN/transfer business rules.

## What changes

- Adds the root `app.js` entry point recognized by Vercel's Express integration.
- Exposes the existing `backend/app.js` Express application as the one application for all API paths.
- Removes the overlapping per-route Vercel Functions in `api/`. The Express route modules remain in `backend/routes/` and are mounted once by `backend/app.js`.
- Keeps local development on the same Express application through `node backend/server.js`.
- Builds the Vite frontend and syncs its output into Vercel's `public/` static-asset directory. The sync script removes only files it copied during the previous build and preserves manually maintained public files.
- Keeps the SPA rewrite away from `/api/*` requests.
- Returns JSON for unknown `/api/*` paths and gives the frontend a clear error if an HTML Vercel 404 page is returned.

## Apply the patch

1. Back up your current project folder or commit your current work first.
2. Copy/merge the patch files into the **actual project root** — the folder containing the root `package.json`, `src/`, `backend/`, and `vercel.json`.
3. Replace files when prompted; do not replace your `backend/routes/` files or database files.
4. **Delete the entire old `api/` folder** from the project root. It contains the old overlapping Vercel function entry points. Do not delete `backend/routes/`.
5. Confirm Vercel Project Settings → General → Root Directory points to this same project root (the folder containing the root `package.json`).
6. Install from this project root: `npm install`.
7. Build: `npm run build`. Confirm it creates `dist/` and `public/index.html` plus `public/assets/`.

## Local test

Terminal 1:

```powershell
node backend/server.js
```

Terminal 2:

```powershell
npm run dev
```

Open the Vite URL shown in the terminal. API calls in Vite development continue to use `http://localhost:5000/api`.

Also test the production frontend build locally:

```powershell
npm run build
```

## Vercel validation

Deploy a **Preview** first, not Production. Check:

- `/api/health/live` — should return JSON with `status: "Alive"`.
- `/api/health` — should return JSON with database `Connected` (or a JSON 503 explaining database readiness failure).
- An unknown API URL such as `/api/__route_probe__` — should return JSON 404 with `API_ROUTE_NOT_FOUND`, not an HTML page.
- Then test login, admin reads, member recipient verification, PIN transfer, PH batch request, and GH request using real test accounts.

If Preview works, promote/deploy to Production. If it fails, capture the Vercel Function runtime/build logs and the Network response body; do not add another one-off `api/*.js` file.

## Environment and security checks

- Keep `DATABASE_URL`, `JWT_SECRET`, email credentials, and OTP secrets in Vercel Environment Variables and local `backend/.env` only.
- Never commit or include `.env` files. The source ZIP supplied for this patch contained `backend/.env`; this patch does not copy it. Verify it is not tracked in Git and rotate any credentials if that file was ever pushed to a remote repository.
- Ensure `DATABASE_URL` and `JWT_SECRET` exist for the Preview and Production environments.
- Vercel Project Root Directory must match the folder where this patch is applied.

## Future route additions

Add new endpoints to the relevant existing router:

- Authentication: `backend/routes/auth.js`
- Admin: `backend/routes/admin.js`
- Member: `backend/routes/member.js`

Mount a new router once in `backend/app.js` if a new route group is introduced. Do not create new Vercel API handler files. Keep business logic in route/service modules, and add tests for every new route.

## Important limits

This creates one deployment entry point and removes the duplicate function routing that has been causing confusing HTML 404 responses. It cannot guarantee every future feature is error-free: code bugs, database/schema differences, missing environment variables, Vercel project settings, dependency changes, and external service outages still need testing. Use `vercel dev` or a Preview deployment as the deployment-parity check before Production.

## Official Vercel reference

Vercel documents Express as a single Vercel Function, with the Express app exported from a recognized root or `src/` entry file. It also recommends `public/**` for static assets and explicit error handling:
https://vercel.com/docs/frameworks/backend/express
