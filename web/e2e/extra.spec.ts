import type { Page } from "@playwright/test";

import { expect, realPractice, result, show, signIn, test } from "./test";

/** Attempts at a sign yesterday, for `api.reset`. */
const of = (gloss: string, passed: number, missed: number) =>
  Array.from({ length: passed + missed }, (_, i): [string, number, boolean] => [gloss, 1, i < passed]);
const offer = (page: Page) => page.getByRole("region", { name: "Last 14 days" }).getByRole("link", { name: /^Practise / });
const record = (page: Page) => page.getByRole("button", { name: /^(Record|Try again)/ });

async function schedule(page: Page, gloss: string) {
  const { signs } = await (await page.request.get("/api/progress")).json();
  const { mastery, streak, next_review_at, due } = signs.find((s: { gloss: string }) => s.gloss === gloss);
  return { mastery, streak, next_review_at, due };
}

// The stand-in model has not learnt D.
test("the signs recognised least are practised in one go, and one that is not due keeps its schedule", async ({ page, api }) => {
  await api.reset({ due: ["B"], tried: ["A", "D"], attempts: [...of("A", 2, 4), ...of("B", 1, 5), ...of("C", 5, 0), ...of("D", 0, 5)] });
  await realPractice(page);
  await page.goto("/progress");
  await expect(page.getByText("The installed sign model cannot score D.")).toBeVisible();
  await expect(offer(page)).toHaveText("Practise 2 of these");
  const before = await schedule(page, "A");
  expect(before).toMatchObject({ mastery: 2, due: false });
  await offer(page).click();

  await expect(page.getByText("Sign 1 of 2")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Extra practice: B" })).toBeVisible();
  await expect(page.getByText("One that is not due keeps its mastery and review date")).toBeVisible();
  await show(page, "B");
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
  await page.getByRole("button", { name: "Next: A" }).click();
  await record(page).click(); // still signing B
  await expect(result(page)).toContainText("Not recognised yet");
  expect(await schedule(page, "A")).toEqual(before);
  await show(page, "A");
  await record(page).click();
  await expect(result(page)).toContainText("90% match for A");
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("2 of 2 signs were recognised.")).toBeAttached();

  expect(await schedule(page, "A")).toEqual(before);
  expect(await schedule(page, "B")).toMatchObject({ mastery: 2, due: false }); // it was due, so this was its review
  await page.getByRole("main").getByRole("link", { name: "Your progress" }).last().click();
  await expect(page.getByText("25 attempts on 2 days.")).toBeVisible();
});

test("with nothing to pick out it is not offered, and its page says why", async ({ page, api }) => {
  for (const [attempts, why] of [
    [of("A", 0, 4), "Signs are compared once they have 5 attempts in these 14 days."],
    [of("A", 5, 0), "None: every sign with at least 5 attempts was recognised each time."],
    [of("D", 0, 5), "The installed sign model cannot score"],
  ] as const) {
    await api.reset({ tried: ["A"], attempts: [...attempts] });
    await page.goto("/progress");
    await expect(page.getByRole("region", { name: "Last 14 days" }).getByText(why)).toBeVisible();
    await expect(offer(page)).toHaveCount(0);
    await page.goto("/progress/practice");
    await expect(page.getByText("No signs to pick out for now.")).toBeVisible();
    await expect(page.getByText(why)).toBeVisible();
  }
});

test("it needs a sign-in, and stores nothing for whoever signs in since", async ({ page, api, consoleErrors }) => {
  await api.reset({ tried: ["A"], attempts: of("A", 1, 4) });
  await realPractice(page);
  await page.goto("/progress");
  await expect(offer(page)).toHaveText("Practise A");
  await expect(page.getByRole("link", { name: "Your account: Local developer" })).toBeVisible();
  await signIn(page, "somebody else");
  await page.goto("/progress/practice");
  await expect(page.getByText("No signs to pick out for now.")).toBeVisible(); // theirs, of which there are none

  await signIn(page, "developer");
  await page.reload();
  await expect(record(page)).toBeEnabled();
  await signIn(page, "somebody else");
  await page.context().setOffline(true);
  await expect(page.getByText("Connection lost. Reconnecting…")).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.getByRole("alert").filter({ hasText: "Somebody else has signed in" })).toBeVisible();
  expect((await (await page.request.get("/api/me/stored")).json()).attempts).toBe(0);

  await page.context().clearCookies();
  await page.reload();
  await expect(page.getByText("practise the signs recognised least often")).toBeVisible();
  consoleErrors.length = 0; // requests made while offline or signed out
});
