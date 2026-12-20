import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "localhost",
    port: 5173,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) {
            return undefined;
          }
          if (
            id.includes("/recharts/") ||
            id.includes("\\recharts\\") ||
            id.includes("/d3-") ||
            id.includes("\\d3-") ||
            id.includes("/victory-vendor/") ||
            id.includes("\\victory-vendor\\")
          ) {
            return "charts-vendor";
          }
          if (id.includes("/lucide-react/") || id.includes("\\lucide-react\\")) {
            return "icons-vendor";
          }
          if (
            id.includes("/react/") ||
            id.includes("\\react\\") ||
            id.includes("/react-dom/") ||
            id.includes("\\react-dom\\") ||
            id.includes("/react-router") ||
            id.includes("\\react-router") ||
            id.includes("/@remix-run/") ||
            id.includes("\\@remix-run\\")
          ) {
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: "./src/test/setup.ts",
    css: true,
  },
});
