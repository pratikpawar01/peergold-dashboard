PEERGOLD CONNECTED PRACTICE WORKFLOW — PATCH 01

This patch connects the member PIN, PH and GH practice workflows to PostgreSQL and exposes the resulting records in Admin. It also adds a visible Link Swap Management workspace.

FILES
- backend/app.js (mounts the authenticated member routes)
- backend/routes/member.js (NEW: member activity, PIN order, PH submission, GH request APIs)
- backend/routes/admin.js (PIN listing and PH approve/reject practice actions)
- src/dashboard/Dashboard.jsx (member dashboard uses API-backed PIN/PH/GH records)
- src/dashboard/Dashboard.css (GH practice panel)
- src/admin/AdminPanel.jsx (PIN Management, PH decisions, Link Swap workspace)
- src/admin/AdminPanel.css (workspace styling)

PRACTICE-MODE BEHAVIOUR
- PIN order creates database rows with status SIMULATED_PENDING_PAYMENT. It does not verify a payment, issue an active paid PIN, or transfer USDT.
- Each practice PIN creates a PH draft. Member can submit it for admin review.
- Admin can approve a pending PH by entering a practice recipient address, or reject it with an optional reason.
- Member can create a practice GH request. It appears in the admin Link Swap GH queue.
- Admin can manually intercept approved PH and open GH requests, run expiry sweep, swap sender/receiver, and inspect audit history.
- All new member endpoints require the member JWT and scope records to the authenticated member.
- PIN daily limit is checked on the server in a transaction with a member row lock (10/day, Asia/Kolkata).
- No real blockchain payment, USDT transfer, income credit, claim, or withdrawal is implemented by this patch.

INSTALL
1. Back up the current project.
2. Extract this ZIP.
3. Copy the files into the matching paths in your project, replacing those files.
4. Do not overwrite backend/.env. Keep all secrets out of ZIPs and Git.
5. Restart backend and frontend.

LOCAL TEST
1. Backend terminal, from project root:
   cd backend
   npm run dev
2. Frontend terminal, from project root:
   npm run dev
3. Register/sign in a test member.
4. Member → PIN Shop → create a practice PIN order.
5. Admin → PIN Management should show the order.
6. Member → PH request list → submit the new PH request.
7. Admin → PH History → approve it with a practice recipient address.
8. Member → My Team → create a practice GH request.
9. Admin → Link Swap Management should show the approved PH and open GH queues.
10. Select a PH and GH, enter a valid match amount and create a practice link.

DATABASE
The uploaded project's existing backend/db.js ensureSchema migration already creates the required pin_purchases, ph_requests, gh_requests, help_links and link_swap_logs tables/columns. The app calls ensureSchema when these APIs are used. No live database migration was executed by preparing this patch. Back up your development database first.

VALIDATION
- Node syntax checks passed for backend/app.js, backend/routes/admin.js, backend/routes/member.js, backend/services/linkSwap.js and backend/db.js.
- TypeScript JSX parser checks passed for Dashboard.jsx and AdminPanel.jsx.
- Full Vite build was NOT completed because npm ci timed out in this environment.
- No Neon database connection or end-to-end HTTP test was possible here.

NOT YET CONNECTED
Wallet balance, real wallet transaction verification, income accrual/claiming, withdrawal requests, referral calculations, payment gateway/on-chain confirmation, and automatic background matching are not completed in this patch. The member dashboard still contains demo-only wallet/team values. These should be implemented as separate auditable server workflows rather than fabricated client-side balances.
