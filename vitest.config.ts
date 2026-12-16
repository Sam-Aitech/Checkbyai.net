import { defineConfig } from "vitest/config";
import path from "path";

process.env.DATABASE_URL = process.env.DATABASE_URL || "postgres://dummy:dummy@localhost:5432/dummy";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["tests/setup.ts"],
    include: ["server/**/__tests__/**/*.test.ts", "tests/**/*.test.ts"],
    // Each file gets its own isolated module context (important for env-var tests)
    isolate: true,
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      reportsDirectory: "coverage",
      // Ratchet: set at the measured floor on main (9ea1870), rounded down. Raise only, never lower.
      thresholds: {
        statements: 45,
        branches: 41,
        functions: 47,
        lines: 45,
      },
    },
  },
  resolve: {
    alias: {
      "@shared": path.resolve(import.meta.dirname, "shared"),
    },
  },
});
