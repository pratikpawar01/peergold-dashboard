# PEERGOLD PH Streak + GH Activity Patch

Patch source: `auth-ui-project(20261219-192746).zip`

## Files in this patch

Replace these files at the same paths in the project:

- `backend/db.js`
- `backend/routes/member.js`
- `src/dashboard/Dashboard.jsx`
- `src/dashboard/Dashboard.css`
- `src/dashboard/Dashboard.mobile.css`

No `.env`, wallet keys, secrets, `node_modules`, or unrelated project files are included.

## What this patch changes

1. Adds persistent PH streak commitment and maintenance-history tables through the existing PostgreSQL schema migration.
2. Adds authenticated member endpoints:
   - `GET /api/member/ph-streak`
   - `POST /api/member/ph-streak/commit`
3. Requires a member to commit to 1–5 PH requests per day before submitting PH requests.
4. Locks the PH batch request quantity to the saved commitment. The legacy single-PH request path is allowed only when the commitment is exactly 1.
5. Records verified PH transaction history with quantity, USDT value, streak number, status, and transaction hash.
6. Counts successful streaks only after all PHs in the committed batch are verified. The fixed IST cycle start is stored with the request; verified completion after 24 hours is marked `BUFFER_COMPLETED`, and completion after the full 48-hour maintenance deadline does not advance the streak and enters `RESTORATION`.
7. Starts PH-linked GH eligibility from successful streak 7, releasing the GH associated with six successful streaks earlier. New PH streak entitlements use a 12-hour initial eligibility time and the existing GH confirmation window; the old Day 8 / Day 16 generation is no longer created for new PH payments.
8. Adds the PH Streak card above PH Activity on Home, including commitment, counters, server-derived midnight/buffer countdowns, qualification progress, and a transaction-linked history table.
9. Moves the existing GH Activity screen into a dedicated bottom-navigation tab and reduces its section/card sizing.
10. Leaves `api/index.js` and `vercel.json` unchanged. All new routes are mounted through the existing Express member router.

## Database migration

The new tables/columns are additive and are included in the existing `backend/db.js` migration.

Run the existing migration using an environment where the correct `DATABASE_URL` is securely configured:

```bash
npm --prefix backend run migrate
```

The migration script reads `backend/.env` in local development. Do not upload or commit `.env`.

Do not run this migration against production until you have confirmed the target database and taken your normal database backup.

## Local test commands

From the project root:

```bash
npm install
npm run build
```

Start the backend using your existing local procedure and test:

- Sign in as a member with a verified wallet.
- Open Home and commit to 1, 2, or up to 5 PHs.
- Confirm the commitment appears as fixed.
- Try submitting a PH count different from the commitment; the backend should reject it.
- Submit the exact count and complete the on-chain PH payments.
- Confirm PH completion rows and streak events appear in PH Streak history.
- Confirm GH Activity is a separate navigation tab.
- Confirm new streak-linked GH appears only after the seventh successful streak, for the PH streak six successes earlier.
- Confirm older Day 8 / Day 16 GH records remain historical and are not regenerated.

## Deployment

After local testing and database migration:

```bash
git status
git add backend/db.js backend/routes/member.js src/dashboard/Dashboard.jsx src/dashboard/Dashboard.css src/dashboard/Dashboard.mobile.css
git commit -m "Add PH streak commitment and GH activity tab"
git push origin main
```

If your GitHub project is connected to Vercel, the push should trigger the configured deployment. Use your existing Vercel production deployment procedure if needed. No Vercel routing file change is part of this patch.

## Important implementation limitations — read before production use

This is the first implementation patch for the PH Streak feature, not a complete production-ready rollout of every streak rule.

Not implemented in this patch:
- Automatic deadline worker that transitions a streak into restoration exactly at the 48-hour expiry if no later PH payment request arrives.
- On-chain restoration fee payment verification for the 5 USDT / 10 USDT restoration lives.
- The 24-hour post-restoration PH completion workflow.
- Atomic burning of all remaining GH requests and resetting a broken streak.
- Full lifecycle audit events for every restoration, streak break, and GH burn.
- A real-time production database/API test and frontend production build.

The dashboard countdown is based on server-returned timestamps, but it is not a substitute for the missing deadline worker. Do not enable this feature for real member financial decisions until the remaining restoration/failure lifecycle is implemented and tested.

The existing 20 USDT PH and 30 USDT GH-per-PH project amount rule is used for new streak-linked GH amounts. Verify this amount rule against the current production business configuration before rollout.

## Test report for this generated patch

- `node --check backend/routes/member.js`: PASS
- `node --check backend/db.js`: PASS
- `node --check api/index.js`: PASS
- Centralized `api/index.js`: unchanged
- `vercel.json`: unchanged
- Frontend production build: NOT RUN (dependencies were not available; dependency installation did not complete in this environment)
- PostgreSQL migration/runtime tests: NOT RUN (no project database connection was available)
- Vercel production test: NOT RUN
