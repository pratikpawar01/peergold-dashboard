PEERGOLD — PIN TRANSFER + UNLIMITED PIN PURCHASE + BULK PH REQUEST PATCH

Apply the files in this patch to the matching paths from the project root.

CHANGES

1) PIN transfer recipient verification
- Added GET /api/member/pins/recipient/:userId.
- Resolves an active member UID and returns only the canonical User ID and full name.
- The member UI requires a successful UID verification before enabling Transfer PINs.
- Transfer endpoint still re-validates the recipient server-side, prevents self-transfer, locks owned AVAILABLE PINs, and moves the linked unrequested PH placeholder records with the PINs.
- New transfers receive a transfer_batch_id so multiple PINs transferred in one action appear as one history row with a quantity.
- Member PIN Transfer History is now a table with Sr. No., counterparty User ID, name, direction, quantity, date/time and status.
- Existing transfer log rows remain readable as one-PIN legacy rows.

2) PIN purchases have no daily limit
- Removed the 10-PIN daily purchase enforcement from POST /api/member/pins.
- Daily purchase limit is removed from the displayed PIN Shop policy and settings defaults.
- A single practice order is capped at 5,000 PINs as a request-size safeguard; this is not a daily cap. Members may place additional orders on the same day.
- The current PIN Shop remains explicitly practice-mode: it creates simulator PIN records and does not transfer or verify real USDT.

3) PH Activity daily limit + bulk requests
- Added server-side maximum of 10 PH requests per Asia/Kolkata calendar day.
- The count is based on submitted PH requests, not PIN purchases. It includes requests later rejected, expired or completed, so the daily quota cannot be bypassed by changing status.
- The daily count resets at 00:00 Asia/Kolkata (12:00 AM IST), using PostgreSQL timezone-aware date calculation.
- Added POST /api/member/ph-requests/request-batch with an atomic transaction and member-row lock. It selects the requested number of AVAILABLE PINs, marks each PIN REQUESTED, and submits its associated PH placeholder.
- Each selected PIN creates one distinct PH request. A requested PIN cannot be reused or transferred. Existing 24-hour expiry/burn behavior remains in place.
- The old one-PIN request endpoint remains for compatibility and now observes the same daily quota.
- PH Activity displays available PIN balance, today's PH request count, remaining quota, and a bulk quantity control.

DATABASE MIGRATION
- backend/db.js adds pin_transfer_logs.transfer_batch_id and an index through ensureSchema().
- backend/sql/schema.sql contains the matching additive migration.
- Existing PIN and PH rows are not deleted or reset.

FILES
- backend/routes/member.js
- backend/db.js
- backend/sql/schema.sql
- backend/store.js
- src/dashboard/Dashboard.jsx
- src/dashboard/Dashboard.css

LOCAL TEST
1. Replace the files at their matching paths.
2. Restart the backend (the first authenticated API request runs ensureSchema()).
3. Restart the Vite frontend.
4. Test recipient lookup with a valid active UID and verify the displayed full name.
5. Transfer 2 or more AVAILABLE PINs. Confirm the recipient's available PIN balance increases and both accounts show a grouped history row.
6. Create a PIN purchase larger than 10. Confirm the purchase succeeds in practice mode.
7. In PH Activity, request several PINs together. Confirm each selected PIN changes to REQUESTED and the daily count increments by the same quantity.
8. Try to exceed the remaining daily PH quota; the backend should reject it even if the UI is bypassed.
9. Confirm the quota resets at midnight IST (not the browser's local timezone).

VALIDATION
- All backend JavaScript files passed `node --check`.
- Dashboard.jsx passed TypeScript JSX transpilation diagnostics.
- A full Vite production build and PostgreSQL integration test could not be completed in this environment because npm dependency installation timed out and no project database connection is available.
- Do not use this practice-mode flow for real funds. Production payment verification needs a separately implemented payment gateway / on-chain validation.
