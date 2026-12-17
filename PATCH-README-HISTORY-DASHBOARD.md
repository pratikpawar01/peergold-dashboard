# PEERGOLD Member History, PH/GH Pagination & Dashboard Metrics Patch

## Included files
- `src/dashboard/Dashboard.jsx`
- `src/dashboard/Dashboard.css`
- `backend/routes/member.js`

## Changes
- Home dashboard now reads Total Income and Active Members from the member team-overview aggregate, and PIN Balance from the member's available PIN count. The dashboard refreshes its member metrics and activity data every 30 seconds.
- Total Profit is deliberately shown as `—` with a note that its formula needs confirmation. No profit formula was supplied, so the patch does not fabricate a financial value or duplicate Total Income.
- PH Activity Pending/Completed lists, PH History, GH Active/History, and PIN Wallet purchase/transfer/used/received history tables now show 10 records per page with Previous, numbered pages and Next.
- PIN activity endpoint query limits were raised to return up to 1,000 rows for the client-side page controls; existing database records are not modified or deleted.
- PH payment layout now uses a compact `HH:MM:SS` payment countdown panel in the action column above the Send USDT button. The timer uses the stored backend deadline timestamp.
- Existing PH/GH actions, API routes, matching logic, payment confirmation behavior and theme are retained.

## Important limitations / verification notes
- Pagination is client-side over the latest up to 1,000 fetched records per history collection. For accounts with more than 1,000 records, a later server-side cursor/page API is required to guarantee access to every historical row.
- Total Profit remains unavailable until the owner confirms the intended calculation. Current dashboard Total Income and Active Members use the existing aggregate endpoint; PIN Balance uses the available PIN count from the activity endpoint.
- No live PostgreSQL/Neon credentials are available in this build environment, so database integration was not executed.
