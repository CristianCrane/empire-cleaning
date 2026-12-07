import { defineConfig } from "vitest/config";

export default defineConfig({
  // set at build (src/vite.ts)
  define: { __RELEASE__: "null" },
  test: {
    // a passing test's output stays out of the log (docs/testing.md)
    silent: "passed-only",
    name: "browser-monitoring",
    include: ["src/**/*.test.ts"],
  },
});
