
const app = require("./app");
const { enqueueReminders, processNotificationQueue } = require("./services/telegram/notificationService");

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(
    `PEERORBIT simulator backend running on port ${PORT}`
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
});
