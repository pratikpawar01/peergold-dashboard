const express = require("express");
const crypto = require("crypto");
const { readStore, writeStore } = require("../store");

const router = express.Router();
const cleanUser = (user) => ({
  id: user.id,
  fullName: user.fullName,
  email: user.email,
  referralCode: user.referralCode,
  sponsorCode: user.sponsorCode || "",
  status: user.status,
  role: user.role,
  createdAt: user.createdAt
});

router.post("/register", (req, res) => {
  if (process.env.APP_MODE !== "development") {
    return res.status(403).json({ success: false, message: "Simulation registration is disabled." });
  }
  const fullName = String(req.body.fullName || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const sponsorCode = String(req.body.referralCode || "").trim().toUpperCase();

  if (!fullName || !email || !password) {
    return res.status(400).json({ success: false, message: "Name, email and password are required." });
  }

  const db = readStore();
  const existing = db.users.find((u) => u.email === email);
  if (existing) return res.status(409).json({ success: false, message: "This test email is already registered. Use Sign In." });

  const sponsor = sponsorCode ? db.users.find((u) => u.referralCode === sponsorCode) : null;
  if (sponsorCode && !sponsor) return res.status(400).json({ success: false, message: "Referral code not found in simulator." });

  const user = {
    id: crypto.randomUUID(),
    fullName,
    email,
    // Deliberately no password persistence in simulator mode.
    referralCode: `PG${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
    sponsorCode: sponsor ? sponsor.referralCode : "",
    status: "active",
    role: "member",
    createdAt: new Date().toISOString()
  };
  db.users.unshift(user);
  writeStore(db);
  res.status(201).json({ success: true, message: "Simulation account created.", user: cleanUser(user) });
});

router.post("/login", (req, res) => {
  if (process.env.APP_MODE !== "development") {
    return res.status(403).json({ success: false, message: "Simulation login is disabled." });
  }
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (!email || !password) return res.status(400).json({ success: false, message: "Enter any test email and password." });

  const db = readStore();
  let user = db.users.find((u) => u.email === email);
  if (!user) {
    user = {
      id: crypto.randomUUID(),
      fullName: email.split("@")[0] || "Simulator Member",
      email,
      referralCode: `PG${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
      sponsorCode: "",
      status: "active",
      role: "member",
      createdAt: new Date().toISOString()
    };
    db.users.unshift(user);
    writeStore(db);
  }
  if (user.status !== "active") return res.status(403).json({ success: false, message: "This simulated account is blocked." });
  res.json({ success: true, message: "Simulation login successful.", user: cleanUser(user) });
});

module.exports = router;
