# PEERGOLD — Consolidated Repair Patch v2

**Source baseline:** `auth-ui-project(20261222-074819).zip`  
**Scope:** Post-completion PH upgrade safety, connected backend/API handling, midnight expiry automation, and compact mobile UI.

## What this patch changes

### 1. Safe post-completion PH commitment upgrades

- If the member's current IST daily cycle is already `COMPLETED`, a further commitment increase is recorded as a temporary post-completion upgrade.
- The new incremental qualification group is attached to the already-completed cycle as `is_incremental=true`. The original completed PH records and the already-awarded daily streak are not reopened or credited again.
- PH Activity reports only the unrequested quantity from active incremental groups, even though the original daily cycle remains `COMPLETED`.
- Submitting the additional PH request marks that upgrade intent `REQUESTED`. It then remains an active commitment; the daily streak is still not awarded twice.
- If no PH request is submitted for the temporary increment by the next 12:00 AM IST, the expiry worker archives only that unrequested incremental group, records a `PH_UPGRADE_REVERTED` event, and restores the completed cycle's displayed commitment/requested totals. The original completed streak and history remain untouched.
- Multiple same-day upgrades are handled independently: requested increments remain; unrequested increments revert.

### 2. Backend and endpoint wiring

- Adds `ph_streak_upgrade_intents` through the existing PostgreSQL schema migration in `backend/db.js`.
- Adds `backend/services/phStreakUpgradeExpiry.js` for transactional, idempotent expiry/reversion.
- Connects the expiry service to:
  - `GET /api/member/ph-streak` — request-time safety/recovery and accurate remaining count.
  - `POST /api/member/ph-streak/commit` — expire old temporary upgrades before changing commitment.
  - `POST /api/member/ph-requests/request-batch` — expire stale upgrades before request allocation and mark submitted increments as `REQUESTED`.
  - Existing protected `GET /api/cron/link-swap-expiry` — scheduled expiry and existing GH-link expiry/reassignment work in the same centralized API entry point.
- No additional Vercel API function or duplicate route entry point is introduced.

### 3. Upgrade card UI

- The “Upgrade Your PH Streak” panel is sized like one dashboard statistic card: four-column footprint on desktop and two-column footprint on mobile.
- Controls stack cleanly within the smaller card.
- Adds the short notice: “If today’s streak is already complete and you upgraded by mistake, don’t request the extra PH. It will revert at 12:00 AM IST.”
- Existing colors, borders, gradients, shadows, and other dashboard effects are preserved.

### 4. Existing PIN and timer flows retained

The supplied latest source ZIP already contains the earlier PIN checkout recovery/RPC failover and the three independent timer implementation. Those existing implementations were inspected and preserved rather than redundantly replaced:

- PIN checkout authorization uses wallet nonce evidence before releasing an abandoned authorization; uncertain/broadcast payments remain locked for reconciliation.
- Public BNB Testnet reads use explicit RPC fallback rather than relying on the WalletConnect relay for token metadata.
- The daily streak clock remains fixed IST midnight-to-midnight.
- PH grace remains an additional 24 hours after the fixed daily cutoff.
- Each GH assignment retains its independent 24-hour `help_links.expires_at` validity window; submitted/confirmed blockchain payments are protected from automatic link expiry.

## Installation

1. Back up the project and PostgreSQL database.
2. Extract this ZIP into the project root, preserving folder paths and overwriting the listed files.
3. Keep your existing local `backend/.env`; this patch intentionally contains no `.env` or credentials.
4. Run the database migration:

   ```cmd
   npm --prefix backend run migrate
   ```

5. Install frontend dependencies if they are not already installed, then build:

   ```cmd
   npm install
   npm run build
   ```

6. Set `CRON_SECRET` in the Vercel project environment to a strong secret. The existing cron endpoint compares the bearer token against this environment variable.
7. Deploy the updated `vercel.json` so Vercel invokes `/api/cron/link-swap-expiry` every minute. This runs the temporary-upgrade expiry worker and the existing GH assignment expiry/reassignment worker. The Vercel plan must support minutely Cron schedules. Member read/commit/request endpoints also perform a request-time expiry check as a safety fallback.

Do not deploy until the migration and local build have completed successfully.

## Changed files

- `backend/db.js`
- `backend/routes/member.js`
- `backend/services/phStreakUpgradeExpiry.js` (new)
- `backend/app.js`
- `vercel.json`
- `src/dashboard/Dashboard.jsx`
- `src/dashboard/Dashboard.css`
- `src/dashboard/Dashboard.mobile.css`
- `README-PEERGOLD-Consolidated-Repair-Patch-v2.md`

## Verification performed in this environment

- Backend JavaScript syntax checks: passed.
- Dashboard JSX parsing with TypeScript transpilation: passed.
- Timer calculation checks (24-hour daily clock, 24-hour grace, independent 24-hour GH assignment constant): passed.
- `vercel.json` JSON parsing: passed.
- CSS brace-balance checks: passed.
- ZIP integrity check: performed after packaging.

## Not performed

- Full Vite production build: not run because the extracted project did not contain root frontend `node_modules` / `vite` (`vite: not found`).
- Live PostgreSQL migration or integration test: not run; no live database operation was attempted.
- Live BNB Testnet transaction test: not run.

The patch is source-checked but still requires the local migration/build and testnet regression steps above. No Git push or deployment has been performed.
