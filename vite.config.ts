import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tsconfigPaths()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  // dev only (`server` is not used by `vite build`): a phone opens the dev server through a Cloudflare quick tunnel —
  // see docs/ai-context/phone-testing.md
  server: {
    allowedHosts: [".trycloudflare.com"],
  },
});
