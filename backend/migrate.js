require("dotenv").config({
  path: require("path").join(__dirname, ".env"),
  override: process.env.NODE_ENV !== "production"
});

const { migrateSchema, pool } = require("./db");

(async () => {
  try {
    await migrateSchema();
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
