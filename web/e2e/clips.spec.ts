import type { Page } from "@playwright/test";

import { expect, saveClip, signIn, test } from "./test";

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const clips = (page: Page) => page.getByRole("listitem").filter({ hasNot: page.getByRole("heading") }).filter({ has: page.getByRole("time") });
const counts = async (page: Page) => (await page.request.get("/api/clips/counts")).json();
const alert = (page: Page) => page.getByRole("main").getByRole("alert");

test("saved clips can be found after the visit, replayed and deleted one by one", async ({ page, api }) => {
  await api.reset({ clips: { B: 1, _idle: 2 } }); // empty files, as damaged ones are
  await saveClip(page, "A");
  await saveClip(page, "A");
  await page.goto("/account");
  await page.getByRole("link", { name: "Your recorded clips" }).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([/A.*2 clips/, /B.*1 clip$/, /No sign.*2 clips/]);

  await button(page, "Show clips of A").click();
  await expect(clips(page)).toHaveCount(2);
  await expect(clips(page).first()).toContainText("1.0 seconds");
  await button(page, /^Replay clip of A/).first().click();
  const drawing = page.getByRole("img", { name: /^The recorded points/ });
  await expect(page.getByText("A hand was seen in 15 of 30 frames.")).toBeVisible();
  /** How many pixels are drawn on. */
  const drawn = () =>
    drawing.evaluate((c: HTMLCanvasElement) => {
      const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
      return data.filter((v, i) => i % 4 === 3 && v > 0).length;
    });
  await expect.poll(drawn).toBeGreaterThan(0);
  await expect.poll(drawn).toBe(0); // nothing was seen in its second half
  await button(page, "Play again").click();
  await expect.poll(drawn).toBeGreaterThan(0);

  await button(page, /^Delete clip of A/).first().click();
  await expect(button(page, "Cancel")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button(page, /^Delete clip of A/).first()).toBeFocused();
  await page.keyboard.press("Enter");
  await button(page, /^Yes, delete clip of A/).click();
  await expect(clips(page)).toHaveCount(1);
  await expect(button(page, /^Delete clip of A/)).toBeFocused();
  expect(await counts(page)).toEqual({ A: 1, B: 1, _idle: 2 });
  await button(page, /^Delete clip of A/).click();
  await button(page, /^Yes, delete clip of A/).click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([/^B/, /^No sign/]);
  await expect(button(page, "Delete all clips of B")).toBeFocused();

  // A damaged one has nothing to replay, but can go.
  await button(page, "Show clips of B").click();
  await expect(clips(page)).toContainText("Damaged: length unknown");
  await expect(button(page, /^Replay/)).toHaveCount(0);
});

test("all clips of a sign are deleted at once, after asking", async ({ page, api }) => {
  await api.reset({ clips: { A: 45, B: 1 } });
  await page.goto("/record");
  await page.getByRole("link", { name: "Your recorded clips" }).click();
  await button(page, "Show clips of A").click();
  await expect(clips(page)).toHaveCount(20);
  await button(page, "Show more").click();
  await expect(clips(page)).toHaveCount(40);
  await expect(clips(page).nth(20)).toBeFocused();
  await button(page, "Show more").click();
  await expect(clips(page)).toHaveCount(45);
  await expect(button(page, "Show more")).toHaveCount(0);

  await button(page, "Delete all clips of A").click();
  await expect(page.getByText("Delete all 45 for good?")).toBeVisible();
  await expect(button(page, "Cancel")).toBeFocused();
  await button(page, "Yes, delete all clips of A").click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([/^B/]);
  expect(await counts(page)).toEqual({ B: 1 });
  await button(page, "Delete all clips of B").click();
  await button(page, "Yes, delete all clips of B").click();
  await expect(page.getByText("No clips yet.")).toBeVisible();
  await expect(page.locator("main:visible")).toBeFocused();

  await page.getByRole("main").getByRole("link", { name: "Record training clips" }).last().click();
  await expect(page.getByText("0 of 25 for this sign")).toBeVisible();
});

test("a failed deletion says so, and a clip that is gone already is no failure", async ({ page, api, consoleErrors }) => {
  await api.reset({ clips: { A: 2 } });
  await page.goto("/record/clips");
  await button(page, "Show clips of A").click();
  const ask = async () => {
    await button(page, /^Delete clip of A/).first().click();
    await button(page, /^Yes, delete clip of A/).click();
  };
  await page.route("**/api/clips/A/*", (route) => route.abort(), { times: 1 });
  await ask();
  await expect(alert(page)).toContainText("That clip could not be deleted. Try again.");
  await expect(clips(page)).toHaveCount(2);
  await page.route("**/api/clips/A/*", async (route) => {
    await route.fetch(); // it is gone, but the answer is lost
    await route.abort();
  }, { times: 1 });
  await ask();
  await expect(button(page, "Cancel")).toHaveCount(0);
  await expect(clips(page)).toHaveCount(2);
  await ask();
  await expect(clips(page)).toHaveCount(1);
  await expect(alert(page)).toHaveCount(0);
  expect(consoleErrors.filter((e) => !/ERR_FAILED|404 \(Not Found\)/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});

test("a page left open neither shows nor deletes the clips of whoever signs in since", async ({ page, consoleErrors }) => {
  await saveClip(page, "A");
  await page.goto("/record/clips");
  await expect(button(page, "Delete all clips of A")).toBeVisible();
  await signIn(page, "somebody else");
  await saveClip(page, "A");
  await button(page, "Show clips of A").click();
  await expect(alert(page)).toContainText("Somebody else has signed in");
  await expect(clips(page)).toHaveCount(0);
  await button(page, "Delete all clips of A").click();
  await button(page, "Yes, delete all clips of A").click();
  await expect(button(page, "Reload the page")).toBeVisible();
  expect(await counts(page)).toEqual({ A: 1 });
  await signIn(page, "developer");
  expect(await counts(page)).toEqual({ A: 1 });
  expect(consoleErrors.filter((e) => !/409 \(Conflict\)/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});
