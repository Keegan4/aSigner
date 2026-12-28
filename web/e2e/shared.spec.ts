import path from "node:path";

import type { Page } from "@playwright/test";

import { comeBack, expect, realPractice, result, saveClip, signIn, test } from "./test";

// A page is open for one person when another signs in, in another tab of the same
// browser. What the page does next must not be done as that other person.

const stored = async (page: Page) => (await page.request.get("/api/me/stored")).json();
const told = (page: Page) => page.getByRole("alert").filter({ hasText: "Somebody else has signed in" });

/** The connection drops and comes back by itself, as on a train. */
async function blip(page: Page) {
  await page.context().setOffline(true);
  await expect(page.getByText("Connection lost. Reconnecting…")).toBeVisible();
  await page.context().setOffline(false);
}

async function reload(page: Page) {
  await page.getByRole("button", { name: "Reload the page" }).click();
  await expect(page.getByRole("link", { name: "Your account: Somebody else" })).toBeVisible();
  await expect(told(page)).toHaveCount(0);
}

test("practice is never stored for whoever signs in since", async ({ page, consoleErrors }) => {
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  const record = page.getByRole("button", { name: "Record" });
  await expect(record).toBeEnabled();
  await signIn(page, "somebody else");
  await blip(page);
  await expect(told(page).or(record.and(page.locator(":enabled")))).toBeVisible();
  if (await record.isVisible()) {
    await record.click();
    await expect(result(page)).toBeVisible();
  }
  expect((await stored(page)).attempts).toBe(0);
  await reload(page);
  await expect(record).toBeEnabled();
  consoleErrors.length = 0; // requests made while offline
});

test("live translations are never stored for whoever signs in since", async ({ page, consoleErrors }) => {
  await page.goto("/translations");
  await expect(page.getByRole("link", { name: "Your account: Local developer" })).toBeVisible();
  await signIn(page, "somebody else");
  await page.getByRole("link", { name: "Translate", exact: true }).first().click(); // no page load
  const end = page.getByRole("button", { name: "End sentence" });
  await expect(told(page).or(end.and(page.locator(":enabled")))).toBeVisible();
  if (await end.isVisible()) {
    await end.click();
    await expect(page.getByText("A sentence.").first()).toBeVisible();
  }
  expect((await stored(page)).translations).toBe(0);
  await reload(page);
  await expect(end).toBeEnabled();
  expect(consoleErrors).toEqual([]);
});

test("a video's sentences are never stored for whoever signs in since", async ({ page, consoleErrors }) => {
  await page.goto("/translate/video");
  await page.getByLabel("Video file").setInputFiles(path.join(__dirname, "clip.webm"));
  await page.getByRole("switch", { name: "Save sentences to my history" }).press("Space");
  await signIn(page, "somebody else");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(told(page).or(page.getByRole("button", { name: "Translate again" }))).toBeVisible();
  expect((await stored(page)).translations).toBe(0);
  await reload(page);
  expect(consoleErrors).toEqual([]);
});

test("past translations are neither said to be deleted nor mixed with those of whoever signs in since", async ({
  page,
  api,
  consoleErrors,
}) => {
  await api.reset({ translations: 60 });
  await page.goto("/translations");
  const rows = page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("time") });
  await expect(rows).toHaveCount(50);
  await signIn(page, "somebody else");
  await page.getByRole("button", { name: "Delete translation: Sentence 59.", exact: true }).click();
  await page.getByRole("button", { name: "Yes, delete translation: Sentence 59." }).click();
  await expect(told(page).or(page.getByText(/^Translation deleted/))).toBeVisible();
  await expect(rows).toHaveCount(50); // it is still there, and so is said to be
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.getByRole("button", { name: "Load more" })).toBeEnabled();
  await expect(told(page)).toBeVisible();
  await reload(page);
  await expect(page.getByText("No translations yet.")).toBeVisible();
  await signIn(page, "developer");
  expect((await stored(page)).translations).toBe(60);
  expect(consoleErrors.filter((e) => !/409 \(Conflict\)/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});

/** Goes to the lessons and back, with no page load. */
async function leaveAndReturn(page: Page) {
  await page.getByRole("link", { name: "Lessons", exact: true }).first().click();
  await expect(page).toHaveURL("/");
  const listed = page.waitForResponse(/api\/(translations\?limit=50|clips\/counts)$/);
  await page.goBack();
  await listed;
}

test("what went wrong with the translations of one person is not said to the next", async ({ page, api, consoleErrors }) => {
  await api.reset({ translations: 60 });
  await page.goto("/translations");
  const more = page.getByRole("button", { name: "Load more" });
  const failed = page.getByRole("alert").filter({ hasText: "Older translations could not be loaded." });

  await page.route("**/api/translations?*before=*", (route) => route.abort(), { times: 1 });
  await more.click();
  await expect(failed).toBeVisible();
  await signIn(page, "somebody else");
  await leaveAndReturn(page);
  await expect(page.getByText("No translations yet.")).toBeVisible();
  await expect(failed).toHaveCount(0);

  // Refused, rather than failed: nor is it said then.
  await signIn(page, "developer");
  await leaveAndReturn(page);
  await expect(more).toBeVisible();
  await signIn(page, "somebody else");
  await more.click();
  await expect(told(page)).toBeVisible();
  await leaveAndReturn(page);
  await expect(page.getByText("No translations yet.")).toBeVisible();
  await expect(failed).toHaveCount(0);
  await signIn(page, "developer");
  await leaveAndReturn(page);
  await expect(more).toBeVisible();
  await expect(told(page)).toHaveCount(0); // they are the one signed in again
  expect(consoleErrors.filter((e) => !/ERR_FAILED|409 \(Conflict\)/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});

test("what went wrong with the clips of one person is not said to the next", async ({ page, consoleErrors }) => {
  for (const who of ["somebody else", "developer"] as const) {
    await signIn(page, who);
    await saveClip(page, "A");
  }
  await page.goto("/record/clips");
  const remove = async () => {
    await page.getByRole("button", { name: "Delete all clips of A" }).click();
    await page.getByRole("button", { name: "Yes, delete all clips of A" }).click();
  };
  await page.route("**/api/clips?*", (route) => route.abort(), { times: 1 });
  await remove();
  const failed = page.getByRole("alert").filter({ hasText: "could not be deleted" });
  await expect(failed).toBeVisible();
  await signIn(page, "somebody else");
  await leaveAndReturn(page);
  await expect(page.getByText("1 clip", { exact: true })).toBeVisible();
  await expect(failed).toHaveCount(0);
  await signIn(page, "developer");
  await remove();
  await expect(told(page)).toBeVisible();
  await signIn(page, "somebody else");
  await leaveAndReturn(page);
  await expect(page.getByText("1 clip", { exact: true })).toBeVisible();
  await expect(told(page)).toHaveCount(0);
  expect(consoleErrors.filter((e) => !/ERR_FAILED|409 \(Conflict\)/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});

const note = (page: Page) => page.getByRole("banner").getByText("Somebody else is signed in now.");
const named = (page: Page, name: string) => page.getByRole("link", { name: `Your account: ${name}` });

test("the header says who is signed in once the page is come back to, and asks no more than that", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => void (r.url().endsWith("/api/me") && asked.push(r.method())));
  await page.goto("/progress");
  await expect(named(page, "Local developer")).toBeVisible();
  asked.length = 0;
  await signIn(page, "somebody else");
  await page.clock.install();
  await page.clock.runFor(3_600_000);
  expect(asked).toEqual([]); // nothing asks on a timer
  await comeBack(page);
  await expect(named(page, "Somebody else")).toBeVisible();
  await expect(note(page)).toBeVisible();
  expect(asked).toEqual(["GET"]);

  // Back as before, there is nothing to say any more.
  await signIn(page, "developer");
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); // from a window beside this one
  await expect(named(page, "Local developer")).toBeVisible();
  await expect(note(page)).toHaveCount(0);

  await signIn(page, "somebody else");
  await comeBack(page);
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(note(page)).toHaveCount(0);
  await expect(named(page, "Somebody else")).toBeVisible();
});

test("a tab opened signed out hears of a sign-in in another one", async ({ page, context, consoleErrors }) => {
  await context.clearCookies();
  await page.goto("/translate");
  await expect(page.getByRole("main")).toContainText("Sign in with Google to translate.");
  await signIn(page, "developer");
  await comeBack(page);
  await expect(named(page, "Local developer")).toBeVisible();
  await expect(page.getByRole("button", { name: "End sentence" })).toBeEnabled();
  expect(consoleErrors.filter((e) => !/401 \(Unauthorized\)/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});

test("the header asks again when somebody signed in while it was asking", async ({ page }) => {
  await page.goto("/");
  await expect(named(page, "Local developer")).toBeVisible();
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  let decided = () => {};
  const early = new Promise<void>((resolve) => (decided = resolve));
  await page.route("**/api/me", async (route) => {
    const response = await route.fetch();
    decided();
    await held;
    await route.fulfill({ response });
  }, { times: 1 });
  await comeBack(page);
  await early;
  await signIn(page, "somebody else");
  await comeBack(page);
  answer();
  await expect(named(page, "Somebody else")).toBeVisible();
});

test("the header hears of it from a page that was refused, and the page is still its first user's", async ({
  page,
  consoleErrors,
}) => {
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  const record = page.getByRole("button", { name: "Record" });
  await expect(record).toBeEnabled();
  await signIn(page, "somebody else");
  await blip(page);
  await expect(named(page, "Somebody else")).toBeVisible();
  await expect(told(page)).toBeVisible();
  await page.getByRole("link", { name: "Translate", exact: true }).first().click();
  await expect(told(page)).toBeVisible(); // the new name does not make it theirs
  expect(await stored(page)).toMatchObject({ attempts: 0, translations: 0 });
  consoleErrors.length = 0; // requests made while offline
});

test("takes that wait to be saved outlast the change of name", async ({ page, consoleErrors }) => {
  await page.route("**/api/clips?*", (route) => route.abort(), { times: 1 });
  await page.goto("/record");
  await page.getByRole("button", { name: "Record", exact: true }).click();
  const waiting = page.getByRole("status").filter({ hasText: "A take is waiting" });
  await expect(waiting).toBeVisible();
  await signIn(page, "somebody else");
  await comeBack(page);
  await expect(named(page, "Somebody else")).toBeVisible();
  await expect(waiting).toBeVisible();
  // Reloading would lose them, so the browser asks first.
  const asked: string[] = [];
  page.once("dialog", async (dialog) => {
    asked.push(dialog.type());
    await dialog.dismiss();
  });
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect.poll(() => asked).toEqual(["beforeunload"]);
  await expect(waiting).toBeVisible();
  await page.getByRole("button", { name: "Save again" }).click();
  await expect(told(page)).toBeVisible();
  await signIn(page, "developer");
  await comeBack(page);
  await expect(named(page, "Local developer")).toBeVisible();
  await page.getByRole("button", { name: "Save again" }).click();
  await expect(waiting).toHaveCount(0);
  expect((await stored(page)).clips).toBe(1);
  expect(consoleErrors.filter((e) => !/ERR_FAILED|409 \(Conflict\)/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});
