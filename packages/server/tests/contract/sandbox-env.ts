import { existsSync } from "node:fs";
import { testEnv } from "../setup/testEnv.ts";

// The environment for a run on a Stripe sandbox (the contract,
// vitest.sandbox.config.ts; the recordings, record-stripe.ts): no database
// and no fakes, only Stripe's keys, from .env by hand or the environment in
// CI. The webhook secret only signs the events a run fetches, so any will
// do.
export const sandboxEnv = () => {
  if (existsSync(".env")) process.loadEnvFile(".env");
  return {
    ...testEnv,
    DB_URL: "postgres://unused@localhost/unused",
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY ?? "",
    STRIPE_PUBLISHABLE_KEY:
      process.env.STRIPE_PUBLISHABLE_KEY || "pk_test_unused",
    STRIPE_WEBHOOK_SECRET:
      process.env.STRIPE_WEBHOOK_SECRET || "whsec_contract_tests",
  };
};
