import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";

export default defineConfig({
  plugins: [
    tailwindcss(),
    react(),
    runtimeErrorOverlay(),
    ...(process.env.NODE_ENV !== "production" &&
    process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  root: path.resolve(import.meta.dirname, "client"),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
    target: "esnext",
    chunkSizeWarningLimit: 800,
    rolldownOptions: {
      output: {
        // Rolldown has no object-form manualChunks; these groups reproduce the same buckets.
        codeSplitting: {
          groups: [
            { name: "three", test: /node_modules\/(three|@react-three)\//, priority: 50 },
            { name: "motion", test: /node_modules\/(framer-motion|motion-dom|motion-utils|@react-spring)\//, priority: 40 },
            { name: "query", test: /node_modules\/@tanstack\/(react-query|query-core|react-virtual|virtual-core)\//, priority: 30 },
            { name: "charts", test: /node_modules\/(recharts|embla-carousel-react|embla-carousel)\//, priority: 20 },
            {
              name: "radix",
              test: /node_modules\/@radix-ui\/react-(dialog|dropdown-menu|tabs|toast|select)\//,
              priority: 10,
            },
            { name: "vendor", test: /node_modules\/(react|react-dom|scheduler|wouter)\//, priority: 5 },
          ],
        },
      },
    },
  },
  optimizeDeps: {
    rolldownOptions: {
      transform: { target: "esnext" },
    },
  },
  server: {
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
  },
});
