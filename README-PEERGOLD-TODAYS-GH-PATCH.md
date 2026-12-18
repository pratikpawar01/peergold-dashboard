# PEERGOLD — Today's GH & Admin Patch

This focused patch is built from the latest uploaded source archive.

## Included changes

1. Admin → User Management: shows the permanently verified PEERGOLD wallet address directly below the member email. It uses `members.verified_wallet_address`; the PH/GH payment wallet field is not changed.
2. Admin → Link Swap Management → Link Manager: GH User List now has Green/System, Red/Working Income, and White/PH User filters.
3. GH ordering: eligible GH requests are ordered oldest-first by `created_at`, then ID. The same order is applied in the Link Manager's GH receiver list.
4. Day-8/Day-16 PH-user GH: existing backend logic already promotes due scheduled entitlements to OPEN when queues/activity are read. Admin Link Swap now refreshes every 15 seconds, and Dashboard activity refreshes every 15 seconds, so due entries appear promptly without manual page refresh.
5. Working Income GH: existing member endpoint already creates requests immediately as OPEN with `eligible_at=NOW()` and `gh_type='WORKING_INCOME'`. This patch preserves that behaviour.
6. Add System GH: replaces the old browser prompt and automatic round-robin System ID selection with a confirmation modal. Admin explicitly selects a System UID, sees its wallet address, received GH count and received amount to date, pending GH count/amount, then enters the amount in USDT. The backend validates and locks the selected active System ID and writes the chosen profile/address into the new GH request.

## Files

- `backend/routes/admin.js`
- `backend/services/linkSwap.js`
- `src/admin/AdminPanel.jsx`
- `src/admin/AdminPanel.css`
- `src/admin/LinkSwapWorkspace.jsx`
- `src/admin/LinkSwapWorkspace.css`
- `src/dashboard/Dashboard.jsx`

No database migration is required. Existing schema already contains `members.verified_wallet_address`, `system_wallet_profiles`, `gh_requests.system_wallet_profile_id`, and `help_links.system_wallet_profile_id`.

## Apply on Windows

1. Stop the Vite and backend terminals with Ctrl+C.
2. Extract this ZIP into:
   `F:\project\auth-ui-project\auth-ui-project`
3. Preserve the folder structure and allow replacement of the listed files.
4. Start backend:
   ```
   cd /d F:\project\auth-ui-project\auth-ui-project\backend
   npm run dev
   ```
5. In a second CMD, start frontend:
   ```
   cd /d F:\project\auth-ui-project\auth-ui-project
   npm run dev
   ```

No `npm install` is required; no package dependencies changed.

## Test checklist

- Admin User Management: wallet address appears below email; unlinked accounts show "Wallet: Not linked".
- Link Manager: each GH filter displays the right tag category.
- GH queue: oldest created GH appears first.
- Due PH-user GH: test a Day-8/Day-16 scheduled record with `eligible_at` in the past; it should be promoted to OPEN by the queue/activity read and appear on the next 15-second refresh.
- Working Income GH: create a valid request from My Team; it should appear as red-tagged OPEN GH without waiting for Day 8/16.
- Add System GH: modal lists all system IDs, displays the saved wallet address and receipt/pending stats, requires an explicit System UID selection, and creates the green-tagged GH request against that exact profile.

## Validation performed

- `node --check` passed for both changed backend JavaScript files.
- TypeScript JSX transpile/syntax checks passed for all three changed JSX files.
- CSS was reviewed for selector/syntax consistency.
- No live PostgreSQL query, authenticated API, or browser end-to-end test was run in this environment. Test locally before deploying.

## Important

Do not upload or replace `.env`, `node_modules`, database files, or any other project folders from this patch. The patch contains only the seven changed source files and this README.
