import type { Page } from "@playwright/test";

import { expect, forgive, leave, show, signIn, test } from "./test";

// One person signs, and another reads: what is shown to them, and putting right what was misread.

const soFar = (page: Page) => page.getByRole("region", { name: "Signs so far" });
const written = (page: Page) => page.getByRole("list", { name: "Written" }).getByRole("listitem");
const dialog = (page: Page) => page.getByRole("dialog");

/** Signs A and ends the sentence. */
async function signOne(page: Page) {
  await page.goto("/translate");
  await expect(soFar(page).getByText("A", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "End sentence" }).click();
  await expect(soFar(page).getByText("A sentence.", { exact: true })).toBeVisible();
}

test("the last sentence is beside the camera, and fills the screen for the other person", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signOne(page);
  await page.getByTestId("fake-camera").evaluate((camera) => camera.scrollIntoView());
  await expect(page.getByTestId("fake-camera")).toBeInViewport({ ratio: 0.99 });
  await expect(soFar(page).getByText("A sentence.", { exact: true })).toBeInViewport({ ratio: 1 });

  const large = page.getByRole("button", { name: "Show large: A sentence." });
  await large.click();
  const text = dialog(page).getByRole("heading", { name: "A sentence." });
  await expect(text).toBeInViewport({ ratio: 1 });
  expect(await text.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThan(48);
  await expect(dialog(page)).toContainText("It is often wrong");
  await expect(dialog(page)).toContainText("Signs read: A");
  await expect(dialog(page)).toContainText("A language model wrote the sentence around these signs.");

  const top = async () => (await text.boundingBox())!.y;
  const before = await top();
  await page.getByRole("button", { name: "Turn upside down" }).click();
  await expect.poll(top).not.toBe(before);
  await expect(page.getByRole("button", { name: "Turn upside down" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(large).toBeFocused();
  await large.click(); // for whoever goes on sitting there
  await expect(page.getByRole("button", { name: "Turn upside down" })).toHaveAttribute("aria-pressed", "true");
});

test("nothing is read while a sentence is shown, and the one begun goes on after", async ({ page }) => {
  let frames = 0;
  await page.routeWebSocket("**/ws/translate", (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      if (typeof message !== "string") frames++;
      server.send(message);
    });
  });
  await signOne(page);
  await show(page, "B");
  await expect(soFar(page).getByText("B", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Show large/ }).click();
  await expect(dialog(page)).toContainText("No signs are read while this is open.");
  await show(page, "C"); // whoever takes the phone
  let then = -1;
  await expect.poll(() => then === (then = frames), { intervals: [500] }).toBe(true); // some were on their way
  await page.waitForTimeout(1500);
  expect(frames).toBe(then);
  await show(page, "B");
  await page.getByRole("button", { name: "Close" }).click();
  await expect.poll(() => frames).toBeGreaterThan(then + 30);
  await expect(soFar(page).getByText("B", { exact: true }).first()).toBeVisible();
  await expect(soFar(page).getByText("C", { exact: true })).toHaveCount(0);
});

test("a sentence read wrongly is corrected at once, and what was read stays beside it", async ({ page }) => {
  await signOne(page);
  const correct = page.getByRole("button", { name: /^Correct/ });
  await correct.click();
  const words = page.getByLabel("What was meant");
  await expect(words).toBeFocused();
  await expect(words).toHaveValue("A sentence.");
  await words.fill("  ");
  await words.press("Enter");
  await expect(dialog(page)).toContainText("Write what was meant.");
  await words.fill("An apple.");
  await words.press("Enter");
  await expect(dialog(page)).toHaveCount(0);
  await expect(correct).toBeFocused();
  await expect(soFar(page).getByText("An apple.")).toBeVisible();
  await expect(written(page)).toContainText("An apple.");
  await expect(written(page)).toContainText("aSigner wrote: A sentence.");
  await page.getByRole("button", { name: /^Show large/ }).click();
  await expect(dialog(page)).toContainText("This sentence was corrected by hand.");
  await expect(dialog(page)).not.toContainText("language model");
  await page.getByRole("button", { name: "Close" }).click();

  await page.goto("/translations");
  const row = page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("time") });
  await expect(row).toContainText("An apple.");
  await expect(row).toContainText("Corrected by you. aSigner wrote: A sentence.");
  await row.getByRole("button", { name: "Correct: An apple." }).click();
  await page.getByRole("button", { name: "Undo the correction" }).click();
  await expect(row).not.toContainText("An apple.");
  await expect(page.getByRole("status").filter({ hasText: "Correction undone: A sentence." })).toBeAttached();
  await expect(row.getByRole("button", { name: "Correct: A sentence." })).toBeFocused();
});

test("a sentence that comes meanwhile does not take the place of the one being corrected", async ({ page, api }) => {
  await signOne(page);
  await show(page, "B");
  await expect(soFar(page).getByText("B", { exact: true })).toBeVisible();
  await api.sentences("hold");
  await page.getByRole("button", { name: "End sentence" }).click();
  await expect(page.getByText("Writing…")).toBeVisible();
  await page.getByRole("button", { name: /^Correct/ }).click();
  await page.getByLabel("What was meant").fill("The first.");
  await api.sentences("write");
  await expect(written(page)).toHaveCount(2);
  await expect(page.getByLabel("What was meant")).toHaveValue("The first.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(written(page).nth(1)).toContainText("The first.");
  await expect(written(page).nth(0)).not.toContainText("The first.");
});

test("a correction that is not kept says why, and keeps what was typed", async ({ page, api, consoleErrors }) => {
  await api.reset({ translations: 1 });
  // As an older server answers: its translations have no corrections, and there is no such request.
  await page.route("**/api/translations?*", async (route) => {
    const response = await route.fetch();
    const rows: object[] = await response.json();
    await route.fulfill({ response, json: rows.map((row) => ({ ...row, corrected: undefined })) });
  });
  await page.goto("/translations");
  await page.getByRole("button", { name: "Correct: Sentence 1." }).click();
  const words = page.getByLabel("What was meant");
  await words.fill("Something else.");
  const save = page.getByRole("button", { name: "Save" });
  for (const [status, said] of [
    [405, "is older than this page and cannot keep corrections yet"],
    [500, "The correction could not be saved. Try again."],
    [404, "This sentence has been deleted."],
  ] as const) {
    await page.route("**/api/translations/*", (route) => route.fulfill({ status, json: {} }), { times: 1 });
    await save.click();
    await expect(dialog(page).getByRole("alert")).toContainText(said);
    await expect(words).toHaveValue("Something else.");
  }
  await signIn(page, "somebody else");
  await save.click();
  await expect(dialog(page).getByRole("alert")).toContainText("Somebody else has signed in");
  await expect(save).toHaveCount(0);
  forgive(consoleErrors, /405|500|404|409/);
});

test("a correction is read aloud, but not once the page is left", async ({ page }) => {
  await page.addInitScript(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    window.speechSynthesis.speak = ({ text }) => void said.push(text);
  });
  const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said.filter((text) => text.trim()));
  await page.goto("/translate");
  await page.getByRole("switch", { name: "Speak sentences aloud" }).press("Space");
  await page.getByRole("button", { name: "End sentence" }).click();
  await expect.poll(said).toEqual(["A sentence."]);
  const correct = async (words: string) => {
    await page.getByRole("button", { name: /^Correct/ }).click();
    await page.getByLabel("What was meant").fill(words);
    await page.keyboard.press("Enter");
  };
  await correct("An apple.");
  await expect.poll(said).toEqual(["A sentence.", "An apple."]);

  const { promise: slow, resolve: save } = Promise.withResolvers<void>();
  await page.route("**/api/translations/*", async (route) => {
    await slow;
    await route.continue();
  }, { times: 1 });
  await correct("A pear.");
  await page.keyboard.press("Escape");
  await leave(page);
  const saved = page.waitForResponse("**/api/translations/*");
  save();
  expect((await saved).ok()).toBe(true);
  await page.waitForTimeout(500);
  expect(await said()).toEqual(["A sentence.", "An apple."]);
});
