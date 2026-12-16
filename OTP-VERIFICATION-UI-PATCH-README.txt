PEERGOLD OTP VERIFICATION UI PATCH

Files to replace:
- src/App.jsx
- src/theme-overrides.css

What changed:
- Replaced the single OTP field with six segmented digit inputs.
- Added auto-advance, backspace navigation, arrow-key navigation, and six-digit paste support.
- Added a purple/gold animated key-and-lock illustration.
- Added an unlock/check animation after the backend confirms the OTP.
- Preserved the existing /auth/verify-registration API request and session creation flow.
- Preserved the existing 10-minute expiry display and expired-code handling.
- Added a Change email / Back to registration control.
- Added responsive sizing and reduced-motion support.

Important:
- The current backend does not expose a resend-registration-OTP endpoint, so this patch does not add a fake Resend button or pretend to resend a code. A real resend feature requires a backend endpoint and rate limiting.
- The production Vite build could not be completed in this patch environment because the uploaded node_modules is missing the platform-specific @rollup/rollup-linux-x64-gnu optional dependency. JSX parsing passed. Run npm install (or npm ci) and npm run build on your development machine after replacing the files.
