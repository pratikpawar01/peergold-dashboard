PEERGOLD — PH Activity, Home UI, Treasury & GH Management patch
================================================================

Base project:
auth-ui-project(20261216-185007).zip

Files in this focused patch:
- src/dashboard/Dashboard.jsx
- src/admin/AdminPanel.jsx
- backend/routes/admin.js

Apply:
1. Back up your current project folder.
2. Extract this ZIP at the project root, preserving the folder paths.
3. Allow the three files above to replace the existing files.
4. Restart the local frontend and backend.
5. Test PH Activity, Home, Treasury, GH Management, date filters and CSV downloads locally.
6. Only push to Vercel after the local checks pass.

Changes:
1. PH Activity now excludes PIN-backed PH rows whose status is "Not Requested".
   Unrequested PINs remain in Pin Wallet / PIN inventory and the available-PIN count.
   Submitted PH requests continue to show in Pending or Completed filters.
2. Removed the Home "MEMBER ACCOUNT SUMMARY" hero section.
3. Removed the Home "ACTIVITY CENTRE / Plan overview" section.
4. Replaced the Treasury placeholder with backend-backed summary metrics, date range
   filters, IST daily figures, and CSV ledger export.
5. Added a GH Management tab with paid/pending/upcoming summaries, GH category totals,
   individual GH rows, date filters and CSV export.
6. Existing PIN transfer fix in the uploaded base project is preserved. This patch does
   not replace backend/routes/member.js.

Data and calculation notes:
- 24-hour/day figures use the Asia/Kolkata calendar day (midnight IST reset).
- PH volume is based on ph_requests.payment_sent_at.
- PIN purchase volume is based on pin_purchase_orders successful/practice-created rows.
- GH paid values are based on gh_requests.status='COMPLETED'; confirmation time uses
  metadata.receiverConfirmedAt when present.
- Pending GH liability is the sum of requested_amount for non-completed, non-cancelled
  GH requests.
- Working Income GH uses gh_type='WORKING_INCOME'.
- PH User GH uses gh_type='PH_USER' excluding system receiver records.
- System GH is identified by system_wallet_profile_id, system_id, or metadata source SYSTEM.
- Treasury total inflow combines recorded PIN purchase transaction values and recorded PH
  payment volume. PH is member-to-member activity, not necessarily platform-owned money.
  Funds Available for GH is an estimate: combined recorded inflow minus completed GH
  payouts and pending/reserved transaction rows. It is not a bank, custody, or blockchain
  wallet balance.
- The project is still in practice/simulation mode. No real deposits or blockchain GH
  payments are created by these reporting endpoints.

Database migration:
- No schema migration is included or required for these changes; the endpoints use the
  existing tables/columns from the uploaded project schema.

Validation performed:
- Node syntax check passed for backend/routes/admin.js and backend/routes/member.js.
- JSX parsing passed for src/dashboard/Dashboard.jsx and src/admin/AdminPanel.jsx.
- A live PostgreSQL query test and complete Vite production build were not run in this
  environment. Please verify the endpoints against your local Neon/database connection
  before deploying.
