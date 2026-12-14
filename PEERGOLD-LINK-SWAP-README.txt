PEERGOLD LINK SWAP BACKEND PATCH

Target: existing Node.js + Express + PostgreSQL/Neon backend.
This is an additive patch; it does not replace the existing auth, member, PH or PIN services.

Files:
- backend/db.js: additive ensureSchema migrations for PH unmatched balance, GH queue, help links and audit log.
- backend/sql/schema.sql: matching SQL migration for database setup/review.
- backend/services/linkSwap.js: transactional matching, receiver swap, sender swap, expiry sweep and queue reads.
- backend/routes/admin.js: protected admin endpoints and link_swap department permission.
- src/admin/AdminPanel.jsx: exposes Link Swap Management as an assignable admin department and first-page option.

Admin API (mounted under the existing /admin router):
GET  /admin/link-swap/queues
POST /admin/link-swap/intercept              { phId, ghId, amount, extendHours? }
POST /admin/link-swap/:linkId/swap-receiver  { newGhId, reason?, extendHours? }
POST /admin/link-swap/:linkId/swap-sender    { newPhId, reason?, blockOldSender?, extendHours? }
POST /admin/link-swap/expiry-sweep           { limit? }
GET  /admin/link-swap/audit

All routes require the existing admin authentication and the link_swap department (master/admin roles retain existing bypass).

Important integration note:
The latest supplied backend patch has PH request storage but no GH request creation workflow. This patch creates the GH queue table and reads it, but does not fabricate GH rows. The existing member GH submission/approval workflow must insert real rows into gh_requests before the GH queue can populate. The member-facing GH API was not present in the supplied patch, so no speculative route was added.

Queue ordering:
- PH: newest eligible Approved/Confirmed/partially matched first.
- GH: priority first, then oldest request first.

Money handling:
- NUMERIC arithmetic is performed in PostgreSQL transactions.
- Intercept reserves both PH and GH balances.
- Receiver swap releases the old GH reservation and reserves the replacement GH.
- Sender swap preserves the old link as SWAPPED and creates a new link. Expired links are not refunded twice; their GH reservation is re-reserved before replacement.
- Expiry sweep uses FOR UPDATE SKIP LOCKED, releases both reservations, prioritizes the GH request, blocks the expired sender, and writes an audit event.

Before production:
1. Back up Neon and deploy to staging first.
2. Apply backend/sql/schema.sql or deploy backend/db.js and call an existing ensureSchema-backed endpoint.
3. Add Link Swap Management to the relevant admin account in Admin Roles Workspace.
4. Connect the real member GH request workflow to gh_requests (with server-side authentication and validation).
5. Test concurrent intercepts, receiver swaps, sender swaps, duplicate expiry sweeps, and rollback behaviour.
6. Configure an external scheduler to call the protected expiry-sweep endpoint; do not rely on setInterval in Vercel serverless functions.

Validation performed: node --check passed for db.js, routes/admin.js and services/linkSwap.js. A live Neon integration test was not possible without project credentials/database access.
