import { readFileSync } from "node:fs";
import path from "node:path";

import type { Page } from "@playwright/test";

import { drawnOn, expect, result, show, test } from "./test";

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const see = (page: Page) => button(page, "See your attempt");
const replay = (page: Page) => page.getByRole("region", { name: "Your attempt" });
const drawing = (page: Page) => replay(page).getByRole("img", { name: "The recorded points" }); // not the demonstration beside it

/** The button under the drawing: a demonstration may have one of the same name. */
const playback = (page: Page, name: string) =>
  drawing(page).locator("xpath=..").getByRole("button", { name, exact: true });

/** No hand from now on, until 0.6 s into the next recording. Timed in the page, where the recording is timed too. */
const handComesLate = (page: Page) =>
  page.evaluate(() => {
    window.e2eSign = null;
    const watch = new MutationObserver(() => {
      if (!document.body.innerText.includes("Recording: keep signing.")) return;
      watch.disconnect();
      setTimeout(() => (window.e2eSign = "A"), 600);
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  });

/** Demo mode scores by the share of frames with a hand, so this is a miss with some. */
async function miss(page: Page) {
  await handComesLate(page);
  await button(page, /^(Record|Try again)/).click();
  await expect(result(page)).toContainText("Not recognised yet");
}

test("a missed attempt can be looked at until the next one, and never leaves the page", async ({ page }) => {
  await page.addInitScript(() => (window.e2eCamera = [480, 640])); // a phone held upright
  await page.goto("/lessons/alphabet/practice");
  await miss(page);
  const said = await result(page).getByText(/^A hand was seen in/).innerText();
  const [, seen, all] = said.match(/in (\d+) of (\d+) frames\.$/)!.map(Number);
  expect(seen).toBeGreaterThan(0);
  expect(all).toBeGreaterThan(seen);

  const asked: string[] = [];
  page.on("request", (r) => void (/\/api\//.test(r.url()) && asked.push(r.url())));
  await expect(replay(page)).toHaveCount(0); // nothing opens by itself
  await see(page).click();
  await expect(drawing(page)).toBeVisible();
  await expect.poll(() => drawnOn(drawing(page))).toBeGreaterThan(0);
  expect(await drawing(page).evaluate((c: HTMLCanvasElement) => c.width / c.height)).toBeCloseTo(3 / 4);
  const { width, height } = (await drawing(page).boundingBox())!;
  expect(width / height).toBeCloseTo(3 / 4, 1);
  await expect(button(page, "Hide your attempt")).toBeFocused();
  await page.keyboard.press("Space"); // the button's own, not the shortcut to record
  await expect(replay(page)).toHaveCount(0);
  await expect(result(page)).toBeVisible();
  await page.keyboard.press("Space");
  await expect(replay(page)).toBeVisible();
  expect(asked).toEqual([]);

  // The next attempt takes it away, also by its shortcut, and starts closed again.
  await page.keyboard.press("r");
  await expect(replay(page)).toHaveCount(0);
  await expect(see(page)).toHaveCount(0);
  await expect(result(page)).toContainText("Recognised");
  await expect(result(page)).not.toContainText("frames");
  await expect(see(page)).toHaveCount(0); // it was a pass
});

test("what the camera saw goes with the sign and with the page", async ({ page }) => {
  await page.goto("/lessons/alphabet/practice");
  const picker = page.getByRole("main").getByRole("combobox");
  await miss(page);
  await expect(see(page)).toBeVisible();
  await picker.selectOption({ label: "B" });
  await picker.selectOption({ label: "A" });
  await expect(result(page)).toBeVisible();
  await expect(see(page)).toHaveCount(0);

  await miss(page);
  await see(page).click();
  await page.getByRole("link", { name: "Camera check" }).first().click();
  await expect(page).toHaveURL(/check/);
  await page.goBack();
  await expect(result(page)).toBeVisible();
  await expect(see(page)).toHaveCount(0);
  await expect(replay(page)).toHaveCount(0);
});

test("the demonstration is shown beside the attempt where there is one", async ({ page }) => {
  await page.route("**/api/lessons/alphabet", async (route) => {
    const lesson = await (await route.fetch()).json();
    lesson.signs[0].demo_path = "/demo.webm";
    await route.fulfill({ json: lesson });
  });
  await page.route("**/demo.webm", (route) =>
    route.fulfill({ contentType: "video/webm", body: readFileSync(path.join(__dirname, "clip.webm")) }),
  );
  await page.goto("/lessons/alphabet/practice");
  await miss(page);
  await see(page).click();
  await expect(replay(page).getByLabel("Demonstration of A")).toBeVisible();
  await expect(drawing(page)).toBeVisible();
});

test("a run is not held up by it, and offers it once it has stopped", async ({ page }) => {
  await page.goto("/lessons/alphabet/practice");
  await page.getByRole("switch", { name: "Keep going" }).press("Space");
  await handComesLate(page);
  await button(page, /^Record/).click();
  await expect(page.getByText("Trying again in a moment…")).toBeVisible();
  await expect(result(page)).toContainText("A hand was seen in");
  await expect(see(page)).toHaveCount(0);
  await expect(page.getByText("Get the sign ready…")).toBeVisible(); // it went on
  await show(page, null);
  await expect(page.getByText("Stopped, because no hand was seen.")).toBeVisible();
  await expect(result(page)).toContainText(/A hand was seen in 0 of \d+ frames\./);
  await expect(see(page)).toBeVisible();
});

test("a quiz counts the first try whether or not it is looked at", async ({ page }) => {
  await page.goto("/lessons/alphabet/quiz");
  await button(page, "Start").first().click();
  await miss(page);
  await see(page).click();
  await expect(drawing(page)).toBeVisible();
  await expect(page.getByText("0 right so far")).toBeVisible();
  await page.keyboard.press("n");
  await expect(page.getByText(/^Question 2 of/)).toBeVisible();
  await expect(replay(page)).toHaveCount(0);
});

test.describe("with reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("an attempt is shown as a still until it is played", async ({ page }) => {
    await page.goto("/lessons/alphabet/practice");
    await miss(page);
    await page.evaluate(() => {
      const counts = window as unknown as { drawn: number };
      counts.drawn = 0;
      const clear = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        counts.drawn++;
        clear.apply(this, args);
      };
    });
    const drawn = () => page.evaluate(() => (window as unknown as { drawn: number }).drawn);
    await see(page).click();
    await expect.poll(() => drawnOn(drawing(page))).toBeGreaterThan(0); // a frame with a hand, not the first
    const still = await drawn();
    await page.waitForTimeout(500);
    expect(await drawn()).toBe(still);
    await playback(page, "Play").click();
    await expect.poll(drawn).toBeGreaterThan(still + 5);
    await expect(playback(page, "Play again")).toBeVisible();
  });
});
