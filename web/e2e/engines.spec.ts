import type { Page } from "@playwright/test";

import { expect, result, test } from "./test";

// What other browsers do, made up in Chromium. HANDOFF.md says what was run in the browsers themselves.

/** Playwright turns Chromium's own back/forward cache off, so the page is only told that it comes out of one. */
const broughtBack = (page: Page) =>
  page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

const record = (page: Page) => page.getByRole("button", { name: /^(Record|Try again)/ });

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
