# PEERGOLD – My Team & PH/GH Matching Update

## Files included
Replace these files in the matching paths in the project:

- `backend/routes/member.js`
- `backend/routes/admin.js`
- `backend/services/linkSwap.js`
- `src/dashboard/Dashboard.jsx`
- `src/dashboard/Dashboard.css`
- `src/admin/LinkSwapWorkspace.jsx`
- `src/admin/LinkSwapWorkspace.css`

## Changes
1. Removed the bottom-navigation History entry and standalone History page. Income histories remain in My Team.
2. Replaced the My Team Get Help Queue / Practice form with Working Income Withdrawal.
3. Working Income GH eligibility is calculated from unclaimed `WORKING_INCOME` ledger credits, less existing non-cancelled Working Income GH requests. Each request is exactly 100 USDT.
4. Members can submit multiple 100 USDT GH requests in one action, subject to available eligibility.
5. Admin Link Manager now displays PH and GH selection lists side by side, with checkboxes and a batch Assign Links action.
6. Batch assignment pairs selected PH and GH requests one-to-one at 100 USDT per pair, in the order selected, using a single database transaction.
7. Matched PH sender details are surfaced in the receiving GH member's GH Activity for both PH_USER and WORKING_INCOME GH types; the displayed fields are correctly labelled as PH sender details.
8. GH categories are shown with tags: red = Working Income, green = System ID, white = Normal PH User.
8. Existing Link Manager history, PH Queue, GH Queue, audit logs, system GH creation, and swap/expiry controls are retained.

## Deployment and verification
- No database schema migration is included; the patch uses existing `ph_requests`, `gh_requests`, `help_links`, `members`, and `member_income_ledger` structures.
- Backend JavaScript syntax checks passed.
- Dashboard and LinkSwapWorkspace JSX parsing checks passed.
- A live PostgreSQL integration test and full Vite production build were not run in this environment. Test against a development/staging database before deploying to production.
- The batch endpoint is `POST /admin/link-swap/assign-batch` and requires the existing `link_swap` admin permission.
- Do not overwrite or commit `.env` files. Keep secrets out of Git.
