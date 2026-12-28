import type { Page } from "@playwright/test";

import { expect, test } from "./test";

const field = (page: Page) => page.getByLabel("Find a sign");
const found = (page: Page) => page.getByRole("list", { name: "Signs found" }).getByRole("listitem");
const said = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });

test("a sign is found by its name, whichever lesson it is in, and leads to its practice", async ({ page, api }) => {
  await api.reset({ due: ["WATER"], tried: ["WHAT"] });
  let asked = 0;
  page.on("request", (r) => void (/\/api\/(signs|lessons\/)/.test(r.url()) && asked++));
  await page.goto("/");
  await expect(page.getByRole("link", { name: "1 sign due for review" })).toBeVisible();
  expect(asked).toBe(0);

  await field(page).pressSequentially("wat");
  await expect(said(page, "1 sign matches “wat”.")).toBeVisible();
  await expect(found(page)).toHaveText([/^WATER.*Basic words.*Due for review.*Not scored yet$/]);
  await expect(found(page).getByRole("img", { name: "Mastery 1 of 5" })).toBeVisible();
  await field(page).fill("W");
  await expect(said(page, "5 signs match “W”.")).toBeVisible();
  await expect(found(page)).toContainText(["W", "WANT", "WATER", "WHAT", "WHERE"]); // the letter first
  await expect(found(page).first()).toContainText("Fingerspelling A-Z");
  await field(page).fill("zebra crossing");
  await expect(said(page, "No sign matches “zebra crossing”.")).toBeVisible();
  await expect(found(page)).toHaveCount(0);
  await field(page).fill("  ");
  await expect(page.getByText(/sign matches|signs match/)).toHaveCount(0);

  await field(page).fill("wh");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "WHERE" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Practise: WHERE" })).toBeVisible();

  // What was found is still there on coming back, and another sign of the same lesson can be gone to.
  await page.getByLabel("Sign", { exact: true }).selectOption("GOOD");
  await expect(page.getByRole("heading", { level: 1, name: "Practise: GOOD" })).toBeVisible();
  await page.goBack();
  await expect(field(page)).toHaveValue("wh");
  await page.getByRole("link", { name: "WHAT" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Practise: WHAT" })).toBeVisible();
  await page.goBack();
  await page.getByRole("link", { name: "WHERE" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Practise: WHERE" })).toBeVisible();
  await page.goBack();
  await expect(found(page)).toHaveCount(2);
  expect(asked - 3).toBeLessThanOrEqual(1); // the lesson for each visit to the practice, and the names once
});

test("signed out, signs are found as well, without any progress", async ({ page, consoleErrors }) => {
  await page.context().clearCookies();
  await page.goto("/");
  await field(page).fill("friend");
  await expect(found(page)).toHaveText([/^FRIENDBasic wordsNot scored yet$/]);
  await expect(found(page).getByRole("img")).toHaveCount(0);
  await page.getByRole("link", { name: "FRIEND" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Practise: FRIEND" })).toBeVisible();
  expect(consoleErrors.filter((e) => !e.includes("401 (Unauthorized)"))).toEqual([]);
  consoleErrors.length = 0;
});

test("names that could not be loaded are said to be missing, not that nothing matches", async ({ page, context, consoleErrors }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Basic words", exact: true })).toBeVisible();
  const alert = page.getByRole("main").getByRole("alert");
  await page.route("**/api/signs", (route) => route.fulfill({ status: 500, body: "Internal Server Error" }));
  await field(page).focus();
  await page.waitForResponse("**/api/signs");
  await expect(alert).toHaveCount(0); // nothing is looked for yet
  await field(page).fill("yes");
  await expect(alert).toContainText("The aSigner server has a problem right now.");
  await expect(page.getByText("No sign matches")).toHaveCount(0);
  await page.unroute("**/api/signs");
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(found(page)).toHaveCount(1);

  await page.reload();
  await expect(page.getByRole("link", { name: "Basic words", exact: true })).toBeVisible();
  await context.setOffline(true);
  await field(page).fill("yes");
  await expect(alert).toContainText("You are offline.");
  await context.setOffline(false);
  await expect(found(page)).toHaveCount(1);
  expect(consoleErrors.filter((e) => !/500 \(Internal|ERR_INTERNET_DISCONNECTED/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});
