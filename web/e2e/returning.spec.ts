import type { Page } from "@playwright/test";

import { comeBack, expect, forgive, realPractice, result, show, signIn, test } from "./test";

// Somebody who knows the app and comes back to it.

const record = (page: Page) => page.getByRole("button", { name: /^(Record|Try again)/ });
const main = (page: Page) => page.getByRole("main").filter({ visible: true });

async function schedule(page: Page, gloss: string) {
  const { signs } = await (await page.request.get("/api/progress")).json();
  const { mastery, next_review_at } = signs.find((s: { gloss: string }) => s.gloss === gloss);
  return { mastery, next_review_at };
}
const attempts = async (page: Page) => (await (await page.request.get("/api/me/stored")).json()).attempts;

test("an app left open says what has fallen due since", async ({ page, api, consoleErrors }) => {
  for (const [path, before, after] of [
    ["/", "Continue Fingerspelling A-Z", "2 signs due for review"],
    ["/progress", "Nothing is due now.", "2 signs are due."],
    ["/review", "Nothing is due for review.", "Sign 1 of 2"],
  ]) {
    await api.reset({ tried: ["A", "B"] });
    await page.goto(path);
    await expect(main(page)).toContainText(before);
    await expect(main(page)).toContainText(path === "/" ? "2 of 26 practised" : before);
    await expect(main(page)).not.toContainText(after);
    await api.reset({ due: ["A", "B"] }); // three days later
    await comeBack(page);
    await expect(main(page)).toContainText(after);
  }

  // A phone may be shown the page before it has a connection again.
  await page.goto("/progress");
  await expect(main(page)).toContainText("2 signs are due.");
  await page.route("**/api/progress**", (route) => route.abort());
  const failed = page.waitForEvent("requestfailed");
  await comeBack(page);
  await failed;
  await page.waitForTimeout(500);
  await expect(main(page)).toContainText("2 signs are due.");
  forgive(consoleErrors, /ERR_FAILED/);
});

test("when nothing is due it says when to come back", async ({ page, api }) => {
  await api.reset({ tried: ["A", "B"] });
  const when = /2 signs come back on \w+ \w+\./;
  await page.goto("/progress");
  await expect(main(page).getByText(/^Nothing is due now\./)).toContainText(when);
  await page.goto("/review");
  await expect(main(page)).toContainText(when);
  await page.goto("/");
  await expect(main(page).getByRole("paragraph").filter({ hasText: "Nothing is due now." })).toContainText(when);

  await api.reset({ due: ["A"] });
  await realPractice(page);
  await page.goto("/review");
  await record(page).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(main(page)).toContainText(/1 sign comes back on \w+ \w+\./);
});

test("a long review says that one may stop, and goes on with the rest", async ({ page, api }) => {
  await api.reset({ due: [..."ABCEFGHIJK"], learnt: ["K"] });
  await realPractice(page);
  await page.goto("/review");
  await expect(main(page)).toContainText("Stop at any time. Each result is saved.");
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
  await page.getByRole("main").getByRole("link", { name: "Your progress" }).click();
  await expect(main(page)).toContainText("9 signs are due.");
  await page.goto("/review");
  await expect(main(page)).toContainText("Sign 1 of 9");
  await expect(main(page)).not.toContainText("Stop at any time.");
});

/** The connection drops in the place of the first result. */
async function loseResult(page: Page) {
  let lose = true;
  await page.routeWebSocket(/\/ws\/practice/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((message) => {
      if (lose && String(message).includes('"type":"result"')) {
        lose = false;
        void ws.close({ code: 1012 });
      } else ws.send(message);
    });
  });
}

test("an attempt whose result is lost and that is made again moves the review once", async ({ page, api }) => {
  await api.reset({ due: ["A"] });
  await realPractice(page);
  await loseResult(page);
  await page.goto("/review");
  await record(page).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("The connection dropped before the result came.");
  const once = await schedule(page, "A");
  expect(once.mastery).toBe(2);
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
  expect(await attempts(page)).toBe(2);
  expect(await schedule(page, "A")).toEqual(once);

  // From then on they count as they always do.
  await record(page).click();
  await expect.poll(() => attempts(page)).toBe(3);
  expect((await schedule(page, "A")).mastery).toBe(3);
});

test("the review moves once as well when the sign is made again only after another", async ({ page, api }) => {
  await api.reset({ due: ["A", "B"] });
  await realPractice(page);
  await loseResult(page);
  await page.goto("/review");
  await record(page).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("The connection dropped before the result came.");
  const once = await schedule(page, "A");
  expect(once.mastery).toBe(2);
  await page.getByRole("button", { name: "Skip" }).click();
  await show(page, "B");
  await record(page).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "Go over it again" }).click();
  await show(page, "A");
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
  expect(await schedule(page, "A")).toEqual(once);
});

test("a sign skipped while its attempt is checked and then made again moves its review once", async ({ page, api }) => {
  await api.reset({ due: ["A", "B"] });
  await realPractice(page);
  let deliver = () => {};
  const held = new Promise<void>((resolve) => (deliver = resolve));
  await page.routeWebSocket(/\/ws\/practice/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage(async (message) => {
      if (String(message).includes('"type":"result"')) await held; // stored, but not told yet
      ws.send(message);
    });
  });
  await page.goto("/review");
  await record(page).click();
  await expect(page.getByRole("main").getByRole("status").filter({ hasText: "Checking…" }).first()).toBeVisible();
  await expect.poll(() => attempts(page)).toBe(1);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByText("Sign 2 of 2")).toBeVisible();
  deliver();
  const once = await schedule(page, "A");
  expect(once.mastery).toBe(2);
  await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("button", { name: "Go over these 2 again" }).click();
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
  expect(await attempts(page)).toBe(2);
  expect(await schedule(page, "A")).toEqual(once);
});

/** Practises a sign on its own page, from a review, and leaves that page open. */
async function practiseElsewhere(page: Page, sign: "A" | "B" | "C") {
  await main(page).getByRole("link", { name: "Your progress" }).click();
  await main(page).getByRole("table").getByRole("link", { name: sign, exact: true }).click();
  await expect(main(page)).toContainText(`Practise: ${sign}`);
  await show(page, sign);
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
}

/** Goes back from there to the review. */
async function backToReview(page: Page) {
  await page.goBack();
  await expect(page).toHaveURL(/\/progress$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/review$/);
}

test("a review ended before it is known what was practised elsewhere still says how it went", async ({ page, api }) => {
  await api.reset({ due: ["A", "B"] });
  await realPractice(page);
  await page.goto("/review");
  await page.getByRole("button", { name: "Skip" }).click();
  await practiseElsewhere(page, "A");
  let arrive = () => {};
  const held = new Promise<void>((resolve) => (arrive = resolve));
  let asked = 0;
  await page.route("**/api/progress", async (route) => {
    asked++;
    await held;
    await route.continue();
  });
  await backToReview(page);
  await expect.poll(() => asked).toBe(2); // by the progress page on the way as well
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(main(page).getByRole("button", { name: "Go over these 2 again" })).toBeVisible();
  arrive();
  await expect(main(page).getByRole("button", { name: "Go over it again" })).toBeVisible(); // B alone
  await expect(main(page)).toContainText("0 of 2 signs were recognised.");
});

test("a review come back to does not ask for signs practised elsewhere since", async ({ page, api }) => {
  await api.reset({ due: ["A", "B", "C", "E"] });
  await realPractice(page);
  await page.goto("/review");
  await page.getByRole("button", { name: "Skip" }).click();
  await show(page, "B");
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");

  await practiseElsewhere(page, "C");
  const once = await schedule(page, "C");
  await backToReview(page);
  await expect(main(page)).toContainText("Sign 2 of 3"); // the place is kept, and so is what came of the attempt
  await expect(result(page)).toContainText("Recognised");
  await expect(main(page)).toContainText("1 recognised so far");
  await page.getByRole("button", { name: "Next: E" }).click();

  // Also the sign that it had come to, and one skipped before.
  await practiseElsewhere(page, "A");
  await backToReview(page);
  await expect(main(page)).toContainText("Review: E");
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByText("1 of 3 signs were recognised.")).toBeAttached();
  await page.getByRole("button", { name: "Go over it again" }).click();
  await expect(main(page)).toContainText("Review: E");
  expect(await schedule(page, "C")).toEqual(once);

  await api.reset({ due: ["A", "B"] });
  await page.goto("/review");
  await practiseElsewhere(page, "A");
  await backToReview(page);
  await expect(main(page)).toContainText("Review: B");
  await expect(main(page)).toContainText("Sign 1 of 1");
});

test("a few signs of a lesson come back to leave out those practised elsewhere since", async ({ page, api }) => {
  await api.reset({ due: ["A"], tried: [..."FGHIJ"] });
  await realPractice(page);
  const elsewhere = async (sign: "A" | "B" | "C") => {
    await main(page).getByRole("link", { name: "Back to lesson" }).click();
    await main(page).getByRole("link", { name: `Practise ${sign}`, exact: true }).click();
    await expect(main(page)).toContainText(`Practise: ${sign}`);
    await show(page, sign);
    await record(page).click();
    await expect(result(page)).toContainText("Recognised");
    await page.goBack();
    await expect(page).toHaveURL(/\/alphabet$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/learn$/);
  };
  await page.goto("/lessons/alphabet/learn"); // A, which is due, then B, C and E, which are new
  await expect(main(page)).toContainText("Sign 1 of 4");
  await elsewhere("C");
  const once = await schedule(page, "C");
  await expect(main(page)).toContainText("Sign 1 of 3");
  await expect(main(page)).toContainText("Learn: A");
  await elsewhere("A");
  await expect(main(page)).toContainText("Learn: B"); // a new sign has not been practised anywhere, and stays
  await expect(main(page)).toContainText("Sign 1 of 2");
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(main(page)).toContainText("Learn: E");
  expect(await schedule(page, "C")).toEqual(once);

  // None of them is left, but the lesson has others.
  await api.reset({ due: ["A"], tried: [..."BCEFGHIJ"] });
  await page.goto("/lessons/alphabet/learn");
  await expect(main(page)).toContainText("Sign 1 of 1");
  await main(page).getByRole("link", { name: "Back to lesson" }).click();
  await expect(main(page)).toContainText("Continue");
  await api.reset({ tried: [..."AFGHIJ"] });
  await page.goBack();
  await expect(main(page)).toContainText("Learn: B");
  await expect(main(page)).toContainText("Sign 1 of 3");
});

test("an attempt begun before that is known is not lost, and moves nothing again", async ({ page, api }) => {
  await api.reset({ due: ["A", "B"] });
  await realPractice(page);
  await page.goto("/review");
  await expect(main(page)).toContainText("Sign 1 of 2");
  await practiseElsewhere(page, "A");
  const once = await schedule(page, "A");
  await page.goBack();
  await expect(page).toHaveURL(/\/progress$/);
  await expect(main(page)).toContainText("1 sign is due.");
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/progress", async (route) => {
    await held;
    await route.fallback();
  });
  await page.goBack();
  await record(page).click();
  await expect(page.getByText("Get the sign ready").first()).toBeAttached();
  const answered = page.waitForResponse("**/api/progress");
  answer();
  await answered;
  await expect(result(page)).toContainText("Recognised");
  await expect(main(page)).toContainText("Sign 1 of 2");
  expect(await attempts(page)).toBe(2);
  expect(await schedule(page, "A")).toEqual(once);
});

test("a review come back to stays as it is when somebody else has signed in", async ({ page, api, consoleErrors }) => {
  await api.reset({ due: ["A", "B"] });
  await page.goto("/review");
  await expect(main(page)).toContainText("Sign 1 of 2");
  await main(page).getByRole("link", { name: "Your progress" }).click();
  await expect(main(page)).toContainText("2 signs are due.");
  await signIn(page, "somebody else");
  const asked = page.waitForResponse("**/api/progress");
  await page.goBack();
  expect((await asked).status()).toBe(409);
  await page.waitForTimeout(500);
  await expect(main(page)).toContainText("Sign 1 of 2");
  forgive(consoleErrors, /409 \(Conflict\)/);
});

test("signs that a new model cannot score are not due, and their reviews wait", async ({ page, api }) => {
  await api.reset({ due: ["D", "GOOD"], tried: ["A"], learnt: ["D", "GOOD"] });
  await page.goto("/");
  await expect(main(page).getByRole("link", { name: "2 signs due for review" })).toBeVisible();
  await api.reset({ due: ["D", "GOOD"], tried: ["A"] });
  const next = /1 sign comes back on \w+ \w+\./;
  await page.goto("/");
  await expect(main(page)).toContainText("1 of 24 practised");
  await expect(main(page).getByRole("link", { name: /due/ })).toHaveCount(0);
  await expect(main(page)).toContainText(next);
  await page.goto("/progress");
  await expect(main(page)).toContainText("Nothing is due now.");
  await expect(main(page)).toContainText(next);
  await expect(main(page)).toContainText("The installed sign model cannot score 2 of the signs you have practised.");
  await expect(main(page).getByRole("row", { name: /^D\b/ })).toContainText("Not scored yet");
  await page.goto("/review");
  await expect(main(page)).toContainText("Nothing is due for review.");

  await api.reset({ due: ["D", "A"] });
  await page.goto("/");
  await expect(main(page).getByRole("link", { name: "1 sign due for review" })).toBeVisible();
  await page.goto("/review");
  await expect(main(page)).toContainText("Sign 1 of 1");
});

for (const [when, sign] of [["while it is recorded", "Recording: keep signing."], ["in its countdown", "Get the sign ready"]])
test(`an attempt cut short by leaving the page ${when} is not scored`, async ({ page, api }) => {
  await api.reset({ tried: ["A"] });
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  const before = await schedule(page, "A");
  await show(page, "B"); // on the way to the sign
  await page.evaluate((sign) => {
    // Timed in the page: its second of recording does not wait for the test.
    new MutationObserver((_, watching) => {
      if (!document.body.innerText.includes(sign)) return;
      watching.disconnect();
      setTimeout(() => {
        window.e2ePaused = true;
        Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }, 400);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, sign);
  await record(page).click();
  const cut = page.getByRole("main").getByRole("alert");
  await expect(cut.or(result(page))).toBeVisible();
  await expect(cut).toContainText("That attempt was cut short when you left the page.");
  expect(await attempts(page)).toBe(0);
  expect(await schedule(page, "A")).toEqual(before);

  await page.evaluate(() => {
    window.e2ePaused = false;
    window.e2eSign = "A";
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
});
