# PEERGOLD — Reown AppKit wallet-link patch

This patch adds mandatory BNB Smart Chain wallet ownership verification for both new registrations and existing accounts at their next login.

## What changed

- Reown AppKit 2 + Wagmi adapter configured with **BNB Smart Chain Mainnet only** (chain ID 56).
- Uses the supplied public Reown Project ID in `src/lib/walletKit.js`.
- Adds a mandatory wallet-link screen after email OTP registration or login when no verified account wallet exists.
- Uses a server-issued, five-minute, one-use challenge and a signed message to prove wallet ownership.
- Stores the verified wallet separately in `members.verified_wallet_address`; the existing `members.wallet_address` field used by PH/GH/payment flows is not changed.
- Enforces one verified wallet per PEERGOLD account and prevents one wallet from being linked to multiple accounts.
- Blocks `/api/member/*` endpoints until the member has a verified wallet.
- Existing linked accounts can continue to dashboard after login; existing unlinked accounts are prompted at next login.
- The user signs a message only. No blockchain transaction or gas fee is required.

## Apply the patch

Copy the patch files into the same paths in the PEERGOLD project, replacing files when they already exist. Do not replace your `.env` files.

From the project root in Windows CMD:

```bat
npm install
```

Then install backend dependencies if you also run the backend from its own package directory:

```bat
cd backend
npm install
cd ..
```

`npm install` updates the existing lock files to include the new packages. Do not use `npm ci` until after these install commands have regenerated the lock files.

## Database

The backend's existing `ensureSchema()` migration automatically adds:

- `members.verified_wallet_address`
- `members.wallet_verified_at`
- `wallet_link_challenges`
- a unique index on the normalized verified wallet address

The equivalent SQL is also included in `backend/sql/schema.sql` for reference/manual migration. Existing `wallet_address` data is preserved as-is and is not treated as proof of account ownership.

## Local test

1. Start the backend using your normal local backend command.
2. Start Vite from the project root with `npm run dev`.
3. Register a new test account and complete email OTP. The wallet-link screen should appear before the dashboard.
4. Connect a wallet through AppKit, switch to BNB Smart Chain if prompted, then sign the PEERGOLD verification message.
5. Confirm the dashboard opens and Profile shows the verified account wallet.
6. Log out and log in again. The verified account should go directly to the dashboard.
7. Log in with an older account that has no `verified_wallet_address`. It should be stopped at the wallet-link screen until verified.
8. Try linking the same wallet to a second account; the backend should reject it.

## Important operational notes

- The Reown Project ID is public client configuration, not a private key. It is intentionally placed in frontend source.
- Set the Reown project's allowed origin/domain restrictions in the Reown dashboard for your local and production domains.
- The current policy is permanent self-service binding: users cannot replace a linked wallet themselves. Account recovery/replacement needs a separately designed admin process with strong identity checks.
- Never ask users for seed phrases or private keys.
- This patch has not been deployed to Vercel and has not been tested against your live Neon database. Run the local checks before deployment.
