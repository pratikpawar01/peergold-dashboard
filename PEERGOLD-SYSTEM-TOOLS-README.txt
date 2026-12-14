PEERGOLD ADMIN SYSTEM TOOLS PATCH

Includes two admin workspaces:
1) System ID & Wallet: generate one active system receiver ID and save a BEP-20 wallet address. Green system-wallet tag is rendered only in the admin UI.
2) PIN Management: generate 1-10,000 unique system PINs, inspect inventory, and assign available PINs to a member by User ID and quantity.

FILES
- backend/db.js (additive table migrations)
- backend/routes/admin.js (admin APIs + system_wallet department)
- backend/sql/schema.sql (matching SQL migration)
- src/admin/AdminPanel.jsx (admin navigation and workspace UI)
- src/admin/AdminPanel.system-tools.css (isolated additive styles; existing AdminPanel.css is not replaced)

API
GET    /api/admin/system-wallet
POST   /api/admin/system-wallet/generate
PUT    /api/admin/system-wallet/address
GET    /api/admin/system-pins
POST   /api/admin/system-pins/generate     { quantity }
POST   /api/admin/system-pins/assign       { userId, quantity }

IMPORTANT INTEGRATION BOUNDARIES
- The supplied Link Swap patch did not include the member PH creation / receiver assignment route. This patch stores the fallback System ID and address for admin use, but the PH creation workflow must be updated to select this profile when no eligible GH receiver exists and to return its receiver ID/address to the PH member. The green tag must remain admin-only.
- The supplied files did not include the member PIN wallet / redemption workflow. Generated PINs are stored and assigned in system_pins; the member PIN inventory and redemption code must be connected to this table before assigned PINs appear as usable PINs in the member portal.
- This patch does not perform blockchain transfers or sell pins automatically. P2P sales/settlement remain external to this assignment workflow.

VALIDATION
Node syntax checks passed for backend/db.js, backend/routes/admin.js, backend/services/linkSwap.js.
AdminPanel.jsx was transpiled with the installed TypeScript JSX parser without syntax diagnostics.
No live Neon database or member-side integration test was available in this patch environment.
