import { defineConfig, devices } from "@playwright/test";

import { API_PORT, FIRST_API_PORT, WEB, webUrl, WORKERS } from "./e2e/ports";

// Browser tests: the real server on SQLite (e2e/server.py) and a build with a
// made-up camera and, unless a test asks for the real thing, made-up practice results. Run them with `npm run e2e`.
export default defineConfig({
  testDir: "e2e",
  // Most of a test is waiting, for countdowns above all, so there can be more of them than cores.
  workers: WORKERS,
  fullyParallel: true,
  retries: 0, // a test that only passes sometimes is a bug
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: WEB,
    actionTimeout: 15_000,
    // Without a picture of each moment, which took a twentieth of the time: the page itself is in the trace.
    trace: { mode: "retain-on-failure", screenshots: false },
    // The address for sockets is fixed when the app is built, so each worker's browser is sent on to its own server.
    launchOptions: { args: [`--host-resolver-rules=MAP localhost:${FIRST_API_PORT} localhost:${API_PORT}`] },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Started one after another, so the build is there for the rest.
  // Next hangs up on an idle connection after 5 s, and `page.request` sent on one at that very moment fails, where a
  // browser would ask again. 60 s is as long as a test may take.
  webServer: Array.from({ length: WORKERS }, (_, worker) => ({
    command: `${worker === 0 ? "npm run build && " : ""}npm start -- -p ${new URL(webUrl(worker)).port} --keepAliveTimeout 60000`,
    url: webUrl(worker),
    timeout: 180_000,
    env: {
      E2E: "1",
      NEXT_PUBLIC_WS_URL: `ws://localhost:${FIRST_API_PORT}`,
      API_URL: `http://localhost:${FIRST_API_PORT + worker}`, // for the lessons in the HTML
    },
  })),
});
