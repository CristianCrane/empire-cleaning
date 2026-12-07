import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // a passing test's output stays out of the log (docs/testing.md)
    silent: "passed-only",
    name: "models",
    environment: "node",
    include: ["src/**/*.test.ts"],
    passWithNoTests: true,
  },
});
