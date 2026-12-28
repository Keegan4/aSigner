import type { Page } from "@playwright/test";

import { expect, realPractice, result, test } from "./test";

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
  await expect(page.getByRole("link", { name: "Browse lessons" })).toBeVisible();

  await api.reset({ tried: [..."ABCEFGHI"], due: ["J"] });
  await page.goto("/lessons/alphabet");
  await page.getByRole("link", { name: "Continue" }).click();
  await expect(page.getByText("Sign 1 of 1")).toBeVisible();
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
  await expect(page.getByRole("link", { name: "Start", exact: true })).toHaveCount(0);
  await expect(page.locator("main a.bg-accent").filter({ visible: true })).toHaveText(["Sign in with Google"]);
  await page.goto("/lessons/alphabet/learn");
  await expect(page.getByRole("main")).toContainText("learn step by step and keep your progress");
  expect(consoleErrors.filter((e) => !e.includes("401 (Unauthorized)"))).toEqual([]);
  consoleErrors.length = 0;
});
