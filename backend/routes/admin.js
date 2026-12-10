const express = require("express");
const { readStore, writeStore } = require("../store");

const router = express.Router();

// Development simulator only. Replace with real admin authentication and role checks before launch.
router.post("/login", (req, res) => {
  if (process.env.APP_MODE !== "development") return res.status(403).json({ success: false, message: "Simulator admin is disabled." });
  const { email, password } = req.body || {};
  if (email !== "admin@peergold.test" || password !== "admin123") {
    return res.status(401).json({ success: false, message: "Use the demo admin credentials shown on this page." });
  }
  res.json({ success: true, admin: { name: "PEERGOLD Admin", email } });
});

router.get("/overview", (_req, res) => {
  const db = readStore();
  res.json({
    success: true,
    stats: {
      totalMembers: db.users.length,
      activeMembers: db.users.filter((u) => u.status === "active").length,
      blockedMembers: db.users.filter((u) => u.status === "blocked").length,
      totalPins: db.pinPurchases.reduce((sum, item) => sum + Number(item.quantity || 0), 0),
      pendingPH: db.phRequests.filter((p) => p.status === "Pending Approval").length,
      pendingWithdrawals: db.transactions.filter((t) => t.type === "withdrawal" && t.status === "Pending").length
    },
    recentMembers: db.users.slice(0, 5)
  });
});

router.get("/members", (_req, res) => {
  const db = readStore();
  res.json({ success: true, members: db.users });
});

router.patch("/members/:id/status", (req, res) => {
  const db = readStore();
  const user = db.users.find((u) => u.id === req.params.id);
  if (!user) return res.status(404).json({ success: false, message: "Member not found." });
  const nextStatus = req.body.status;
  if (!["active", "blocked"].includes(nextStatus)) return res.status(400).json({ success: false, message: "Invalid member status." });
  user.status = nextStatus;
  user.updatedAt = new Date().toISOString();
  writeStore(db);
  res.json({ success: true, member: user });
});

router.get("/ph-requests", (_req, res) => {
  const db = readStore();
  res.json({ success: true, requests: db.phRequests });
});

module.exports = router;
