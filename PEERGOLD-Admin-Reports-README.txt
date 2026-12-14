PEERGOLD ADMIN REPORTS PATCH

Replace only these five files in your existing project:
- src/admin/AdminPanel.jsx
- src/admin/AdminPanel.css
- backend/db.js
- backend/routes/admin.js
- backend/sql/schema.sql

Added modules:
1. User Management: SP User ID, username/email, sponsor name/ID, joining date/time, status, activate/block action, search, date range and CSV report.
2. User Income Details: PIN totals, claimed/unclaimed income, last claim date/time, status, per-user income history and CSV report.
3. PH History: requester, creation date/time, approval date/time, recipient, amount, status filter, search, date range and CSV report.

Important:
- SP User ID currently uses the existing referral_code so existing member IDs are preserved. A user_code column is added and populated from referral_code.
- Income is read from the new member_income_ledger. Totals remain zero until the real income/referral/claim engine writes records to this ledger. No fake income is generated.
- Recipient fields appear when the PH workflow writes recipient_member_id or recipient_name. Existing records without recipient data show a dash.
- Backend schema updates are additive. Back up the database and test on staging before production.

Validation: backend JavaScript syntax checks and JSX syntax parsing passed. A full Vite build could not be completed because npm dependency installation timed out in this environment.
