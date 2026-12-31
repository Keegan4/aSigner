import type { Page } from "@playwright/test";

import { expect, forgive, main, signIn, test } from "./test";

// A server that is slow and not away: what is waited for shows, and nothing is asked for twice or said too soon.

/** Has the server do at once what the page asks for next, and its answer wait. */
async function holdNext(page: Page, method: string, path: string) {
  const { promise, resolve } = Promise.withResolvers<void>();
  const asked = { times: 0 };
  let due = true;
  await page.route(path, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    asked.times++;
    if (!due) return route.fallback();
    due = false;
    const response = await route.fetch({ maxRedirects: 0 });
    await promise;
    await route.fulfill({ response }).catch(() => {}); // the page may have given up
  });
  return { answer: resolve, asked };
}

test("signing out says that it is under way, and is asked for once", async ({ page, consoleErrors }) => {
  await page.goto("/");
  const { answer, asked } = await holdNext(page, "POST", "**/api/auth/logout");
  const out = page.getByRole("banner").getByRole("button", { name: "Sign out" });
  await out.click();
  await expect(out).toHaveAttribute("aria-busy", "true");
  await expect(out).toBeFocused();
  await page.keyboard.press("Enter");
  answer();
  await expect(page.getByRole("banner").getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  expect(asked.times).toBe(1);
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("signing out can be asked for again on a page that was stayed on", async ({ page, consoleErrors }) => {
  await page.goto("/");
  // As takes that are not saved yet do: the browser asks, and the answer is to stay.
  await page.evaluate(() => addEventListener("beforeunload", (e) => e.preventDefault()));
  const asked = page.waitForEvent("dialog");
  const out = page.getByRole("banner").getByRole("button", { name: "Sign out" });
  void out.click();
  await (await asked).dismiss();
  await signIn(page, "developer"); // in another tab
  await expect(out).not.toHaveAttribute("aria-busy", "true");
  await expect(out).toBeEnabled();
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("what comes after a session is waited for in sight", async ({ page }) => {
  await page.goto("/lessons/alphabet/learn");
  for (let i = 1; i <= 4; i++) {
    await expect(page.getByText(`Sign ${i} of 5`)).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
  }
  const { answer } = await holdNext(page, "GET", "**/api/lessons/alphabet");
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByRole("button", { name: "Next", exact: true })).toHaveAttribute("aria-busy", "true");
  answer();
  await expect(page.getByRole("button", { name: "Next 5 signs" })).toBeEnabled();
});

test("a correction whose answer does not come is not said to be lost", async ({ page, api }) => {
  await api.reset({ translations: 1 });
  await page.clock.install();
  await page.goto("/translations");
  await page.getByRole("button", { name: "Correct: Sentence 1." }).click();
  await page.getByLabel("What was meant").fill("An apple.");
  const { answer } = await holdNext(page, "PATCH", "**/api/translations/*");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Save" })).toHaveAttribute("aria-busy", "true");
  await page.clock.runFor(15_000);
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "The aSigner server is taking too long to answer. The correction may not have been saved. Try again.",
  );
  answer();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(main(page).getByRole("listitem").first()).toContainText("An apple.");
});

test("a correction that is answered late does not take the place of a newer one", async ({ page, api }) => {
  await api.reset({ translations: 1 });
  await page.goto("/translations");
  const correct = async (words: string) => {
    await page.getByRole("button", { name: /^Correct: / }).click();
    await page.getByLabel("What was meant").fill(words);
    await page.keyboard.press("Enter");
  };
  const { answer, asked } = await holdNext(page, "PATCH", "**/api/translations/*");
  await correct("A pear.");
  await expect.poll(async () => (await (await page.request.get("/api/translations")).json())[0].corrected).toBe("A pear.");
  await page.keyboard.press("Escape");
  await correct("An apple.");
  const row = main(page).getByRole("listitem").first();
  await expect(row).toContainText("An apple.");
  const late = page.waitForResponse("**/api/translations/*");
  answer();
  await late;
  await page.waitForTimeout(300);
  await expect(row).toContainText("An apple.");
  expect(asked.times).toBe(2);
});
