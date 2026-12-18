# PEERGOLD focused patch — API routing, System Settings, PH mobile cards

Base source inspected: auth-ui-project(20261218-081644).zip

## Included
- `api/wallet/[...route].js`: explicit Vercel function entry for `/api/wallet/*`.
- `backend/routes/admin.js`: persists PIN price, daily PH limit, two configurable PH-user GH installment days, and GH due window in `app_settings.platform_settings`.
- `backend/routes/member.js`: exposes those settings to members and uses configured GH installment days and due window for newly scheduled PH-user GH entitlements and activity status.
- `src/admin/AdminPanel.jsx`: replaces the old compensation-posting toggle/test-event screen with the requested System Settings controls: PIN value, daily PH limit, GH installment Day 1, GH installment Day 2, and due hours.
- `src/admin/AdminPanel.css`: styles the System Settings screen.
- `src/dashboard/Dashboard.mobile.css`: significantly compacts PH request cards on mobile, including header, status, timestamps, amount, waiting message, recipient details and timer.

## Apply
Copy these paths into the project root, replacing files with the same paths and adding the new wallet route file.

Then run:
```bash
npm run build
```
If build succeeds:
```bash
git add api/wallet backend/routes/admin.js backend/routes/member.js src/admin/AdminPanel.jsx src/admin/AdminPanel.css src/dashboard/Dashboard.mobile.css
git commit -m "Restore system settings and compact mobile PH cards"
git push origin main
```

## Important deployment verification
The patch adds an explicit wallet function route, but it cannot prove or repair a Vercel project-level deployment configuration, wrong Root Directory, missing environment variables, or an outdated production deployment by itself. After deploying, test:
- `/api/health`
- `/api/wallet/status` (may return an auth/validation response; it should not be a Vercel 404)
- `/api/member/platform-settings` (requires a valid member session)
- `/api/admin/platform-settings` (requires an admin session)

A 401/403 means the request reached the backend but authorization failed. A 404 with JSON `API endpoint not found.` means Express received the request but no matching route; a Vercel HTML 404 means the deployment did not route to the function. Inspect Vercel Function logs if `/api/health` itself is still a 404.

## GH schedule behaviour
New PH-user GH entitlements use the configured installment days. Already-created entitlements are not bulk-rescheduled by this patch. Completed or matched GH records are not rewritten. The configured due-hour window is used for GH activity overdue calculations. Existing PH payment deadlines remain separate.

## Validation performed
- Node syntax checks passed for `backend/routes/admin.js` and `backend/routes/member.js`.
- No Vite production build, live Vercel deployment, production database migration, or live API verification was performed in this environment.
