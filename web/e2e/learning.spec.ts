import type { Page } from "@playwright/test";

import { expect, forgive, realPractice, result, show, test } from "./test";

/** Has exactly these signs of a lesson come with a demonstration, whatever the lessons themselves say. */
async function demonstrate(page: Page, lesson: string, glosses: string[]) {
  await page.route(`**/api/lessons/${lesson}`, async (route) => {
    const answer = await (await route.fetch()).json();
    for (const sign of answer.signs) sign.demo_path = glosses.includes(sign.gloss) ? "/demo.mp4" : null;
    await route.fulfill({ json: answer });
  });
  await page.route("**/demo.mp4", (route) => route.fulfill({ contentType: "video/mp4", body: "" }));
}

test("home shows the lessons, what is due, and leads to practice", async ({ page, api }) => {
  await api.reset({ due: ["A", "B"] });
  await page.goto("/");
  await expect(page.getByRole("link", { name: /review/i }).first()).toBeVisible();
  await page.getByRole("link", { name: "Fingerspelling A-Z", exact: true }).click();
  await expect(page).toHaveURL(/\/lessons\/alphabet$/);
  await expect(page.getByRole("heading", { level: 1, name: "Fingerspelling A-Z" })).toBeVisible();
  await page.getByRole("main").getByRole("link", { name: /practi[sc]e/i }).first().click();
  await expect(page).toHaveURL(/\/practice/);
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
});

test("a practice attempt is recorded, scored and can be repeated", async ({ page }) => {
  await page.goto("/lessons/alphabet/practice");
  await page.getByRole("button", { name: "Record" }).click();
  await expect(page.getByText("Recording: keep signing.")).toBeVisible();
  await expect(result(page)).toContainText("Recognised");
  await expect(page.getByRole("meter", { name: /^Match for/ })).toHaveAttribute("aria-valuetext", "95%");

  await show(page, null);
  await expect(page.getByText("No hand in view yet.")).toBeHidden(); // only said before an attempt
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No hand in view yet.")).toBeVisible();
  await expect(result(page)).toContainText("Not recognised yet");
  await expect(page.getByText("No clear sign was seen.")).toBeVisible();
});

test("a review goes through every sign that is due and ends in a summary", async ({ page, api }) => {
  await api.reset({ due: ["C", "A", "B"] });
  await page.goto("/progress");
  await page.getByRole("link", { name: "Start review" }).click();

  await expect(page.getByText("Sign 1 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("Recognised");
  await page.getByRole("button", { name: /^Next: / }).click();

  await expect(page.getByText("Sign 2 of 3")).toBeVisible();
  await show(page, null);
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("Not recognised yet");
  await page.getByRole("button", { name: /^Next: / }).click();

  await expect(page.getByText("Sign 3 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Skip" }).click();

  await expect(page.getByText("1 of 3 signs were recognised.")).toBeAttached();
  await expect(page.getByRole("region", { name: "Recognised" }).getByRole("link")).toHaveText(["C"]);
  await expect(page.getByRole("region", { name: "Missed" }).getByRole("link")).toHaveText(["A"]);
  await expect(page.getByRole("region", { name: "Skipped" }).getByRole("link")).toHaveText(["B"]);
  await page.getByRole("button", { name: "Go over these 2 again" }).click();
  await expect(page.getByText("Sign 1 of 2")).toBeVisible();
});

test("a quiz can be retried with the signs that were missed or skipped", async ({ page }) => {
  await page.goto("/lessons/alphabet/quiz");
  await page.getByRole("button", { name: "Start" }).first().click();
  await expect(page.getByText("Question 1 of 5")).toBeVisible();
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("Recognised");
  await page.getByRole("button", { name: "Next question" }).click();

  await expect(page.getByText("Question 2 of 5")).toBeVisible();
  await show(page, null);
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("Not recognised yet");
  await page.getByRole("button", { name: "Next question" }).click();
  for (const question of [3, 4, 5]) {
    await expect(page.getByText(`Question ${question} of 5`)).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
  }

  await expect(page.getByText("You got 1 of 5.")).toBeAttached();
  await expect(page.getByRole("region", { name: "Missed" }).getByRole("link")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Skipped" }).getByRole("link")).toHaveCount(3);
  await page.getByRole("button", { name: "Go over these 4 again" }).click();
  await expect(page.getByText("Question 1 of 4")).toBeVisible();
});

test("progress shows the attempts of the last two weeks and the signs recognised least", async ({ page, api }) => {
  const of = (gloss: string, daysAgo: number, passed: number, missed: number) => [
    ...Array<[string, number, boolean]>(passed).fill([gloss, daysAgo, true]),
    ...Array<[string, number, boolean]>(missed).fill([gloss, daysAgo, false]),
  ];
  await api.reset({
    due: ["A"],
    attempts: [...of("A", 0, 4, 1), ...of("B", 2, 1, 5), ...of("C", 2, 0, 4), ...of("D", 20, 0, 9)],
  });
  await page.goto("/progress");
  const recent = page.getByRole("region", { name: "Last 14 days" });
  await expect(recent.getByText("15 attempts on 2 days. 5 recognised (33%).")).toBeVisible();
  await expect(recent.getByRole("listitem")).toHaveText([/^B.*1 of 6$/, /^A.*4 of 5$/]);

  await recent.getByText("Show as a table").click();
  const rows = recent.getByRole("table", { name: "Attempts per day" }).getByRole("row");
  await expect(rows).toHaveCount(15);
  await expect(rows.last()).toHaveText(/5480%$/); // 5 attempts, 4 recognised, 80%

  await recent.getByRole("link", { name: "B", exact: true }).click();
  await expect(page).toHaveURL(/\/lessons\/alphabet\/practice\?/);

  await api.reset({ due: ["A"] });
  await page.goto("/progress");
  await expect(recent.getByText("No attempts in the last 14 days.")).toBeVisible();
});

// The stand-in model has learnt letters alone, and this lesson has none.
test("a quiz that the model cannot score says why it cannot be started", async ({ page }) => {
  await page.goto("/lessons/basic-words/quiz");
  const card = (name: string) => page.locator("main:visible div").filter({ has: page.getByRole("heading", { level: 2, name }) }).last();
  await expect(card("Make the sign").getByRole("button", { name: "Start" })).toBeDisabled();
  await expect(card("Make the sign")).toContainText("The installed sign model has not learnt any sign in this lesson.");
  await page.goto("/lessons/alphabet/quiz");
  await expect(card("Make the sign").getByRole("button", { name: "Start" })).toBeEnabled();
  await expect(card("Make the sign")).not.toContainText("The installed sign model");
  // Nothing is said of the quiz that needs demonstrations where there are none.
  await demonstrate(page, "alphabet", []);
  await page.reload();
  await expect(card("Make the sign").getByRole("button", { name: "Start" })).toBeEnabled();
  await expect(page.getByRole("heading", { name: "Name the sign" })).toHaveCount(0);
});

test("with demonstrations a lesson shows each once, and says once what there is not", async ({ page }) => {
  await demonstrate(page, "alphabet", ["A", "B"]);
  await page.goto("/lessons/alphabet");
  await expect(page.locator("main:visible").getByLabel("Demonstration of B")).toBeVisible();
  await expect(page.locator("main:visible").getByLabel(/^Demonstration of/)).toHaveCount(2);
  await expect(page.getByText("No demonstration yet.")).toHaveCount(24);
  await expect(page.getByText(/^Descriptions await review/)).toHaveCount(1);
  await expect(page.getByRole("main").getByRole("link", { name: /Sign Bank/ })).toHaveCount(1); // the letters share a page of it
  await demonstrate(page, "basic-words", ["GOOD"]);
  await page.goto("/lessons/basic-words");
  await expect(page.locator("main:visible").getByLabel("Demonstration of GOOD")).toBeVisible();
  await expect(page.getByRole("link", { name: "Sign Bank entry for GOOD" })).toBeVisible();
});

test("the quiz shows a new demonstration for each question, with the answers in view", async ({ page }) => {
  await demonstrate(page, "alphabet", [..."ABCEFG"]);
  await page.goto("/lessons/alphabet/quiz");
  await page.getByRole("button", { name: "Start" }).last().click();
  const shown = await page.getByLabel("Demonstration of this sign").elementHandle();
  await expect(page.locator("main:visible").getByRole("button", { name: /^[A-Z]$/ }).last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("1");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Question 2 of 5")).toBeVisible();
  expect(await shown!.evaluate((e) => e.isConnected)).toBe(false); // or the last sign would stay until this one has loaded
});

test("a missing sign model is said before anyone makes a sign", async ({ page }) => {
  await realPractice(page);
  const missing = page.getByText("No working sign model was found");
  await page.goto("/lessons/alphabet/practice");
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
  await expect(missing).toHaveCount(0);
  await page.route("**/api/lessons/alphabet", async (route) => {
    const lesson = await (await route.fetch()).json();
    for (const sign of lesson.signs) sign.can_score = null;
    await route.fulfill({ json: lesson });
  });
  await page.reload();
  await expect(missing).toBeVisible();
});

test("on a phone nothing is left empty under Try again", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/lessons/alphabet/practice");
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("Recognised");
  const again = (await page.getByRole("button", { name: "Try again" }).boundingBox())!;
  const below = (await page.getByText("Keep going", { exact: true }).boundingBox())!;
  expect(below.y - again.y - again.height).toBeLessThan(32);
});

test("the end of a few signs names their lesson", async ({ page }) => {
  await page.goto("/lessons/alphabet/learn");
  for (let i = 1; i <= 5; i++) {
    await expect(page.getByText(`Sign ${i} of 5`)).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
  }
  await expect(page.getByText("0 of 5 signs were recognised.")).toBeAttached();
  await expect(page.getByRole("main").getByText("Fingerspelling A-Z")).toBeVisible();
});

test("a sign that cannot be scored says so before the camera is asked for, and leads on to one that can", async ({ page }) => {
  await page.goto("/lessons/alphabet/practice");
  const picker = page.getByRole("main").getByRole("combobox");
  await picker.selectOption({ label: "D (not scored yet)" });
  await expect(page.getByText("This sign cannot be scored yet")).toBeVisible();
  await expect(page.getByTestId("fake-camera")).toHaveCount(0);
  await page.getByRole("button", { name: "Practise E" }).click();
  await expect(page.locator("main:visible")).toBeFocused();
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
  await page.getByRole("button", { name: "Record" }).click();
  await page.getByRole("button", { name: "Next: F" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Practise: F" })).toBeVisible();
  await expect(page.locator("main:visible")).toBeFocused();
  await picker.selectOption({ label: "C" });
  await expect(page.getByRole("heading", { level: 1, name: "Practise: C" })).toBeVisible(); // or N goes on from E
  await page.keyboard.press("n"); // past D
  await expect(page.getByRole("heading", { level: 1, name: "Practise: E" })).toBeVisible();
});

test("what the model has not learnt is said of that sign alone", async ({ page, api }) => {
  await api.reset({ due: ["D", "A"], learnt: ["D"] });
  await realPractice(page);
  await page.goto("/review");
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
  await api.reset({ due: ["D", "A"] }); // another model, which has not learnt D
  await page.getByRole("button", { name: "Record" }).click();
  const unlearnt = page.getByText("has not learnt this sign yet");
  await expect(unlearnt).toBeVisible();
  await page.getByRole("button", { name: "Next: A" }).first().click();
  await expect(page.getByText("Sign 2 of 2")).toBeVisible();
  await expect(unlearnt).toHaveCount(0);
});

test("a letter leads to where it can be seen, from the lesson and from its practice", async ({ page }) => {
  const chart = "https://blogs.ntu.edu.sg/sgslsignbank/alphabet/";
  await page.goto("/lessons/alphabet");
  await expect(page.getByRole("main").getByRole("link", { name: /^SgSL Sign Bank/ })).toHaveAttribute("href", chart);
  await page.getByRole("link", { name: "Practise B" }).click();
  await expect(page.getByRole("link", { name: /^See it in the SgSL Sign Bank/ })).toHaveAttribute("href", chart);
});

test("a wrong address leads back to the lessons", async ({ page, consoleErrors }) => {
  await page.goto("/no-such-page");
  await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  await expect(page).toHaveTitle("Page not found · aSigner");
  await page.getByRole("main").getByRole("link", { name: "Browse lessons" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Learn Singapore Sign Language" })).toBeVisible();
  forgive(consoleErrors, /404 \(Not Found\)/);
});
