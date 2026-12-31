import { readFileSync } from "node:fs";

import type { Page } from "@playwright/test";

import { API, WEB } from "./ports";
import { alert, comeBack, expect, forgive, main, onDeletion, realPractice, signIn, test } from "./test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const word = (page: Page) => page.getByLabel("Type “delete” to confirm");
const forGood = (page: Page) => button(page, "Delete my account for good");
const account = async (page: Page) => (await page.request.get("/api/me")).status();

/** Up to the last step, by keyboard. */
async function ask(page: Page) {
  await button(page, "Delete my account…").press("Enter");
  await expect(button(page, "Keep my account")).toBeFocused();
  await word(page).fill("Delete");
}

test.beforeEach(({ api }) =>
  api.reset({ translations: 3, due: ["A", "B"], attempts: [["A", 0, true], ["B", 1, false]], clips: { A: 2, _idle: 1 } }),
);

test("the account page says what is stored and gives a copy of it", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Your account: Local developer" }).click();
  await expect(page.getByText("Signed in as Local developer (dev@localhost).")).toBeVisible();
  const stored = page.getByRole("region", { name: "What is stored" });
  for (const [label, count] of [["Practice attempts", 2], ["Signs practised", 2], ["Translations", 3], ["Recorded clips", 3]])
    await expect(stored.locator("dl > div").filter({ hasText: `${label}` })).toHaveText(`${label}${count}`);
  await expect(stored.getByRole("note")).toContainText("not deleted with your account");

  const downloading = page.waitForEvent("download");
  await button(page, "Download my data").press("Enter");
  const download = await downloading;
  await expect(button(page, "Download my data")).toBeFocused(); // the place of whoever has only a keyboard is kept
  expect(download.suggestedFilename()).toMatch(/^asigner-data-\d{4}-\d\d-\d\d\.json$/);
  const data = JSON.parse(readFileSync(await download.path(), "utf8"));
  expect(data.profile.email).toBe("dev@localhost");
  expect([data.attempts.length, data.progress.length, data.translations.length]).toEqual([2, 2, 3]);
  expect(data.recorded_clips).toEqual({ count: 3, by_sign: { A: 2, _idle: 1 } });
  await expect(page).toHaveURL(/\/account$/);
});

test("the download asked for comes also when the page is left meanwhile", async ({ page }) => {
  await page.goto("/account");
  const { promise: held, resolve: answer } = Promise.withResolvers<void>();
  await page.route("**/api/me", async (route) => {
    if (route.request().headers()["x-user-id"]) await held; // not the header's own question
    await route.continue();
  });
  await button(page, "Download my data").click();
  await page.getByRole("link", { name: "Progress", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Your progress" })).toBeVisible();
  const downloading = page.waitForEvent("download");
  answer();
  await downloading;
});

test("a refusal that comes after the page was left is not said to whoever comes back", async ({ page, consoleErrors }) => {
  await page.goto("/account");
  await expect(button(page, "Download my data")).toBeVisible(); // so it is the page of the first person
  const { promise: held, resolve: answer } = Promise.withResolvers<void>();
  const { promise: refusal, resolve: decided } = Promise.withResolvers<void>();
  await page.route("**/api/me", async (route) => {
    if (!route.request().headers()["x-user-id"]) return route.fallback();
    const response = await route.fetch(); // while somebody else is signed in
    decided();
    await held;
    await route.fulfill({ response });
  });
  await signIn(page, "somebody else");
  await button(page, "Download my data").click();
  await refusal;
  await page.getByRole("link", { name: "Progress", exact: true }).first().click();
  await expect(page.getByRole("main").getByText("Due for review").first()).toBeVisible();
  await signIn(page, "developer"); // again, in the other tab
  const refused = page.waitForResponse((r) => r.status() === 409);
  answer();
  await refused;
  await page.goBack();
  await expect(button(page, "Download my data")).toBeEnabled();
  await page.waitForTimeout(300);
  await expect(alert(page)).toHaveCount(0);
  forgive(consoleErrors, /409 \(Conflict\)/);
});

test("no stray key or double click deletes the account", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => void (r.method() === "DELETE" && asked.push(r.url())));
  await page.goto("/account");
  await button(page, "Delete my account…").dblclick();
  await expect(forGood(page)).toBeDisabled(); // the second click has only met the question
  await word(page).fill("delet");
  await word(page).press("Enter");
  await expect(forGood(page)).toBeDisabled();
  await word(page).press("Escape");
  await expect(button(page, "Delete my account…")).toBeFocused();
  for (const key of ["Enter", "Enter", "Space", "Space"]) await page.keyboard.press(key); // opens, keeps, opens, keeps
  await expect(button(page, "Delete my account…")).toBeFocused();

  // Half answered, left and come back to: it asks from the start.
  await ask(page);
  await page.getByRole("link", { name: "Lessons", exact: true }).first().click();
  await expect(page).toHaveURL(`${WEB}/`);
  await page.goBack();
  await expect(button(page, "Delete my account…")).toBeVisible();
  await button(page, "Delete my account…").click();
  await expect(word(page)).toHaveValue("");
  expect(asked).toEqual([]);
  expect(await account(page)).toBe(200);
});

test("deleting the account signs out, says so and leaves nothing", async ({ page, consoleErrors }) => {
  let asked = 0;
  page.on("request", (r) => void (r.method() === "DELETE" && asked++));
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("link", { name: /^Review \d/ })).toBeVisible();
  await page.goto("/account");
  await ask(page);
  await forGood(page).dblclick();
  await expect(page.getByRole("heading", { level: 1, name: "Your account is deleted" })).toBeVisible();
  await expect(page.getByRole("banner").getByRole("link", { name: /^Sign in/ }).first()).toBeVisible();
  expect(asked).toBe(1);
  expect((await page.context().cookies()).filter((c) => c.name === "asigner_session")).toEqual([]);
  expect(await account(page)).toBe(401);

  // Nothing is left to go on with, and home does not claim that there is.
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("link", { name: "Start with Fingerspelling A-Z" })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("Your progress is kept.");
  await page.goBack();

  // Signing in again starts afresh, and the address of the end state does not claim otherwise.
  await signIn(page, "developer");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Your account", exact: true })).toBeVisible();
  await expect(page.locator("dl dd")).toHaveText(["0", "0", "0", "0"]);
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("a home page left open in another tab does not say that the progress of a deleted account is kept", async ({ page, context, consoleErrors }) => {
  const other = await context.newPage();
  await other.goto("/");
  await expect(main(other).getByRole("link", { name: /^Review \d/ })).toBeVisible();
  await page.goto("/account");
  await ask(page);
  await forGood(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your account is deleted" })).toBeVisible();
  await comeBack(other);
  await expect(main(other).getByRole("link", { name: "Start with Fingerspelling A-Z" })).toBeVisible();
  await expect(main(other)).not.toContainText("Your progress is kept.");
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("a deletion that failed can be tried again, also when only its answer was lost", async ({ page, context, consoleErrors }) => {
  await page.goto("/account");
  await ask(page);
  await onDeletion(page, (route) => route.fulfill({ status: 500, body: "Internal Server Error" }));
  await forGood(page).click();
  await expect(alert(page)).toContainText("may or may not have been deleted. Trying again does no harm.");
  await expect(forGood(page)).toBeFocused();
  expect(await account(page)).toBe(200);

  const cookies = await context.cookies();
  await onDeletion(page, async (route) => {
    await route.fetch(); // it is gone, but the answer is lost
    await context.addCookies(cookies); // and with it the end of the cookie
    await route.abort();
  });
  await page.keyboard.press("Enter");
  await expect(alert(page)).toContainText("cannot be reached right now. Your account may or may not");
  expect(await account(page)).toBe(401);
  await expect(forGood(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Your account is deleted" })).toBeVisible();
  forgive(consoleErrors, /401 \(Unauthorized\)|500 \(Internal|ERR_FAILED/);
});

test("a page left open deletes neither whoever signs in since nor claims to have done it", async ({ page, context, consoleErrors }) => {
  await page.goto("/account");
  await ask(page);
  await signIn(page, "somebody else"); // in another tab
  await forGood(page).click();
  await expect(alert(page)).toContainText("Somebody else has signed in");
  expect(await account(page)).toBe(200);
  await context.clearCookies();
  await forGood(page).click();
  await expect(alert(page)).toContainText("You are signed out, so this did nothing.");
  await signIn(page, "developer");
  expect((await (await page.request.get("/api/me/stored")).json()).attempts).toBe(2);
  forgive(consoleErrors, /401 \(Unauthorized\)|409 \(Conflict\)/);
});

test("a page left open gives nobody the data of whoever signs in since", async ({ page, context, consoleErrors }) => {
  const files: string[] = [];
  page.on("download", (d) => void files.push(d.suggestedFilename()));
  await page.goto("/account");
  const download = page.getByText("Download my data", { exact: true });
  await expect(download).toBeVisible();
  await signIn(page, "somebody else"); // in another tab
  await download.click();
  await expect(alert(page)).toContainText("Somebody else has signed in");
  await expect(page.getByRole("link", { name: "Your account: Somebody else" })).toBeVisible();
  await context.clearCookies();
  await download.click();
  await expect(alert(page)).toContainText("You are signed out");

  // Signed in as somebody else between the question and the download: the server refuses that as well.
  await signIn(page, "developer");
  await page.route("**/api/me", async (route) => {
    const response = await route.fetch();
    await signIn(page, "somebody else");
    await route.fulfill({ response });
  }, { times: 1 });
  await download.click();
  // Read off the page: now and then Playwright misses the response of a form that leaves the page.
  await expect(page).toHaveURL("/api/me/export");
  await expect(page.getByText('{"detail":"Somebody else has signed in"}')).toBeVisible();
  expect(files).toEqual([]);
  forgive(consoleErrors, /401 \(Unauthorized\)|409 \(Conflict\)/);
});

test("another app on this host can neither store nor sign out for whoever is signed in", async ({ page, consoleErrors }) => {
  await page.goto(`${API}/api/health`); // another port, so another origin, but the same site: the cookie goes along
  const send = (path: string, body: string) =>
    page.evaluate(
      ([url, text]) =>
        fetch(url, { method: "POST", mode: "no-cors", credentials: "include", body: text && new Uint8Array(1024 * 5) })
          .then(() => "sent"),
      [`${WEB}${path}`, body],
    );
  expect(await send("/api/clips?label=A&fps=30", "a take")).toBe("sent");
  expect(await send("/api/auth/logout", "")).toBe("sent");
  expect(await account(page)).toBe(200);
  expect(await (await page.request.get("/api/clips/counts")).json()).toEqual({ A: 2, _idle: 1 });
  consoleErrors.length = 0; // the browser says that it was refused
});

test("another origin cannot delete the account, on this site or off it", async ({ page, consoleErrors }) => {
  for (const [from, to] of [
    [`${WEB.replace("localhost", "127.0.0.1")}/`, `${WEB}/api/me`], // another site
    [`${API}/api/health`, `${WEB}/api/me`], // the same site, so the cookie would go along
    [`${WEB}/check`, `${API}/api/me`],
  ]) {
    await page.goto(from);
    const outcome = await page.evaluate(
      (url) => fetch(url, { method: "DELETE", credentials: "include" }).then((r) => r.status, (e) => String(e)),
      to,
    );
    expect(outcome, `${from} to ${to}`).toBe("TypeError: Failed to fetch");
    expect(await account(page)).toBe(200);
  }
  consoleErrors.length = 0; // the browser says why it refused, among other things
});

test("signing out ends the session for a copy of its cookie as well", async ({ page, context, playwright, consoleErrors }) => {
  await page.goto("/account");
  const copy = await playwright.request.newContext({ baseURL: WEB, storageState: await context.storageState() });
  expect((await copy.get("/api/me")).status()).toBe(200);
  await button(page, "Sign out").first().click();
  await expect(page.getByRole("banner").getByRole("link", { name: /^Sign in/ }).first()).toBeVisible();
  expect((await copy.get("/api/me")).status()).toBe(401);
  await copy.dispose();
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("signing out everywhere signs out another browser, also where it is practising", async ({ page, browser, consoleErrors }) => {
  const elsewhere = await browser.newContext({ baseURL: WEB });
  const other = await elsewhere.newPage();
  await signIn(other, "developer");
  await realPractice(other);
  await other.goto("/lessons/alphabet/practice");
  const record = other.getByRole("button", { name: "Record" });
  await expect(record).toBeEnabled();

  await page.goto("/account");
  await page.route("**/api/auth/logout-everywhere", (route) => route.abort(), { times: 1 });
  await button(page, "Sign out everywhere").click();
  await expect(alert(page)).toContainText("You may still be signed in. Trying again does no harm.");
  await button(page, "Sign out everywhere").click();
  await expect(page).toHaveURL(`${WEB}/`);
  await expect(page.getByRole("banner").getByRole("link", { name: /^Sign in/ }).first()).toBeVisible();

  await record.click();
  await expect(other.getByRole("main").getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  await signIn(page, "developer");
  expect((await (await page.request.get("/api/me/stored")).json()).attempts).toBe(2); // none was added
  await elsewhere.close();
  forgive(consoleErrors, /401 \(Unauthorized\)|ERR_FAILED/);
});

test("a page left open does not sign out whoever signs in since", async ({ page, consoleErrors }) => {
  await page.goto("/account");
  await expect(button(page, "Sign out everywhere")).toBeVisible();
  await signIn(page, "somebody else"); // in another tab
  await button(page, "Sign out everywhere").click();
  await expect(alert(page)).toContainText("Somebody else has signed in");
  expect(await account(page)).toBe(200);
  forgive(consoleErrors, /409 \(Conflict\)/);
});
