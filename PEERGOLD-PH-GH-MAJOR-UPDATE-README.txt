PEERGOLD — PH APPROVAL + THREE GH TYPES UPDATE

Apply this focused patch into the existing project root, preserving the folder structure. Replace the files at the same relative paths.

Included changes
1) PH request approval: admin now has Confirm PH / Reject. Confirm clears any legacy recipient address and releases the approved PH into the Link Swap PH queue. No address field or recipient assignment is used.
2) PH payment schedule: after all links belonging to a PH request have been recorded as PH payment sent in Link Swap Management, the backend stores payment_sent_at and creates two distinct PH-user GH entitlements. Each equals the PH amount; due dates are stored server-side at day 10 and day 20. The member dashboard shows reverse countdowns from those stored due timestamps.
3) GH classification (admin only): PH_USER has no colored tag; WORKING_INCOME has a red tag; SYSTEM_ID has a green tag. The tags are shown in admin Link Swap queues and Link Manager, beside the user/system ID and wallet address. Member pages do not show the classification tags.
4) Working Income GH: member request is fixed at 100 USDT and the backend checks unclaimed income minus previously reserved Working Income GH requests before creating it. Each request reserves 100 USDT of eligible income.
5) System ID GH: Link Swap Management has Add System GH. It creates a green-tagged queue record from the active System ID profile and configured wallet address. Configure the active System ID wallet first in Admin > System ID & Wallet.
6) Wallet address: member wallet connection now saves the EVM address to the member record so admin GH queues can show user ID and wallet address.
7) Database migration: backend/db.js applies additive, idempotent migrations through ensureSchema() on the first authenticated API request. backend/sql/schema.sql is updated as a matching reference migration.

Important operational sequence
- Member submits PH request.
- Admin confirms PH in Admin > PH History. This only releases the PH sender into Link Swap Management; it does not assign an address or start the GH timer.
- Admin matches the PH with an eligible GH receiver in Link Swap Management.
- After the PH sender has actually sent the amount and the payment evidence has been checked, use Record PH Sent on each active link for that PH. For partial links, record every sent link; the PH payment timestamp and two GH entitlements are created only after the recorded sent-link total covers the full PH amount.
- Day 10 and day 20 entitlements automatically become OPEN when due, even if the member loads their activity before an admin opens the queue.

CMD local test
Frontend terminal (project root):
  npm run dev -- --port 5176
Backend terminal:
  cd backend
  npm run dev

Then open http://localhost:5176. Restart the backend after replacing backend files. On first API request, ensureSchema() will run the database migrations. Keep a database backup before testing against any valuable data.

Validation
- Backend JavaScript files passed node --check.
- JSX files passed Babel parser syntax validation.
- A Vite production build could not be run in this environment because the uploaded Windows node_modules contains Windows-only Rollup/esbuild binaries; run npm install on the Windows project before building if needed.
