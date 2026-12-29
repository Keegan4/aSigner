import type { Page } from "@playwright/test";

import { expect, signIn, test } from "./test";

// What Safari does, made up in Chromium: it keeps a page with a camera in its back/forward cache.

/** Playwright turns Chromium's own back/forward cache off, so the page is only told that it comes out of one. */
const broughtBack = (page: Page) =>
  page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

test("the camera starts again on a page out of the back/forward cache", async ({ page }) => {
  await page.goto("/lessons/alphabet/practice");
  const camera = page.getByTestId("fake-camera");
  await camera.evaluate((el) => el.setAttribute("data-ended", ""));
  await broughtBack(page);
  await expect(page.locator("[data-ended]")).toHaveCount(0);
  await expect(camera).toBeVisible();
});

test("a camera that a phone ended while it was locked starts again", async ({ page }) => {
  await page.goto("/record");
  const target = page.getByRole("region", { name: "Sign to record" });
  const record = page.getByRole("button", { name: "Record", exact: true });
  await record.click();
  await expect(target).toContainText("1 of 25");
  await page.getByTestId("fake-camera").evaluate((el) => el.setAttribute("data-ended", ""));
  await page.evaluate(() => {
    window.e2eEnded = true;
    document.dispatchEvent(new Event("visibilitychange")); // in front again
  });
  await expect(page.locator("[data-ended]")).toHaveCount(0);
  await record.click();
  await expect(target).toContainText("2 of 25");
});

test("a page out of the back/forward cache is loaded again when somebody else is signed in", async ({ page }) => {
  await page.goto("/translations");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" }).first()).toBeAttached();
  await page.evaluate(() => Object.assign(window, { kept: true }));
  const kept = () => page.evaluate(() => "kept" in window).catch(() => true);

  await Promise.all([page.waitForResponse("**/api/me"), broughtBack(page)]);
  await page.waitForTimeout(300);
  expect(await kept()).toBe(true); // still the same person

  await signIn(page, "somebody else");
  await broughtBack(page);
  await expect.poll(kept).toBe(false);
});

test("a page out of the back/forward cache does not show what is somebody's who has signed out", async ({
  page,
  consoleErrors,
}) => {
  await page.goto("/translations");
  await expect(page.getByRole("button", { name: "Sign out" }).first()).toBeAttached();
  await page.request.post("/api/auth/logout");
  await broughtBack(page);
  await expect(page.getByRole("main")).toContainText("Sign in with Google");
  expect(consoleErrors.filter((e) => !e.includes("401 (Unauthorized)"))).toEqual([]);
  consoleErrors.length = 0;
});
