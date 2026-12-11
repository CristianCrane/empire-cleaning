import { sandboxEnv } from "./sandbox-env.ts";

// The recorder's first import, so the app's environment is set before
// anything loads src/env.ts. Its logs stay on: a key that's missing is told
// there, before the run exits.
Object.assign(process.env, sandboxEnv(), { LOG_LEVEL: "info" });
