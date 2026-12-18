PEERGOLD — OPTIONAL WALLET UI + WHITELIST ENFORCEMENT PATCH

SOURCE
Built against the uploaded PEERGOLD src/ and backend/ files from 2026-12-17.

FILES IN THIS PATCH
Frontend:
  src/App.jsx                              (modified)
  src/dashboard/Dashboard.jsx              (modified)
  src/lib/api.js                           (modified)
  src/auth/WalletConnectControl.jsx        (new)
  src/auth/WalletConnectControl.css        (new)

Backend:
  backend/app.js                           (modified)
  backend/auth.js                          (modified)
  backend/routes/wallet.js                 (modified)
  backend/routes/member.js                 (modified)
  backend/middleware/requireVerifiedWallet.js (modified)

WHAT CHANGES
1. Login/registration opens the dashboard without requiring a wallet link.
2. Compact red Connect Wallet button and red disconnected status appear in the dashboard top bar.
3. After connection, Verify Ownership / Authorize Wallet appears when needed.
4. Successful linking shows a glass-style success overlay.
5. Clicking the green linked-address button opens Reown's native Account view. The native account view provides address/network/account details and disconnect controls supported by the selected wallet.
6. BNB Smart Chain remains enforced internally (chain ID 56); the chain ID is not displayed as a separate UI section.
7. A wallet remains permanently bound to one member UID. The existing members.wallet_address payment field is not changed.
8. A wallet bound to another member is rejected with: "This wallet is whitelisted with another PEERGOLD user."
9. A different wallet on an account already bound to another address is rejected with: "This wallet address is not linked with your PEERGOLD ID."
10. Dashboard GET/read endpoints remain available without linking. Member mutation endpoints require the permanently linked address and a short-lived server-signed wallet-session token created only after successful signature verification.
11. The CORS allow-list includes the two wallet-auth headers used by the frontend.

APPLY
1. Stop both Vite and backend terminals (Ctrl+C).
2. Extract this ZIP into the project root, e.g. F:\project\auth-ui-project\auth-ui-project.
3. Allow replacement of the listed files. New WalletConnectControl files should be created under src/auth/.
4. No npm install is expected; this patch adds no dependencies.
5. Start backend in one terminal:
     cd /d F:\project\auth-ui-project\auth-ui-project\backend
     npm run dev
6. Start Vite in another terminal from project root:
     cd /d F:\project\auth-ui-project\auth-ui-project
     npm run dev

TEST CHECKLIST
A. Log in without connecting a wallet; dashboard should open.
B. Connect wallet A; verify ownership; see success glass overlay.
C. Green address button should open Reown Account view; check account details/network and Disconnect.
D. Disconnect: top button should return to red disconnected state; permanent whitelist remains in the database.
E. Reconnect wallet A and click Authorize wallet if asked; sign the message to create a fresh wallet session.
F. Connect a different address on the same UID: show the not-linked-to-your-ID message; no rebind is allowed.
G. Connect an address already linked to another UID: show the already-whitelisted-with-another-user message.
H. Try a member write (PH/GH/PIN mutation) without a connected + authorized whitelisted wallet: backend should reject it. With the whitelisted wallet and fresh authorization, it should proceed.
I. Dashboard GET/read pages should load while no wallet is linked.

NOTES
- The existing `WalletLinkGate.jsx` and its CSS are intentionally left in place but are no longer used by App.jsx. They are not deleted to avoid unnecessary project cleanup.
- The backend enforces mutation authorization using the account JWT, database whitelist, connected-address header, and a separate signed wallet-session JWT (12-hour expiry). The client cannot grant itself this wallet-session JWT; it is issued only after the backend verifies the wallet signature.
- Actual blockchain transactions must still be submitted by the whitelisted wallet signer; server-side API authorization does not replace checking the sender address on-chain.
- No .env, node_modules, build output, database data, or unrelated project files are included.
- This patch was statically checked for JavaScript syntax and JSX transpilation. A live Neon database test and browser/AppKit end-to-end test must be run in the user's local environment before deployment.
