PEERGOLD My Team Dashboard Patch

Files:
- backend/routes/member.js
- src/dashboard/Dashboard.jsx
- src/dashboard/Dashboard.css

Changes:
- Adds authenticated GET /api/member/team-overview.
- Adds live downline traversal up to 10 levels using sponsor_code -> referral_code.
- Adds direct member, total downline, active member, unlocked level, today's income and lifetime income metrics.
- Adds income breakdown cards and the three income history tabs inside My Team.
- Adds 10 expandable level rows with member count, unlock requirement, per-level income, and member details:
  joining date, total qualifying PH investment, completed/sent PH amount, level income earned by the current sponsor from that member, latest PH status and account status.
- Replaces the old standalone income-history page content with a link to My Team.

Apply:
1. Back up the project.
2. Extract these files over the project root, preserving folder structure.
3. Restart backend and frontend.
4. Test with a user who has a multi-level referral tree.

Notes:
- No SQL migration is required; the endpoint uses existing tables.
- Unlock criteria are read from app_settings.compensation.levelUnlockDirects, defaulting to 1 through 10.
- Member investment totals are based on submitted PH requests, excluding unrequested PIN-linked PH placeholders and cancelled/rejected/expired records.
- Team level membership is derived from members.sponsor_code matching the sponsor's referral_code.
