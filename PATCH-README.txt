PEERGOLD focused patch — PH payment, GH separation, responsive PH cards, Link Swap register

Files to replace at the same paths:
- backend/routes/member.js
- src/dashboard/Dashboard.jsx
- src/dashboard/Dashboard.css
- src/admin/LinkSwapWorkspace.jsx
- src/admin/LinkSwapWorkspace.css

Changes:
1. Fixes the PH simulated-payment GH entitlement INSERT. The previous SQL used placeholders $1, $4, $5, $6 while passing six arguments; PostgreSQL could not infer the unused $2 parameter (42P18). The new query uses sequential, explicitly typed parameters and creates the Day 8 / Day 16 PH_USER records.
2. Separates PH-linked time-based GH from Working Income GH in the member activity API:
   - ghRequests contains WORKING_INCOME records only (My Team income GH request section).
   - timeBasedGhRequests contains PH_USER records.
   - ghActivity and ghHistory contain PH_USER time-based records only.
3. Makes PH request cards compact on mobile, removes the nested scroll area from the PH list, and replaces the oversized live timer string with a short "24h PH payment window" note. Server-side deadline enforcement remains unchanged.
4. Adds a GH Request Register in Admin > Link Swap Management > GH Queue with Sr. No., date, time, request ID, member, category, amount, available balance and status. Includes All / Red Working Income / Green System ID / White PH User filters.
5. Corrects the admin confirmation copy to describe the Day 8 / Day 16 entitlement schedule.

Validation:
- backend/routes/member.js passed `node --check`.
- Dashboard.jsx and LinkSwapWorkspace.jsx passed Babel JSX parsing.
- A full Vite build could not be completed in this environment because the uploaded Windows node_modules lacks Linux Rollup/esbuild native optional binaries. Reinstall dependencies on the local machine before building.
- The database transaction has not been executed against your local PostgreSQL instance; test with a pending PH request after replacing the files.
