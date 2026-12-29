import path from "node:path";

import type { Page } from "@playwright/test";

import { expect, forgive, record, result, test } from "./test";

// What other browsers do, made up in Chromium. HANDOFF.md says what was run in the browsers themselves.

/** Playwright turns Chromium's own back/forward cache off, so the page is only told that it comes out of one. */
const broughtBack = (page: Page) =>
  page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

for (const path of ["/lessons/alphabet/practice", "/record"]) {
  test(`the camera starts again when ${path} comes out of the back/forward cache`, async ({ page }) => {
    await page.goto(path);
    await expect(record(page)).toBeEnabled();
    await page.evaluate(() => {
      window.e2eEnded = true;
      window.e2ePaused = true; // the next one takes its time
    });
    await page.waitForTimeout(100);
    await broughtBack(page);
    await expect(record(page)).toBeDisabled();
    await expect(page.getByText("You can record once the camera is running.")).toBeVisible();
    await page.evaluate(() => void (window.e2ePaused = false));
    await record(page).click();
    if (path === "/record") await expect(page.getByText("1 of 25 for this sign")).toBeVisible();
    else await expect(result(page)).toContainText("Recognised");
  });
}

test("a page out of the back/forward cache does not show what is somebody's who has signed out since", async ({
  page,
  api,
  consoleErrors,
}) => {
  await api.reset({ translations: 1 });
  await page.goto("/translations");
  const mine = page.getByText("Sentence 1.");
  await expect(mine).toBeVisible();
  await page.evaluate(() => Object.assign(window, { kept: true }));
  const kept = () => page.evaluate(() => "kept" in window);

  await Promise.all([page.waitForResponse("**/api/me"), broughtBack(page)]);
  await page.waitForTimeout(300);
  expect(await kept()).toBe(true); // still the same person

  await page.request.post("/api/auth/logout");
  await broughtBack(page);
  await expect(page.getByRole("main")).toContainText("Sign in with Google to see your translations.");
  await expect(mine).toHaveCount(0);
  expect(await kept()).toBe(false);
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("practice does not wait for which ways there are to sign in", async ({ page }) => {
  await page.route("**/api/auth/methods", () => {}); // never answered
  await page.goto("/lessons/alphabet/practice");
  await expect(record(page)).toBeEnabled({ timeout: 10_000 }); // the request itself gives up after 15 s
});

test("the camera check says what is seen on a device that tracks few frames as well", async ({ page }) => {
  await page.addInitScript(() => (window.e2eFps = 3));
  await page.goto("/check");
  const right = page.locator("dl > div").filter({ hasText: "Right hand" });
  await expect(right).toContainText(/Seen$/);
  await page.evaluate(() => void (window.e2eSign = null));
  await expect(right).toContainText("Not seen");
  await expect(page.locator("dl > div").filter({ hasText: "Tracking rate" })).toContainText("Reading a sign takes at least 5.");
});

test("the camera check does not go on seeing a hand once the camera gives no pictures", async ({ page }) => {
  await page.goto("/check");
  const right = page.locator("dl > div").filter({ hasText: "Right hand" });
  await expect(right).toContainText(/Seen$/);
  await page.evaluate(() => void (window.e2ePaused = true));
  await expect(right).toContainText("Not seen");
});

test("a video says in plain words that the browser cannot run the hand tracker", async ({ page }) => {
  await page.goto("/translate/video");
  await page.getByLabel("Video file").setInputFiles(path.join(__dirname, "clip.webm"));
  await page.evaluate(() => {
    window.e2eTrackers = Promise.reject(new Error('INTERNAL: Service "kGpuService" was not provided'));
    window.e2eTrackers.catch(() => {}); // looked at later
  });
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(page.getByText("The hand tracker could not be started.")).toBeVisible();
  await expect(page.getByText("kGpuService")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Translate", exact: true })).toBeEnabled();
});

test("a browser without WebGL is told what is missing, and not asked for its camera", async ({ page }) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => unknown;
    Object.assign(HTMLCanvasElement.prototype, {
      getContext(this: HTMLCanvasElement, ...args: unknown[]) {
        return String(args[0]).startsWith("webgl") ? null : get.apply(this, args);
      },
    });
  });
  await page.goto("/lessons/alphabet/practice");
  await expect(page.getByText("Hand tracking needs WebGL")).toBeVisible();
  await expect(page.getByTestId("fake-camera")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Record" })).toBeDisabled();
});
