import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import WalletProviders from "./lib/WalletProviders.jsx";
import "./styles.css";
import "./theme-overrides.css";
createRoot(document.getElementById("root")).render(
  <React.StrictMode><WalletProviders><App /></WalletProviders></React.StrictMode>
);