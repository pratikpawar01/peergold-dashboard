# PEERGOLD Admin Workspace & Global Settings Patch

Apply the files in this archive to the matching paths in the project root. This is a focused replacement patch; it does not include the full application.

## Included files
- `src/admin/AdminPanel.jsx`
- `src/admin/AdminPanel.css`
- `src/dashboard/Dashboard.jsx`
- `backend/routes/admin.js`
- `backend/routes/member.js`
- `backend/services/commissionEngine.js`

## Changes
1. **Admin WORKSPACE navigation scrolling**
   - The sidebar navigation is now its own vertically scrollable flex area.
   - The brand and sign-out area remain visible while the navigation list scrolls.
   - A restrained scrollbar is visible on desktop and mobile.

2. **System Settings: GH schedule and due timer**
   - Added editable first and second GH installment due days (defaults 8 and 16).
   - Added editable GH action/due window in hours (default 24; allowed 1–720).
   - New PH-user GH entitlements use the configured days in both member-side and admin-side payment confirmation flows.
   - Existing scheduled/open PH-user GH entitlements are recalculated when settings are saved, but records already linked to a live recipient are not moved.
   - Member GH due/overdue state, deadline timestamp and displayed labels use the configured timer and days.

3. **Removed the compensation enable switch and test-event panel**
   - Removed the Enable Compensation Posting control.
   - Removed the “Test a qualifying income event” UI and its development-only admin endpoint.
   - Commission engine no longer checks an `enabled` boolean; configured rates are applied when an eligible income event calls the engine.

4. **Global PIN price and daily PH request limit**
   - Added admin inputs for PIN price (USDT) and per-member daily PH request quantity.
   - These settings are persisted in the existing `app_settings` JSON row and enforced by existing member purchase/PH request logic.
   - Member UI polls the lightweight authenticated settings endpoint every 15 seconds, updating PIN Shop price and PH quota while the member dashboard is open.

## Validation performed
- `node --check` passed for `backend/routes/admin.js`, `backend/routes/member.js`, and `backend/services/commissionEngine.js`.
- TypeScript transpile syntax check reported zero diagnostics for both modified JSX files.
- CSS brace-balance check passed.
- ZIP integrity check passed.

## Not performed
- No live PostgreSQL/Neon database integration test was run.
- No browser-based visual/interaction test or full Vite production build was run because the extracted working tree did not contain installed frontend dependencies.
- Back up the database before applying to a shared environment. Test the patch locally first.
