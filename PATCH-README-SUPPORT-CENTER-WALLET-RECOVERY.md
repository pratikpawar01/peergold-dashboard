# PEERGOLD Support Center + Wallet Recovery Patch

## What this patch adds

### Member Support Center
- New Help & Support workspace opened from the member quick menu.
- Registered email is fetched from the authenticated member record and shown read-only.
- General support ticket form with subject, description and optional image/video attachments.
- Open and closed ticket lists, Ticket ID, submitted time, status and closed time.
- Ticket detail, conversation and member replies.
- Wallet Change / Compromised Wallet ticket category.
- Proposed replacement wallet is verified with a short-lived, single-use EVM message signature on BNB Testnet (chain ID 97).

### Admin Support Center
- New Admin sidebar tab using the existing Admin Console styles (not the member Royal Neon theme).
- Department permission key: `support`.
- Ticket metrics, search, status filter, ticket table and ticket review panel.
- Admin replies, priority changes, status changes, attachment access and wallet-change approval/rejection.
- Wallet approval is one atomic PostgreSQL transaction and writes an immutable `wallet_migration_audit` record.

### Wallet recovery behavior
- Permanent `members.id` and the member row are retained.
- Existing PH/GH, referral, PIN, income and transaction records are not rewritten.
- `members.verified_wallet_address` is updated only after replacement-wallet signature proof and admin approval.
- `members.wallet_address` is intentionally not changed; the codebase treats it as the separate PH/GH payment wallet field.
- `peergold_account_address` is cleared for regeneration against the replacement EOA; the previous value is retained in `wallet_migration_audit`.
- Old wallet sessions stop authorizing transactions because `requireVerifiedWallet` compares the session wallet with the current database wallet.
- The old wallet signature is not required, because the request is intended for compromised-wallet recovery.

**On-chain limitation:** this patch changes PEERGOLD's current login/whitelist wallet mapping. It does not transfer tokens or ownership of an existing smart account. If an old smart account contains assets or has an owner relationship tied to the compromised wallet, a separate on-chain recovery/asset migration design is required. No transaction is initiated by this patch.

## Files in this patch

- `backend/app.js`
- `backend/db.js`
- `backend/.env.example`
- `backend/routes/support.js`
- `backend/services/supportStorage.js`
- `src/dashboard/Dashboard.jsx`
- `src/support/SupportCenter.jsx`
- `src/support/SupportCenter.css`
- `src/admin/AdminPanel.jsx`
- `src/admin/AdminPanel.css`
- `src/admin/SupportWorkspace.jsx`

## Install

1. Back up the current project and database.
2. Extract the ZIP into the project root, preserving the folder paths and replacing only the listed files.
3. Do not replace `backend/.env` with `.env.example`. Keep secrets in your existing environment manager.
4. Add these values to local `backend/.env` and to Vercel Project Environment Variables:

   ```env
   R2_ACCOUNT_ID=your_cloudflare_account_id
   R2_ACCESS_KEY_ID=your_r2_access_key_id
   R2_SECRET_ACCESS_KEY=your_r2_secret_access_key
   R2_BUCKET=peergold-support-private
   ```

   Create a **private** Cloudflare R2 bucket. Do not enable public bucket access.

5. Configure the bucket CORS policy to allow `PUT` from your exact member app origins, allow the `Content-Type` request header, and expose `ETag`. Example (replace origins):

   ```json
   [
     {
       "AllowedOrigins": ["https://YOUR-PRODUCTION-DOMAIN", "http://localhost:5173"],
       "AllowedMethods": ["PUT", "HEAD"],
       "AllowedHeaders": ["Content-Type"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

6. Run the database migration from the project root:

   ```cmd
   npm --prefix backend run migrate
   ```

7. Install frontend dependencies if needed and run a local production build:

   ```cmd
   npm ci
   npm run build
   ```

8. Start the backend and frontend using the project's normal commands. Test support tickets with a test member and test admin before deploying.

## Admin permission

Master Admin can access Support Center immediately. For a department admin, open **Admin Roles Workspace**, edit the admin and grant **Support Center** (`support`) permission. The backend independently enforces this department permission.

## Storage behavior

- Browser uploads go directly to private R2 using a 15-minute, single-use upload intent and a presigned PUT URL. The 50 MB cap is enforced by the backend per ticket; up to five files are accepted.
- Only JPEG, PNG, WebP, GIF, MP4, WebM and QuickTime video MIME types are accepted.
- Attachment viewing uses short-lived (5-minute) presigned GET URLs.
- Set an R2 lifecycle rule to remove abandoned objects under `support/` after a suitable retention period (for example 30 days). Do not configure automatic deletion of ticket-linked files unless that is your retention policy.

## API routes added

Member (JWT required):
- `GET /api/support/profile`
- `GET /api/support/tickets`
- `POST /api/support/uploads`
- `POST /api/support/tickets`
- `GET /api/support/tickets/:id`
- `POST /api/support/tickets/:id/messages`
- `POST /api/support/tickets/:id/wallet-challenge`
- `POST /api/support/tickets/:id/wallet-verify`
- `GET /api/support/attachments/:id/url`

Admin (JWT + admin role + `support` department required):
- `GET /api/admin/support/tickets`
- `GET /api/admin/support/tickets/:id`
- `POST /api/admin/support/tickets/:id/messages`
- `PATCH /api/admin/support/tickets/:id/status`
- `PATCH /api/admin/support/tickets/:id/priority`
- `POST /api/admin/support/tickets/:id/wallet-decision`
- `GET /api/admin/support/attachments/:id/url`

All routes are served through the existing Express app and the existing single Vercel entry point `api/index.js`.

## Checks performed in this delivery environment

- `node --check backend/routes/support.js` — passed.
- `node --check backend/services/supportStorage.js` — passed.
- `node --check backend/app.js` — passed.
- `node --check backend/db.js` — passed.
- `node --check backend/routes/admin.js` — passed.
- Frontend production build — **not run**: `vite` was not available because dependency installation did not complete before the environment timeout.
- PostgreSQL migration and live SQL execution — **not run**: no database connection was available.
- Cloudflare R2 upload/download — **not run**: account credentials and bucket configuration were not provided.
- Vercel deployment — **not performed**.

## Before production

- Configure R2 credentials and bucket CORS.
- Run migration against a backed-up staging database first.
- Run `npm ci && npm run build` successfully.
- Test ordinary ticket creation, replies, close/reopen, upload/download, wallet proof, approval, rejection, duplicate-wallet conflict, and old-wallet transaction authorization denial.
- Review the on-chain smart-account limitation above before processing any compromised-wallet case involving assets in an existing smart account.
