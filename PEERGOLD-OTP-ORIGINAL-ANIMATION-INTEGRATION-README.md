# PEERGOLD OTP original key-cutting animation integration

## Files changed
- `src/App.jsx` — passes the active registration challenge ID into the OTP screen.
- `src/auth/EmailOtpVerification.jsx` — hosts the original animation in an isolated iframe and receives the verified session from it.
- `src/auth/EmailOtpVerification.css` — responsive iframe wrapper and back-to-registration control.
- `src/auth/KeyCuttingOtp.html` — original supplied key-cutting/pin-tumbler animation source, adapted to PEERGOLD colours and the real registration verification endpoint.

## Production behaviour
- Uses `POST {API}/auth/verify-registration` with `{ challengeId, code }`.
- Does not accept a demo OTP or simulate successful verification.
- The original key cutting, sparks, six-pin scanning, cutaway lock, sound effects, error flow, unlock, shatter and verified seal remain in the supplied animation source.
- The preview/demo controls are hidden and demo mode is disabled.
- Email editing and resend controls are hidden because the current backend routes in this project do not provide change-registration-email or resend-registration-OTP endpoints. No fake resend action is exposed.
- After a real successful API response, the animation completes and sends the returned `{ token, user }` session to the React app, which uses the existing session-saving flow.

## Apply
Replace the four source files at the same paths. Then run `npm install` if needed, `npm run build`, and test with a real registration email/OTP.
