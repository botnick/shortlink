import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import path from "node:path";

// Workers AI has no local simulation, so using it in dev needs `wrangler login`.
// It stays off unless asked for; the AI assistant then uses its offline fallback.
const remoteBindings = process.env.REMOTE_AI === "1";

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare({ remoteBindings })],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      "@shared": path.resolve(import.meta.dirname, "./shared"),
    },
  },
});
