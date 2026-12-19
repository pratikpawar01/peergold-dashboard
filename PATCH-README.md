# PEERGOLD — My Team Chart + Member Report Patch

## What this patch changes
- Replaces the mobile level-card carousel with the reference demo's wide table.
- Keeps the `Level` column sticky on the left while all other chart columns scroll horizontally.
- Adds a bottom range slider synchronized with horizontal touch/trackpad scrolling.
- Displays 10 levels as table rows with member count, active member count, PH quantity, total PH, level income, unlock status, and View Report.
- Adds a per-level member report modal with summary metrics, member search, All/Active/Inactive filters, pagination, and CSV export.
- Member report columns use real project data: User ID, full name, wallet address, PH quantity, PH paid, current PIN holding, level income, joining date/time (IST), and status.
- Retains the existing PEERGOLD styling and the Working Income Withdrawal History section.

## Change classification
- Frontend UI + functionality.
- Backend/API read enhancement.

## API
- Reuses the existing authenticated `GET /api/member/team-overview` endpoint.
- No new route or API entry point is added.
- Extends its existing member and per-level response with:
  - `wallet_address`
  - `ph_qty`
  - `pin_holding`
  - `totalPHQty`
  - `totalPH`
- `ph_qty` counts PH records whose payment has been marked sent or whose status is one of the existing completed/payment-sent statuses.
- `pin_holding` is calculated from the latest event per PIN in the existing `pin_wallet_ledger`; only latest `PURCHASED` or `TRANSFER_IN` events count as current holdings.
- Username is not shown because the current members schema does not provide a separate username field. The report uses the actual User ID and Full Name rather than inventing a username.

## Database
- No new tables, columns, or migrations.
- Reads existing `members.wallet_address`, `ph_requests`, `member_income_ledger`, and `pin_wallet_ledger`.

## Files to replace
1. `src/dashboard/Dashboard.jsx`
2. `src/dashboard/Dashboard.css`
3. `src/dashboard/Dashboard.mobile.css`
4. `backend/routes/member.js`

## Vercel compatibility
- `api/index.js` and `vercel.json` are unchanged.
- All requests continue through the single centralized Vercel API gateway into the existing Express app.
- Existing `/api/member/team-overview` authentication remains in place.

## Install
Extract the ZIP at your project root and copy/replace the four files using the exact paths above.

Then run:
```bash
node --check backend/routes/member.js
npm run build
git add src/dashboard/Dashboard.jsx src/dashboard/Dashboard.css src/dashboard/Dashboard.mobile.css backend/routes/member.js
git commit -m "Add fixed-column team chart and member report"
git push origin main
```

## Testing performed
- `node --check backend/routes/member.js`: PASS
- `node --check backend/app.js`: PASS (unchanged)
- `node --check api/index.js`: PASS (unchanged)
- Frontend production build: NOT VERIFIED. `npm run build` could not run in the extracted environment because the Vite executable returned `Permission denied`.
- Live PostgreSQL query, authenticated API response, browser/mobile rendering, and Vercel deployment: NOT TESTED in this environment.

After deployment, open My Team, scroll the chart horizontally, confirm the Level column remains fixed, open View Report for a populated level, and test search, filters, pagination, and CSV export.
