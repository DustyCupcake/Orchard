import { defineConfig } from "@playwright/test";

// Run through scripts/test-browser.sh, which starts the app and its database
// and sets these. Not run by `npm test`: those files are `.test.ts`, these
// `.e2e.ts`.
export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  outputDir: "test-results",
  forbidOnly: Boolean(process.env.CI),
  // One shared database, and each test uses its own member and records.
  workers: 2,
  fullyParallel: true,
  // A test that only passes the second time is a finding, not a pass.
  retries: 0,
  timeout: 30_000,
  use: {
    baseURL: process.env.E2E_BASE_URL,
    // The Chrome that is already on a developer's machine and on GitHub's
    // runners, so nothing is downloaded.
    channel: "chrome",
    trace: "retain-on-failure",
  },
});
