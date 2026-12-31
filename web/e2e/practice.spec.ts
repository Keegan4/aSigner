import { expect, forgive, realPractice, result, show, test } from "./test";

// Scored by /ws/practice with the stand-in model, which knows only A, B and C,
// and stored: the other tests of practice use made-up results.
test("the server scores attempts, and they show up on the progress page", async ({ page }) => {
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  await expect(page.getByText("Demo mode")).toHaveCount(0);
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("Recognised");
  await expect(result(page)).toContainText("90% match for A");

  await show(page, "B");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(result(page)).toContainText("Not recognised yet");
  await expect(result(page)).toContainText("It looked more like B.");

  await page.goto("/progress");
  const recent = page.getByRole("region", { name: "Last 14 days" });
  await expect(recent.getByText("2 attempts on 1 day. 1 recognised (50%).")).toBeVisible();
  await expect(page.getByRole("region", { name: "Review now" }).getByRole("link", { name: "A", exact: true })).toBeVisible();
});

test("a sign the model has not learnt is said to be so, and nothing is stored", async ({ page, api }) => {
  await api.reset({ due: ["D"], learnt: ["D"] });
  await realPractice(page);
  await page.goto("/review");
  await expect(page.getByText("Sign 1 of 1")).toBeVisible();
  await api.reset({ due: ["D"] }); // a new model that does not know it, while the review is open
  await page.getByRole("button", { name: "Record" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "The sign model has not learnt this sign yet." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByRole("region", { name: "Skipped" }).getByRole("link")).toHaveText(["D"]);
  await page.goto("/progress");
  await expect(page.getByText("No attempts in the last 14 days.")).toBeVisible();
});

test("a sign left during its countdown can be practised on coming back", async ({ page }) => {
  await page.goto("/lessons/alphabet/practice");
  await page.getByRole("button", { name: "Record" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Get the sign ready" })).toBeVisible();
  const picker = page.getByRole("main").getByRole("combobox");
  await picker.selectOption({ label: "B" });
  await picker.selectOption({ label: "A" });
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
});

test("Record keeps the keyboard's focus from one attempt to the next", async ({ page }) => {
  await page.goto("/lessons/alphabet/practice");
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
  await page.getByRole("button", { name: "Record" }).focus();
  await page.keyboard.press("Enter");
  await expect(result(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeFocused();
});

test("a link to a sign leads to that one, whichever was practised last", async ({ page, context, consoleErrors }) => {
  await page.goto("/lessons/alphabet");
  const practised = (sign: string) => expect(page.getByRole("heading", { level: 1, name: `Practise: ${sign}` })).toBeVisible();
  await page.getByRole("link", { name: "Practise B" }).click();
  await practised("B");
  const picker = page.getByRole("main").getByRole("combobox");
  await picker.selectOption({ label: "E" });
  await practised("E");
  await context.setOffline(true);
  await picker.selectOption({ label: "F" });
  await practised("F");
  await context.setOffline(false);
  for (const sign of ["C", "B"]) {
    await page.getByRole("link", { name: "Back to lesson" }).click();
    await page.getByRole("link", { name: `Practise ${sign}` }).click();
    await practised(sign);
  }
  forgive(consoleErrors, /ERR_INTERNET_DISCONNECTED/);
});

test("an attempt cannot be begun before the camera runs", async ({ page }) => {
  await page.addInitScript(() => {
    window.e2ePaused = true; // as while the tracking models are still downloading
  });
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  await expect(page.getByText("You can record once the camera is running.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Record" })).toBeDisabled();
  await page.keyboard.press("Space");
  await expect(page.getByText("Get the sign ready")).toHaveCount(0);

  await page.evaluate(() => (window.e2ePaused = false));
  await expect(page.getByText("Press Record and have the sign ready")).toBeVisible();
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("90% match for A");
});

test("signed out, practice asks to sign in and leaves the camera alone", async ({ page, context, consoleErrors }) => {
  await context.clearCookies();
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice?sign=2");
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  await expect(main.getByRole("region", { name: "Target sign" })).toBeVisible();
  await expect(page.getByTestId("fake-camera")).toHaveCount(0);

  await page.goto("/lessons/alphabet/quiz");
  await expect(main.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  await expect(main.getByText("Sign in first.")).toBeVisible();
  await expect(main.getByRole("button", { name: "Start" }).first()).toBeDisabled();
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 664 } });

  test("until the camera runs, the picture says where the video goes", async ({ page }) => {
    await page.addInitScript(() => {
      window.e2ePaused = true; // as while the browser asks for the camera
    });
    const said = page.getByRole("main").getByText("Your video stays in this browser. The server gets only the points tracked in it.");
    for (const path of ["/lessons/alphabet/practice", "/record", "/train", "/translate", "/check"]) {
      await page.goto(path);
      await said.scrollIntoViewIfNeeded();
      await expect(said).toBeInViewport({ ratio: 0.99 });
      const camera = page.getByTestId("fake-camera");
      const height = () => camera.evaluate((c) => c.parentElement!.offsetHeight);
      const before = await height();
      await page.evaluate(() => (window.e2ePaused = false));
      await expect(said).toHaveCount(0);
      expect(await height(), path).toBe(before); // nothing below has moved
    }
  });

  test("a device too slow for an attempt is told its rate and what may help", async ({ page }) => {
    await page.addInitScript(() => {
      window.e2eFps = 3.8;
    });
    await realPractice(page);
    await page.goto("/lessons/alphabet/practice");
    await page.getByRole("switch", { name: /^Keep going/ }).press("Space");
    await page.getByRole("button", { name: "Record" }).click();
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert).toContainText(/tracking runs at about 3\.\d a second here, and it takes at least 5\. Closing other tabs/);
    await expect(alert).toBeInViewport({ ratio: 0.99 });
    await expect(page.getByRole("button", { name: "Record" })).toBeEnabled(); // and the run is over

    // Any faster and the same device is scored.
    await page.evaluate(() => (window.e2eFps = 6));
    await page.getByRole("button", { name: "Record" }).click();
    await expect(alert).toHaveCount(0);
    await expect(page.getByText("90% match for A")).toBeAttached();
  });
});

test("a stutter is not taken for a slow device", async ({ page }) => {
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  await page.getByRole("button", { name: "Record" }).click();
  await expect(page.getByText("Get the sign ready… 1")).toBeVisible();
  await page.evaluate(() => (window.e2ePaused = true));
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toContainText("No frames came from the camera in that second.");
  await expect(alert).not.toContainText("Closing other tabs");
});
