import type { Page } from "@playwright/test";

import { comeBack, expect, forgive, realPractice, test } from "./test";

// Somebody who knows the app and comes back to it.

const record = (page: Page) => page.getByRole("button", { name: /^(Record|Try again)/ });
const main = (page: Page) => page.getByRole("main").filter({ visible: true });

test("an app left open says what has fallen due since", async ({ page, api, consoleErrors }) => {
  for (const [path, before, after] of [
    ["/", "Continue Fingerspelling A-Z", "2 signs due for review"],
    ["/progress", "Nothing is due now.", "2 signs are due."],
    ["/review", "Nothing is due for review.", "Sign 1 of 2"],
  ]) {
    await api.reset({ tried: ["A", "B"] });
    await page.goto(path);
    await expect(main(page)).toContainText(before);
    await expect(main(page)).toContainText(path === "/" ? "2 of 26 practised" : before);
    await expect(main(page)).not.toContainText(after);
    await api.reset({ due: ["A", "B"] }); // three days later
    await comeBack(page);
    await expect(main(page)).toContainText(after);
  }

  // A phone may be shown the page before it has a connection again.
  await page.goto("/progress");
  await expect(main(page)).toContainText("2 signs are due.");
  await page.route("**/api/progress**", (route) => route.abort());
  const failed = page.waitForEvent("requestfailed");
  await comeBack(page);
  await failed;
  await page.waitForTimeout(500);
  await expect(main(page)).toContainText("2 signs are due.");
  forgive(consoleErrors, /ERR_FAILED/);
});

test("when nothing is due it says when to come back", async ({ page, api }) => {
  await api.reset({ tried: ["A", "B"] });
  const when = /2 signs come back on \w+ \w+\./;
  await page.goto("/progress");
  await expect(main(page).getByText(/^Nothing is due now\./)).toContainText(when);
  await page.goto("/review");
  await expect(main(page)).toContainText(when);

  await api.reset({ due: ["A"] });
  await realPractice(page);
  await page.goto("/review");
  await record(page).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(main(page)).toContainText(/1 sign comes back on \w+ \w+\./);
});
