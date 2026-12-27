import type { Locator } from "@playwright/test";

import { expect, realPractice, result, show, test } from "./test";

const whole = (what: Locator) => expect(what).toBeInViewport({ ratio: 0.99 });

for (const [name, viewport] of [
  ["a phone", { width: 390, height: 664 }],
  ["a small phone", { width: 320, height: 568 }],
  ["a phone on its side", { width: 844, height: 390 }],
  ["a laptop", { width: 1280, height: 720 }],
] as const) {
  test.describe(name, () => {
    test.use({ viewport });

    test("shows the sign and the camera for an attempt, then what came of it", async ({ page }) => {
      await realPractice(page);
      await page.goto("/lessons/alphabet/learn");
      const camera = page.getByTestId("fake-camera");
      const record = page.getByRole("button", { name: "Record" });
      await show(page, "C"); // misses A and B

      for (const [sign, next] of [["A", "B"], ["B", "C"]]) {
        await expect(record).toBeEnabled();
        await page.keyboard.press("Space"); // unlike a click, this does not scroll to the button
        await whole(page.getByRole("region", { name: "Target sign" }).getByText(sign, { exact: true }));
        await whole(camera);
        await whole(record);
        await expect(result(page)).toContainText("Not recognised yet");
        await whole(result(page));
        await page.keyboard.press("n");
        await expect(page.getByRole("heading", { level: 1, name: `Learn: ${next}` })).toBeAttached();
        await whole(camera);
      }
    });
  });
}
