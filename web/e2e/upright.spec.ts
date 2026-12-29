import type { Page } from "@playwright/test";

import { FRAME_SIZE, POSE, RIGHT_HAND } from "../src/lib/tracking/features";
import { expect, main, realPractice, record, result, test } from "./test";

// A phone that is held or stood upright gives a picture of 480 by 640 when asked for 640 by 480.

const upright = (page: Page) => page.addInitScript(() => void (window.e2eCamera = [480, 640]));
/** Turns the phone, which changes the picture while the camera runs. */
const turn = (page: Page, size: [number, number]) => page.evaluate((size) => void (window.e2eCamera = size), size);
const stage = (page: Page) => main(page).getByTestId("fake-camera");

/** The frames of what was sent: how far apart the shoulders are, and whether there is a left hand. The fake camera has them 0.2 apart. */
function read(sent: Buffer) {
  const values = new Float32Array(new Uint8Array(sent).buffer);
  return Array.from({ length: values.length / FRAME_SIZE }, (_, i) => {
    const frame = values.subarray(i * FRAME_SIZE, (i + 1) * FRAME_SIZE);
    const wide = frame[POSE + 11 * 3] - frame[POSE + 12 * 3];
    return { wide: Number(wide.toFixed(4)), left: frame.subarray(0, RIGHT_HAND).some((v) => v !== 0) };
  });
}
const UPRIGHT = { wide: 0.1125, left: false };
const ACROSS = { wide: 0.2, left: false };

for (const path of ["/translate", "/check"])
  test(`${path}: what an upright picture shows is sent as the model knows it, also once the phone is turned`, async ({ page }) => {
    let latest: ReturnType<typeof read> = [];
    page.on("websocket", (ws) => ws.on("framesent", ({ payload }) => {
      if (typeof payload !== "string" && payload.length === FRAME_SIZE * 4) latest = read(payload);
    }));
    await upright(page);
    await page.goto(path);
    await expect.poll(() => latest).toEqual([UPRIGHT]);
    await turn(page, [640, 480]);
    await expect.poll(() => latest).toEqual([ACROSS]);
  });

test("a take of an upright picture is saved as the model knows it, and drawn as it was", async ({ page }) => {
  await upright(page);
  await page.goto("/record");
  for (const [size, frame] of [[[480, 640], UPRIGHT], [[640, 480], ACROSS]] as const) {
    await turn(page, [...size]);
    const saved = page.waitForRequest((r) => r.method() === "POST" && r.url().includes("/api/clips?"));
    await record(page).click();
    const frames = read((await saved).postDataBuffer()!);
    expect(frames.length).toBeGreaterThan(0);
    for (const one of frames) expect(one).toEqual(frame);
  }
});

test("an attempt in front of an upright phone is scored", async ({ page }) => {
  await upright(page);
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
});

test("all of the picture is shown, and what is drawn on it keeps to it when the phone is turned", async ({ page }) => {
  await upright(page);
  await page.goto("/check");
  const [video, drawing] = [stage(page).locator("video"), stage(page).locator("canvas")];
  for (const part of [video, drawing]) await expect(part).toHaveCSS("object-fit", "contain");
  const size = () => drawing.evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
  await expect.poll(size).toEqual([480, 640]);
  await turn(page, [640, 480]);
  await expect.poll(size).toEqual([640, 480]);
});

test("the picture fits on a phone that is laid on its side", async ({ page }) => {
  await page.setViewportSize({ width: 780, height: 340 });
  for (const path of ["/record", "/train", "/translate", "/check"]) {
    await page.goto(path);
    await expect(stage(page)).toBeVisible();
    expect((await stage(page).boundingBox())!.height, path).toBeLessThan(340);
  }
});

test("a run brings the camera back into view once the phone was turned, with the sign to make on it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/record");
  await page.getByRole("switch", { name: /^Keep going/ }).press("Space");
  await record(page).click();
  const name = await page.getByRole("region", { name: "Sign to record" }).locator("p.font-mono").innerText();
  await page.setViewportSize({ width: 780, height: 340 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByText(/^Saved 1 of 25\./)).toBeVisible();
  await expect(page.getByText("Get the sign ready…")).toBeVisible();
  await expect(stage(page)).toBeInViewport({ ratio: 0.99 });
  await expect(stage(page).locator("xpath=ancestor::*[contains(@class, 'max-w-')][1]").getByText(name, { exact: true }).last()).toBeVisible();
});
