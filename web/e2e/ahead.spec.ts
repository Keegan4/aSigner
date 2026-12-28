import type { Page } from "@playwright/test";

import { TRACKING_FILES } from "../src/lib/trackingAhead";
import { expect, test } from "./test";

// That the real tracker then finds the files in the browser's cache is not covered here: the
// camera is made up, and Playwright turns the cache off for what it answers itself.
test.use({ saveData: false });

const START = "Start"; // the link to the guided lesson, on both pages

/** Notes what is asked for, answers with next to nothing, and can keep one file on its way. */
async function trackingFiles(page: Page, held?: string) {
  const asked: string[] = [];
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname.startsWith("/mediapipe/") || url.hostname === "storage.googleapis.com",
    async (route) => {
      const url = new URL(route.request().url());
      asked.push(TRACKING_FILES.find((file) => url.href.endsWith(file)) ?? url.href);
      if (asked.at(-1) === held) await released;
      await route.fulfill({ body: "x", headers: { "Access-Control-Allow-Origin": "*" } });
    },
  );
  return { asked, release };
}

/** Longer than a page waits before it fetches anything ahead. */
const wait = (page: Page) => page.waitForTimeout(2500);

test("a lesson fetches the hand tracker ahead, one file after another and only once", async ({ page }) => {
  const { asked, release } = await trackingFiles(page, TRACKING_FILES[1]);
  await page.goto("/lessons/alphabet");
  await expect.poll(() => asked).toEqual(TRACKING_FILES.slice(0, 2));
  await wait(page);
  expect(asked).toEqual(TRACKING_FILES.slice(0, 2));
  release();
  await expect.poll(() => asked).toEqual(TRACKING_FILES);

  await page.getByRole("main").getByRole("link", { name: "Lessons" }).click();
  await expect(page.getByRole("link", { name: START })).toBeVisible();
  await wait(page);
  expect(asked).toEqual(TRACKING_FILES);
});

test("the home page does as well when its button opens the camera", async ({ page }) => {
  const { asked } = await trackingFiles(page);
  await page.goto("/");
  await expect.poll(() => asked).toEqual(TRACKING_FILES);
});

test("leaving stops it after the file on its way, and a camera shown for good", async ({ page }) => {
  const { asked, release } = await trackingFiles(page, TRACKING_FILES[0]);
  await page.goto("/lessons/alphabet");
  await expect.poll(() => asked).toHaveLength(1);
  await page.getByRole("link", { name: START, exact: true }).click();
  await expect(page.getByRole("button", { name: /Record/ })).toBeEnabled();
  release();
  await wait(page);
  expect(asked).toHaveLength(1);

  await page.getByRole("link", { name: "Back to lesson" }).click();
  await expect(page.getByRole("link", { name: START, exact: true })).toBeVisible();
  await wait(page);
  expect(asked).toHaveLength(1);
});

test("nothing is fetched ahead for somebody who is signed out", async ({ page, consoleErrors }) => {
  const { asked } = await trackingFiles(page);
  await page.context().clearCookies();
  for (const path of ["/", "/lessons/alphabet"]) {
    await page.goto(path);
    await expect(page.getByRole("main").getByRole("link", { name: /Start with|Practise this lesson/ })).toBeVisible();
    await wait(page);
  }
  expect(asked).toEqual([]);
  expect(consoleErrors.filter((error) => !error.includes("401"))).toEqual([]);
  consoleErrors.length = 0;
});

test("nothing is fetched ahead where no attempt could be scored", async ({ page, api }) => {
  const { asked } = await trackingFiles(page);
  // The stand-in model knows no word. The only sign due is one, and every letter it knows has been tried.
  await api.reset({ due: ["GOOD"], tried: [..."ABCEFGHIJ"] });
  const tried: Promise<{ signs: { sign_id: number }[] }> = page.waitForResponse("**/api/progress").then((r) => r.json());
  await page.goto("/lessons/basic-words");
  await expect(page.getByRole("link", { name: "Practise this lesson" })).toBeVisible();
  await wait(page);
  await page.goto("/");
  await expect(page.getByRole("link", { name: "1 sign due for review" })).toBeVisible();
  await wait(page);
  expect(asked).toEqual([]);

  // As from a server that has no model. Made up, because a request from here may meet a connection that has just gone idle.
  const lesson = { slug: "alphabet", title: "Fingerspelling A-Z", summary: "" };
  const sign = { description: null, demo_path: null, sign_bank_url: null, can_score: null };
  const { signs } = await tried;
  await page.route("**/api/lessons", (route) =>
    route.fulfill({ json: [{ ...lesson, sign_count: 26, can_score_count: null }] }),
  );
  await page.route("**/api/lessons/alphabet", (route) =>
    route.fulfill({ json: { ...lesson, signs: [{ ...sign, id: signs[0].sign_id, gloss: "A" }, { ...sign, id: -1, gloss: "D" }] } }),
  );
  for (const path of ["/", "/lessons/alphabet"]) {
    await page.goto(path);
    await expect(page.getByRole("link", { name: /^Continue/ })).toBeVisible();
    await wait(page);
  }
  expect(asked).toEqual([]);
});

test.describe("with data saver on", () => {
  test.use({ saveData: true });

  test("nothing is fetched ahead", async ({ page }) => {
    const { asked } = await trackingFiles(page);
    await page.goto("/lessons/alphabet");
    await expect(page.getByRole("link", { name: START, exact: true })).toBeVisible();
    await wait(page);
    expect(asked).toEqual([]);
  });
});
