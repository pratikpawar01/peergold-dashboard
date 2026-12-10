# YourBrand Authentication UI

A responsive Sign Up / Sign In frontend built with React and Vite.

## Requirements
- Node.js (you already have Node and npm installed)
- VS Code

## Run locally
1. Extract this ZIP.
2. Open the extracted `auth-ui-project` folder in VS Code.
3. Open Terminal → New Terminal.
4. Run:

```bash
npm install
npm run dev
```

5. Open the local URL printed by Vite (usually http://localhost:5173).

## Included
- Sign Up: email, password, confirm password, optional referral code, Terms & Conditions checkbox
- Sign In: email and password
- Switch between Sign Up and Sign In
- Show/hide password controls
- Basic client-side validation
- Responsive layout

## Important
This is a frontend UI prototype. It does not create real accounts or authenticate users yet. Before production, connect a secure backend or authentication provider, store passwords only as secure hashes on the server, validate referral codes server-side, and link the real Terms & Conditions page.
