# PEERGOLD Income History + Multi System ID Patch

This focused patch contains only the files changed for the requested PEERGOLD features.

## Included changes

- Member dashboard adds a History page with separate Direct Income, Level Income and Income on Income tabs.
- Member API returns typed ledger history and totals for the three commission categories.
- Admin User Income Details shows the three category totals separately; individual history has category filters and source/base/rate/generation details.
- Admin System Settings now contains configurable Direct (5% default), ten Level rates (0% defaults until configured), three Income-on-Income rates (30% / 20% / 10%), and active-direct unlock settings (1 through 10).
- Multiple System IDs can be generated in batches of 1–100. New IDs use the same `PCH-######` UID format as registered members, are stored separately from real members, and have individual wallet, active/inactive status and creation time.
- System GH allocation rotates toward the least-used active System ID wallet over the previous 30 days.
- Added an idempotent commission engine service. It creates separate ledger rows for Direct, Level and Income on Income; Income on Income is not recursively calculated on itself. Direct and Level commissions can both be posted for the same qualifying purchase.
- Added a development-only Admin test event endpoint/form to exercise the commission engine without real transfers.

## Apply

1. Make a backup of the project folder.
2. Extract this ZIP into the project root, preserving the folder structure, and overwrite the matching files.
3. Restart the backend. Its existing `ensureSchema()` migration automatically adds the new ledger event key and System UID columns and inserts the compensation defaults.
4. Restart the frontend (`npm run dev`).
5. Open Admin → System ID & Wallet to generate multiple IDs and configure each wallet.
6. Open Admin → System Settings to configure rates. Posting is disabled by default. Enable it only in the practice environment after reviewing the rates.
7. To test commissions, create a sponsor chain of test members, configure rates, enable compensation posting, and use the Development Only test event form. Supply the earning member UID, credited income, qualifying purchase amount and a unique event key. Reusing an event key is idempotent and will not duplicate credits.
8. Check member Dashboard → History and Admin → User Income Details.

## Important implementation boundary

The uploaded project currently has no production business-event handler that actually credits working income or confirms a paid qualifying purchase into the income ledger. The commission engine is provided as a transaction-safe service (`recordIncomeEvent`) and is exercised by the development-only test event endpoint. A real PH/PIN/payment or other earning workflow must call this service inside its own database transaction with the verified earned amount and stable event key before real commission posting is enabled.

The new compensation settings default to `enabled: false`; Level rates default to 0 because the user's handwritten plan did not specify Level 2–10 percentages. The Admin can configure them. The Direct rate defaults to 5%, and Income on Income defaults to 30% / 20% / 10%.

No `.env`, credentials, `node_modules`, build output, database dump or full project archive is included.
