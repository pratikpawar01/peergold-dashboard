# PEERGOLD Link Assignment Major Patch

This is a focused patch for the supplied `auth-ui-project(20261220-105310).zip`.
It contains only the changed/new source files. It does not contain `.env`, dependencies,
build output, Git metadata, or smart-contract files.

## 1. Change classification

- **Backend + API:** PH-linked GH generation, automated matching, persistent automation
  state, wallet checks, self-match prevention, expiry exclusions, and submitted-transaction
  reconciliation.
- **Frontend functionality/UI:** Admin automation controls, wallet-intelligence and
  payment-reconciliation panels, fixed 24-hour timer display, manual-assignment reason
  prompts, and safer API response handling.

## 2. API requirement

Required. These changes create/extend persistent backend behavior and must be enforced
by Express/PostgreSQL, not by frontend calculations.

### Existing endpoints reused

- `GET /api/admin/link-swap/queues`
- `GET /api/admin/link-swap/audit`
- `POST /api/admin/link-swap/assign-batch`
- `POST /api/admin/link-swap/intercept`
- `POST /api/admin/link-swap/:linkId/swap-receiver`
- `POST /api/admin/link-swap/:linkId/swap-sender`
- `POST /api/admin/link-swap/expiry-sweep`
- `POST /api/member/ph-requests/:id/prepare-payment`
- `POST /api/member/ph-requests/:id/confirm-payment`

### New/extended Express routes

- `GET /api/admin/link-swap/automation` — read persistent automation state.
- `PUT /api/admin/link-swap/automation` — enable/pause; requires a reason and the
  existing `link_swap` department permission.
- `POST /api/admin/link-swap/automation/run` — run an immediate matching pass; requires
  the existing `link_swap` department permission.
- `POST /api/member/ph-requests/:id/submit-tx` — record and validate the submitted PH
  transaction hash before waiting for mining.
- Existing `GET /api/cron/link-swap-expiry` now runs both the expiry sweep and an
  automatic assignment pass when automation is enabled.

All routes remain inside the existing Express app. No new Vercel function or API entry
point was added.

## 3. What changed

- After the streak GH release threshold, create **three independent 10 USDT GH requests**
  for the source PH entitlement, with separate IDs and installment identifiers. They are
  eligible immediately for same-day assignment attempts.
- Automatic matching is fail-closed by default (`enabled: false`). It pairs one eligible
  20 USDT PH with two distinct 10 USDT GH requests in a PostgreSQL transaction.
- Matching checks the verified PH wallet on BNB Testnet, USDT balance of at least 20 USDT,
  a positive BNB balance, active/verified GH member wallets, and self-match by both member
  ID and wallet address. Chain reads are refreshed again before the reservation writes.
- GH priority keeps recycled requests at the top (`priority=32767`) and promotes requests
  waiting more than 24 hours ahead of newer requests. Original `created_at` is preserved.
- Expired assignments create a per-GH/member/PH-cycle exclusion so the same GH cannot be
  sent back to the same member in that failed cycle.
- Manual assignment and swaps require a reason and keep existing department authorization.
  Hard self-match rules remain enforced server-side.
- The individual assignment timer is fixed at 24 hours. For partial PH assignments,
  `expires_at` stays null until all PH recipient details are ready to be shown; then the
  24-hour timer starts. Existing active assignments are not cancelled when automation is
  paused.
- Submitted PH transaction hashes are persisted before confirmation. Expiry/recycling
  skips unresolved hashes, and the admin panel shows a reconciliation queue.
- Admin Link Swap now shows automation state, recent wallet-balance snapshots and
  unresolved submitted PH transactions.
- Member API calls and Link Swap admin API calls now detect non-JSON/HTML responses and
  return clearer status-specific errors.

## 4. Files changed

- `backend/app.js`
- `backend/db.js`
- `backend/routes/admin.js`
- `backend/routes/member.js`
- `backend/services/linkSwap.js`
- `backend/services/peergoldBlockchain.js`
- `backend/services/linkAssignment.js` (**new**)
- `src/admin/LinkSwapWorkspace.jsx`
- `src/admin/LinkSwapWorkspace.css`
- `src/dashboard/Dashboard.jsx`
- `src/lib/api.js`

## 5. Vercel compatibility

- `api/index.js` is unchanged.
- `vercel.json` is unchanged.
- All new API routes are mounted through the existing Express routers in `backend/app.js`.
- The existing protected cron endpoint is extended; no second serverless entry point was
  created.
- The matching pass is event-triggered after PH approval and verified PH completion, and
  can be run manually from Link Swap Management. **A recurring Vercel Cron schedule is not
  configured by this patch.** If continuous retry between events is required, configure
  an external scheduler or a Vercel Cron schedule that calls
  `GET /api/cron/link-swap-expiry` with `Authorization: Bearer <CRON_SECRET>`. Confirm
  your Vercel plan supports the chosen cadence before adding it.

## 6. Database changes

Run the existing migration command after backing up the database. The migration is
additive/idempotent and does not delete historical rows. It:

- Makes `help_links.expires_at` nullable so a partial PH assignment does not start the
  24-hour timer before details are visible.
- Adds `gh_assignment_exclusions`.
- Adds `link_assignment_wallet_snapshots`.
- Seeds `app_settings.link_assignment_automation` with a safe disabled default.

No new npm dependency is required. No contract or Solidity files were changed.

## 7. Important configuration / limitations

- Automatic matching is **off by default**. An authorized Link Swap admin must enable it
  and provide a reason.
- Wallet sufficiency currently uses the approved baseline of `USDT >= 20` and checks that
  BNB is greater than zero. A minimum BNB gas reserve has not been approved/configured;
  positive BNB is not a guarantee that a transaction will have enough gas.
- Wallet snapshots are observations, not reservations. The member must still have the
  funds when sending PH.
- A submitted transaction hash that remains unresolved is deliberately held out of expiry
  recycling. There is no automatic stale/dropped-transaction clearing workflow in this
  patch; the admin reconciliation queue exposes these cases for review.
- The engine orders PH candidates by their 48-hour maintenance deadline, but a separate
  persisted GH-owner delivery-deadline model and guaranteed same-day/next-day SLA worker
  are not completed here.
- The cron handler is protected by `CRON_SECRET`, but this patch does not configure a
  recurring schedule.
- The current backend has no configured automated test suite. No live PostgreSQL database,
  BNB RPC credentials, or deployed Vercel environment were available for integration
  testing.

## 8. Installation

1. Back up the database.
2. Extract this patch into the project root, preserving the folder paths and allowing the
   changed files to replace their existing versions.
3. Run the migration from the project root:

   ```bat
   npm --prefix backend run migrate
   ```

4. Start the project locally and test:

   ```bat
   npm run dev
   ```

   In another terminal, start the backend if it is not already running:

   ```bat
   npm --prefix backend run dev
   ```

5. Verify member PH submission, admin PH approval, Link Swap manual assignment, wallet
   checks, automation pause/resume, expiry handling and transaction reconciliation.

Do not paste `.env` values or private keys into chat. Ensure the existing backend environment
contains the correct BNB Testnet RPC/token configuration and `CRON_SECRET`.

## 9. Testing performed for this patch

- `node --check` passed for all changed backend JavaScript files and `src/lib/api.js`.
- New backend service modules loaded successfully using the dependencies bundled in the
  uploaded ZIP.
- A mocked `getAutomationSettings` mapping check passed.
- **Frontend production build was not verified.** The temporary dependency installation
  was interrupted and the Vite executable was unavailable, so `npm run build` could not
  complete.
- **Database migration/integration tests were not run** because no PostgreSQL connection
  was available.
- **BNB RPC behavior and deployed Vercel routing were not tested** because no live
  environment was available.

## 10. Deployment

After successful local migration and build/testing:

```bat
git status
git add backend src
git commit -m "Implement PEERGOLD link assignment automation"
git push
```

Then verify the Vercel deployment logs and test:

- `/api/health`
- `/api/admin/link-swap/queues`
- `/api/admin/link-swap/automation`
- Member PH `submit-tx` followed by `confirm-payment`
- Pause automation while links are active; confirm existing timers continue
- Expiry/reconciliation behavior

This patch does not deploy or change live systems automatically.
