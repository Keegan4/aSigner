import type { Page } from "@playwright/test";

import { comeBack, expect, returnTo, test } from "./test";

/** What a phone does by itself while somebody records takes: it locks its screen and takes the camera away. */
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const target = (page: Page) => page.getByRole("region", { name: "Sign to record" });

for (const path of ["/record", "/train"])
  test(`${path}: a camera that a phone ended while it was locked starts again`, async ({ page }) => {
    await page.goto(path);
    await expect(button(page, "Record")).toBeEnabled();
    await page.evaluate(() => {
      window.e2eEnded = true;
      window.e2ePaused = true;
    });
    await comeBack(page);
    await expect(page.getByText("You can record once the camera is running.")).toBeVisible();
    await returnTo(page);
    await expect(button(page, "Record")).toBeEnabled();
    await button(page, "Record").click();
    await expect(target(page)).toContainText("1 of 25");
  });

test("the screen stays on during a run, and no longer", async ({ page }) => {
  await page.addInitScript(() => {
    const held = { count: 0 };
    Object.assign(window, { held });
    navigator.wakeLock.request = async () => {
      held.count += 1;
      return { release: async () => void (held.count -= 1) } as unknown as WakeLockSentinel;
    };
  });
  const held = () => page.evaluate(() => (window as unknown as { held: { count: number } }).held.count);
  await page.goto("/train");
  await page.getByRole("switch", { name: /^Keep going/ }).press("Space");
  expect(await held()).toBe(0);
  await button(page, "Record").click();
  await expect.poll(held).toBe(1);
  await page.keyboard.press("Escape");
  await expect.poll(held).toBe(0);
});
