import type { Page } from "@playwright/test";

import { expect, forgive, leave, main, result, saveClip, signIn, test } from "./test";

const button = (page: Page, name: string | RegExp) => main(page).getByRole("button", { name });

/** Leaves the page and comes back to it while the server fails for what matches `broken`. */
async function comeBackTo(page: Page, broken: RegExp) {
  await leave(page);
  await page.route(broken, (route) => route.fulfill({ status: 500, body: "Internal Server Error" }));
  const failed = page.waitForResponse(broken);
  await page.goBack();
  await failed;
  await page.waitForTimeout(500);
}

/** The server is back, and so is the connection, which has the page ask again for what failed. */
async function mend(page: Page, broken: RegExp) {
  await page.unroute(broken);
  const answered = page.waitForResponse(broken);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await answered;
  await page.waitForTimeout(500);
}

test.afterEach(({ consoleErrors }) => {
  forgive(consoleErrors, /500 \(Internal|409 \(Conflict|ERR_FAILED|401 \(Unauth/);
});

test("the outcome of a session outlasts a page that cannot be loaded again", async ({ page }) => {
  await page.goto("/lessons/alphabet/learn");
  for (let i = 0; i < 5; i++) await button(page, "Skip").click();
  const outcome = page.getByText("0 of 5 signs were recognised.");
  await expect(outcome).toBeAttached();
  await comeBackTo(page, /\/api\/progress$/);
  await expect(outcome).toBeAttached();
  await expect(main(page).getByRole("region", { name: "Skipped" }).getByRole("link")).toHaveCount(5);
  await button(page, /^Go over these 5 again/).click();
  await expect(page.getByText("Sign 1 of 5")).toBeVisible();
  await page.unroute(/\/api\/progress$/);
  await page.evaluate(() => window.dispatchEvent(new Event("online"))); // which asks again for what failed
  await page.waitForTimeout(500);
  await expect(page.getByText("Sign 1 of 5")).toBeVisible();
});

test("a session begun while the page is loading again outlasts that load failing", async ({ page }) => {
  await page.goto("/lessons/alphabet/learn");
  for (let i = 0; i < 5; i++) await button(page, "Skip").click();
  await expect(button(page, /^Go over these 5 again/)).toBeVisible();
  await leave(page);
  const { promise: slow, resolve: fail } = Promise.withResolvers<void>();
  await page.route("**/api/progress", async (route) => {
    await slow;
    await route.abort();
  });
  await page.goBack();
  await button(page, /^Go over these 5 again/).click();
  await expect(page.getByText("Sign 1 of 5")).toBeVisible();
  await button(page, "Skip").click();
  fail();
  await page.waitForTimeout(500);
  await expect(page.getByText("Sign 2 of 5")).toBeVisible();
});

test("a word being typed, and one spelt, outlast leaving the page", async ({ page }) => {
  await page.goto("/lessons/alphabet/spell");
  const word = page.getByLabel("Your word or name");
  await word.fill("ab");
  await comeBackTo(page, /\/api\/lessons\/alphabet$/);
  await expect(word).toHaveValue("ab");
  await mend(page, /\/api\/lessons\/alphabet$/);
  await word.press("Enter");
  await button(page, "Record").click();
  await expect(page.getByText("Letter 2 of 2")).toBeVisible();
  await leave(page);
  await page.goBack();
  await expect(page.getByText("Letter 2 of 2")).toBeVisible();
  await button(page, "Skip").click();
  const spelt = page.getByText("1 of 2 letters were recognised.");
  await expect(spelt).toBeAttached();
  await leave(page);
  await page.goBack();
  await page.waitForTimeout(500);
  await expect(spelt).toBeAttached();
});

test("a quiz and the result of an attempt outlast a page that cannot be loaded again", async ({ page }) => {
  await page.goto("/lessons/alphabet/quiz");
  await button(page, "Start").first().click();
  await button(page, "Skip").click();
  await button(page, "Record").click();
  await expect(result(page)).toBeVisible();
  await comeBackTo(page, /\/api\/lessons\/alphabet$/);
  await expect(page.getByText("Question 2 of 5")).toBeVisible();
  await expect(result(page)).toBeVisible();
  await page.unroute(/\/api\/lessons\/alphabet$/);

  await page.goto("/lessons/alphabet/practice");
  await button(page, "Record").click();
  await expect(result(page)).toBeVisible();
  await comeBackTo(page, /\/api\/lessons\/alphabet$/);
  await expect(result(page)).toBeVisible();
  await mend(page, /\/api\/lessons\/alphabet$/);
  await expect(result(page)).toBeVisible();
});

test("older translations that were loaded are still there on coming back", async ({ page, api }) => {
  await api.reset({ translations: 270 });
  await page.goto("/translations");
  await button(page, "Load more").click();
  const rows = main(page).getByRole("listitem").filter({ has: page.getByRole("time") });
  await expect(rows).toHaveCount(250);
  const list = /\/api\/translations\?/;
  await comeBackTo(page, list);
  await expect(rows).toHaveCount(250);
  await mend(page, list);
  await expect(rows).toHaveCount(250);
  await button(page, "Load more").click();
  await expect(rows).toHaveCount(270);
  await expect(rows.last()).toContainText("Sentence 1.");
  await expect(button(page, "Load more")).toHaveCount(0);
});

test("a long list of translations is not drawn again for each change, and laid out only where it is seen", async ({ page, api }) => {
  await api.reset({ translations: 270 });
  await page.addInitScript(() => {
    // Every row writes its date when it is drawn.
    const { format } = Object.getOwnPropertyDescriptors(Intl.DateTimeFormat.prototype);
    const counted = window as unknown as { dates: number };
    counted.dates = 0;
    Object.defineProperty(Intl.DateTimeFormat.prototype, "format", {
      get() {
        counted.dates += 1;
        return format.get!.call(this);
      },
    });
  });
  const dates = () => page.evaluate(() => (window as unknown as { dates: number }).dates);
  await page.goto("/translations");
  await button(page, "Load more").click();
  const rows = main(page).locator("[data-row-id]");
  await expect(rows).toHaveCount(250);
  await expect(rows.nth(50)).toBeFocused(); // reading goes on with the first one that is new
  await expect(rows.nth(50)).toBeInViewport();
  const laidOut = () =>
    rows.evaluateAll((all) => all.filter((r) => r.firstElementChild!.checkVisibility({ contentVisibilityAuto: true })).length);
  await expect.poll(laidOut).toBeLessThan(50);

  const before = await dates();
  expect(before).toBeGreaterThanOrEqual(250);
  await rows.nth(51).getByRole("button", { name: /^Delete/ }).click();
  await rows.nth(51).getByRole("button", { name: /^Yes, delete/ }).click();
  await expect(rows).toHaveCount(249);
  expect(await dates() - before).toBeLessThan(20);
});

test("clips that were opened are still there on coming back", async ({ page, api }) => {
  await api.reset({ clips: { A: 45, B: 1 } });
  await page.goto("/record/clips");
  await button(page, "Show clips of A").click();
  const rows = main(page).locator("[data-clip-id]");
  await button(page, "Load more").click();
  await expect(rows).toHaveCount(40);
  const lists = /\/api\/clips(\?|\/counts)/;
  await comeBackTo(page, lists);
  await expect(rows).toHaveCount(40);
  await mend(page, lists);
  await expect(rows).toHaveCount(40);
});

test("what is somebody else's does not stay when their page cannot be loaded for whoever has signed in since", async ({ page, api }) => {
  await api.reset({ translations: 3 });
  await saveClip(page, "A");
  for (const [path, list, theirs] of [
    ["/translations", /\/api\/translations\?/, "Sentence 1."],
    ["/record/clips", /\/api\/clips\/counts/, "1 clip"],
  ] as const) {
    for (const now of ["somebody else", "nobody"]) {
      await signIn(page, "developer");
      await page.goto(path);
      await expect(main(page)).toContainText(theirs);
      await leave(page);
      if (now === "nobody") await page.context().clearCookies();
      else await signIn(page, "somebody else");
      await page.route(list, (route) => route.fulfill({ status: 500, body: "Internal Server Error" }));
      await page.goBack();
      await expect(main(page)).toContainText(now === "nobody" ? "Sign in with Google" : "has a problem right now");
      await expect(main(page)).not.toContainText(theirs);
      await page.unroute(list);
    }
  }
});
