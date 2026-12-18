# PEERGOLD — Robust 24-Hour GH Re-entry Patch

Baseline: `auth-ui-project(20261218-202256).zip`

This patch makes the existing 24-hour assignment deadline the single source of truth. It reuses the existing `help_links.expires_at`, `ph_requests.ph_payment_deadline_at`, GH request rows, transaction helper, audit log, and protected Express expiry route.

## What this patch changes

1. The existing `sweepExpiredLinks()` is now the shared expiry worker:
   - Uses PostgreSQL `NOW()` deadlines.
   - Locks expired links with `FOR UPDATE ... SKIP LOCKED`.
   - Locks and rechecks the parent PH payment state before processing.
   - Does not expire a link if PH payment has already been recorded.
   - Returns the reserved amount to the same GH request, raises its priority to the top of the queue, and adds `metadata.requeuedAfter24h=true`.
   - Expires the old link and writes an audit event.
   - Preserves the existing sender-blocking rule for a timed-out PH request.
   - Burns the associated PIN and records its ledger event when the parent PH payment window has expired.
   - Does not reopen GH requests that are already COMPLETED or CANCELLED.
   - Uses idempotent status checks and audit records to avoid duplicate releases.
2. Adds one-time recovery for legacy EXPIRED links that older builds marked expired before releasing their GH reservation. The recovery checks the audit log and only restores an unprocessed link once.
3. Member Activity now invokes the shared expiry worker instead of independently marking links EXPIRED. This fixes the old behaviour that could strand the GH reservation before the worker had a chance to release it.
4. Link Swap queue reads continue to invoke the same worker, so the admin queue refresh remains a secondary trigger.
5. Removes the unsupported five-minute Vercel Hobby Cron declaration from `vercel.json`.
6. Corrects the API rewrite parameter to `_peergold_api_path`, matching the exact parameter read by `api/index.js`. `api/index.js` itself is not changed.

## Is CRON_SECRET still required?

**Yes, keep `CRON_SECRET` in Vercel Environment Variables.** The protected Express endpoint already exists in this project at:

`GET https://YOUR-DOMAIN/api/cron/link-swap-expiry`

The secret is needed by an external scheduler because Vercel Hobby does not allow a five-minute Cron schedule. The endpoint checks the `Authorization: Bearer <CRON_SECRET>` header.

Do not put the secret in frontend code, source files, or a public URL.

## External scheduler setup (recommended for Vercel Hobby)

Use an external Cron service such as cron-job.org:

- URL: `https://YOUR-DOMAIN/api/cron/link-swap-expiry`
- Method: `GET`
- Schedule: every 5 minutes
- Header name: `Authorization`
- Header value: `Bearer YOUR_CRON_SECRET`
- Expected success response: JSON with `success: true`, `processed`, `phExpired`, and `ghRequeued`.

Use your production domain, not a temporary deployment URL. Keep the task enabled and check its execution history after setup.

If you do not configure an external scheduler, the app still runs the worker opportunistically when member Activity or the admin Link Swap queue is requested. However, that is not a guaranteed background timer when nobody is using the site. The external scheduler is what provides reliable checks while the site is idle.

## API architecture

- No new API entrypoint.
- `api/index.js` remains the only Vercel API entrypoint and is unchanged.
- Existing protected Express route `/api/cron/link-swap-expiry` is reused.
- Existing `/api/admin/link-swap/queues` flow is reused.
- No new Express route is required.
- Existing `/api/member/activity` flow is reused.
- Existing `/api/...` paths remain the same.

## Database

- No schema changes or migrations.
- Reuses `help_links`, `ph_requests`, `gh_requests`, `pin_purchases`, `pin_wallet_ledger`, and `link_swap_logs`.
- No production data is deleted.
- Legacy recovery is audit-guarded and transactionally executed.

## Files to replace

- `backend/services/linkSwap.js`
- `backend/routes/member.js`
- `vercel.json`

## Local checks performed

Passed:
- `node --check backend/services/linkSwap.js`
- `node --check backend/routes/member.js`
- `node --check backend/app.js`
- `node --check backend/routes/admin.js`
- `node --check api/index.js`
- `vercel.json` JSON parsing

Not completed:
- `npm run build` was attempted but failed with `vite: Permission denied` in the extracted archive environment.
- No live PostgreSQL integration test or actual Vercel deployment was performed.
- No external Cron job can be created from this patch; configure it in your scheduler account as described above.

## Deployment steps

1. Replace the three files at the exact paths listed above.
2. Keep `CRON_SECRET` in Vercel Project Settings → Environment Variables. If it is already set, do not change it.
3. Push and deploy to Preview first.
4. Check `https://YOUR-DOMAIN/api/health`.
5. Check the Cron endpoint with an incorrect token; it should return HTTP 401.
6. Configure the external scheduler with the correct Bearer token and a five-minute interval.
7. Confirm successful scheduler executions.
8. In a controlled test environment, verify that a 24-hour-expired assignment returns its reserved amount to the same GH request once, sets `24H WAIT`, and is not reprocessed on the next run.
9. Verify that a PH payment recorded before the deadline is never expired by this worker.
10. After Preview verification, deploy to Production.

## Important business-rule note

The existing code blocks a sender when their assigned PH payment window expires. This patch preserves that existing rule rather than silently changing it. The worker only changes GH re-entry and expiry orchestration.
