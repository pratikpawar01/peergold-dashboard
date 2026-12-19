# PEERGOLD My Team cleanup patch

Based on `auth-ui-project(20261219-052320).zip`.

## Files to replace
- `src/dashboard/Dashboard.jsx`
- `src/dashboard/Dashboard.css`
- `src/dashboard/Dashboard.mobile.css`

Copy these three files into the same paths in the project, replacing the existing files.

## Changes
1. Rename every level-row action from `View Report` to `VIEW`.
2. Remove Export CSV and All/Active/Inactive filter buttons from the Member Report popup. Keep member search, member table, and pagination.
3. Remove the explanatory sentence under the Team Chart heading.
4. Remove the custom dark-gold range slider. Keep horizontal table scrolling and expose a slim native scrollbar beneath the chart, with a muted purple thumb/track rather than the bright yellow range slider.
5. Move Working Income Withdrawal History out of the Team Chart section into its own separate major section immediately below the chart.
6. Make the My Team content wrapper a layout-only container and render the overview, metrics, working-income, income-distribution, chart, and withdrawal-history panels as separate sibling sections rather than nesting one major section inside another.

## API / backend / database
- UI and frontend interaction only.
- No API endpoint required or added.
- No backend files changed.
- No database changes.
- `api/index.js` and `vercel.json` unchanged.
- No financial or eligibility logic changed.

## Test status
- Confirmed the requested labels, popup controls, chart helper text, and custom range-slider markup are absent from the updated JSX.
- Confirmed the native horizontal overflow scrollbar is enabled in CSS.
- `npm run build` was attempted but could not run because Vite is not installed in the extracted archive (`vite: not found`).
- Live Vercel/browser testing was not performed.
