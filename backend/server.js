require("dotenv").config();
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const authRoutes = require("./routes/auth");
const adminRoutes = require("./routes/admin");
const { readStore } = require("./store");

const app = express();
app.use(helmet());
app.use(cors({ origin: process.env.FRONTEND_ORIGIN || "http://localhost:5173" }));
app.use(express.json({ limit: "1mb" }));

app.get("/", (_req, res) => res.json({ success: true, message: "PEERGOLD simulator backend is running." }));
app.get("/api/health", (_req, res) => res.json({ success: true, status: "Healthy", mode: process.env.APP_MODE || "development" }));
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);

app.get("/api/member/me", (req, res) => {
  const id = req.header("x-simulated-user-id");
  const user = readStore().users.find((item) => item.id === id);
  if (!user) return res.status(404).json({ success: false, message: "Simulated member not found." });
  res.json({ success: true, user });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`PEERGOLD simulator backend running on port ${PORT}`));
