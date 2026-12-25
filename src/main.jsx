import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./styles.css";
import "./theme-overrides.css";
import "./member-font.css";

const root = createRoot(document.getElementById("root"));
const isAdminRoute = window.location.pathname.startsWith("/admin");
if (!isAdminRoute) document.documentElement.classList.add("pg-member");

async function mountApplication() {
  if (isAdminRoute) {
    // The admin panel uses backend authentication and does not need Web3.
    // Do not import WalletProviders here: importing it initializes Reown AppKit.
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
    return;
  }

  // Load the Web3 provider only for member-facing routes.
  const { default: WalletProviders } = await import("./lib/WalletProviders.jsx");
  root.render(
    <React.StrictMode>
      <WalletProviders>
        <App />
      </WalletProviders>
    </React.StrictMode>
  );
}

mountApplication().catch((error) => {
  console.error("PEERORBIT application startup failed:", error);
  const rootElement = document.getElementById("root");
  if (rootElement) {
    rootElement.textContent = "PEERORBIT could not start. Please refresh the page.";
  }
});
