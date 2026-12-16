PEERGOLD - PH / GH eligible_at timestamp fix

Replace:
  backend/routes/member.js

This patch explicitly constructs a timestamptz for scheduled GH eligibility timestamps
in the member activity backfill and simulated PH payment transaction. It uses
PostgreSQL make_interval(days => ...) added to a timestamp, rather than assigning
an interval value directly to eligible_at.

After replacement:
1. Stop the backend terminal with Ctrl+C.
2. Restart the backend using your normal command (for example: node server.js).
3. Refresh localhost and open the member activity screen.
4. Check the backend terminal for any remaining SQL error before retrying payment.

No database reset or deletion is required. This is a practice-mode code fix; test
against your local database before considering the workflow complete.
