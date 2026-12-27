import { defineConfig, devices } from "@playwright/test";

import { API, API_PORT, WEB } from "./e2e/ports";

// Browser tests: the real server on SQLite (e2e/server.py) and a build with a
// made-up camera and, unless a test asks for the real thing, made-up practice results. Run them with `npm run e2e`.
export default defineConfig({
  testDir: "e2e",
  // One server, one user, and a test that stops the server.
  workers: 1,
  fullyParallel: false,
  retries: 0, // a test that only passes sometimes is a bug
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: WEB, actionTimeout: 15_000, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run build && npm start -- -p ${new URL(WEB).port}`,
    url: WEB,
    timeout: 180_000,
    env: {
      E2E: "1",
      NEXT_PUBLIC_WS_URL: `ws://localhost:${API_PORT}`,
      API_URL: API,
    },
  },
});
