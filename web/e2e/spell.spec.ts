import type { Page } from "@playwright/test";

import { expect, realPractice, result, show, test } from "./test";

const letters = (page: Page) => page.getByRole("list", { name: "Letters of the word" }).getByRole("listitem");
const button = (page: Page, name: string) => page.getByRole("button", { name });

// The stand-in model has learnt A to J without D, and the fake camera shows A, B or C.
test("a word is spelt letter by letter, a doubled one too, and never leaves the browser", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (r) => sent.push(`${r.url()} ${r.postData() ?? ""}`));
  page.on("websocket", (socket) => socket.on("framesent", ({ payload }) => typeof payload === "string" && sent.push(payload)));
  await realPractice(page);
  await page.goto("/lessons/alphabet");
  await page.getByRole("link", { name: "Spell a word" }).click();
  const word = page.getByLabel("Your word or name");
  await word.fill("dab");
  await word.press("Enter");
  await expect(page.getByText("The sign model cannot score D yet.")).toBeVisible();
  await word.fill("abb");
  await word.press("Enter");

  await expect(page.getByText("Letter 1 of 3")).toBeVisible();
  await expect(letters(page)).toHaveText(["A", "B", "B"]);
  await button(page, "Record").click();
  await expect(page.getByText("Letter 2 of 3")).toBeVisible(); // by itself
  await expect(letters(page)).toHaveText(["A: recognised", "B", "B"]);
  await button(page, "Record").click(); // still showing A
  await expect(result(page)).toContainText("Not recognised yet");
  await show(page, "B");
  await button(page, "Try again").click();
  await expect(page.getByText("Letter 3 of 3")).toBeVisible();
  await expect(result(page)).toHaveCount(0); // the first B's result is not this one's
  await button(page, "Record").click();
  await expect(page.getByText("3 of 3 letters were recognised.")).toBeAttached();

  expect(sent.filter((s) => s.includes('"sign_id"'))).toHaveLength(4);
  expect(sent.filter((s) => /\b(abb|dab)\b/i.test(s))).toEqual([]);
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }))).not.toMatch(/abb/i);
  await page.goto("/progress");
  await expect(page.getByText("4 attempts on 1 day. 3 recognised (75%).")).toBeVisible();
});

test("words to pick from have only letters that can be scored, and a letter can be skipped", async ({ page }) => {
  await page.goto("/lessons/alphabet/spell");
  await expect(page.getByRole("region", { name: "Or pick one" }).getByRole("button")).toHaveText(["BAG", "ICE"]);
  await button(page, "ICE").click();
  await expect(letters(page)).toHaveText(["I", "C", "E"]);
  await button(page, "Change word").click();
  await button(page, "BAG").click();
  await button(page, "Skip").click();
  await expect(letters(page)).toHaveText(["B: skipped", "A", "G"]);
  await button(page, "Skip").click();
  await button(page, "Skip").click();
  await expect(page.getByText("0 of 3 letters were recognised.")).toBeAttached();
  await button(page, "Go over these 3 again").click();
  await expect(page.getByText("Letter 1 of 3")).toBeVisible();
  await button(page, "Change word").click();
  await expect(button(page, "Start spelling")).toBeVisible();

  await page.goto("/lessons/basic-words");
  await expect(page.getByRole("link", { name: "Practise this lesson" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Spell a word" })).toHaveCount(0);
  await page.goto("/lessons/basic-words/spell");
  await expect(page.getByText("There are no letters to spell with here.")).toBeVisible();
});
