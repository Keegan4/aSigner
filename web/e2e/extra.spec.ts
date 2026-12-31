import type { Page } from "@playwright/test";

import { expect, realPractice, record, result, schedule, show, signIn, test } from "./test";

/** Attempts at a sign yesterday, for `api.reset`. */
const of = (gloss: string, passed: number, missed: number) =>
  Array.from({ length: passed + missed }, (_, i): [string, number, boolean] => [gloss, 1, i < passed]);
const offer = (page: Page) => page.getByRole("region", { name: "Last 14 days" }).getByRole("link", { name: /^Practise / });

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

/** Misses of a sign yesterday that were read as another. */
const readAs = (gloss: string, other: string, times: number) =>
  Array.from({ length: times }, (): [string, number, boolean, string] => [gloss, 1, false, other]);

test("a sign read as the same other one again and again is practised in turn with it", async ({ page, api }) => {
  await api.reset({ tried: ["A", "B"], attempts: [...of("A", 3, 0), ...of("B", 4, 1)] });
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  const together = page.getByRole("link", { name: "Practise A and B in turn" });
  await show(page, "B");
  await record(page).click();
  await expect(result(page)).toContainText("It looked more like B.");
  await expect(result(page)).not.toContainText("before");
  await expect(together).toHaveCount(0);
  await record(page).click();
  await expect(result(page)).toContainText("It looked more like B. So did the try before.");
  await expect(together).toBeVisible();

  await page.goto("/progress");
  const recent = page.getByRole("region", { name: "Last 14 days" });
  await expect(recent.getByRole("listitem").filter({ hasText: "3 of 5" })).toContainText("Looked more like B 2 times.");
  await expect(recent.getByText(/^Looked more like/)).toHaveCount(1); // of B it is not known what it was read as
  const before = { A: await schedule(page, "A"), B: await schedule(page, "B") };
  expect(before.B).toMatchObject({ mastery: 2, due: false });
  await together.click();

  await expect(page.getByRole("heading", { level: 1, name: "In turn: A" })).toBeVisible();
  await expect(page.getByText("A and B, twice each.")).toBeVisible();
  await show(page, "A");
  await record(page).click();
  await expect(result(page)).toContainText("90% match for A");
  await page.getByRole("button", { name: "Next: B" }).click();
  await expect(page.getByText("Sign 2 of 4")).toBeFocused();
  await record(page).click(); // still signing A
  await expect(result(page)).toContainText("It looked more like A.");
  await expect(page.getByRole("link", { name: /in turn$/ })).toHaveCount(0); // it is being done

  // A session under way is still there after a look elsewhere.
  await page.getByRole("link", { name: "Camera check" }).first().click();
  await expect(page).toHaveURL(/check/);
  await page.goBack();
  await expect(page.getByText("Sign 2 of 4")).toBeVisible();
  for (const [sign, next] of [["B", "Next: A"], ["A", "Next: B"], ["B", "Finish"]] as const) {
    await show(page, sign);
    await record(page).click();
    await expect(result(page)).toContainText(`90% match for ${sign}`);
    await page.getByRole("button", { name: next }).click();
  }
  await expect(page.getByText("4 of 4 signs were recognised.")).toBeAttached();
  expect(await schedule(page, "B")).toEqual(before.B); // extra practice, as it was not due
  expect((await schedule(page, "A")).mastery).toBe(1); // it was due, so this was its review
});

test("misses the sign model makes by itself are said to be so", async ({ page, api }) => {
  await api.reset({ tried: ["C"], attempts: [...readAs("C", "B", 2), ...of("C", 3, 0)] });
  const weak = "The sign model is weak at C: it misread 8 of 20 clips in its own test.";
  await page.goto("/progress");
  await expect(page.getByText(weak)).toBeVisible();
  await expect(page.getByText(/^Looked more like/)).toHaveCount(0);

  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  await page.getByRole("main").getByRole("combobox").selectOption({ label: "C" });
  await show(page, "B");
  await record(page).click();
  await expect(result(page)).toContainText("So did the 2 tries before.");
  await expect(result(page)).toContainText(weak);
  await show(page, "C");
  await record(page).click();
  await expect(result(page)).toContainText("90% match for C");
  await expect(result(page)).not.toContainText(weak); // it did well enough this time
});

test("two signs that cannot be practised in turn say so", async ({ page }) => {
  await page.goto("/lessons/alphabet");
  const { signs } = await (await page.request.get("/api/lessons/alphabet")).json();
  const id = (gloss: string) => signs.find((s: { gloss: string }) => s.gloss === gloss).id;
  for (const pair of [`${id("A")}-${id("D")}`, `${id("A")}-99999`, "nonsense"]) {
    await page.goto(`/progress/practice/${pair}`);
    await expect(page.getByText("These signs cannot be practised in turn.")).toBeVisible();
  }
});

test("going over some of two signs in turn again does not say that it is both, twice each", async ({ page }) => {
  const { signs } = await (await page.request.get("/api/lessons/alphabet")).json();
  const id = (gloss: string) => signs.find((s: { gloss: string }) => s.gloss === gloss).id;
  await realPractice(page);
  await page.goto(`/progress/practice/${id("A")}-${id("B")}`);
  await expect(page.getByText("A and B, twice each.")).toBeVisible();
  await show(page, "C");
  for (const [sign, tried, next] of [["A", true, "Next: B"], ["B", false, ""], ["A", true, "Next: B"], ["B", true, "Finish"]] as const) {
    await expect(page.getByRole("heading", { level: 1, name: `In turn: ${sign}` })).toBeVisible();
    if (!tried) {
      await page.getByRole("button", { name: "Skip" }).click();
      continue;
    }
    if (next === "Finish") await show(page, "B");
    await record(page).click();
    await expect(result(page)).toContainText(next === "Finish" ? "Recognised" : "Not recognised yet");
    await page.getByRole("button", { name: next }).click();
  }
  await page.getByRole("button", { name: "Go over these 3 again" }).click();
  await expect(page.getByText("Sign 1 of 3")).toBeVisible();
  await expect(page.getByText("twice each")).toHaveCount(0);
});
