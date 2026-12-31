import type { Page } from "@playwright/test";

import { TRACKING_FILES } from "../src/lib/trackingAhead";
import { askForCode, expect, forgive, test } from "./test";

declare global {
  interface Window {
    e2eAllow?: () => void;
  }
}

// That the real tracker then finds the files in the browser's cache is not covered here: the
// camera is made up, and Playwright turns the cache off for what it answers itself.
test.use({ saveData: false });

const START = /^Start/; // the link to the guided lesson, on both pages

/** The build knows whether the models are our own or Google's (lib/trackingModels.ts), and these tests do not. */
const within = (file: string) => file.split("mediapipe-models").at(-1)!;

/** As large as the largest: a file with much less in it than it has is one that broke off. */
const LARGE = Buffer.alloc(6e6);

/** Notes what is asked for, answers with next to nothing unless told, and can keep one file on its way. */
async function trackingFiles(page: Page, held?: string, body: string | Buffer = "x") {
  await page.clock.install();
  const asked: string[] = [];
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route(
    (url) => url.pathname.startsWith("/mediapipe/") || url.hostname === "storage.googleapis.com",
    async (route) => {
      const url = new URL(route.request().url());
      asked.push(TRACKING_FILES.find((file) => url.pathname.endsWith(within(file))) ?? url.href);
      if (asked.at(-1) === held) await released;
      await route.fulfill({ body, headers: { "Access-Control-Allow-Origin": "*" } });
    },
  );
  return { asked, release };
}

/** Longer than a page waits before it fetches anything ahead, by its own clock. In steps, as what it waits for has to come first. */
async function wait(page: Page) {
  for (let i = 0; i < 5; i++) {
    await page.clock.runFor(1000);
    await page.waitForTimeout(100);
  }
}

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
  await page.getByRole("link", { name: START }).click();
  await expect(page.getByRole("button", { name: /Record/ })).toBeEnabled();
  release();
  await wait(page);
  expect(asked).toHaveLength(1);

  await page.getByRole("link", { name: "Back to lesson" }).click();
  await expect(page.getByRole("link", { name: START })).toBeVisible();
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
  forgive(consoleErrors, /401/);
});

test("nothing is fetched ahead where no attempt could be scored", async ({ page, api }) => {
  const { asked } = await trackingFiles(page);
  // The stand-in model knows no word, so the one that would be due is not, and every letter it knows has been tried.
  await api.reset({ due: ["GOOD"], tried: [..."ABCEFGHIJ"] });
  const tried: Promise<{ signs: { sign_id: number }[] }> = page.waitForResponse("**/api/progress").then((r) => r.json());
  await page.goto("/lessons/basic-words");
  await expect(page.getByRole("link", { name: "Practise this lesson" })).toBeVisible();
  await wait(page);
  await page.goto("/");
  await expect(page.getByRole("main")).toContainText("Nothing is due now. 9 signs come back");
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

/** A browser that has a camera, and what it says of the permission: this one has neither a camera nor a question. */
const hasCamera = (page: Page, permission: PermissionState) =>
  page.addInitScript((state) => {
    navigator.mediaDevices.enumerateDevices = async () => [{ kind: "videoinput" } as MediaDeviceInfo];
    const camera = Object.assign(new EventTarget(), { state });
    navigator.permissions.query = async () => camera as PermissionStatus;
    window.e2ePaused = true; // the camera view goes on waiting
    window.e2eAllow = () => {
      camera.state = "granted";
      camera.dispatchEvent(new Event("change"));
    };
  }, permission);

const inAnyOrder = (files: string[]) => [...files].sort();

test("a page with a camera asks for all of it at once, and says how much has come", async ({ page }) => {
  await hasCamera(page, "prompt");
  const { asked, release } = await trackingFiles(page, TRACKING_FILES[4], LARGE);
  await page.goto("/check");
  await expect.poll(() => inAnyOrder(asked)).toEqual(inAnyOrder(TRACKING_FILES));
  await expect(page.getByText(/^Hand tracker: (12 of 17|13 of 21) MB loaded\./)).toBeVisible();
  // The program comes before the models, or on a slow line nothing would be there for long.
  await expect(page.locator('link[rel="preload"][fetchpriority="low"][href*="landmarker"]')).toHaveCount(3);
  release();
  await expect(page.getByText("The hand tracker is loaded.")).toBeVisible();
  await expect(page.getByText("The server gets only the points tracked in it.")).toBeVisible();
});

test("a camera that does not start once the hand tracker is there can be started again after a minute", async ({ page }) => {
  await page.clock.install();
  await hasCamera(page, "prompt");
  const { release } = await trackingFiles(page, TRACKING_FILES[4], LARGE);
  await page.goto("/check");
  await expect(page.getByText(/^Hand tracker: (12 of 17|13 of 21) MB loaded\./)).toBeVisible({ timeout: 10_000 });
  await page.clock.fastForward(100_000);
  const again = page.getByRole("main").getByRole("button", { name: "Start again" });
  await expect(page.getByText("Keep this page open.")).toBeVisible();
  await expect(again).toHaveCount(0);
  release();
  await expect(page.getByText("The hand tracker is loaded and takes a moment to start.")).toBeVisible();
  await page.clock.fastForward(61_000);
  await expect(again).toBeVisible();
});

test("whoever types the code of the training page gets it meanwhile, and whoever only reads does not", async ({ page, consoleErrors }) => {
  await askForCode(page);
  const { asked } = await trackingFiles(page);
  await page.goto("/train");
  await expect(page.getByLabel("Access code")).toBeVisible();
  forgive(consoleErrors, /403/);
  await wait(page);
  expect(asked).toEqual([]);
  await page.getByLabel("Access code").fill("e");
  await expect.poll(() => asked).toEqual(TRACKING_FILES);
});

test("nothing is fetched where there is no camera, or it is refused", async ({ page }) => {
  const { asked } = await trackingFiles(page);
  await page.goto("/check"); // this browser has none
  await expect(page.getByTestId("fake-camera")).toBeVisible();
  await wait(page);
  await hasCamera(page, "denied");
  await page.reload();
  await expect(page.getByTestId("fake-camera")).toBeVisible();
  await wait(page);
  expect(asked).toEqual([]);
});

test.describe("with data saver on", () => {
  test.use({ saveData: true });

  test("nothing is fetched ahead", async ({ page }) => {
    const { asked } = await trackingFiles(page);
    await page.goto("/lessons/alphabet");
    await expect(page.getByRole("link", { name: START })).toBeVisible();
    await wait(page);
    expect(asked).toEqual([]);
  });

  test("on a page with a camera nothing is fetched before that is allowed", async ({ page }) => {
    await hasCamera(page, "prompt");
    const { asked } = await trackingFiles(page);
    await page.goto("/check");
    await expect(page.getByText(/^Hand tracker: 0 of (17|21) MB loaded\./)).toBeVisible();
    expect(asked).toEqual([]);
    await page.evaluate(() => window.e2eAllow!());
    await expect.poll(() => inAnyOrder(asked)).toEqual(inAnyOrder(TRACKING_FILES));
  });
});
