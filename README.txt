PEERGOLD SHORT PUBLIC ID PATCH

Formats implemented for newly generated records:
- Member public User ID: PCH- + 6 digits (user_code; internal member UUID is unchanged)
- PH request ID: PH- + 3 random uppercase letters + 3 digits
- GH request ID: GH- + 3 random uppercase letters + 3 digits
- PIN purchase / generated PIN code: PIN- + 6 digits + 2 uppercase letters
- Transaction ID generator: TX- + 6 digits (available in backend/idGenerator.js; this project currently has no transaction-creation route to wire it into)

Important:
- Existing UUIDs/long IDs are intentionally preserved. This patch changes IDs generated after deployment; it does not rewrite historical primary keys or foreign-key relationships.
- Member UUIDs remain internal for authentication and database relations. The short PCH code is the public User ID.
- Referral codes remain unchanged so existing referral links and sponsor lookups continue to work.
- Random public IDs are protected by existing unique database constraints. In the extremely unlikely event of a collision, the database rejects that insert rather than creating a duplicate.

Apply by extracting this ZIP into the repository root and preserving the folder structure. Merge/overwrite the listed files only.
