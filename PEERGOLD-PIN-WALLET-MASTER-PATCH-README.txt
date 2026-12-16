PEERGOLD — PIN WALLET + PH HISTORY MASTER PATCH
Built against: auth-ui-project(20261216-174629).zip

PATCH CONTENTS
- backend/db.js
- backend/routes/member.js
- backend/routes/admin.js
- backend/services/linkSwap.js
- backend/sql/schema.sql
- src/dashboard/Dashboard.jsx
- src/dashboard/Dashboard.css
- src/admin/AdminPanel.jsx

WHAT THIS PATCH CHANGES
1. Replaces the old USDT Wallet balance/withdrawal screen with a Pin Wallet ledger view.
2. Adds four live Pin Wallet history areas: Purchase History, PIN Transfer History, PINs Used for PH, and Received PIN History.
3. Uses one purchase-order record for each PIN Shop order. Existing eligible PIN records are backfilled as separate legacy purchase records without merging separate purchases.
4. Keeps purchase-order ownership with the original purchaser after a PIN is transferred, so the purchase history remains visible to that purchaser.
5. Adds shared sender/receiver transfer batches using TRN- plus seven uppercase alphanumeric characters. The same ID is returned to both members and shown in member/admin histories.
6. Adds a persisted client idempotency key and backend idempotency check for PIN transfers. Sender and receiver member rows are locked in deterministic order, and PIN ownership changes plus transfer logs commit atomically.
7. Records PIN purchase, transfer-in/out, PH allocation, Used and Burned events in pin_wallet_ledger. Available balance remains derived from individual PIN records in pin_purchases, not a separately editable balance.
8. Adds server-side pagination (50 by default, maximum 100) and newest/oldest sorting for wallet history lists, with a Load More control in the member UI.
9. Updates admin PIN Management to use the same purchase-order records and display transfer and PIN-to-PH ledgers.
10. Hides the System ID label from member-facing GH recipient names. Admin-side system identity and System ID GH routing remain intact.
11. Rebuilds PH Activity > PH History as a table with Sr. No., PH ID, amount, GH User ID, GH full name, IST date/time, shortened GH wallet address, shortened transaction hash and Completed status. Wallet buttons copy the full address. Valid BNB Smart Chain transaction hashes open BscScan.
12. Preserves existing PH automation, 10-PH-per-IST-day limit, 24-hour PH expiry, Day 8/Day 16 GH entitlements, bulk PH requests, System ID GH assignment, Link Swap, and the existing theme.

DATABASE / DEPLOYMENT NOTES
- The application migration is additive and runs through backend/db.js ensureSchema() when the database-backed API initializes. It creates the new order/batch/ledger tables and adds the purchase_order_id column without deleting existing PIN rows.
- backend/sql/schema.sql contains the matching additive SQL for manual schema review/setup.
- Back up the database before deployment. Deploy the backend and frontend files together so the new member/admin APIs and UI stay in sync.
- The legacy purchase backfill excludes pending/unpaid PIN rows. Eligible legacy PIN rows are retained as individual legacy purchase records. Legacy transfer batch references are converted to the TRN-XXXXXXX display pattern.
- PIN Shop purchases and PH payment confirmations in this uploaded project are explicitly practice-mode. The patch records a PRACTICE reference and does not claim that USDT was sent or create a blockchain transaction hash. BscScan links appear only when a genuine 0x-prefixed 32-byte transaction hash is present.
- System-generated admin PIN inventory remains a separate inventory from member PIN Shop purchases, as in the uploaded project.

APPLYING THE PATCH
1. Keep a backup of the latest project folder and database.
2. Extract this patch ZIP into the project root, preserving the paths above and replacing the matching files.
3. Install dependencies on the target development machine using the project's package-lock.json (do not copy node_modules from another operating system).
4. Run the project build and start the backend using the project's existing commands.
5. Sign in as a member and test: practice PIN purchase -> purchase history -> PIN transfer -> recipient received history -> PH allocation -> simulated payment/Used -> 24-hour expiry/Burned.
6. Sign in as admin and verify PIN Management purchase, transfer and PIN-to-PH tables, plus the existing PH History and Link Swap screens.

VALIDATION PERFORMED HERE
- Node syntax checks passed for backend/routes/member.js, backend/routes/admin.js, backend/db.js and backend/services/linkSwap.js.
- JSX parsing passed for src/dashboard/Dashboard.jsx and src/admin/AdminPanel.jsx.
- A full Vite production build could not be run in this Linux validation container because the uploaded ZIP includes Windows-only node_modules optional binaries (Rollup/esbuild). Run npm install/npm ci and npm run build on the Windows development machine to perform the platform-native production build.
- No live DATABASE_URL was supplied to this workspace, so the additive SQL migration could not be executed against the user's Neon/PostgreSQL database here. Review the migration and test it on a database backup/staging database before production deployment.
