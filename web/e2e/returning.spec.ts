import type { Page } from "@playwright/test";

import { WEB } from "./ports";
import { comeBack, expect, forgive, leaveOnce, main, realPractice, record, result, returnTo, schedule, show, signIn, test } from "./test";

// Somebody who knows the app and comes back to it.

const attempts = async (page: Page) => (await (await page.request.get("/api/me/stored")).json()).attempts;

test("an app left open says what has fallen due since", async ({ page, api, consoleErrors }) => {
  for (const [path, before, after] of [
    ["/", "Continue Fingerspelling A-Z", "Review 2 signs"],
    ["/progress", "Nothing is due now.", "2 signs are due."],
    ["/review", "Nothing is due for review.", "Sign 1 of 2"],
  ]) {
    await api.reset({ tried: ["A", "B"] });
    await page.goto(path);
    await expect(main(page)).toContainText(before);
    await expect(main(page)).toContainText(path === "/" ? "2 of 9 practised" : before);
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

test("with nothing new and nothing due, home leads to what was missed most", async ({ page, api }) => {
  const missed: [string, number, boolean][] = [0, 1, 2, 3, 4].map((i) => ["B", 1, i > 1]);
  await api.reset({ tried: [..."ABCEFGHIJ"], attempts: missed });
  await page.goto("/");
  await expect(main(page)).toContainText("Nothing is due now.");
  await main(page).getByRole("link", { name: "Practise what you missed most" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Extra practice: B" })).toBeVisible();

  await api.reset({ tried: [..."ABCEFGHI"], attempts: missed }); // J is new
  await page.goto("/");
  await expect(main(page).getByRole("link", { name: "Continue Fingerspelling A-Z" })).toBeVisible();
  await expect(main(page).getByRole("link", { name: /^Practise what/ })).toHaveCount(0);
});

test("with nothing at all to do, home says so and pushes nobody to practise", async ({ page, api, consoleErrors }) => {
  const newest = [0, 1, 2, 3, 4].map((): [string, number, boolean] => ["A", 1, true]);
  for (const attempts of [[], newest]) {
    await api.reset({ tried: [..."ABCEFGHIJ"], attempts });
    await page.goto("/");
    const said = main(page).getByRole("paragraph").filter({ hasText: "Nothing is due now." });
    await expect(said).toHaveText(/^Nothing is due now\. 9 signs come back on \w+ \w+\. You can still translate or see your progress\.$/);
    await expect(said.getByRole("link", { name: "translate" })).toHaveAttribute("href", "/translate");
    await expect(said.getByRole("link", { name: "see your progress" })).toHaveAttribute("href", "/progress");
    // Nothing there looks like the thing to do, and nothing leads to what could cost a sign its mastery.
    await expect(page.locator("main a.bg-accent, main button.bg-accent").filter({ visible: true })).toHaveCount(0);
    await expect(main(page).getByRole("link", { name: /^(Browse|Practise|Continue|Start)/ })).toHaveCount(0);
  }
  await page.route("**/api/progress/recent?*", (route) => route.fulfill({ status: 404, json: {} }));
  await page.reload();
  await expect(main(page)).toContainText("Nothing is due now. 9 signs come back"); // the same when that is not known
  forgive(consoleErrors, /404 \(Not Found\)/);
});

test("signing in leads back to where one was", async ({ page, context, consoleErrors }) => {
  const signInHere = page.getByRole("banner").getByRole("link", { name: "Local sign-in" });
  for (const path of ["/review", "/lessons/alphabet", "/lessons/alphabet/practice?sign=2", "/translate", "/progress", "/", "/?sign-in=failed", "/account?deleted"]) {
    await context.clearCookies();
    await page.goto(path);
    await signInHere.click();
    await expect(page.getByRole("link", { name: "Your account: Local developer" })).toBeVisible();
    const home = path.startsWith("/?") || path === "/account?deleted";
    await expect(page, path).toHaveURL(`${WEB}${home ? "/" : path}`);
  }
  // Also where one has gone with no page load, to a sign that is in the address alone.
  await context.clearCookies();
  await page.goto("/lessons/alphabet");
  await page.getByRole("link", { name: "Practise C" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Practise: C" })).toBeVisible();
  const there = page.url();
  await signInHere.click();
  await expect(page.getByRole("link", { name: "Your account: Local developer" })).toBeVisible();
  await expect(page).toHaveURL(there);
  await expect(page.getByRole("heading", { level: 1, name: "Practise: C" })).toBeVisible();
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("signing in in a new tab, beside takes that wait, opens no second recorder there", async ({ page, context, consoleErrors }) => {
  await page.goto("/record");
  await expect(record(page)).toBeVisible();
  await context.clearCookies();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  // Google is not set up here, so this one answers in its place, with where it would have led back to.
  let referer: string | undefined;
  await context.route("**/api/auth/login", async (route) => {
    referer = (await route.request().allHeaders()).referer;
    await route.fulfill({ body: "" });
  });
  await main(page).getByRole("link", { name: "Sign in in a new tab" }).click();
  await expect.poll(() => referer).toBe(`${WEB}/`);
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("a link of another site cannot choose where signing in leads", async ({ page, context }) => {
  await context.clearCookies();
  await page.route("https://elsewhere.example/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "Referrer-Policy": "unsafe-url" },
      body: `<a href="${WEB}/api/auth/dev-login?next=/review&back=//elsewhere.example">Sign in</a>`,
    }),
  );
  await page.goto("https://elsewhere.example/review");
  await page.getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${WEB}/`);
  await expect(page.getByRole("link", { name: "Your account: Local developer" })).toBeVisible();
});

test("a quiz goes on when a phone loads the page again", async ({ page, api, consoleErrors }) => {
  await realPractice(page);
  await page.goto("/lessons/alphabet/quiz");
  await page.getByRole("button", { name: "Start" }).first().click();
  const target = page.getByRole("main").getByText("Sign", { exact: true }).locator("xpath=following-sibling::p");
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(main(page)).toContainText("Question 2 of 5");
  const second = await target.innerText();
  await page.reload();
  await expect(main(page)).toContainText("Question 2 of 5");
  await expect(target).toHaveText(second);

  // Nor is it lost where the server cannot say at first whose it is.
  await page.route("**/api/me", (route) => route.fulfill({ status: 503 }));
  await page.reload();
  await expect(main(page).getByRole("button", { name: "Start" }).first()).toBeEnabled();
  await page.unroute("**/api/me");
  await page.getByRole("button", { name: "Try again to connect to the server" }).click();
  await expect(main(page)).toContainText("Question 2 of 5");
  await expect(target).toHaveText(second);
  forgive(consoleErrors, /503 \(Service Unavailable\)/);

  await show(page, null);
  await record(page).click();
  await expect(result(page)).toContainText("Not recognised yet");
  await page.reload();
  await expect(main(page)).toContainText("Question 3 of 5"); // the second has its answer
  expect(await attempts(page)).toBe(1);
  for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Skip" }).click();
  await expect(main(page).getByRole("region", { name: "Missed" })).toHaveText(`Missed${second}`);
  await expect(main(page).getByRole("region", { name: "Skipped" }).getByRole("link")).toHaveCount(4);

  await page.reload(); // it has ended
  await expect(main(page).getByRole("button", { name: "Start" }).first()).toBeEnabled();
  await page.getByRole("button", { name: "Start" }).first().click();
  await page.getByRole("button", { name: "Skip" }).click();
  await api.reset({ learnt: ["D"] }); // the lesson has changed
  await page.reload();
  await expect(main(page).getByRole("button", { name: "Start" }).first()).toBeEnabled();
  await page.getByRole("button", { name: "Start" }).first().click();
  await page.getByRole("button", { name: "Skip" }).click();
  await signIn(page, "somebody else");
  await page.reload();
  await expect(main(page).getByRole("button", { name: "Start" }).first()).toBeEnabled();
});

test("an answer of a quiz that a reload cut off moves the review once", async ({ page }) => {
  await realPractice(page);
  // The lesson has this one sign alone that can be scored, so it is the question.
  await page.route("**/api/lessons/alphabet", async (route) => {
    const response = await route.fetch();
    const lesson = await response.json();
    await route.fulfill({ json: { ...lesson, signs: lesson.signs.map((s: { gloss: string }) => ({ ...s, can_score: s.gloss === "A" })) } });
  });
  let lose = true;
  await page.routeWebSocket(/\/ws\/practice/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((message) => {
      if (!lose || !String(message).includes('"type":"result"')) ws.send(message);
    });
  });
  await page.goto("/lessons/alphabet/quiz");
  await page.getByRole("button", { name: "Start" }).first().click();
  await record(page).click();
  await expect.poll(() => attempts(page)).toBe(1);
  const once = await schedule(page, "A");
  lose = false;
  await page.reload();
  await expect(main(page)).toContainText("Question 1 of 1");
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
  expect(await attempts(page)).toBe(2);
  expect(await schedule(page, "A")).toEqual(once);
  await expect(main(page)).toContainText("1 right so far");
});

test("somebody whose sign-in has run out is asked to sign in again, and a newcomer is not", async ({ page, context, consoleErrors }) => {
  await context.clearCookies();
  await page.goto("/");
  await expect(page.getByRole("banner").getByRole("link", { name: /^Sign in/ }).first()).toBeVisible();
  await expect(main(page).getByRole("link", { name: "Start with Fingerspelling A-Z" })).toBeVisible();
  await expect(main(page)).not.toContainText("Your progress is kept.");

  await signIn(page, "developer");
  await page.reload();
  await expect(main(page).getByRole("link", { name: "Start Fingerspelling A-Z" })).toBeVisible();
  await context.clearCookies();
  await page.reload();
  await expect(main(page)).toContainText("You are signed out. Your progress is kept.");
  await expect(main(page).getByRole("link", { name: "Sign in to go on" })).toHaveAttribute("href", "/api/auth/login");
  await expect(main(page).getByRole("link", { name: /^Start/ })).toHaveCount(0);
  forgive(consoleErrors, /401 \(Unauthorized\)/);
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

  // Nor does it move again for practising on: the sign is not due any more.
  await record(page).click();
  await expect.poll(() => attempts(page)).toBe(3);
  expect(await schedule(page, "A")).toEqual(once);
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
  const { promise: held, resolve: deliver } = Promise.withResolvers<void>();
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
  const { promise: held, resolve: arrive } = Promise.withResolvers<void>();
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
  const { promise: held, resolve: answer } = Promise.withResolvers<void>();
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

test.describe("in Singapore", () => {
  test.use({ timezoneId: "Asia/Singapore" });

  test("a sign comes back in the morning of its day, not at the hour it was passed", async ({ page, api }) => {
    await api.reset({ tried: [] });
    await realPractice(page);
    await page.goto("/lessons/alphabet/practice");
    await record(page).click();
    await expect(result(page)).toContainText("Recognised");
    const { next_review_at } = await schedule(page, "A");
    const at = await page.evaluate((next) => new Date(next).toTimeString().slice(0, 8), next_review_at);
    expect(at).toBe("00:00:00");
    await page.goto("/review");
    await expect(main(page)).toContainText("1 sign comes back tomorrow.");
  });
});

test("signs that a new model cannot score are not due, and their reviews wait", async ({ page, api }) => {
  await api.reset({ due: ["D", "GOOD"], tried: ["A"], learnt: ["D", "GOOD"] });
  await page.goto("/");
  await expect(main(page).getByRole("link", { name: "Review 2 signs" })).toBeVisible();
  await api.reset({ due: ["D", "GOOD"], tried: ["A"] });
  const next = /1 sign comes back on \w+ \w+\./;
  await page.goto("/");
  await expect(main(page)).toContainText("1 of 1 practised");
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
  await expect(main(page).getByRole("link", { name: "Review 1 sign" })).toBeVisible();
  await page.goto("/review");
  await expect(main(page)).toContainText("Sign 1 of 1");
});

for (const [when, words] of [["while it is recorded", "Recording: keep signing."], ["in its countdown", "Get the sign ready"]])
test(`an attempt cut short by leaving the page ${when} is not scored`, async ({ page, api }) => {
  await api.reset({ tried: ["A"] });
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  const before = await schedule(page, "A");
  await show(page, "B"); // on the way to the sign
  await leaveOnce(page, words);
  await record(page).click();
  const cut = page.getByRole("main").getByRole("alert");
  await expect(cut.or(result(page))).toBeVisible();
  await expect(cut).toContainText("That attempt was cut short when you left the page.");
  expect(await attempts(page)).toBe(0);
  expect(await schedule(page, "A")).toEqual(before);

  await show(page, "A");
  await returnTo(page);
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
});

const mainButton = (page: Page) => page.locator("main a.bg-accent, main button.bg-accent").filter({ visible: true });

test("the end of a review leads straight on to new signs, once nothing is left to go over", async ({ page, api }) => {
  await api.reset({ due: ["A", "B"] });
  await realPractice(page);
  await page.goto("/review");
  await record(page).click();
  await page.getByRole("button", { name: "Next: B" }).click();
  await record(page).click(); // still signing A
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(main(page).getByRole("link", { name: "Continue Fingerspelling A-Z" })).toBeVisible();
  await expect(mainButton(page)).toHaveText(["Go over it again"]);
  await mainButton(page).click();
  await show(page, "B");
  await record(page).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(mainButton(page)).toHaveText(["Continue Fingerspelling A-Z"]);
  await mainButton(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Learn: C" })).toBeVisible();

  // Every sign tried: there is nothing to go on to.
  await api.reset({ due: ["A"], tried: [..."BCEFGHIJ"] });
  await page.goto("/review");
  await record(page).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(mainButton(page)).toHaveText(["Your progress"]);
  await expect(main(page).getByRole("link", { name: /^(Continue|Start)/ })).toHaveCount(0);
});

test("the end of a lesson leads on to the next one", async ({ page, api }) => {
  await api.reset({ tried: [..."BCEFGHIJ"], learnt: ["GOOD"] });
  await realPractice(page);
  await page.goto("/lessons/alphabet/learn");
  await record(page).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(main(page)).toContainText("You have tried every sign in this lesson that can be scored.");
  await expect(mainButton(page)).toHaveText(["Start Basic words"]);
  await mainButton(page).click();
  await expect(page.getByRole("heading", { level: 1, name: "Learn: GOOD" })).toBeVisible();
});

test("a long review that is stopped sums up what was done", async ({ page, api }) => {
  await api.reset({ due: [..."ABCEFGHIJK"], tried: ["GOOD"], learnt: ["K", "GOOD"] });
  await realPractice(page);
  await page.goto("/review");
  const stop = main(page).getByRole("button", { name: "Stop here" });
  await expect(main(page)).toContainText("Sign 1 of 10");
  await expect(stop).toHaveCount(0); // nothing to sum up yet
  const height = () => main(page).evaluate((e) => e.querySelector("section")!.getBoundingClientRect().top + scrollY);
  const before = await height();
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
  expect(await height()).toBe(before);
  await page.getByRole("button", { name: "Next: B" }).click();
  await record(page).click(); // still signing A
  await expect(result(page)).toContainText("Not recognised yet");
  await page.getByRole("button", { name: "Next: C" }).click();
  await record(page).click(); // under way, and not to be waited for
  await stop.focus();
  await page.keyboard.press("Enter");
  await expect(main(page)).toContainText("1 of 2 signs were recognised.");
  await expect(main(page).getByRole("status").filter({ hasText: "1 of 2" })).toBeFocused();
  await expect(main(page).getByRole("region", { name: "Missed" })).toContainText("B");
  await expect(main(page)).toContainText("9 signs are due for review now.");
  // So much is due that new signs wait, as on the home page.
  await expect(mainButton(page)).toHaveText(["Go over it again"]);
  await expect(main(page).getByRole("link", { name: /^Continue/ })).toHaveCount(0);
  expect(await attempts(page)).toBe(2);
});

test("a lesson left while it loads is there on coming back", async ({ page }) => {
  const { promise: answered, resolve: answer } = Promise.withResolvers<void>();
  await page.route("**/api/lessons/alphabet", async (route) => {
    await answered;
    await route.continue();
  });
  const open = main(page).locator('a[href="/lessons/alphabet"]').last();
  await page.goto("/");
  await open.click();
  await expect(page).toHaveURL(/\/lessons\/alphabet$/);
  await expect(main(page).locator(".animate-shimmer").first()).toBeVisible();
  await page.getByRole("banner").getByRole("link", { name: "Progress" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Your progress" })).toBeVisible();
  await page.waitForTimeout(500); // the page left is drawn once more, out of sight, under an address that names no lesson
  answer();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Fingerspelling A-Z" })).toBeVisible();
});
