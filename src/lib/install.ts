import { useSyncExternalStore } from "react";

/** Android and desktop browsers hand us the install prompt to show later; iOS
 *  only allows adding from the Share menu, so there we can just explain it. */
interface InstallPrompt extends Event {
  prompt: () => Promise<unknown>;
}
let saved: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  saved = e as InstallPrompt;
  changed();
});
window.addEventListener("appinstalled", () => {
  saved = null;
  changed();
});

const installed = () =>
  matchMedia("(display-mode: standalone)").matches ||
  (navigator as { standalone?: boolean }).standalone === true;
const isIos = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export type InstallWay = "prompt" | "ios" | null;
const way = (): InstallWay => (installed() ? null : saved ? "prompt" : isIos() ? "ios" : null);

export function useInstall(): { way: InstallWay; install: () => void } {
  const current = useSyncExternalStore((f) => {
    listeners.add(f);
    return () => listeners.delete(f);
  }, way);
  return {
    way: current,
    install: () => {
      void saved?.prompt();
      saved = null; // a prompt can be shown once
      changed();
    },
  };
}
