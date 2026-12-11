import { defineConfig } from "vitest/config";
import { MINUTE_MS } from "@empire-cleaning/models";
import { sandboxEnv } from "./tests/contract/sandbox-env.ts";

// The Payment Gateway contract on Stripe itself (tests/contract/
// stripe.sandbox.test.ts), in a sandbox's environment (sandbox-env.ts)
export default defineConfig({
  test: {
    silent: "passed-only",
    name: "stripe-sandbox",
    environment: "node",
    include: ["tests/contract/*.sandbox.test.ts"],
    env: sandboxEnv(),
    // each test waits on Stripe, some on its webhooks for up to five
    // minutes (the failing refund's case longer, its timeout beside it);
    // one at a time, as its test-mode rate limits are strict
    testTimeout: 6 * MINUTE_MS,
    fileParallelism: false,
  },
});
