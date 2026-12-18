# PEERGOLD API & Backend Reliability Patch

Prepared against the project archive uploaded on 18 Dec 2026. This is a focused replacement patch; it does not contain the full project or `node_modules`.

## Files to replace

- `package.json`
- `package-lock.json`
- `backend/.env.example`
- `backend/routes/admin.js`
- `backend/services/linkSwap.js`
- `src/admin/LinkSwapWorkspace.jsx`

## Changes

1. **Vercel dependency resolution:** declare `ethers` in the root dependencies and root lockfile. The Vercel entry point imports `backend/app.js`, which imports `backend/routes/wallet.js`; that route requires `ethers`. Root installation must therefore include it.
2. **OTP environment documentation:** align `backend/.env.example` with the implementation, which uses Nodemailer over Gmail SMTP (`EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USER`, `EMAIL_PASS`, `EMAIL_FROM`). The example contains placeholders only. Configure the matching variables in Vercel Environment Variables for each required environment.
3. **System GH received totals:** count only `CONFIRMED` links as received. Show `SLIP_UPLOADED` links separately as awaiting confirmation, so an unverified slip is not counted as received funds.
4. **GH queue order:** sort by `priority DESC`, then oldest first. This matches the schema index and the priority values set by the expiry and System ID fallback flows.
5. **Batch match amounts:** use the smaller of the selected PH and GH unmatched balances rather than assuming every pair is exactly 100 USDT. This supports partial balances and custom System GH amounts while retaining one selected PH/GH pair per assignment.

## Apply on Windows

1. Stop the frontend and backend terminals.
2. Extract this ZIP into the project root, preserving the folder paths, and allow the six files above to be replaced.
3. In the project root terminal, run:

   ```cmd
   npm install
   ```

4. Start the frontend as usual. For the local backend, use the existing backend terminal command (`npm run dev` from `backend`) if you run the separate local server.
5. Confirm the matching Gmail SMTP values are configured in `backend/.env` locally and in Vercel Environment Variables for production. Do not upload or commit real `.env` files.

## Validation performed

- `node --check` passed for the changed backend route/service and the backend app/auth/wallet files, plus Vercel API entry files.
- Root `package.json` dependency declarations match the root lockfile; the `ethers` lock entry and its dependency entries are present.
- Full Vite build, browser flow, live Neon database queries, SMTP delivery, and live Vercel API tests were not run in this environment. Run a local production build (`npm run build`) after `npm install`, then verify OTP delivery and Link Swap flows in staging before production deployment.
