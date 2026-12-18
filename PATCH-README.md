# PEERGOLD Navigation & Scroll Patch

Baseline: `auth-ui-project(20261218-192426).zip`

## Files to replace

- `src/dashboard/Dashboard.jsx`
- `src/admin/AdminPanel.jsx`

## Fixes

1. Member dashboard remembers the last selected main tab for the current member in `sessionStorage` and restores it after a page refresh.
2. Admin panel remembers the last selected workspace for the current admin and restores it after refresh.
3. Admin restoration validates the saved workspace against the administrator's current role/department permissions. If access is no longer available, it selects the first permitted workspace.
4. Switching member or admin workspaces resets the document and workspace scroll offsets to the top, rather than inheriting the previous section's scroll position.
5. Browser automatic scroll restoration is disabled inside these authenticated workspaces so refresh does not restore a stale scroll offset.
6. Admin logout clears the saved admin workspace selection.

## Apply

Extract this patch into the project root and overwrite the two files at the paths above. No backend, database, environment, API entrypoint, or Vercel configuration changes are included.

## Validation

- Both modified JSX files passed TypeScript JSX syntax parsing.
- A full frontend production build and browser/device testing were not run because this ZIP does not include a root `package.json` or frontend build configuration/dependencies.
- Please test member tab refresh, admin workspace refresh (including a department admin), and switching tabs after scrolling down on desktop and mobile.
