
const app = require("./app");
const { enqueueReminders, processNotificationQueue } = require("./services/telegram/notificationService");
const { isLocalMode, cleanupExpiredLocalMedia } = require("./services/supportStorage");

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(
    `PEERORBIT backend running on port ${PORT}`
  );
  // Active 60-second Telegram worker loop for standalone/persistent Node hosts
  if (String(process.env.TELEGRAM_BOT_TOKEN || "").trim()) {
    const tick = async () => {
      try {
        await enqueueReminders();
        await processNotificationQueue({ limit: 500, concurrency: 20 });
      } catch (err) {
        console.error("[TELEGRAM WORKER] Deferred:", err?.message || err);
      }
    };
    setInterval(tick, 60_000).unref();
  }
  // Periodic 7-day support media cleanup on primary cluster worker only
  if (isLocalMode() && (!process.env.NODE_APP_INSTANCE || process.env.NODE_APP_INSTANCE === "0")) {
    const runCleanup = async () => {
      try {
        const res = await cleanupExpiredLocalMedia({ maxAgeDays: 7, maxTempAgeHours: 2 });
        if (res.deletedFiles || res.deletedTemp) {
          console.log("[SUPPORT CLEANUP]", res);
        }
      } catch (err) {
        console.error("[SUPPORT CLEANUP] Deferred:", err?.message || err);
      }
    };
    setInterval(runCleanup, 6 * 60 * 60 * 1000).unref();
  }
});
