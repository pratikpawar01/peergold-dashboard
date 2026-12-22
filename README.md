# PEERGOLD RPC, PH Batch, PIN Confirmation & Streak Timer Repair

This is a focused source patch for `auth-ui-project(20261222-060925).zip`.

## What this patch repairs

1. **WalletConnect RPC read failure** — Reown AppKit's Wagmi adapter now uses direct BNB Testnet HTTP RPC transports with official BNB Chain fallback endpoints. Contract reads such as MockUSDT `decimals()`, `balanceOf()` and `allowance()` no longer depend on the WalletConnect relay RPC.
2. **PIN Shop confirmation reliability** — backend ethers RPC uses multiple BNB Testnet endpoints with bounded request timeouts and fallback. PIN receipt verification happens before opening the PostgreSQL write transaction. A retry verifies the same submitted transaction instead of creating another purchase.
3. **Old PIN order token mismatch** — unpaid `PENDING` orders created with an old token/network are expired and replaced on the next prepare request. Orders with an already-submitted transaction retain their original token address and can be reconciled against that exact token snapshot.
4. **Send All PH deployment preflight** — the frontend refreshes the Factory account mapping and checks backend Factory/token/chain, on-chain Factory token, account owner/token and backend admin signer before requesting token approval. A mismatch is reported before an approval transaction is sent.
5. **Batch reconciliation** — batch instructions retain the Factory/token/chain snapshot. Confirmation verifies against the token stored with the signed instructions (or the account's immutable token for older submitted intents). Submitted-batch recovery uses the account address stored in the batch intent, not a potentially refreshed member cache.
6. **PH send timer ↔ streak timer** — the PH payment window starts only after the full PH amount is assigned. It is capped at the earlier of 24 hours after full assignment or the 48-hour streak maintenance cutoff. Expiry processing, manual/automatic assignment and streak completion use that same window. Streak completion uses the mined block timestamp, not the later backend confirmation time; completion in the second 24-hour buffer is marked `BUFFER_COMPLETED`, and a payment mined after the 48-hour cutoff is recorded as late without advancing that streak.
7. **API error classification** — blockchain RPC timeouts are returned as retryable `503 BLOCKCHAIN_RPC_UNAVAILABLE` errors and are no longer mislabeled as SMTP failures.
8. **Stale generated frontend files** — the ZIP contains an old compiled `public/index.html` and hashed bundle. Remove them before building so the old app cannot shadow the current Vite source build.

## Files in this patch

- `src/lib/walletKit.js`
- `src/dashboard/Dashboard.jsx`
- `backend/app.js`
- `backend/routes/member.js`
- `backend/routes/wallet.js`
- `backend/services/linkAssignment.js`
- `backend/services/linkSwap.js`
- `backend/services/peergoldBlockchain.js`
- `backend/services/phStreakEngine.js`
- `backend/services/phStreakDeadlines.js` (new)
- `backend/.env.example`
- `.gitignore` (exclude all local environment files while allowing `.env.example`)
- `scripts/clean-stale-public-build.cjs` (new)

No database schema migration is added by this patch.

## Required environment configuration

Update the existing `backend/.env` manually. Do not replace it with `.env.example`, and do not share it.

```env
PEERGOLD_CHAIN_ID=97
PEERGOLD_RPC_URL=https://bsc-testnet-dataseed.bnbchain.org
PEERGOLD_RPC_FALLBACK_URLS=https://bsc-testnet.bnbchain.org,https://bsc-prebsc-dataseed.bnbchain.org
PEERGOLD_FACTORY_ADDRESS=0x913f89eB696ac06a974AA3FFC84831b1CccDA338
PEERGOLD_TOKEN_ADDRESS=0x3817B11f3B4dA843c8a68f671b14C127862C403c
```

Keep `PEERGOLD_ADMIN_PRIVATE_KEY` in your secret manager only. It must match the admin configured in the deployed Factory. The new Send All PH preflight checks this before any token approval.

**Security action required before deployment:** the uploaded project archive contained `backend/.env`. Treat all credentials in that file as exposed and rotate them. In particular, generate a new admin/owner wallet offline. The deployed Factory exposes `transferOwnership(newOwner)` and `setAdmin(newAdmin)` as owner-only functions. Transfer Factory ownership to the new wallet first, then use the new owner wallet to set the Factory admin to the new signer address. Update `PEERGOLD_ADMIN_PRIVATE_KEY` in your private backend environment to the new key. Never send the new key in chat or include it in a ZIP. Also rotate the database password, JWT secret, SMTP password and any cloud-storage credentials found in that `.env` file.

For a deployed Vercel backend, also set the backend variables in **Vercel → Project → Settings → Environment Variables** for the environments you deploy:

- `PEERGOLD_CHAIN_ID=97`
- `PEERGOLD_RPC_URL=https://bsc-testnet-dataseed.bnbchain.org`
- `PEERGOLD_RPC_FALLBACK_URLS=https://bsc-testnet.bnbchain.org,https://bsc-prebsc-dataseed.bnbchain.org`
- `PEERGOLD_FACTORY_ADDRESS=0x913f89eB696ac06a974AA3FFC84831b1CccDA338`
- `PEERGOLD_TOKEN_ADDRESS=0x3817B11f3B4dA843c8a68f671b14C127862C403c`
- `PEERGOLD_ADMIN_PRIVATE_KEY` (the newly rotated signer key; add it as a secret, never in source control)

If Vercel has `VITE_PEERGOLD_FACTORY_ADDRESS`, `VITE_PEERGOLD_TOKEN_ADDRESS` or `VITE_PEERGOLD_CHAIN_ID`, set them to the same new Factory/token and chain 97, then redeploy. The frontend defaults are already set to the new addresses. Reown documents the `WagmiAdapter` `transports` override used by this patch, and BNB Chain lists the three BSC Testnet RPC endpoints above. <https://reown.com/blog/how-to-configure-your-own-rpcs-in-reown-appkit> · <https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/>

## Installation

1. Extract the patch into the project root and preserve the folder paths.
2. Run the cleanup script from the project root:

   ```cmd
   node scripts\clean-stale-public-build.cjs
   ```

   It removes only the stale generated files found in this uploaded ZIP: `public/index.html`, `public/.peergold-vite-manifest.json`, and the two old `public/assets` bundles.
3. Update `backend/.env` as shown above. Do not overwrite other secrets.
4. Restart the backend:

   ```cmd
   cd backend
   npm run dev
   ```

5. In a second terminal, from the project root, run:

   ```cmd
   npm run build
   ```

No `npm run migrate` is required for this patch because it adds no database tables or columns.

## Verification checklist

- Browser DevTools → Network: `eth_call` requests for BNB Testnet should go to the configured BNB Chain HTTP RPC URLs, not `rpc.walletconnect.org`.
- PIN Shop: an unpaid stale-token order should be replaced before any transfer; a submitted order must be resumed with its original transaction hash.
- Send All PH: backend/Factory/token/admin/account mismatch must stop before USDT approval. If allowance is insufficient, approval and PH batch execution remain separate transactions.
- PH timer: confirm the deadline is 24 hours after full assignment unless the streak's 48-hour maintenance cutoff occurs sooner. Manual and automatic assignment must follow the same deadline.
- Streak: test a PH mined before 24 hours, during the 24–48-hour buffer, and after 48 hours. Only the first two should count; the buffer completion is recorded separately.
- Regression: test individual Send 20 PH, 1/2/10-request Send All PH, PIN purchase/retry, PIN transfer, GH matching, streak history and admin link swaps.

## Test status

Performed in the patch workspace:

- `node --check` on backend, API gateway and cleanup script JavaScript.
- TypeScript transpile/parser check on all 12 JSX/TSX source files.
- PH/streak deadline unit checks (assignment before 24h, in the 24–48h buffer, near the 48h cutoff, and rejected at the cutoff).
- Exact duplicate Express route declaration audit.
- Confirmed the existing centralized `api/index.js` entry and `vercel.json` rewrites are unchanged.

Not performed:

- Full Vite production build: `npm ci` did not complete in this isolated workspace, so build dependencies were unavailable.
- PostgreSQL integration or live migration (no schema change is included).
- Live BNB Testnet RPC, browser wallet, real PIN purchase, PH batch transaction, or Vercel deployment.

This is a source-validated repair patch, not a claim of live production certification. Run the local checklist above before deployment.
