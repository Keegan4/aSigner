import type { Page } from "@playwright/test";

import { comeBack, expect, forgive, leave, main, record, test } from "./test";

// A camera that is refused, taken away or given back. What it says is what CameraTracker.tsx says of a real one.

const PAGES = ["/record", "/train", "/lessons/alphabet/practice", "/translate", "/check"];
const IN_USE = "!Could not start tracking: Could not start video source";
const NOT_LOADED = "!Could not start tracking: Failed to fetch";
const REFUSED = "!Camera permission was denied. Allow camera access for this site and reload.";

const camera = (page: Page) => main(page).getByTestId("fake-camera");
const said = (page: Page, words: string) => main(page).getByRole("alert").filter({ hasText: words });
const again = (page: Page) => main(page).getByRole("button", { name: "Try again" });
const starts = (page: Page) => page.evaluate(() => window.e2eStarts);
/** The next start of the camera works. */
const nextStart = (page: Page) => page.evaluate(() => void (window.e2eTrouble = undefined));
/** Something else takes the camera that is running. */
const take = (page: Page, trouble?: string) =>
  page.evaluate((trouble) => {
    window.e2eTrouble = trouble;
    window.e2eEnded = true;
  }, trouble);

for (const path of PAGES)
  test(`${path}: a camera that was refused can be tried again without a reload`, async ({ page }) => {
    await page.addInitScript((words) => void (window.e2eTrouble = words), REFUSED);
    await page.goto(path);
    await expect(said(page, "Allow it in the browser's settings for the site")).toBeVisible();
    await expect(main(page)).not.toContainText("reload");
    const before = await starts(page);
    await comeBack(page); // the browser might ask the same question each time
    await page.waitForTimeout(300);
    expect(await starts(page)).toBe(before);

    await again(page).press("Enter"); // still refused
    await expect(said(page, "The camera is not allowed")).toBeVisible();
    await expect.poll(() => starts(page)).toBe(before! + 1);
    await nextStart(page);
    await again(page).press("Enter");
    await expect(camera(page)).toBeVisible();
    await expect(page.locator("main:focus")).toHaveCount(1); // the button is gone
  });

for (const [path, url] of [["/record", "**/api/clips?*"], ["/train", "**/api/training/samples?*"]])
  test(`${path}: a take that waits outlasts a camera that a call holds, and is saved once that is over`, async ({ page, consoleErrors }) => {
    await page.clock.install();
    await page.goto(path);
    await page.route(url, (route) => route.abort(), { times: 1 });
    await record(page).click();
    await expect(page.getByText("A take is waiting")).toBeVisible();

    await take(page, IN_USE);
    await expect(said(page, "A call, another program or another tab may be using it.")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Record" })).toBeDisabled();
    const held = await starts(page);
    await page.clock.runFor(3000);
    expect(await starts(page)).toBe(held); // it is not tried again and again
    await comeBack(page); // once, and the call is still on
    await expect.poll(() => starts(page)).toBe(held! + 1);
    await expect(said(page, "may be using it.")).toBeVisible();

    await nextStart(page);
    await comeBack(page);
    await expect(camera(page)).toBeVisible();
    await page.getByRole("button", { name: "Save again" }).click();
    await expect(page.getByText("The take was saved.")).toBeVisible();
    await page.getByRole("button", { name: "Record" }).click();
    await expect(page.getByRole("region", { name: "Sign to record" })).toContainText("2 of 25");
    forgive(consoleErrors, /ERR_FAILED/);
  });

test("a camera that failed starts by itself on a page that was left and is come back to", async ({ page }) => {
  await page.addInitScript((words) => void (window.e2eTrouble = words), IN_USE);
  await page.goto("/record");
  await expect(said(page, "may be using it.")).toBeVisible();
  await leave(page);
  await nextStart(page);
  await page.goBack();
  await expect(camera(page)).toBeVisible();
});

for (const [what, flag] of [["gives no more pictures", "e2eEnded"], ["gives the same picture again and again", "e2eFrozen"]] as const)
  test(`a camera that ${what} while the page is in front is started again`, async ({ page }) => {
    await page.clock.install();
    await page.goto("/record");
    await expect(record(page)).toBeEnabled();
    // As after a laptop's lid was closed: nothing tells of it, and the last picture stays.
    await page.evaluate((flag) => void (window[flag] = true), flag);
    if (flag === "e2eFrozen") {
      // Out of sight, a browser need not show the video, so that says nothing.
      await page.evaluate(() => {
        document.body.style.paddingTop = "3000px";
      });
      await page.clock.runFor(5000);
      expect(await starts(page)).toBe(1);
      await page.evaluate(() => {
        document.body.style.paddingTop = "";
      });
    }
    await expect.poll(() => starts(page), { timeout: 8000 }).toBe(2);
    await record(page).click();
    await expect(page.getByRole("region", { name: "Sign to record" })).toContainText("1 of 25");
  });

test("a tracker that breaks is started again at once, and what it was recording is dropped", async ({ page }) => {
  await page.goto("/record");
  await record(page).click();
  await expect(page.getByText("Recording: keep signing.")).toBeVisible({ timeout: 8000 });
  await page.evaluate(() => void (window.e2eBroken = true));
  await expect.poll(() => starts(page), { timeout: 2000 }).toBe(2);
  await expect(camera(page)).toBeVisible();
  await expect(record(page)).toBeEnabled();
  await expect(page.getByRole("region", { name: "Sign to record" })).toContainText("0 of 25");
});

test("a hand tracker that did not come is loaded by itself once the connection is back", async ({ page, context, consoleErrors }) => {
  await page.addInitScript((words) => void (window.e2eTrouble = words), NOT_LOADED);
  await page.goto("/check");
  await expect(said(page, "starts again by itself")).toBeVisible();
  await context.setOffline(true);
  await nextStart(page);
  const before = await starts(page);
  await page.waitForTimeout(3000); // the first waits are shorter, but the camera is not asked for with no connection
  expect(await starts(page)).toBe(before);
  await context.setOffline(false);
  await expect(camera(page)).toBeVisible();
  forgive(consoleErrors, /ERR_INTERNET_DISCONNECTED/);
});

test("a hand tracker that never comes is not asked for for ever", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript((words) => void (window.e2eTrouble = words), NOT_LOADED);
  await page.goto("/check");
  await expect(async () => {
    await page.clock.fastForward(4000);
    await expect(said(page, "Try again, or on another connection.")).toBeVisible({ timeout: 100 });
  }).toPass({ timeout: 25_000 });
  expect(await starts(page)).toBe(6);
  await page.clock.fastForward(60_000);
  expect(await starts(page)).toBe(6);
  await nextStart(page);
  await again(page).click();
  await expect(camera(page)).toBeVisible();
});

test("the last picture of a camera that has ended is not taken for the first of the next", async ({ page }) => {
  await page.clock.install();
  await page.goto("/record");
  await expect(record(page)).toBeEnabled();
  await page.evaluate((words) => {
    window.e2eLate = true;
    window.e2eTrouble = words;
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  }, IN_USE);
  await expect(said(page, "may be using it.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Record" })).toBeDisabled();
  await page.clock.runFor(5000);
  expect(await starts(page)).toBe(2);
});

test("a camera that keeps stopping is given up, until it is asked for", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    let ended = 0;
    setInterval(() => {
      if (!window.e2eStarts || window.e2eStarts === ended) return;
      // Not before its first picture, which may take a while on a busy machine: such a camera has not stopped.
      if (document.body.innerText.includes("The server gets only the points tracked in it.")) return;
      ended = window.e2eStarts;
      setTimeout(() => (window.e2eEnded = true), 300);
    }, 50);
  });
  await page.goto("/check");
  await expect(async () => {
    await page.clock.runFor(1000);
    await expect(said(page, "The camera keeps stopping.")).toBeVisible({ timeout: 100 });
  }).toPass();
  expect(await starts(page)).toBe(4);
  await page.clock.runFor(5000);
  expect(await starts(page)).toBe(4);
  await again(page).click();
  await expect(camera(page)).toBeVisible();
});

test("a camera that takes very long can be started again", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => void (window.e2ePaused = true));
  await page.goto("/check");
  await expect(camera(page)).toBeVisible();
  const patience = main(page).getByRole("status").filter({ hasText: "when many load it over one Wi-Fi" });
  const offer = main(page).getByRole("status").filter({ hasText: "This is taking long." });
  await page.clock.runFor(55_000);
  await expect(patience).toHaveCount(0);
  await page.clock.runFor(6000);
  // The tracker is still on its way. To start again would only make it wait longer.
  await expect(patience).toBeVisible();
  await expect(main(page).getByRole("button", { name: "Start again" })).toHaveCount(0);
  await page.clock.fastForward(120_000);
  await expect(offer).toBeVisible();
  await main(page).getByRole("button", { name: "Start again" }).click();
  await expect(offer).toHaveCount(0);
  await page.evaluate(() => void (window.e2ePaused = false));
  await page.clock.runFor(1000);
  await expect(page.locator("dl > div").filter({ hasText: "Right hand" })).toContainText(/Seen$/);
});

test.describe("on a small phone with large text", () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test("the trouble with the camera and its button fit", async ({ page }) => {
    await page.addInitScript((words) => {
      window.e2eTrouble = words;
      addEventListener("DOMContentLoaded", () => (document.documentElement.style.fontSize = "200%"));
    }, REFUSED);
    for (const path of PAGES) {
      await page.goto(path);
      await expect(again(page)).toBeVisible();
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(wide, path).toBeLessThanOrEqual(0);
      const box = (await again(page).locator("..").boundingBox())!;
      const button = (await again(page).boundingBox())!;
      expect(button.y + button.height, path).toBeLessThanOrEqual(box.y + box.height);
    }
  });
});

test("large text about the camera is not covered by the status in the corner", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((words) => void (window.e2eTrouble = words), REFUSED);
  await page.goto("/translate");
  await page.addStyleTag({ content: "html { font-size: 32px }" });
  const words = said(page, "The camera is not allowed");
  await expect(words).toBeVisible();
  const status = main(page).locator("[aria-hidden]").getByText("Connected", { exact: true });
  const line = await words.evaluate((p) => {
    const range = document.createRange();
    range.selectNodeContents(p);
    return range.getBoundingClientRect().top;
  });
  const { y, height } = (await status.boundingBox())!;
  expect(y + height).toBeLessThanOrEqual(line);
});

test("the camera check does not call it a fault that nobody is signed in", async ({ page, consoleErrors }) => {
  await page.request.post("/api/auth/logout");
  await page.goto("/check");
  await expect(main(page)).toContainText("Not checked, because you are signed out");
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});
