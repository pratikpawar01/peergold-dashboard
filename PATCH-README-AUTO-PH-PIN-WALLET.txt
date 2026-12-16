PEERGOLD — AUTOMATIC PH, PH HISTORY, PIN WALLET & SYSTEM RECEIVER NAME PATCH

Apply this focused patch at the project root, preserving paths.

CHANGES
1. Bulk and single-PIN PH requests now auto-confirm inside the same database transaction that consumes PINs. They enter status Approved and become eligible for the Link Swap PH queue immediately; no admin Confirm PH action is needed.
2. Admin PH History is now a read-only member summary with User ID, name, completed PH count, completed PH USDT total, and expandable individual PH rows (PH ID, quantity, value, IST date/time, status).
3. Member PH Activity now has only Pending and Completed filters. Pending includes submitted requests not yet payment-completed; GH recipient details appear only after Link Swap assignment.
4. Member navigation label is Pin Wallet. It shows purchase records, PIN transfer records, PINs used for PH, and received PIN records in separate tables, using existing member activity API data.
5. System ID generation now requires a full name. The name is stored on system_wallet_profiles and included in the admin inventory.
6. Member-side assigned GH recipient display uses the System ID profile full name instead of exposing the internal System ID label. Admin internal classification remains unchanged.

DATABASE
- backend/db.js adds an idempotent full_name column migration.
- backend/sql/schema.sql includes the matching additive migration.
- Existing data is preserved. Existing System IDs will have blank full_name until an admin updates/regenerates them; this patch requires full name for newly generated IDs.

IMPORTANT
- Existing manually pending PH requests are not automatically rewritten by this patch. New requests auto-confirm.
- PIN Shop and PH are still practice-mode simulator workflows, not real USDT payment processing.
- The admin PH history endpoint currently returns up to 10,000 most recent rows; very large datasets should later use server-side pagination.

LOCAL TEST (Windows CMD)
Backend:
  cd /d C:\Users\Lenovo\Desktop\auth-ui-project\auth-ui-project\backend
  npm run dev
Frontend (second CMD, project root):
  cd /d C:\Users\Lenovo\Desktop\auth-ui-project\auth-ui-project
  npm run dev

TEST
1. Request PH with 1 PIN and with multiple PINs. Confirm each request is Approved immediately and appears in Link Swap PH queue.
2. Confirm no admin manual approval is required.
3. Verify member PH Activity only shows Pending and Completed filters.
4. Verify admin PH History groups by member and expands to individual PH rows.
5. Verify Pin Wallet shows all four ledgers.
6. Generate a System ID with a full name, configure its wallet, assign System GH, and verify member sees the name without internal system classification.

VALIDATION
Backend JavaScript syntax checks are run for changed backend files. JSX/build and database integration require running on the user's Windows project with its configured dependencies and PostgreSQL database.
