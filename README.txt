PEERGOLD Home Dashboard Refresh

Replace these two files in your project:
- src/dashboard/Dashboard.jsx
- src/dashboard/Dashboard.css

Changes:
- Removes Welcome Back header on Home.
- Adds member identity panel with circular avatar, username, full name, user ID, connected wallet.
- Adds Invite Link card immediately below identity panel.
- Adds clear spacing between PH Activity and GH Activity.
- Keeps GH Activity embedded on Home and preserves existing tabs.

Identity values are read from the existing `user` object; wallet display uses the connected wallet state first, then the wallet address in the user object. No browser-only storage is used for these layout/data changes.
