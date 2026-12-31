import path from "node:path";

import type { Page } from "@playwright/test";

import { alert, comeBack, expect, realPractice, record, result, returnTo, test } from "./test";

/** What a phone does by itself while somebody records takes: it locks its screen and takes the camera away. */
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const target = (page: Page) => page.getByRole("region", { name: "Sign to record" });

for (const url of ["/record", "/train"])
  test(`${url}: a camera that a phone ended while it was locked starts again`, async ({ page }) => {
    await page.goto(url);
    await expect(button(page, "Record")).toBeEnabled();
    await page.evaluate(() => {
      window.e2eEnded = true;
      window.e2ePaused = true;
    });
    await comeBack(page);
    await expect(page.getByText("You can record once the camera is running.")).toBeVisible();
    await returnTo(page);
    await expect(button(page, "Record")).toBeEnabled();
    await button(page, "Record").click();
    await expect(target(page)).toContainText("1 of 25");
  });

test("the screen stays on while a video is translated, and no longer", async ({ page }) => {
  await page.routeWebSocket("**/ws/translate-video", () => {}); // never ready
  await page.addInitScript(() => {
    const held = { count: 0 };
    Object.assign(window, { held });
    navigator.wakeLock.request = async () => {
      held.count += 1;
      return { release: async () => void (held.count -= 1) } as unknown as WakeLockSentinel;
    };
  });
  const held = () => page.evaluate(() => (window as unknown as { held: { count: number } }).held.count);
  await page.goto("/translate/video");
  await page.getByLabel("Video file").setInputFiles(path.join(__dirname, "clip.webm"));
  expect(await held()).toBe(0);
  await page.getByRole("button", { name: "Translate", exact: true }).click();
  await expect.poll(held).toBe(1);
  await expect(page.getByText("Getting the hand tracker ready.")).toBeVisible();
  await button(page, "Stop").click();
  await expect.poll(held).toBe(0);
});

/** How many holds on the screen there are. */
async function watchScreen(page: Page) {
  await page.addInitScript(() => {
    const held = { count: 0 };
    Object.assign(window, { held });
    navigator.wakeLock.request = async () => {
      held.count += 1;
      return { release: async () => void (held.count -= 1) } as unknown as WakeLockSentinel;
    };
  });
  return () => page.evaluate(() => (window as unknown as { held: { count: number } }).held.count);
}

for (const path of ["/train", "/lessons/alphabet/practice"])
  test(`${path}: the screen stays on during a run, and no longer`, async ({ page }) => {
    const held = await watchScreen(page);
    await page.goto(path);
    await page.getByRole("switch", { name: /^Keep going/ }).press("Space");
    await expect(button(page, "Record")).toBeEnabled();
    expect(await held()).toBe(0);
    await button(page, "Record").click();
    await expect.poll(held).toBe(1);
    await page.keyboard.press("Escape");
    await expect.poll(held).toBe(0);
  });

test("the screen stays on while signs are translated, and no longer", async ({ page }) => {
  const held = await watchScreen(page);
  await page.goto("/translate");
  await expect.poll(held).toBe(1);
  await page.getByRole("link", { name: "Past translations" }).click();
  await expect.poll(held).toBe(0);
});

/** Has the camera end 0.4 s into the next recording. As browsers do, it goes on giving its last picture. */
const cameraEndsMidway = (page: Page) =>
  page.evaluate(() => {
    const stream = document.createElement("canvas").captureStream();
    document.querySelector<HTMLVideoElement>("[data-testid=fake-camera] video")!.srcObject = stream;
    new MutationObserver((_, watching) => {
      if (!document.body.innerText.includes("Recording: keep signing.")) return;
      watching.disconnect();
      setTimeout(() => stream.getTracks().forEach((track) => track.stop()), 400);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
const withPicture = (page: Page) => page.addInitScript(() => void (window.e2eCamera = [640, 480]));

for (const path of ["/record", "/train"])
  test(`${path}: a take during which the camera ended is not kept`, async ({ page }) => {
    let sent = 0;
    page.on("request", (r) => void (/\/api\/(clips|training\/samples)\?/.test(r.url()) && sent++));
    await withPicture(page);
    await page.goto(path);
    await page.getByRole("switch", { name: /^Keep going/ }).press("Space");
    await expect(button(page, "Record")).toBeEnabled();
    await cameraEndsMidway(page);
    await button(page, "Record").click();
    await expect(alert(page)).toContainText("The camera stopped during that take. Record it again.");
    expect(sent).toBe(0);
    await expect(button(page, "Record")).toBeEnabled();
    await expect(button(page, "Record")).toBeFocused();
    await button(page, "Record").click(); // the run is over, and the camera is back
    await expect(target(page)).toContainText("1 of 25");
  });

test("a take is not begun without a camera that ended during its countdown", async ({ page }) => {
  let sent = 0;
  page.on("request", (r) => void (r.url().includes("/api/training/samples?") && sent++));
  await page.goto("/train");
  await expect(button(page, "Record")).toBeEnabled();
  await button(page, "Record").click();
  await expect(page.getByText("Get the sign ready… 2")).toBeVisible();
  await page.evaluate(() => {
    window.e2ePaused = true;
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    setTimeout(() => (window.e2ePaused = false), 2600); // it is back in the middle of what would have been the take
  });
  await expect(alert(page)).toContainText("The camera stopped. Press Record once it runs again.");
  await expect(button(page, "Record")).toBeEnabled();
  await button(page, "Record").click();
  await expect(target(page)).toContainText("1 of 25");
  expect(sent).toBe(1);
});

test("an attempt during which the camera ended is not scored", async ({ page }) => {
  await withPicture(page);
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  await expect(record(page)).toBeEnabled();
  await cameraEndsMidway(page);
  await record(page).click();
  await expect(alert(page)).toContainText("The camera stopped during that attempt. Try it again.");
  await expect(record(page)).toBeEnabled();
  await expect(record(page)).toBeFocused();
  expect((await (await page.request.get("/api/me/stored")).json()).attempts).toBe(0);
  await record(page).click();
  await expect(result(page)).toContainText("Recognised");
});

test("a run keeps the screen on after a look at another app as well", async ({ page }) => {
  await page.addInitScript(() => {
    const held = { count: 0 };
    Object.assign(window, { held });
    // The browser lets go by itself when the page is hidden.
    document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && (held.count = 0));
    navigator.wakeLock.request = async () => {
      held.count = 1;
      return { release: async () => void (held.count = 0) } as unknown as WakeLockSentinel;
    };
  });
  const held = () => page.evaluate(() => (window as unknown as { held: { count: number } }).held.count);
  await page.goto("/train");
  await page.getByRole("switch", { name: /^Keep going/ }).press("Space");
  await button(page, "Record").click();
  await expect.poll(held).toBe(1);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(await held()).toBe(0);
  await returnTo(page); // before the countdown is over, so the run goes on
  await expect(target(page)).toContainText("1 of 25");
  expect(await held()).toBe(1);
  await page.keyboard.press("Escape");
  await expect.poll(held).toBe(0);
});
