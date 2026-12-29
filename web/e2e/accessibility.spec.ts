import type { Locator, Page } from "@playwright/test";
import axe from "axe-core";

import { askForCode, comeBack, expect, forgive, handComesLate, onDeletion, saveClip, show, signIn, test } from "./test";

/** Every page, and what shows that it has finished loading. */
const PAGES: [path: string, ready: (page: Page) => Promise<unknown>][] = [
  ["/", (p) => p.getByRole("link", { name: "Fingerspelling A-Z", exact: true }).waitFor()],
  ["/lessons/alphabet", (p) => p.getByRole("heading", { level: 1, name: "Fingerspelling A-Z" }).waitFor()],
  ["/lessons/alphabet/learn", (p) => p.getByText("Sign 1 of 5").waitFor()],
  ["/lessons/alphabet/spell", (p) => p.getByRole("button", { name: "Start spelling" }).waitFor()],
  ["/lessons/alphabet/practice", (p) => p.getByTestId("fake-camera").waitFor()],
  ["/lessons/alphabet/quiz", (p) => p.getByRole("button", { name: "Start" }).first().waitFor()],
  ["/review", (p) => p.getByText("Sign 1 of 2").waitFor()],
  ["/progress", (p) => p.getByRole("region", { name: "Last 14 days" }).waitFor()],
  ["/progress/practice", (p) => p.getByText("Sign 1 of 1").waitFor()],
  ["/progress/practice/1-2", (p) => p.getByText("Sign 1 of 4").waitFor()],
  ["/translate", (p) => p.getByRole("region", { name: "Signs so far" }).getByText("A", { exact: true }).waitFor()],
  ["/translate/video", (p) => p.getByRole("heading", { level: 1 }).waitFor()],
  ["/translations", (p) => p.getByText("Sentence 1.", { exact: true }).waitFor()],
  ["/train", (p) => p.getByRole("region", { name: "Sign to record" }).waitFor()],
  ["/record", (p) => p.getByRole("heading", { level: 1 }).waitFor()],
  ["/record/clips", (p) => p.getByText("No clips yet.").waitFor()],
  ["/account", (p) => p.getByRole("button", { name: "Delete my account…" }).waitFor()],
  ["/check", (p) => p.getByRole("heading", { level: 1 }).waitFor()],
  ["/styleguide", (p) => p.getByRole("heading", { level: 1 }).waitFor()],
];

async function expectAccessible(page: Page, where: string) {
  // Colours part-way through a transition are not what anyone is left to read.
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  await page.evaluate(axe.source);
  const { violations } = await page.evaluate(() => (window as unknown as { axe: typeof axe }).axe.run());
  const found = violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")}\n  ${n.failureSummary}`));
  expect.soft(found, where).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(colorScheme, () => {
    // Reduced motion also spares the check of endless animations, which never finish.
    test.use({ colorScheme, contextOptions: { reducedMotion: "reduce" } });

    test("every page passes axe", async ({ page, api }) => {
      await api.reset({
        translations: 2,
        due: ["A", "B"],
        attempts: [0, 1, 2, 3, 4, 5].map((i) => ["A", i, i % 2 === 0, i % 2 === 0 ? "A" : "B"]),
      });
      for (const [path, ready] of PAGES) {
        await page.goto(path);
        await ready(page);
        // Opened from a home screen there is no browser around it, and this is the way out.
        await expect(page.getByRole("banner").getByRole("link", { name: "aSigner" })).toBeVisible();
        await expectAccessible(page, path);
      }
    });

    test("so does what somebody sees who was sent a link to record signs", async ({ page, consoleErrors }) => {
      await askForCode(page);
      await page.goto("/train?signs=A,HELLO&takes=1");
      await page.getByLabel("Access code").fill("e2e");
      await expectAccessible(page, "the code");
      await page.getByRole("button", { name: "Continue" }).click();
      await page.getByRole("button", { name: "Record" }).click();
      await expect(page.getByText("That is all. Thank you!")).toBeVisible();
      await expectAccessible(page, "the end");
      await page.getByRole("button", { name: "Delete all my takes" }).click();
      await expectAccessible(page, "deleting all takes");
      forgive(consoleErrors, /403 \(Forbidden\)/);
    });

    // Several tests, because each check takes a second or more on a slow machine.
    test("so does what only shows up in practice", async ({ page, api, consoleErrors }) => {
      await api.reset({ due: ["A", "B"] });
      await page.goto("/");
      await page.getByLabel("Find a sign").fill("a");
      await expect(page.getByRole("status").filter({ hasText: "1 sign matches" })).toBeVisible();
      await expectAccessible(page, "a sign found");

      await page.goto("/review");
      await page.getByRole("button", { name: "Record" }).click();
      await expect(page.getByText("Recording: keep signing.")).toBeVisible();
      await expectAccessible(page, "recording");
      await expect(page.getByText(/match for A/)).toBeVisible();
      await expectAccessible(page, "recognised");
      await show(page, null);
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByText("Not recognised yet")).toBeVisible();
      await page.getByRole("button", { name: "See your attempt" }).click();
      await expect(page.getByRole("img", { name: "The recorded points" })).toBeVisible();
      await expectAccessible(page, "not recognised, and looked at");
      await page.getByRole("button", { name: /^Next: / }).click();
      await page.getByRole("button", { name: "Skip" }).click();
      await expect(page.getByRole("region", { name: "Skipped" })).toBeVisible();
      await expectAccessible(page, "summary");

      await page.goto("/lessons/basic-words/practice");
      await expect(page.getByRole("main").getByText("This sign cannot be scored yet")).toBeVisible();
      await expectAccessible(page, "a sign that cannot be scored");
      await page.goto("/lessons/basic-words");
      await expect(page.getByText("Not scored yet").first()).toBeVisible();
      await expectAccessible(page, "a lesson that cannot be scored");
      await page.goto("/no-such-page");
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
      await expectAccessible(page, "no page");

      await page.goto("/lessons/alphabet/spell");
      await page.getByRole("button", { name: "Start spelling" }).click();
      await expect(page.getByText("Type a word or a name first.")).toBeVisible();
      await expectAccessible(page, "a word refused");
      await page.getByRole("button", { name: "BAG" }).click();
      await page.getByRole("button", { name: "Skip" }).click();
      await show(page, "A");
      await page.getByRole("button", { name: "Record" }).click();
      await expect(page.getByText("Letter 3 of 3")).toBeVisible();
      await expectAccessible(page, "a word being spelt");
      forgive(consoleErrors, /404 \(Not Found\)/); // of the page that is not there
    });

    test("so does what only shows up among one's own things", async ({ page, api, consoleErrors }) => {
      await api.reset({ translations: 1 });
      await page.goto("/translations");
      await page.getByRole("button", { name: /^Delete translation/ }).click();
      await expect(page.getByText("Delete for good?")).toBeVisible();
      await expectAccessible(page, "confirming a deletion");
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("button", { name: /^Show large/ }).click();
      await page.getByRole("button", { name: "Turn upside down" }).click();
      await expectAccessible(page, "a sentence shown large");
      await page.getByRole("button", { name: "Close" }).click();
      await page.getByRole("button", { name: /^Correct/ }).click();
      await page.getByLabel("What was meant").fill("");
      await page.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Write what was meant.")).toBeVisible();
      await expectAccessible(page, "a correction refused");

      await saveClip(page, "A", 12);
      await saveClip(page, "B");
      await page.goto("/record/clips");
      await page.getByRole("button", { name: "Show clips of A" }).click();
      await page.getByRole("button", { name: /^Replay/ }).click();
      await expect(page.getByText("A hand was seen in")).toBeVisible();
      await page.getByRole("button", { name: "Delete all clips of B" }).click();
      await expectAccessible(page, "a clip replayed, and others about to be deleted");

      await page.getByRole("switch", { name: /^Only those with no hand seen/ }).press("Space");
      await expectAccessible(page, "only some of the clips");
      await page.goto("/record");
      await handComesLate(page);
      await page.getByRole("button", { name: "Record", exact: true }).click();
      await expect(page.getByRole("button", { name: "Keep it anyway" })).toBeVisible();
      await expectAccessible(page, "a take that was not saved");

      await page.goto("/account");
      await page.getByRole("button", { name: "Delete my account…" }).click();
      await expectAccessible(page, "deleting the account");
      await onDeletion(page, (route) => route.fulfill({ status: 401 }));
      await page.getByLabel(/^Type/).fill("delete");
      await page.getByRole("button", { name: "Delete my account for good" }).click();
      await expect(page.getByText("so this did nothing")).toBeVisible();
      await expectAccessible(page, "a deletion that failed");
      forgive(consoleErrors, /401 \(Unauthorized\)/);
    });

    test("so does what only shows up while translating", async ({ page, api }) => {
      await page.goto("/translate");
      await api.sentences("hold");
      await page.getByRole("button", { name: "End sentence" }).click();
      await expect(page.getByText("Writing…")).toBeVisible();
      await expectAccessible(page, "a sentence being written");

      await signIn(page, "somebody else");
      await comeBack(page);
      await expect(page.getByRole("button", { name: "Reload", exact: true })).toBeVisible();
      await expectAccessible(page, "somebody else signed in");
      await signIn(page, "developer");
      await comeBack(page);
      await expect(page.getByRole("button", { name: "Reload", exact: true })).toBeHidden();

      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: "Menu" }).click();
      await expectAccessible(page, "phone menu");
    });

    test("so does every page signed out", async ({ page, consoleErrors }) => {
      await page.context().clearCookies();
      for (const path of ["/", "/progress", "/progress/practice", "/review", "/translations", "/account", "/record/clips"]) {
        await page.goto(path);
        await expect(page.getByRole("link", { name: /^Sign in/ }).first()).toBeVisible();
        await expectAccessible(page, `${path} signed out`);
      }
      await page.goto("/account?deleted");
      await expect(page.getByRole("heading", { name: "Your account is deleted" })).toBeVisible();
      await expectAccessible(page, "account deleted");
      // The browser reports each question the server answers with "sign in first", and nothing else.
      forgive(consoleErrors, /401 \(Unauthorized\)/);
    });
  });
}

test.describe("by keyboard alone", () => {
  /** Tabs on until `name` has the focus. */
  async function tabTo(page: Page, name: string | RegExp) {
    const target = page.getByRole("button", { name }).or(page.getByRole("link", { name, exact: true })).first();
    await expect(target).toBeEnabled();
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Tab");
      if (await target.evaluate((el) => el === document.activeElement)) return;
    }
    throw new Error(`Tab does not reach ${name}`);
  }

  test("a review can be done, and each step takes the focus along", async ({ page, api }) => {
    await api.reset({ due: ["A", "B"] });
    await page.goto("/review");
    await tabTo(page, "Record");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/match for A/)).toBeVisible();
    await tabTo(page, /^Next: B/);
    await page.keyboard.press("Enter");
    await expect(page.getByText("Sign 2 of 2")).toBeFocused();
    await tabTo(page, "Skip");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "1 of 2 signs were recognised." })).toBeFocused();
    await tabTo(page, "Go over it again");
    await page.keyboard.press("Enter");
    await expect(page.getByText("Sign 1 of 1")).toBeFocused();
  });

  test("a quiz can be answered with Tab and with the number keys", async ({ page }) => {
    // Only signs that have a demonstration can be named.
    await page.route("**/api/lessons/alphabet", async (route) => {
      const response = await route.fetch();
      const lesson = await response.json();
      for (const sign of lesson.signs) sign.demo_path = "/demo.mp4";
      await route.fulfill({ json: lesson });
    });
    await page.route("**/demo.mp4", (route) => route.fulfill({ contentType: "video/mp4", body: "" }));
    await page.goto("/lessons/alphabet/quiz");
    await page.getByRole("button", { name: "Start" }).last().focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Question 1 of 5")).toBeFocused();
    await tabTo(page, /^[A-Z]$|^1/);
    await page.keyboard.press("Enter");
    await tabTo(page, /^Next question/);
    await page.keyboard.press("Enter");
    for (const question of [2, 3, 4, 5]) {
      await expect(page.getByText(`Question ${question} of 5`)).toBeFocused();
      await page.keyboard.press("2");
      await expect(page.getByRole("main").getByRole("status")).toContainText(/Correct|It was/);
      await page.keyboard.press("Enter");
    }
    await expect(page.getByRole("status").filter({ hasText: /You got \d of 5/ })).toBeFocused();
  });

  test("the phone menu opens, closes and never covers what has the focus", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const menu = page.getByRole("button", { name: "Menu" });
    const lessons = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Lessons" });
    await tabTo(page, "Menu");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(lessons).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeFocused();
    await expect(lessons).toBeHidden();

    await page.keyboard.press("Enter");
    await tabTo(page, "Sign out");
    await expect(lessons).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(lessons).toBeHidden();

    await menu.focus();
    await page.keyboard.press("Enter");
    await tabTo(page, "Translate");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/translate$/);
    await expect(lessons).toBeHidden();
  });
});

test("nothing moves for those who prefer reduced motion", async ({ page, api }) => {
  await api.reset({ due: ["A"] });
  const moving = () => page.evaluate(() => document.getAnimations().length);
  await page.goto("/review");
  await page.getByRole("button", { name: "Record" }).click();
  await expect(page.getByText("Recording: keep signing.")).toBeVisible();
  expect(await moving()).toBeGreaterThan(0); // the recording bar
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(moving).toBe(0);
  await expect(page.getByText(/match for A/)).toBeVisible();
  expect(await moving()).toBe(0);
});

test.describe("forced colours", () => {
  test.use({ contextOptions: { forcedColors: "active", reducedMotion: "reduce" } });

  test("a switch shows whether it is on, a bar how full it is, and a button its edge", async ({ page, api }) => {
    await api.reset({ due: ["A", "B"] });
    await page.goto("/review");
    const colour = (of: Locator) => of.evaluate((e) => getComputedStyle(e).backgroundColor);
    const keepGoing = page.getByRole("switch", { name: "Keep going" });
    const track = keepGoing.locator("xpath=following-sibling::span[1]");
    const knob = keepGoing.locator("xpath=following-sibling::span[2]");
    expect(await colour(knob)).not.toBe(await colour(track));
    const off = await colour(track);
    await keepGoing.check();
    expect(await colour(track)).not.toBe(off);
    expect(await colour(knob)).not.toBe(await colour(track));

    const bar = page.getByRole("progressbar");
    expect(await colour(bar.locator("div"))).not.toBe(await colour(bar));
    await expect(page.getByRole("button", { name: "Record" })).toHaveCSS("border-top-width", "1px");
  });
});

/** What Chromium tells a screen reader of each live region: its text, by the element it is. */
async function liveRegions(page: Page) {
  const browser = await page.context().newCDPSession(page);
  const { nodes } = await browser.send("Accessibility.getFullAXTree");
  await browser.detach();
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  const text = (node: (typeof nodes)[number]): string =>
    node.role?.value === "StaticText"
      ? node.name?.value
      : (node.childIds ?? []).map((id) => (byId.has(id) ? text(byId.get(id)!) : "")).join("");
  return new Map(
    nodes
      .filter((node) => !node.ignored && node.properties?.some((p) => p.name === "live" && p.value.value !== "off"))
      .map((node) => [node.backendDOMNodeId, text(node)]),
  );
}

// Only a change to a region that was there before is sure to be read out, not one that comes with its text.
test("what comes up by itself does so in a live region that was there before", async ({ page, context, consoleErrors }) => {
  const announced = async (words: RegExp, cause: () => Promise<unknown>) => {
    const before = await liveRegions(page);
    await cause();
    await expect(page.getByText(words).first()).toBeVisible();
    const regions = [...(await liveRegions(page))].filter(([, text]) => words.test(text)).map(([element]) => element);
    expect(regions, String(words)).toHaveLength(1);
    expect.soft(before.get(regions[0]), String(words)).toBe("");
  };
  const record = page.getByRole("button", { name: "Record", exact: true });
  await page.goto("/lessons/alphabet/practice");
  await expect(record).toBeEnabled();
  await announced(/% match for A/, () => record.click());
  await page.goto("/record");
  await expect(record).toBeEnabled();
  await page.route("**/api/clips?*", (route) => route.abort(), { times: 1 });
  await announced(/^A take is waiting/, () => record.click());
  await announced(/^The take was saved\./, () => page.getByRole("button", { name: "Save again" }).click());
  await record.click(); // which takes that away again
  await expect(page.getByText("2 of 25 for this sign")).toBeVisible();
  await announced(/^Deleted the last take/, () => page.getByRole("button", { name: /^Delete last take/ }).click());

  await page.goto("/translate");
  await expect(page.getByRole("region", { name: "Signs so far" }).getByText("A", { exact: true })).toBeVisible();
  await announced(/^A sentence\./, () => page.getByRole("button", { name: "End sentence" }).click());
  await announced(/^You are offline\./, () => context.setOffline(true));
  await context.setOffline(false);
  await expect(page.getByText(/^You are offline\./)).toBeHidden();
  await announced(/^Somebody else is signed in now\./, async () => {
    await signIn(page, "somebody else");
    await comeBack(page);
  });
  consoleErrors.length = 0; // requests made while offline
});
