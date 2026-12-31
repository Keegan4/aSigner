import type { Page } from "@playwright/test";

import { expect, forgive, realPractice, result, test } from "./test";

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });

async function skip(page: Page, ...glosses: string[]) {
  for (const gloss of glosses) {
    await expect(heading(page, `Learn: ${gloss}`)).toBeVisible();
    await page.getByRole("button", { name: "Skip" }).click();
  }
}

// The stand-in model has not learnt D, which the lesson has between C and E.
test("a learner is led through a lesson, five signs at a time", async ({ page }) => {
  const main = (name: string) => page.locator("main button.bg-accent").filter({ hasText: name });
  await realPractice(page);
  await page.goto("/");
  await page.getByRole("link", { name: "Start Fingerspelling A-Z" }).click();

  await expect(page.getByText("Sign 1 of 5")).toBeVisible();
  await expect(heading(page, "Learn: A")).toBeVisible();
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("Recognised");
  await expect(main("Next: B")).toBeVisible();
  await expect(main("Try again")).toHaveCount(0);
  await page.getByRole("button", { name: "Next: B" }).click();
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("Not recognised yet"); // still showing A
  await expect(main("Try again")).toBeVisible();
  await expect(main("Next: C")).toHaveCount(0);
  await page.getByRole("button", { name: "Next: C" }).click();
  await skip(page, "C", "E", "F");

  await expect(page.getByText("1 of 5 signs were recognised.")).toBeAttached();
  await page.getByRole("button", { name: "Next 5 signs" }).click();
  // What was missed comes back, then signs not seen yet; those skipped wait.
  await skip(page, "B", "G", "H", "I", "J");
  await page.getByRole("button", { name: /^Next \d/ }).click();
  await skip(page, "B", "C");

  await page.goto("/");
  await page.getByRole("link", { name: "Continue Fingerspelling A-Z" }).click();
  await expect(heading(page, "Learn: B")).toBeVisible();
});

test("a lesson that is done says so, and leaves the signs that cannot be scored", async ({ page, api }) => {
  await api.reset({ tried: [..."ABCEFGHIJ"] });
  await page.goto("/lessons/alphabet");
  await expect(page.getByText("You have tried every sign here that can be scored.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue" })).toHaveCount(0);
  const sign = (name: string) => page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(sign("D")).toContainText("Not scored yet");
  await expect(sign("C")).not.toContainText("Not scored yet");
  await page.goto("/lessons/alphabet/learn");
  await expect(page.getByText("Nothing left to do here for now.")).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Lessons" })).toBeVisible();
  await expect(page.getByRole("main").filter({ visible: true })).toContainText(/Nothing is due now\. 9 signs come back on \w+ \w+\. You can still translate/);
  await expect(page.getByRole("main").filter({ visible: true }).getByRole("link", { name: /^(Browse|Start|Continue|Practise)/ })).toHaveCount(0);

  await api.reset({ tried: [..."ABCEFGHI"], due: ["J"] });
  await page.goto("/lessons/alphabet");
  await page.getByRole("link", { name: "Continue" }).click();
  await expect(page.getByText("Sign 1 of 1")).toBeVisible();
});

test("the last sign of a lesson says that it was, and every page counts the lesson as complete", async ({ page, api }) => {
  await api.reset({ tried: [..."BCEFGHIJ"] });
  await realPractice(page);
  await page.goto("/lessons/alphabet/learn");
  await page.getByRole("button", { name: "Record" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  const main = page.getByRole("main").filter({ visible: true });
  await expect(main).toContainText("You have tried every sign in this lesson that can be scored.");
  await page.goto("/");
  await expect(main).toContainText("17 of its signs cannot be scored yet.");
  await expect(main).toContainText("9 of 9 practised");
  await expect(main).not.toContainText("0 of 0");
  await page.goto("/progress");
  await expect(main.locator("dl")).toContainText("9 of 9");
  await expect(main).toContainText("41 more signs in the lessons cannot be scored yet, and are not counted here.");
  await expect(main).toContainText("9 of 9 practised");
});

test("once more is due than a session holds, the review comes before new signs", async ({ page, api }) => {
  const first = page.locator("main a.bg-accent").filter({ visible: true });
  await api.reset({ due: [..."ABCEF"] });
  await page.goto("/");
  await expect(first).toHaveText(["Continue Fingerspelling A-Z"]);
  await api.reset({ due: [..."ABCEFG"] });
  await page.goto("/");
  await expect(first).toHaveText(["Review 6 signs"]);
  await expect(page.getByRole("link", { name: "Continue Fingerspelling A-Z" })).toBeVisible();
});

test("the end of a session says what is due now, and not only when others come back", async ({ page, api }) => {
  const main = page.getByRole("main").filter({ visible: true });
  await realPractice(page);
  await api.reset({ due: ["A", "B"], tried: ["C"] });
  await page.goto("/review");
  await page.getByRole("button", { name: "Record" }).click();
  await page.getByRole("button", { name: "Next: B" }).click();
  await page.getByRole("button", { name: "Record" }).click(); // the camera still sees A
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(main).toContainText("1 sign is due for review now.");
  await expect(main).not.toContainText("come back");

  await api.reset({ due: ["GOOD"], learnt: ["GOOD"], tried: [..."BCEFGHIJ"] });
  await page.goto("/lessons/alphabet/learn");
  await page.getByRole("button", { name: "Record" }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(main).toContainText("1 sign is due for review now.");
  await main.getByRole("link", { name: "Start review" }).click();
  await expect(main).toContainText("Review: GOOD");
});

// The stand-in model has learnt letters alone, and this lesson has none.
test("a lesson of which the model knows nothing says that it cannot be scored yet", async ({ page, api }) => {
  await api.reset({ tried: ["HOME"] }); // with an earlier model
  await page.goto("/lessons/basic-words/learn");
  await expect(page.getByText("These signs cannot be scored yet.")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("You have tried every sign");
  await page.getByRole("link", { name: "Back to lesson" }).click();
  await expect(page.getByText("Not scored yet").first()).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("You have tried every sign");
});

test("signed out, a lesson can be read and learning asks to sign in", async ({ page, context, consoleErrors }) => {
  await context.clearCookies();
  await page.goto("/");
  await page.getByRole("link", { name: "Start with Fingerspelling A-Z" }).click();
  await expect(page.getByRole("link", { name: "Practise this lesson" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Start/ })).toHaveCount(0);
  await expect(page.locator("main a.bg-accent").filter({ visible: true })).toHaveText(["Sign in with Google"]);
  await page.goto("/lessons/alphabet/learn");
  await expect(page.getByRole("main")).toContainText("learn step by step and keep your progress");
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("signing in from the lesson that Start led to goes on to its first sign, and only once", async ({ page, context, consoleErrors }) => {
  await context.clearCookies();
  await page.goto("/");
  await page.getByRole("link", { name: "Start with Fingerspelling A-Z" }).click();
  const link = page.getByRole("main").getByRole("link", { name: "Sign in with Google" });
  await expect(link).toBeVisible();
  // The local sign-in goes by the same rule about where it leads back to (server/tests/test_sign_in_back.py).
  await link.evaluate((a: HTMLAnchorElement) => (a.href = "/api/auth/dev-login"));
  await link.click();
  await expect(page).toHaveURL(/\/lessons\/alphabet\/learn$/);
  await expect(page.getByText("Sign 1 of 5")).toBeVisible();
  await page.getByRole("link", { name: "Back to lesson" }).click();
  await expect(page.getByRole("link", { name: /^Start/ })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/lessons\/alphabet$/);
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});
