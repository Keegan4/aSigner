import { expect, show, test } from "./test";

test("new signs are shown while the last sentence is being written", async ({ page, api }) => {
  await page.goto("/translate");
  const soFar = page.getByRole("region", { name: "Signs so far" });
  const sentences = page.getByRole("region", { name: "Sentences" });
  await expect(soFar.getByText("A", { exact: true })).toBeVisible();

  await api.sentences("hold");
  await page.getByRole("button", { name: "End sentence" }).click();
  await expect(sentences.getByText("Writing…")).toBeVisible();
  await show(page, "B");
  await expect(soFar.getByText("B", { exact: true })).toBeVisible();
  await expect(sentences.getByText("Writing…")).toBeVisible();

  await api.sentences("write");
  await expect(sentences.getByText("A sentence.")).toBeVisible();
  await expect(sentences.getByText("Writing…")).toHaveCount(0);
  await expect(soFar.getByText("B", { exact: true })).toBeVisible(); // still being signed
});

test("the page reconnects after the server restarts, and keeps what it had", async ({ page, api, consoleErrors }) => {
  await page.goto("/translate");
  const soFar = page.getByRole("region", { name: "Signs so far" });
  const sentences = page.getByRole("region", { name: "Sentences" });
  await expect(soFar.getByText("A", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "End sentence" }).click();
  await expect(sentences.getByText("A sentence.")).toBeVisible();

  await api.stop();
  await expect(page.getByText("Connection lost. Reconnecting…")).toBeVisible();
  await api.start();
  await expect(page.getByText("Connected", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(sentences.getByText("A sentence.")).toBeVisible();
  await show(page, "B");
  await expect(soFar.getByText("B", { exact: true })).toBeVisible();

  // The browser reports each try while the server was away, and nothing else.
  expect(consoleErrors.filter((e) => !/WebSocket connection to .* failed/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});

test("past translations are loaded page by page and can be deleted", async ({ page, api }) => {
  await api.reset({ translations: 60 });
  await page.goto("/translations");
  const rows = page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("time") });
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toContainText("Sentence 60.");
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(rows).toHaveCount(60);
  await expect(rows.nth(50)).toBeFocused();
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);

  await page.getByRole("button", { name: "Delete translation: Sentence 59.", exact: true }).click();
  await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.getByRole("button", { name: "Yes, delete translation: Sentence 59." }).click();
  await expect(rows).toHaveCount(59);
  await expect(page.getByRole("button", { name: "Delete translation: Sentence 58.", exact: true })).toBeFocused();
  const said = page.getByRole("status").filter({ hasText: "Translation deleted" });
  await expect(said).toContainText("Sentence 59.");
  await page.getByRole("button", { name: "Delete translation: Sentence 58.", exact: true }).click();
  await page.getByRole("button", { name: "Yes, delete translation: Sentence 58." }).click();
  await expect(said).toContainText("Sentence 58."); // the same words again would not be read out
  await page.reload();
  await expect(rows).toHaveCount(50);
  await expect(page.getByText("Sentence 59.", { exact: true })).toHaveCount(0);
});

test("a translation deleted while the list is being loaded again stays away", async ({ page, api }) => {
  await api.reset({ translations: 3 });
  await page.goto("/translations");
  await expect(page.getByText("Sentence 2.", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Progress", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Your progress" })).toBeVisible();
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  let answered = 0;
  await page.route("**/api/translations?*", async (route) => {
    const response = await route.fetch(); // from before the deletion
    if (answered === 0) await held;
    await route.fulfill({ response });
    answered++;
  });
  const asked = page.waitForRequest("**/api/translations?*");
  await page.goBack();
  await asked;
  await page.getByRole("button", { name: "Delete translation: Sentence 2.", exact: true }).click();
  await page.getByRole("button", { name: "Yes, delete translation: Sentence 2." }).click();
  await expect(page.getByText("Sentence 2.", { exact: true })).toHaveCount(0);
  arrive();
  await expect.poll(() => answered).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(page.getByText("Sentence 2.", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Sentence 3.", { exact: true })).toBeVisible();
  expect(answered).toBe(2); // asked once more, for what may have been missed
});

// Safari and Chrome keep a page silent until it has spoken because of a click or key.
for (const remembered of [true, false])
  test(`sentences are spoken when that is turned on ${remembered ? "in an earlier visit" : "now"}`, async ({ page }) => {
    await page.addInitScript((flag) => {
      localStorage.setItem("asigner.speak-sentences", flag);
      const said: string[] = [];
      let allowed = false;
      Object.assign(window, { said });
      window.speechSynthesis.speak = (u) => {
        if (u.volume === 0) allowed ||= navigator.userActivation.isActive;
        else if (allowed) said.push(u.text);
      };
    }, remembered ? "1" : "0");
    await page.goto("/translate");
    const speaking = page.getByRole("switch", { name: "Speak sentences aloud" });
    if (remembered) await page.getByRole("switch", { name: "Show debug panels" }).press("Space"); // any will do
    else await speaking.press("Space");
    await expect(speaking).toBeChecked();
    await expect(page.getByRole("region", { name: "Signs so far" }).getByText("A", { exact: true })).toBeVisible();
    await show(page, null);
    await expect.poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual(["A sentence."]);
  });
