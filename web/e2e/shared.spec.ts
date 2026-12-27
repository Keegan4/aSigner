import path from "node:path";

import type { Page } from "@playwright/test";

import { expect, realPractice, result, signIn, test } from "./test";

// A page is open for one person when another signs in, in another tab of the same
// browser. What the page does next must not be done as that other person.

const stored = async (page: Page) => (await page.request.get("/api/me/stored")).json();
const told = (page: Page) => page.getByRole("alert").filter({ hasText: "Somebody else has signed in" });

/** The connection drops and comes back by itself, as on a train. */
async function blip(page: Page) {
  await page.context().setOffline(true);
  await expect(page.getByText("Connection lost. Reconnecting…")).toBeVisible();
  await page.context().setOffline(false);
}

async function reload(page: Page) {
  await page.getByRole("button", { name: "Reload the page" }).click();
  await expect(page.getByRole("link", { name: "Your account: Somebody else" })).toBeVisible();
  await expect(told(page)).toHaveCount(0);
}

test("practice is never stored for whoever signs in since", async ({ page, consoleErrors }) => {
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  const record = page.getByRole("button", { name: "Record" });
  await expect(record).toBeEnabled();
  await signIn(page, "somebody else");
  await blip(page);
  await expect(told(page).or(record.and(page.locator(":enabled")))).toBeVisible();
  if (await record.isVisible()) {
    await record.click();
    await expect(result(page)).toBeVisible();
  }
  expect((await stored(page)).attempts).toBe(0);
  await reload(page);
  await expect(record).toBeEnabled();
  consoleErrors.length = 0; // requests made while offline
});

test("live translations are never stored for whoever signs in since", async ({ page, consoleErrors }) => {
  await page.goto("/translations");
  await expect(page.getByRole("link", { name: "Your account: Local developer" })).toBeVisible();
  await signIn(page, "somebody else");
  await page.getByRole("link", { name: "Translate", exact: true }).first().click(); // no page load
  const end = page.getByRole("button", { name: "End sentence" });
  await expect(told(page).or(end.and(page.locator(":enabled")))).toBeVisible();
  if (await end.isVisible()) {
    await end.click();
    await expect(page.getByText("A sentence.").first()).toBeVisible();
  }
  expect((await stored(page)).translations).toBe(0);
  await reload(page);
  await expect(end).toBeEnabled();
  expect(consoleErrors).toEqual([]);
});

test("a video's sentences are never stored for whoever signs in since", async ({ page, consoleErrors }) => {
  await page.goto("/translate/video");
  await page.getByLabel("Video file").setInputFiles(path.join(__dirname, "clip.webm"));
  await page.getByRole("switch", { name: "Save sentences to my history" }).press("Space");
  await signIn(page, "somebody else");
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect(told(page).or(page.getByRole("button", { name: "Translate again" }))).toBeVisible();
  expect((await stored(page)).translations).toBe(0);
  await reload(page);
  expect(consoleErrors).toEqual([]);
});

test("past translations are neither said to be deleted nor mixed with those of whoever signs in since", async ({
  page,
  api,
  consoleErrors,
}) => {
  await api.reset({ translations: 60 });
  await page.goto("/translations");
  const rows = page.getByRole("main").getByRole("listitem").filter({ has: page.getByRole("time") });
  await expect(rows).toHaveCount(50);
  await signIn(page, "somebody else");
  await page.getByRole("button", { name: "Delete translation: Sentence 59.", exact: true }).click();
  await page.getByRole("button", { name: "Yes, delete translation: Sentence 59." }).click();
  await expect(told(page).or(page.getByText("Translation deleted."))).toBeVisible();
  await expect(rows).toHaveCount(50); // it is still there, and so is said to be
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.getByRole("button", { name: "Load more" })).toBeEnabled();
  await expect(told(page)).toBeVisible();
  await reload(page);
  await expect(page.getByText("No translations yet.")).toBeVisible();
  await signIn(page, "developer");
  expect((await stored(page)).translations).toBe(60);
  expect(consoleErrors.filter((e) => !/409 \(Conflict\)/.test(e))).toEqual([]);
  consoleErrors.length = 0;
});
