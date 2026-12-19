# PEERGOLD PH / GH Flow Patch

## Files to replace
Copy these files into the matching paths in the PEERGOLD app:

- `backend/routes/admin.js`
- `backend/services/linkSwap.js`
- `src/admin/LinkSwapWorkspace.jsx`
- `src/dashboard/Dashboard.jsx`

No database migration is included or required by this patch. The existing `help_links` structure already supports multiple GH links against one PH request. The centralized Vercel API entrypoint (`api/index.js`), `vercel.json`, and `backend/app.js` are intentionally unchanged. No smart-contract source or deployed contract is changed.

## Changes

### System GH
- Every newly created System ID GH request is fixed at **10.000000 USDT**.
- The backend ignores any client-supplied amount and inserts exactly 10 USDT.
- The admin modal shows a fixed 10 USDT amount and no editable amount field.

### One PH split across two GH requests
- Existing equal-count batch assignment remains supported.
- Admin can select exactly **one PH and two GH requests** to create two links of exactly **10 USDT each**.
- Either GH can be a member GH or System ID GH.
- A larger existing member GH request can be partially allocated; its unmatched balance remains open.
- The backend validates the PH has at least 20 USDT unmatched and each GH has at least 10 USDT eligible unmatched.
- Rows are locked and all balance updates, help-link inserts, PH status updates, and audit records occur inside the existing database transaction. Any failure rolls back the whole split.

### Send PH / first account deployment
- The separate **Create Smart Account** action is removed.
- When the member clicks Send PH, the frontend checks the Factory for the member's account.
- If it does not exist, the frontend automatically requests Factory deployment, waits for a successful receipt, and asks the backend to verify/link the deployment before preparing PH payment.
- If deployment exists already, the existing account is reused.
- Payment is only marked complete after the existing backend transaction verification endpoint accepts the PH receipt/events.
- If deployment succeeds but later approval/payment fails, the deployed account remains and the next attempt reuses it.

## MetaMask confirmations / token allowance note
The first PH may require up to **three** confirmations: (1) deploy the individual account, (2) approve MockUSDT allowance if the allowance is insufficient, and (3) execute the PH payment. The token approval is a separate ERC-20 transaction required by the current account contract's `transferFrom` flow; it is not a second deployment. Subsequent PH payments skip deployment, and normally skip approval once sufficient allowance remains. The frontend does not claim payment success until backend verification completes.

## Apply
1. Back up the current app folder or at least the four target files.
2. Extract this patch ZIP.
3. Copy the four files above into the same relative paths in the project, replacing the existing files.
4. From the app root run `npm install` if dependencies are not installed, then `npm run build`.
5. Test on BNB Testnet with separate member wallets and System ID wallet profiles before production use.
6. Deploy the app through the existing Vercel workflow. Do not add per-route Vercel functions.

## Verification performed for this patch
- Both supplied ZIP archives passed ZIP integrity checks before inspection.
- `node --check` passed for the modified backend JavaScript files.
- Static source checks confirmed the 10 USDT backend constant, one-PH/two-GH branch, and automatic Factory deployment call are present.
- A full Vite build could not be completed in this environment because `npm ci` did not finish before the execution timeout; `vite` was therefore unavailable. Run `npm run build` locally before deployment.
- No live database transaction, MetaMask transaction, BNB Testnet transaction, or Vercel deployment was performed here.

## Contract freeze
The supplied smart-contract source already contains the Factory `accountOf` / `createAccount` flow and the individual account `executePH` flow required by this frontend integration. This patch intentionally does not modify contracts or deployment addresses. Keep the deployed contracts frozen during application testing unless a critical security or correctness issue is discovered.
