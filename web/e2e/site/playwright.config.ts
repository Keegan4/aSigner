import { defineConfig, devices } from "@playwright/test";

// A browser on a site that is running already (deploy/site), and not a build made for tests:
// SITE=https://asigner.internal SITE_COOKIE=... npx playwright test -c e2e/site
export default defineConfig({
  testDir: ".",
  testMatch: "site.ts",
  outputDir: "../../test-results",
  timeout: 120_000,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.SITE,
    permissions: ["camera"],
    launchOptions: {
      args: [
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
        // The hand tracker needs WebGL, and there is no graphics card in CI.
        "--enable-unsafe-swiftshader",
        // Caddy signs the certificate itself where there is no domain. Sockets do not go by ignoreHTTPSErrors.
        "--ignore-certificate-errors",
      ],
    },
  },
});
