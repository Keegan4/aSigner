import type { Page } from "@playwright/test";

import { drawnOn, expect, forgive, saveClip, signIn, test } from "./test";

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
  const drawn = () => drawnOn(drawing);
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

test("clips with no hand for most of the time are marked, and can be shown alone", async ({ page, api, consoleErrors }) => {
  await api.reset({ clips: { A: 25 } }); // damaged ones, of which nothing can be said
  await page.goto("/record/clips");
  await button(page, "Show clips of A").click();
  await expect(clips(page)).toHaveCount(20);
  const only = page.getByRole("switch", { name: /^Only those with no hand seen/ });
  await expect(only).toHaveCount(0);

  await saveClip(page, "A"); // half of it, which is not marked
  await saveClip(page, "A", 12);
  await saveClip(page, "A", 12);
  await page.reload();
  await button(page, "Show clips of A").click();
  await expect(clips(page).first()).toContainText("1.0 seconds, no hand seen for 0.6 of them");
  await expect(only).toHaveAccessibleName(/\(2\)$/);
  await only.press("Space");
  await expect(only).toBeChecked();
  await expect(clips(page)).toHaveCount(2);
  await expect(button(page, "Show more")).toHaveCount(0);
  await button(page, /^Delete clip of A/).first().click();
  await button(page, /^Yes, delete clip of A/).click();
  await expect(clips(page)).toHaveCount(1);
  await expect(button(page, /^Delete clip of A/)).toBeFocused();
  await button(page, /^Delete clip of A/).click();
  await button(page, /^Yes, delete clip of A/).click();
  await expect(only).toHaveCount(0); // and the whole list is back
  await expect(clips(page)).toHaveCount(18);
  await expect(button(page, "Delete all clips of A")).toBeFocused();
  expect(await counts(page)).toEqual({ A: 26 });

  // The list does not wait for the marks to work.
  await page.route("**/api/clips/unseen?*", (route) => route.abort());
  await page.reload();
  await button(page, "Show clips of A").click();
  await expect(clips(page)).toHaveCount(20);
  forgive(consoleErrors, /ERR_FAILED/);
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

test("clips deleted while the lists are being loaded again stay away", async ({ page, api }) => {
  await api.reset({ clips: { B: 1 } });
  for (let i = 0; i < 2; i++) await saveClip(page, "A");
  await page.goto("/record/clips");
  await button(page, "Show clips of A").click();
  await expect(clips(page)).toHaveCount(2);
  await page.getByRole("link", { name: "Progress", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Your progress" })).toBeVisible();
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  const asked: string[] = [];
  let answered = 0;
  for (const url of ["**/api/clips?*", "**/api/clips/counts"])
    await page.route(url, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch(); // from before the deletions
      asked.push(url);
      await held;
      await route.fulfill({ response });
      answered++;
    });
  await page.goBack();
  await expect.poll(() => asked.length).toBe(2);
  await button(page, /^Delete clip of A/).first().click();
  await button(page, /^Yes, delete clip of A/).click();
  await expect(clips(page)).toHaveCount(1);
  await button(page, "Delete all clips of B").click();
  await button(page, "Yes, delete all clips of B").click();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([/A.*1 clip$/]);
  arrive();
  await expect.poll(() => answered).toBeGreaterThan(1);
  await page.waitForTimeout(500);
  await expect(page.getByRole("heading", { level: 2 })).toHaveText([/A.*1 clip$/]);
  await expect(clips(page)).toHaveCount(1);
});

test("a take deleted here is not taken off the count again by going back and undoing it", async ({ page, consoleErrors }) => {
  await page.goto("/record");
  await button(page, /^Record/).click();
  await expect(page.getByText("1 of 25 for this sign")).toBeVisible();
  await page.getByRole("link", { name: "Your recorded clips" }).click();
  await button(page, /^Delete all clips of/).click();
  await button(page, /^Yes, delete all clips of/).click();
  await page.getByRole("main").getByRole("link", { name: "Record training clips" }).last().click();
  await expect(page.getByText("0 of 25 for this sign")).toBeVisible();
  await button(page, /^Delete last take/).click();
  await expect(page.getByRole("status").filter({ hasText: "Deleted the last take" })).toBeVisible();
  await expect(page.getByText("0 of 25 for this sign", { exact: true })).toBeVisible();
  forgive(consoleErrors, /404 \(Not Found\)/);
});

test("reading goes on from the first clip that was not there, also when one is deleted meanwhile", async ({ page, api }) => {
  await api.reset({ clips: { A: 45 } });
  await page.goto("/record/clips");
  await button(page, "Show clips of A").click();
  await expect(clips(page)).toHaveCount(20);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/clips?*before=*", async (route) => {
    await held;
    await route.continue();
  });
  await button(page, "Show more").click();
  const said = page.getByRole("status").filter({ hasText: "deleted" });
  const notices: (string | null)[] = [];
  for (const left of [19, 18]) {
    await button(page, /^Delete clip of A/).first().click();
    await button(page, /^Yes, delete clip of A/).click();
    await expect(clips(page)).toHaveCount(left);
    notices.push(await said.textContent());
  }
  answer();
  await expect(clips(page)).toHaveCount(38);
  await expect(clips(page).nth(18)).toBeFocused();
  expect(notices[1]).not.toBe(notices[0]); // the same words again are not read out
});

test("a failed deletion says so, and a clip that is gone already is no failure", async ({ page, api, consoleErrors }) => {
  await api.reset({ clips: { A: 2 } });
  await page.setViewportSize({ width: 390, height: 420 }); // the last clip and the top do not both fit
  await page.goto("/record/clips");
  await button(page, "Show clips of A").click();
  const ask = async () => {
    await button(page, /^Delete clip of A/).last().click();
    await button(page, /^Yes, delete clip of A/).click();
  };
  await page.route("**/api/clips/A/*", (route) => route.abort(), { times: 1 });
  await ask();
  await expect(alert(page)).toContainText("That clip could not be deleted. Try again.");
  await expect(alert(page)).toBeInViewport({ ratio: 1 });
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
  forgive(consoleErrors, /ERR_FAILED|404 \(Not Found\)/);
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
  forgive(consoleErrors, /409 \(Conflict\)/);
});
