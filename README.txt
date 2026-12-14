PEERGOLD — GH Receiver Payment Details UI Fix

Files to replace from the project root:
1) src/dashboard/Dashboard.jsx
2) src/dashboard/Dashboard.css
3) backend/routes/member.js

What changes:
- Member PH activity now receives the matched GH link and receiver details.
- For every active match, the PH card shows GH username, GH user ID, GH wallet address, matched USDT quantity, and a Send button.
- Wallet address has a Copy action.
- Send opens a confirmation/details modal showing the exact matched amount and GH destination.
- The existing practice-mode safeguards remain: this UI does not send an on-chain transaction and does not mark PH as paid.
- If a PH request is approved but not yet matched, the UI shows a waiting-for-GH-match message.

Install by extracting this ZIP into the project root and allowing these three files to be replaced.
Restart the backend and refresh the frontend on localhost:5176.

Validation performed:
- backend/routes/member.js passed `node --check`.
- src/dashboard/Dashboard.jsx passed Babel JSX parsing.
- No live database or real wallet transfer was tested.
