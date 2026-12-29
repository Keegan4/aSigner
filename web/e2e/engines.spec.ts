import type { Page } from "@playwright/test";

import { expect, realPractice, signIn, test } from "./test";

// What Safari does, made up in Chromium: it keeps a page with a camera in its back/forward cache.

/** Playwright turns Chromium's own back/forward cache off, so the page is only told that it comes out of one. */
const broughtBack = (page: Page) =>
  page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));

test("the camera starts again on a page out of the back/forward cache", async ({ page }) => {
  await page.goto("/lessons/alphabet/practice");
  const camera = page.getByTestId("fake-camera");
  await camera.evaluate((el) => el.setAttribute("data-ended", ""));
  await broughtBack(page);
  await expect(page.locator("[data-ended]")).toHaveCount(0);
  await expect(camera).toBeVisible();
});

test("a camera that a phone ended while it was locked starts again", async ({ page }) => {
  await page.goto("/record");
  const target = page.getByRole("region", { name: "Sign to record" });
  const record = page.getByRole("button", { name: "Record", exact: true });
  await record.click();
  await expect(target).toContainText("1 of 25");
  await page.getByTestId("fake-camera").evaluate((el) => el.setAttribute("data-ended", ""));
  await page.evaluate(() => {
    window.e2eEnded = true;
    document.dispatchEvent(new Event("visibilitychange")); // in front again
  });
  await expect(page.locator("[data-ended]")).toHaveCount(0);
  await record.click();
  await expect(target).toContainText("2 of 25");
});

/** Has the camera end 0.4 s into the next recording. As browsers do, it goes on giving its last picture. */
const cameraEndsMidway = (page: Page) =>
  page.evaluate(() => {
    const stream = document.createElement("canvas").captureStream();
    const video = Object.assign(document.createElement("video"), { hidden: true, srcObject: stream });
    document.querySelector("[data-testid=fake-camera]")!.append(video);
    new MutationObserver((_, watching) => {
      if (!document.body.innerText.includes("Recording: keep signing.")) return;
      watching.disconnect();
      setTimeout(() => stream.getTracks().forEach((track) => track.stop()), 400);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });

for (const path of ["/record", "/train"])
  test(`${path}: a take during which the camera ended is not kept`, async ({ page }) => {
    let sent = 0;
    page.on("request", (r) => void (/\/api\/(clips|training\/samples)\?/.test(r.url()) && sent++));
    await page.goto(path);
    await expect(page.getByTestId("fake-camera")).toBeVisible();
    await cameraEndsMidway(page);
    const record = page.getByRole("button", { name: "Record", exact: true });
    await record.click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("The camera stopped during that take.");
    expect(sent).toBe(0);
    await record.click(); // it is back
    await expect(page.getByRole("region", { name: "Sign to record" })).toContainText("1 of 25");
  });

test("an attempt cut short by the camera or by leaving the page is not scored", async ({ page }) => {
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  const record = page.getByRole("button", { name: /^(Record|Try again)$/ });
  const alert = page.getByRole("main").getByRole("alert");
  await expect(page.getByTestId("fake-camera")).toBeVisible();
  await cameraEndsMidway(page);
  await record.click();
  await expect(alert).toContainText("The camera stopped during that attempt. Try it again.");

  await record.click();
  await expect(page.getByText("Recording: keep signing.")).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(alert).toContainText("That attempt was cut short when you left the page. Try it again.");
  await page.evaluate(() => {
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await record.click();
  await expect(page.getByRole("main")).toContainText("Recognised");
});

test("a page out of the back/forward cache is loaded again when somebody else is signed in", async ({ page }) => {
  await page.goto("/translations");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" }).first()).toBeAttached();
  await page.evaluate(() => Object.assign(window, { kept: true }));
  const kept = () => page.evaluate(() => "kept" in window).catch(() => true);

  await Promise.all([page.waitForResponse("**/api/me"), broughtBack(page)]);
  await page.waitForTimeout(300);
  expect(await kept()).toBe(true); // still the same person

  await signIn(page, "somebody else");
  await broughtBack(page);
  await expect.poll(kept).toBe(false);
});

test("a page out of the back/forward cache does not show what is somebody's who has signed out", async ({
  page,
  consoleErrors,
}) => {
  await page.goto("/translations");
  await expect(page.getByRole("button", { name: "Sign out" }).first()).toBeAttached();
  await page.request.post("/api/auth/logout");
  await broughtBack(page);
  await expect(page.getByRole("main")).toContainText("Sign in with Google");
  expect(consoleErrors.filter((e) => !e.includes("401 (Unauthorized)"))).toEqual([]);
  consoleErrors.length = 0;
});
