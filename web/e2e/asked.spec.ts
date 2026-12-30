import { devices, type Page } from "@playwright/test";

import { alert, askForCode, expect, forgive, main, show, test } from "./test";

/** Somebody who was sent a link to /train that asks for certain signs, and who has never seen the app. */
const LINK = "/train?signs=good,No%20sign&takes=1";

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const target = (page: Page) => page.getByRole("region", { name: "Sign to record" });

const keepGoing = (page: Page) => page.getByRole("switch", { name: /^Keep going/ });

const { viewport, isMobile, hasTouch } = devices["Pixel 5"];

test.describe("a link that asks for signs", () => {
  test.use({ viewport, isMobile, hasTouch });

  test("is explained, recorded, ended, and can be taken back on another visit", async ({ page, consoleErrors }) => {
    test.setTimeout(90_000);
    await askForCode(page);
    await page.goto(LINK);
    await expect(main(page)).toContainText("You are asked for 1 take of each of 2 signs: about 1 minute. They are GOOD, No sign.");
    await expect(main(page)).toContainText("“Keep going” is switched on: the next one starts by itself");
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
    await expect(keepGoing(page)).toBeChecked();
    await button(page, "Record").tap();
    await expect(page.getByText("Rest your hands or move them, but sign nothing.")).toBeInViewport();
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

  test("goes on to the next sign by hand too, and on another visit where it was left", async ({ page }) => {
    await page.goto("/train?signs=GOOD,BAD,HELP&takes=2");
    const onCamera = page.getByText(/^\d of 2$/);
    await expect(onCamera).toHaveText("0 of 2"); // the page's own count is out of sight once one has recorded
    await keepGoing(page).press("Space");
    await button(page, "Record").tap();
    await expect(target(page)).toContainText("1 of 2 from you");
    await expect(target(page)).not.toBeInViewport();
    await expect(onCamera).toBeInViewport();
    await expect(onCamera).toHaveText("1 of 2");
    await button(page, "Record").tap();
    await expect(page.getByRole("status").filter({ hasText: "Next: BAD. Press Record." })).toBeInViewport();
    await expect(onCamera).toHaveText("0 of 2");
    await button(page, "Record").tap();
    await expect(target(page)).toContainText("1 of 2 from you");

    await page.reload(); // HELP has fewer
    await expect(target(page)).toContainText("BAD1 of 2 from you");
    await expect(keepGoing(page)).not.toBeChecked();

    // Whoever comes back to a sign that has its takes wants more of it.
    await button(page, /^GOOD/).tap();
    await button(page, "Record").tap();
    await expect(target(page)).toContainText("GOOD3 of 2 from you");
    await expect(button(page, "Record")).toBeEnabled();
    await expect(target(page)).toContainText("GOOD");
  });

  test("says at the first takes of a word that the shoulders are not seen, not after all of them", async ({ page }) => {
    await page.goto("/train?signs=GOOD&takes=2");
    await expect(button(page, "Record")).toBeEnabled();
    await page.evaluate(() => (window.e2eNoBody = true));
    await button(page, "Record").tap();
    const said = page.getByRole("status").filter({ hasText: "Not saved. Move back until your shoulders are in the picture." });
    await expect(said).toBeVisible();
    await expect(alert(page)).toContainText("Your shoulders were not seen. Move back", { timeout: 30_000 }); // after three
    await expect(target(page)).toContainText("0 of 2 from you");
    await button(page, "Keep them anyway").tap();
    await expect(target(page)).toContainText("3 of 2 from you");
  });

  test("gives whoever has pressed Record on a phone a second go at stepping back from it", async ({ page }) => {
    await page.goto("/train?signs=GOOD,BAD&takes=2");
    await expect(button(page, "Record")).toBeEnabled();
    await show(page, null);
    await button(page, "Record").tap();
    await expect(page.getByRole("status").filter({ hasText: "Not saved. Keep your hand in view." })).toBeVisible();
    await show(page, "A");
    await expect(target(page)).toContainText("1 of 2 from you"); // with nothing pressed
    await show(page, null); // gone since, so nobody is stepping back
    await expect(alert(page)).toContainText("No hand was in view, so that take was not saved.", { timeout: 6500 });
    await expect(button(page, "Record")).toBeEnabled();
  });
});

test("the keyboard keeps its place when trying again leads to the access code", async ({ page, consoleErrors }) => {
  await askForCode(page);
  await page.route("**/api/training/signs", (route) => route.fulfill({ status: 500, body: "" }), { times: 1 });
  await page.goto(LINK);
  await button(page, "Try again").press("Enter");
  await expect(page.getByLabel("Access code")).toBeVisible();
  await expect(main(page)).toBeFocused();
  forgive(consoleErrors, /403 \(Forbidden\)|500 \(Internal Server Error\)/);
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
