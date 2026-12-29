import { devices, type Page } from "@playwright/test";

import { askForCode, expect, forgive, main, test } from "./test";

/** Somebody who was sent a link to /train that asks for certain signs, and who has never seen the app. */
const LINK = "/train?signs=good,No%20sign&takes=1";

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const target = (page: Page) => page.getByRole("region", { name: "Sign to record" });

const { viewport, isMobile, hasTouch } = devices["Pixel 5"];

test.describe("a link that asks for signs", () => {
  test.use({ viewport, isMobile, hasTouch });

  test("is explained, recorded, ended, and can be taken back on another visit", async ({ page, consoleErrors }) => {
    test.setTimeout(90_000);
    await askForCode(page);
    await page.goto(LINK);
    await expect(main(page)).toContainText("You are asked for 1 take of each of 2 signs: about 1 minute.");
    await expect(main(page)).toContainText("Your video stays in this browser.");
    await expect(page.getByTestId("fake-camera")).toHaveCount(0); // not before they have agreed
    const code = page.getByLabel("Access code");
    await expect(code).toHaveAttribute("autocapitalize", "none");
    await code.fill("e2e");
    await button(page, "Continue").tap();

    await expect(main(page)).toBeFocused();
    await expect(main(page)).toContainText("2 to go");
    await expect(target(page)).toContainText("GOOD");
    await expect(target(page).getByRole("link", { name: /^See it in the SgSL Sign Bank/ })).toHaveAttribute("href", /Good$/);
    await expect(button(page, /^No sign/)).toBeVisible();
    await expect(button(page, /^BAD/)).toHaveCount(0);

    const ending = page.getByRole("status").filter({ hasText: "That is all. Thank you!" });
    await page.getByRole("switch", { name: /^Keep going/ }).tap();
    await button(page, "Record").tap();
    await expect(ending).toContainText("All 2 takes are saved. You can close this page.", { timeout: 30_000 });
    await expect(main(page)).toContainText("You have done them all.");

    await page.reload(); // another day
    await expect(ending).toBeVisible();
    await expect(button(page, "Delete last take")).toBeDisabled();
    await button(page, "Delete all my takes").tap();
    await expect(page.getByText("Delete all 2 for good?")).toBeVisible();
    await button(page, "Yes, delete all my takes").tap();
    await expect(page.getByRole("status").filter({ hasText: "All your takes were deleted." })).toBeVisible();
    await expect(main(page)).toBeFocused();
    await expect(main(page)).toContainText("2 to go");
    await expect(ending).toHaveCount(0);
    forgive(consoleErrors, /403 \(Forbidden\)/);
  });
});

test("a link names the signs that are not there, and shows all when none is", async ({ page }) => {
  await page.goto("/train?signs=A,HELLO");
  await expect(main(page)).toContainText("The link also asks for HELLO, which is not in the list here.");
  await expect(target(page)).toContainText("0 of 25 from you");
  await page.getByRole("link", { name: "All signs" }).click();
  await expect(button(page, "Add a sign")).toBeVisible();
  await page.goto("/train?signs=HELLO");
  await expect(main(page)).toContainText("HELLO");
  await expect(button(page, /^BAD/)).toBeVisible();
});
