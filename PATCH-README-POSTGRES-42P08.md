# PEERGOLD PostgreSQL 42P08 Fix

## Files to replace
- `backend/routes/member.js`
- `backend/services/linkSwap.js`

## Change classification
Backend/API reliability fix. No frontend changes.

## What changed
- Explicitly casts authenticated member ID parameters to PostgreSQL UUID in the `/api/member/activity` query set.
- Explicitly casts pagination parameters to integer in the activity history queries.
- Explicitly types the PIN ledger insert/check parameters in the shared expired-link worker.
- Preserves existing routes, request/response shapes, PH/GH matching rules, expiry behavior, and financial calculations.

## API / Vercel
- Reuses existing `GET /api/member/activity`.
- No new routes.
- No changes to `api/index.js` or `vercel.json`; all requests continue through the existing centralized Express gateway.

## Database
- No schema changes or migrations.
- No data is deleted or rewritten.

## Tests performed
- `node --check backend/routes/member.js` — passed.
- `node --check backend/services/linkSwap.js` — passed.
- Live PostgreSQL/Vercel runtime verification — not performed in this environment. Deploy to a preview/staging deployment first if available, then test Activity and the pages that invoke the expiry worker.

## Install
Extract at the project root and replace the two files at the paths above. Then run the backend and frontend checks, commit, and push the complete intended release.
