import type { Page } from "@playwright/test";

import { expect, record, test } from "./test";

const starts = (page: Page) => page.evaluate(() => window.e2eStarts);
/** Something else takes the camera that is running. */
const take = (page: Page, trouble?: string) =>
  page.evaluate((trouble) => {
    window.e2eTrouble = trouble;
    window.e2eEnded = true;
  }, trouble);

test("a camera that stops giving pictures while the page is in front is started again", async ({ page }) => {
  await page.goto("/record");
  await expect(record(page)).toBeEnabled();
  await take(page); // as after a laptop's lid was closed: no event, and the last picture stays
  await expect.poll(() => starts(page), { timeout: 8000 }).toBe(2);
  await record(page).click();
  await expect(page.getByRole("region", { name: "Sign to record" })).toContainText("1 of 25");
});
