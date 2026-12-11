# PEERGOLD backend connection patch

This patch connects member registration/login and the existing admin read/manage screens to Neon PostgreSQL. It does not yet connect PIN purchase, PH submission/approval, wallet balances, withdrawals, OTP/email verification, or blockchain transfers; those dashboard interactions remain simulator-only.

## Database

The backend creates the required PostgreSQL tables automatically the first time a database-backed route is used. The matching SQL is included at `backend/sql/schema.sql` for review/manual execution.

## Environment variables

Keep the existing Neon `DATABASE_URL` private. Set these variables in Vercel for Production, Preview, and Development as appropriate:

- `DATABASE_URL`: your existing Neon PostgreSQL connection string.
- `JWT_SECRET`: a random secret of at least 32 characters. Generate one locally with `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
- `APP_MODE=development`: keeps the current simulator registration and demo admin mode enabled. Do not use demo admin mode for a public production launch.
- `DEMO_ADMIN_EMAIL=admin@peergold.test`
- `DEMO_ADMIN_PASSWORD`: choose a new private demo password. The Admin page currently displays the demo defaults; update the UI constants if you choose different values.

Do not put real secrets in frontend `VITE_*` variables. Do not upload `.env` files to GitHub or include them in ZIP files.

## Local setup

1. From the project root, install dependencies with `npm install`.
2. Create `backend/.env` using `backend/.env.example` and enter the existing Neon URL plus a private `JWT_SECRET`. The backend explicitly loads this file from the `backend` folder.
3. Start the API in one terminal: `node backend/server.js`.
4. Start the frontend in another terminal: `npm run dev`.
5. Open `http://localhost:5173`. Local API requests use `http://localhost:5000/api`.

## Vercel

1. Add the environment variables above in Project Settings → Environment Variables.
2. Redeploy after changing environment variables.
3. The deployed frontend uses same-origin `/api` requests, which also works from mobile browsers.
4. Check `/api/health`. A successful response must show `success: true`, `status: "Healthy"`, and `database: "Connected"`.

## Admin simulator

The demo admin login is allowed only when `APP_MODE=development`. Admin data endpoints now require the short-lived JWT returned by the login endpoint. This is a development console, not production administrator identity management.

The old `backend/store.js` and `backend/data/store.json` files are legacy simulator storage. The connected routes no longer import or read them; PostgreSQL is the active data store.
