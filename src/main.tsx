import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/ibm-plex-sans-thai/400.css";
import "@fontsource/ibm-plex-sans-thai/500.css";
import "@fontsource/ibm-plex-sans-thai/600.css";
import "@fontsource/ibm-plex-sans-thai/700.css";
import "./index.css";
import "./lib/install"; // listens from the start: the browser offers only once
import { loadLanguage } from "./i18n";

async function start() {
  const root = document.getElementById("root");
  if (!root) throw new Error("Root element not found");
  // The dictionary has to be in place before any app module runs. If it can't be
  // fetched, English is better than a blank page.
  await loadLanguage().catch(() => {});
  const { App } = await import("./App");
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => {});
}
