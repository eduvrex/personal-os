import { defineConfig } from "@playwright/test";

import { e2eSkipReason } from "./tests/e2e/env";

/**
 * E2E smoke tests against a local dev server backed by the real Supabase
 * project (.env.local). Tests clean up any rows they create.
 *
 * Without a configured .env.local (a fresh clone, CI) the specs skip
 * themselves and no dev server is started, so `npm test` still passes.
 */
const skipReason = e2eSkipReason();
if (skipReason) console.warn(`\n[playwright] ${skipReason}\n`);

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  retries: 0,
  workers: 1, // serial — tests share one backend
  use: {
    baseURL: "http://localhost:3100",
  },
  webServer: skipReason
    ? undefined
    : {
        command: "npm run dev -- --port 3100",
        url: "http://localhost:3100/login",
        reuseExistingServer: true,
        timeout: 60_000,
      },
});
