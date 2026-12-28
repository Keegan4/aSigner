import type { Page } from "@playwright/test";

import { expect, realPractice, test } from "./test";

// Somebody who knows the app and comes back to it.

const record = (page: Page) => page.getByRole("button", { name: /^(Record|Try again)/ });
const main = (page: Page) => page.getByRole("main").filter({ visible: true });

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
