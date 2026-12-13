# PEERGOLD Admin + Registration OTP Upgrade

## Included changes
- Member registration now creates a pending OTP challenge; it does not create a member session until OTP verification succeeds.
- Six-digit OTP, 10-minute expiry, hashed OTP storage, single-use challenge, maximum five wrong-code attempts, and per-IP rate limits.
- Resend email delivery through the Resend API.
- Optional synthetic test addresses: only reserved domains (`example.com`, `example.net`, `example.org`, `example.test`, `test.invalid`) are routed to `MASTER_TEST_EMAIL`, and only when `OTP_TEST_MODE=true`.
- Admin Roles Workspace: Master Admin can create department admins and assign multiple departments; permissions are checked by backend routes.
- Treasury replaces Wallet & Finance; KYC is not added; Settings is renamed System Settings.

## Required Vercel Production environment variables
Keep existing `DATABASE_URL`, `JWT_SECRET`, `APP_MODE=production`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD`.
Add:
- `RESEND_API_KEY`: Resend API key.
- `EMAIL_FROM`: sender using a domain verified in Resend, e.g. `PEERGOLD <security@yourdomain.com>`.
- `OTP_PEPPER`: random secret with at least 32 characters.
- `MEMBER_REGISTRATION_ENABLED=true`: explicitly enables member signup in production.
- `OTP_TEST_MODE=false`: must remain false in production.
Do not add `MASTER_TEST_EMAIL` in production unless there is a separate, deliberately isolated test deployment.

## Local / staging test mode
- Configure a separate test database.
- Set `APP_MODE=development` (or explicitly enable registration in a controlled staging environment).
- Set `RESEND_API_KEY`, `EMAIL_FROM`, and `OTP_PEPPER`.
- Set `OTP_TEST_MODE=true` and `MASTER_TEST_EMAIL=your-test-inbox@gmail.com`.
- Use only reserved synthetic domains such as `qa-user@example.com` for synthetic test accounts. The code for that account is delivered to the configured master test inbox.
- Real email addresses still receive their OTP at their own address.
- Do not use synthetic test accounts in a production environment or for real rewards, withdrawals, or financial operations.

## Database
The backend `ensureSchema()` routine creates the additional `otp_challenges`, `admin_accounts`, and `admin_audit_log` tables using additive `CREATE TABLE IF NOT EXISTS` statements. Existing member, PH, PIN, transaction, and settings tables are not dropped.

## Department keys
`members`, `pin_management`, `ph_requests`, `treasury`, `reports`, `system_settings`.
Master Admin has all access. Department admins receive only assigned sections. The backend re-reads department assignments from PostgreSQL for protected department routes, so removing access takes effect on the next API request.

## Important limitations / next work
- Email OTP currently covers member registration. Admin login still uses the existing email/password flow; admin login OTP is a separate next security enhancement.
- Treasury currently displays aggregate values from existing transaction rows. It does not create a new double-entry ledger, reconcile balances, or initiate payments.
- System Settings and PIN Management remain UI placeholders until their respective APIs are implemented.
- Configure a real verified sender domain before production email testing.
