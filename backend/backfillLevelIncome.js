// One-time credit for paid PHs that were missed while Level Income was off.
// Preview:  node backfillLevelIncome.js
// Save:     node backfillLevelIncome.js --apply
require("dotenv").config({ path: require("path").join(__dirname, ".env") });
const { pool } = require("./db");
const { recordCompletedPhIncome } = require("./services/commissionEngine");

(async () => {
  const apply = process.argv.includes("--apply");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const paid = await client.query(
      `SELECT id,member_id,member_name,amount,payment_sent_at::text AS paid_at
       FROM ph_requests WHERE payment_sent_at IS NOT NULL
       ORDER BY payment_sent_at,id`
    );
    let rows = 0, total = 0;
    for (const ph of paid.rows) {
      const { posted } = await recordCompletedPhIncome(client, {
        phId: ph.id, memberId: ph.member_id, phAmount: ph.amount,
        memberName: ph.member_name || "", asOf: ph.paid_at
      });
      for (const row of posted) {
        rows += 1; total += Number(row.amount);
        console.log(`PH ${ph.id} -> member ${row.member_id}: ${Number(row.amount)} USDT`);
      }
    }
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    console.log(`${apply ? "SAVED" : "PREVIEW ONLY"}: ${rows} entries, ${total.toFixed(2)} USDT from ${paid.rowCount} paid PHs.`);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Backfill failed, nothing saved:", error.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
})();
