import { defineConfig } from "@playwright/test";

import base from "../../playwright.config";
import { ENGINES } from "./driver";

// A short tour in Firefox and WebKitGTK, by hand and not in CI: `npx playwright test -c e2e/engines`.
// HANDOFF.md says what it needs. The build and the servers are those of the other browser tests.
export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: "tour.ts",
  outputDir: "../../test-results",
  use: { trace: "off" }, // Playwright sees nothing of these browsers
  workers: 1, // all tests share one server
  reporter: "./reporter.ts",
  projects: Object.keys(ENGINES).map((name) => ({ name })),
  webServer: (base.webServer as object[]).slice(0, 1) as typeof base.webServer,
});
