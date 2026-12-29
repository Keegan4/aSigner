import { expect, record, result, test } from "./test";

test("letter and number keys can be turned off, and stay off", async ({ page, api }) => {
  await api.reset({ due: ["A", "B"] });
  await page.goto("/review");
  const hints = page.getByRole("main").locator("kbd");
  const start = record(page);
  await expect(start).toBeEnabled();
  await expect(hints).toHaveText(["Space", "R", "N"]);
  await page.keyboard.press("n");
  await expect(page.getByText("Sign 2 of 2")).toBeVisible();

  await page.getByRole("link", { name: "Shortcut settings" }).click();
  const setting = page.getByRole("switch", { name: /^Single-key shortcuts/ });
  await expect(setting).toBeInViewport();
  await expect(setting).toBeFocused();
  await page.keyboard.press("Space");
  await expect(setting).not.toBeChecked();
  await expect(hints).toHaveText(["Space"]);

  await page.reload();
  await expect(start).toBeEnabled();
  await expect(setting).not.toBeChecked();
  await expect(hints).toHaveText(["Space"]);
  await page.keyboard.press("n");
  await page.keyboard.press("r");
  await expect(page.getByText("Sign 1 of 2")).toBeVisible();
  await expect(start).toBeEnabled(); // no countdown began
  await page.keyboard.press("Space");
  await expect(page.getByText(/Get the sign ready/)).toBeVisible();

  await page.goto("/lessons/alphabet/practice");
  await page.getByText("Single-key shortcuts").click();
  await expect(hints.filter({ hasText: "R" })).toBeVisible();
});

test("a key named on a button stays inside its frame in large text", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lessons/alphabet/practice");
  await expect(result(page)).toHaveCount(0);
  await record(page).click();
  await expect(result(page)).toBeVisible();
  await page.addStyleTag({ content: "html { font-size: 32px }" });
  const key = record(page).locator("kbd");
  await expect(key).toBeVisible();
  expect(await key.evaluate((k) => k.scrollWidth - k.clientWidth)).toBeLessThanOrEqual(0);
  // Nor does it push the words out of the button on the smallest phone, with letters a little wider.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addStyleTag({ content: "* { letter-spacing: 0.03em }" });
  expect(await record(page).evaluate((b) => b.scrollWidth - b.clientWidth)).toBeLessThanOrEqual(0);
});
