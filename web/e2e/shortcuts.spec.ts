import { expect, test } from "./test";

test("letter and number keys can be turned off, and stay off", async ({ page, api }) => {
  await api.reset({ due: ["A", "B"] });
  await page.goto("/review");
  const hints = page.getByRole("main").locator("kbd");
  const record = page.getByRole("button", { name: "Record" });
  await expect(record).toBeEnabled();
  await expect(hints).toHaveText(["Space", "Space", "R", "N"]);
  await page.keyboard.press("n");
  await expect(page.getByText("Sign 2 of 2")).toBeVisible();

  await page.getByRole("link", { name: "Shortcut settings" }).click();
  const setting = page.getByRole("switch", { name: /^Single-key shortcuts/ });
  await expect(setting).toBeInViewport();
  await expect(setting).toBeFocused();
  await page.keyboard.press("Space");
  await expect(setting).not.toBeChecked();
  await expect(hints).toHaveText(["Space", "Space"]);

  await page.reload();
  await expect(record).toBeEnabled();
  await expect(setting).not.toBeChecked();
  await expect(hints).toHaveText(["Space", "Space"]);
  await page.keyboard.press("n");
  await page.keyboard.press("r");
  await expect(page.getByText("Sign 1 of 2")).toBeVisible();
  await expect(record).toBeEnabled(); // no countdown began
  await page.keyboard.press("Space");
  await expect(page.getByText(/Get the sign ready/)).toBeVisible();

  await page.goto("/lessons/alphabet/practice");
  await page.getByText("Single-key shortcuts").click();
  await expect(hints.filter({ hasText: "R" })).toBeVisible();
});
