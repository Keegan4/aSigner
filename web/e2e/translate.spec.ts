import { alert, expect, forgive, leave, show, test } from "./test";

test("new signs are shown while the last sentence is being written", async ({ page, api }) => {
  await page.goto("/translate");
  const soFar = page.getByRole("region", { name: "Signs so far" });
  const sentences = page.getByRole("region", { name: "Sentences" });
  await expect(soFar.getByText("A", { exact: true })).toBeVisible();

  await api.sentences("hold");
  await page.getByRole("button", { name: "End sentence" }).press("Enter");
  await expect(sentences.getByText("Writing…")).toBeVisible();
  await expect(page.getByRole("button", { name: "End sentence" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "End sentence" })).toBeFocused(); // for the next sentence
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
  forgive(consoleErrors, /WebSocket connection to .* failed/);
});

test("a page open for long shows the last sentences alone, and says so", async ({ page }) => {
  let say: (message: object) => void = () => {};
  await page.routeWebSocket("**/ws/translate", (ws) => {
    say = (message) => ws.send(JSON.stringify(message));
    say({ type: "ready", model: null });
  });
  await page.goto("/translate");
  await expect(page.getByText("Connected", { exact: true }).first()).toBeVisible();
  const written = page.getByRole("list", { name: "Written" }).getByRole("listitem");
  const note = page.getByText("Only the last 50 sentences are shown here.");
  const write = (id: number) => say({ type: "sentence", id, glosses: ["A"], sentence: `Sentence ${id}.` });
  for (let id = 1; id < 50; id++) write(id);
  await expect(written.first()).toContainText("Sentence 49.");
  await expect(note).toHaveCount(0);
  for (let id = 50; id <= 60; id++) write(id);
  await expect(written.first()).toContainText("Sentence 60.");
  await expect(note).toBeVisible();
  await expect(page.getByText("Sentence 11.", { exact: true })).toBeVisible();
  await expect(page.getByText("Sentence 10.", { exact: true })).toHaveCount(0);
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
  const { promise: held, resolve: arrive } = Promise.withResolvers<void>();
  let fetched = 0;
  let answered = 0;
  await page.route("**/api/translations?*", async (route) => {
    const response = await route.fetch();
    fetched++;
    if (answered === 0) await held;
    await route.fulfill({ response });
    answered++;
  });
  await page.goBack();
  await expect.poll(() => fetched).toBe(1); // from before the deletion
  await page.getByRole("button", { name: "Delete translation: Sentence 2.", exact: true }).click();
  await page.getByRole("button", { name: "Yes, delete translation: Sentence 2." }).click();
  await expect(page.getByText("Sentence 2.", { exact: true })).toHaveCount(0);
  arrive();
  await expect.poll(() => answered).toBe(2); // asked once more, for what may have been missed
  await page.waitForTimeout(500);
  await expect(page.getByText("Sentence 2.", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Sentence 3.", { exact: true })).toBeVisible();
  expect(fetched).toBe(2);
});

test("a deletion that failed while the list was being loaded again is still said once that is there", async ({ page, api, consoleErrors }) => {
  await api.reset({ translations: 3 });
  await page.goto("/translations");
  await expect(page.getByText("Sentence 2.", { exact: true })).toBeVisible();
  await leave(page);
  const { promise: held, resolve: arrive } = Promise.withResolvers<void>();
  await page.route("**/api/translations?*", async (route) => {
    await held;
    await route.continue();
  });
  await page.route("**/api/translations/*", (route) => route.abort());
  await page.goBack();
  await page.getByRole("button", { name: "Delete translation: Sentence 2.", exact: true }).click();
  await page.getByRole("button", { name: "Yes, delete translation: Sentence 2." }).click();
  const said = page.getByRole("alert").filter({ hasText: "That translation could not be deleted." });
  await expect(said).toBeVisible();
  const listed = page.waitForResponse("**/api/translations?*");
  arrive();
  await listed;
  await page.waitForTimeout(500);
  await expect(said).toBeVisible();
  forgive(consoleErrors, /ERR_FAILED/);
});

test("what goes wrong far down the list is seen there", async ({ page, api, consoleErrors }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await api.reset({ translations: 60 });
  await page.goto("/translations");
  const alert = page.getByRole("main").getByRole("alert");
  await page.route("**/api/translations?*before=*", (route) => route.abort());
  await page.getByRole("button", { name: "Load more" }).press("Enter");
  await expect(alert).toContainText("Older translations could not be loaded. Try again.");
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Load more" })).toBeFocused();

  await page.route("**/api/translations/*", (route) => route.abort());
  await page.getByRole("button", { name: "Delete translation: Sentence 30.", exact: true }).click();
  await page.getByRole("button", { name: "Yes, delete translation: Sentence 30." }).click();
  await expect(alert).toContainText("That translation could not be deleted. Try again.");
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Delete translation: Sentence 30.", exact: true })).toBeFocused();
  forgive(consoleErrors, /ERR_FAILED/);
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
    // Its text is there before its code, which until then hears no key.
    await expect(page.getByRole("region", { name: "Signs so far" }).getByText("A", { exact: true })).toBeVisible();
    if (remembered) await page.getByRole("switch", { name: "Show debug panels" }).press("Space"); // any will do
    else await speaking.press("Space");
    await expect(speaking).toBeChecked();
    await show(page, null);
    await expect.poll(() => page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual(["A sentence."]);
  });

test("a browser that has no voice says so, but not before it has had time to list them", async ({ page }) => {
  await page.addInitScript(() => {
    window.speechSynthesis.getVoices = () => ("voice" in window ? [{} as SpeechSynthesisVoice] : []);
  });
  await page.goto("/translate");
  const none = page.getByText("This browser has no voice, so sentences are not read aloud.");
  await page.getByRole("switch", { name: "Speak sentences aloud" }).press("Space");
  await page.waitForTimeout(1000);
  await expect(none).toHaveCount(0);
  await expect(none).toBeVisible();
  await page.evaluate(() => Object.assign(window, { voice: true }));
  await expect(none).toHaveCount(0);
});

test("past translations say so as well once one is to be spoken", async ({ page, api }) => {
  await api.reset({ translations: 1 });
  await page.addInitScript(() => {
    window.speechSynthesis.getVoices = () => [];
  });
  await page.goto("/translations");
  await page.getByRole("button", { name: "Speak" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("This browser has no voice, so nothing is read aloud.");
});

const slow = "Tracking runs at about";

test("a device too slow for any sign to be read is told so, once, until it is fast enough", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    window.e2eFps = 3;
  });
  await page.goto("/translate");
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toHaveText(/^Tracking runs at about [23]\.?\d? frames a second here\. Below 5, signs are missed\. Closing/);
  await expect(page.getByRole("main").getByText("Sign left- or right-handed. Pause to end a sentence.")).toBeVisible(); // nothing was read
  const first = await alert.textContent();
  await page.clock.runFor(3000);
  expect(await alert.textContent()).toBe(first);
  await page.evaluate(() => (window.e2eFps = 30));
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("button", { name: "End sentence" })).toBeEnabled(); // now a sign was read
});

test("a device that is fast enough is never told that it is slow", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript((slow) => {
    window.e2eFps = 3; // as while the first frames are tracked
    setTimeout(() => (window.e2eFps = 8), 3000);
    new MutationObserver(() => {
      if (document.body?.textContent?.includes(slow)) document.documentElement.dataset.slow = "said";
    }).observe(document, { childList: true, subtree: true, characterData: true });
  }, slow);
  await page.goto("/translate");
  await expect(page.getByRole("button", { name: "End sentence" })).toBeEnabled(); // a sign was read
  await page.evaluate(() => (window.e2ePaused = true)); // as in a tab behind others
  await page.clock.runFor(6000);
  await page.evaluate(() => (window.e2ePaused = false));
  await page.clock.runFor(6000);
  await expect(page.locator("html")).not.toHaveAttribute("data-slow");
});

test("a hand without shoulders is said to be misread, without an alert, until they are seen", async ({ page }) => {
  await page.goto("/translate");
  await expect(page.getByRole("button", { name: "End sentence" })).toBeEnabled(); // a sign was read
  const hint = page.getByRole("main").getByRole("status").filter({ hasText: "Your shoulders are not seen" });
  await expect(hint).toHaveCount(0);
  await page.evaluate(() => (window.e2eNoBody = true));
  await expect(hint).toBeVisible();
  await expect(alert(page)).toHaveCount(0);
  await show(page, null); // the hands go down between two sentences
  await page.waitForTimeout(2000);
  await expect(hint).toBeVisible();
  await page.evaluate(() => (window.e2eNoBody = false));
  await expect(hint).toHaveCount(0);
});

test("translate asks somebody signed out to sign in, and leaves the camera alone", async ({ page, consoleErrors }) => {
  await page.context().clearCookies();
  await page.goto("/translate");
  await expect(page.getByRole("main")).toContainText("Sign in to translate.");
  await expect(page.getByTestId("fake-camera")).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.getByTestId("fake-camera")).toHaveCount(0);
  forgive(consoleErrors, /401 \(Unauthorized/);
});

test("the translator keeps its sentences while the header finds out who is signed in", async ({ page, consoleErrors }) => {
  await page.route("**/api/me", (route) => route.abort());
  await page.goto("/translate");
  await expect(page.getByRole("button", { name: "End sentence" })).toBeEnabled();
  await page.getByRole("button", { name: "End sentence" }).click();
  await expect(page.getByRole("main")).toContainText("A sentence.");
  await page.unroute("**/api/me");
  await page.getByRole("banner").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("banner").getByText("Local developer").first()).toBeVisible();
  await expect(page.getByRole("main")).toContainText("A sentence.");
  await expect(page.getByText("Connected", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("main")).toContainText("A sentence.");
  forgive(consoleErrors, /ERR_FAILED/);
});
