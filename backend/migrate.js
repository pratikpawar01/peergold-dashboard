require("dotenv").config({
  path: require("path").join(__dirname, ".env"),
  override: process.env.NODE_ENV !== "production"
});

const { migrateSchema, pool } = require("./db");
const fs = require("fs");
const path = require("path");

(async () => {
  try {
    await migrateSchema();
    const telegramSql = fs.readFileSync(path.join(__dirname, "sql", "telegram-schema.sql"), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(telegramSql);
      await client.query("COMMIT");
      console.log("[DB MIGRATION] Telegram notification schema completed successfully.");
    } catch (migrationError) {
      try { await client.query("ROLLBACK"); } catch (_) {}
      throw migrationError;
    } finally {
      client.release();
    }
    process.exitCode = 0;
  } catch (error) {
    console.error("[DB MIGRATION] Failed:", {
      message: error.message,
      code: error.code,
      detail: error.detail,
      constraint: error.constraint
    });
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
