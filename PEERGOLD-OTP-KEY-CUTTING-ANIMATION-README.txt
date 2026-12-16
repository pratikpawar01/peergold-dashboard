PEERGOLD OTP KEY-CUTTING ANIMATION PATCH

Files to replace/add:
1. Replace: src/App.jsx
2. Add: src/auth/EmailOtpVerification.jsx
3. Add: src/auth/EmailOtpVerification.css

What changed:
- Replaces the plain six-digit OTP field with six individual animated digit inputs.
- Each digit shapes the visual key blade; paste fills the six positions.
- Adds the key-to-pin-tumbler lock verification sequence.
- Shows lock shake/error and animated verified seal after the real backend confirms success.
- Preserves the existing POST /auth/verify-registration endpoint and challengeId/code payload.
- Keeps the existing PEERGOLD dark purple and gold styling.
- Keeps the current registration countdown and Back to registration action.

Important:
- The supplied standalone HTML used DEMO_MODE=true and a hard-coded sample OTP. Those demo codes, simulated success, simulated email toast, and fake resend behavior were NOT copied into the production React app.
- The current project has no resend-registration-OTP API route, so this patch does not show a fake resend button. A real resend control can be added after a backend resend endpoint exists.
- On successful verification, the actual backend response is required before the success animation and session activation.

After replacing the files on your Windows development machine:
  npm install
  npm run build

Then test registration and a real email OTP before pushing to Vercel.
