
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");

const authRoutes = require("./routes/auth");
const adminRoutes = require("./routes/admin");
const { readStore } = require("./store");

const app = express();

app.use(helmet());

app.use(cors({
  origin: true,
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "x-simulated-user-id"]
}));

app.use(express.json({ limit: "1mb" }));

// Main backend status
app.get("/", (_req, res) => {
  res.json({
    success: true,
    message: "PEERGOLD backend is running."
  });
});

// Health check
app.get("/api/health", (_req, res) => {
  res.json({
    success: true,
    status: "Healthy",
    mode: process.env.APP_MODE || "development"
  });
});

// Authentication routes
app.use("/api/auth", authRoutes);

// Admin routes
app.use("/api/admin", adminRoutes);

// Member profile
app.get("/api/member/me", (req, res) => {
  const id = req.header("x-simulated-user-id");

  const user = readStore().users.find(
    (item) => item.id === id
  );

  if (!user) {
    return res.status(404).json({
      success: false,
      message: "Simulated member not found."
    });
  }

  res.json({
    success: true,
    user
  });
});

// Error handler
app.use((err, _req, res, _next) => {
  console.error("PEERGOLD API Error:", err);

  res.status(500).json({
    success: false,
    message: "Internal server error."
  });
});

module.exports = app;
