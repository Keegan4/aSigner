import type { Locator, Page } from "@playwright/test";

import type { Seed } from "./server";
import { expect, forgive, handComesLate, realPractice, result, saveClip, show, test } from "./test";

declare global {
  interface Window {
    /** How much of the page has moved by itself (cumulative layout shift). */
    e2eShift: number;
  }
}

const whole = (what: Locator) => expect(what).toBeInViewport({ ratio: 0.99 });

for (const [name, viewport] of [
  ["a phone", { width: 390, height: 664 }],
  ["a small phone", { width: 320, height: 568 }],
  ["a phone on its side", { width: 844, height: 390 }],
  ["a laptop", { width: 1280, height: 720 }],
] as const) {
  test.describe(name, () => {
    test.use({ viewport });

    test("shows the sign and the camera for an attempt, then what came of it", async ({ page }) => {
      await realPractice(page);
      await page.goto("/lessons/alphabet/learn");
      const camera = page.getByTestId("fake-camera");
      const record = page.getByRole("button", { name: "Record" });
      await whole(camera);
      await whole(record); // by itself, or a newcomer would not know that it is there
      await show(page, "C"); // misses A and B

      for (const [sign, next] of [["A", "B"], ["B", "C"]]) {
        await expect(record).toBeEnabled();
        await page.keyboard.press("Space"); // unlike a click, this does not scroll to the button
        await whole(page.getByRole("region", { name: "Target sign" }).getByText(sign, { exact: true }));
        await whole(camera);
        await whole(record);
        await expect(result(page)).toContainText("Not recognised yet");
        await whole(result(page));
        await page.keyboard.press("n");
        await expect(page.getByRole("heading", { level: 1, name: `Learn: ${next}` })).toBeAttached();
        await whole(camera);
      }
    });
  });
}

for (const [name, viewport] of [
  ["a phone", { width: 375, height: 667 }],
  ["a small phone", { width: 320, height: 568 }],
  ["a phone with the browser's bars", { width: 375, height: 553 }],
  ["a phone on its side", { width: 667, height: 375 }],
  ["a small phone on its side", { width: 568, height: 320 }],
] as const) {
  test.describe(`held in the hand, ${name}`, () => {
    test.use({ viewport, isMobile: true, hasTouch: true });

    test("shows what to do in full, and after a miss where the sign can be seen", async ({ page, api }) => {
      await api.reset({ due: ["A", "B"] });
      await realPractice(page);
      const record = page.getByRole("button", { name: "Record" });
      const bank = page.getByRole("main").getByRole("link", { name: /Sign Bank/ });
      const told = page.getByText("Press Record and have the sign ready before the countdown ends.");
      for (const path of ["/lessons/alphabet/practice", "/lessons/alphabet/learn", "/lessons/alphabet/quiz", "/lessons/alphabet/spell", "/review"]) {
        await test.step(path, async () => {
          await page.goto(path);
          if (path.endsWith("quiz")) await page.getByRole("button", { name: "Start" }).click();
          if (path.endsWith("spell")) {
            await page.getByRole("main").getByRole("textbox").fill("AB");
            await page.keyboard.press("Enter");
          }
          await expect(record).toBeEnabled();
          await whole(told);
          await whole(record);
          await whole(page.getByTestId("fake-camera"));
        });
      }
      await expect(bank).toHaveText([/^See it in the SgSL Sign Bank/]);
      await show(page, "C");
      await page.keyboard.press("Space"); // unlike a tap, this does not scroll to the button
      await expect(result(page)).toContainText("Not recognised yet");
      await whole(result(page));
      await expect(bank).toHaveText([/^See A in the SgSL Sign Bank/]); // and no second one, wherever the page is scrolled to
      await whole(bank);
      // Too low for all of it: what came of the attempt goes first, as before.
      if (name !== "a small phone on its side") await whole(page.getByRole("button", { name: "Try again" }));
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(bank).toHaveText([/^See it in the SgSL Sign Bank/]);
    });
  });
}

test("on a small phone what is due, and what the dots are, is said in full on one line", async ({ page, api }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await api.reset({ due: [..."ABCEFGHIJKL"], learnt: ["K", "L", "M"] });
  await page.goto("/");
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Review 11 signs", exact: true })).toBeVisible();
  const [on, due] = await Promise.all([/^Continue/, /^Review/].map((name) => main.getByRole("link", { name }).boundingBox()));
  expect(due!.y).toBe(on!.y);
  await page.goto("/lessons/alphabet");
  const dots = main.getByRole("img", { name: "Mastery 1 of 5" }).first();
  await whole(dots.getByText("Mastery"));
  expect((await dots.boundingBox())!.height).toBeLessThan(20);
});

test("a session ends with its score and what to do next in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await realPractice(page);
  await page.goto("/lessons/alphabet/learn");
  for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Skip" }).click();
  await page.getByRole("button", { name: "Record" }).click();
  await expect(result(page)).toContainText("Not recognised yet");
  await page.getByRole("button", { name: "Finish" }).click();
  await whole(page.getByText("0 of 5", { exact: true }));
  await whole(page.getByRole("button", { name: "Next 5 signs" }));
});

test("Record is in view on a small laptop where takes are made, without scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  for (const path of ["/train", "/train?signs=A,B&takes=2", "/record"]) {
    await page.goto(path);
    const button = page.getByRole("button", { name: "Record", exact: true });
    await expect(button).toBeEnabled(); // the page runs, and the camera with it
    await expect(button).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
});

test("what sets the ways through a lesson apart is said without pushing its signs down", async ({ page }) => {
  for (const [width, height] of [[390, 664], [640, 400]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/lessons/alphabet");
    await whole(page.getByRole("link", { name: "Start The next 5 signs" }));
    await whole(page.getByRole("link", { name: "Practise this lesson Any sign you pick" }));
    await whole(page.getByRole("link", { name: "Take a quiz A few signs at random" }));
    await whole(page.getByRole("link", { name: "Spell a word One letter after another" }));
    const first = await page.getByRole("main").getByRole("listitem").first().boundingBox();
    expect(first!.y).toBeLessThan(365);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test("a page that is come back to begins at its top, not at the outcome that was seen before", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto("/lessons/alphabet/practice");
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
  await show(page, null);
  await page.getByRole("button", { name: "Record" }).click();
  await whole(result(page));
  await page.getByRole("link", { name: "Back to lesson" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Fingerspelling A-Z" })).toBeVisible();
  await page.getByRole("link", { name: /^Practise/ }).first().click();
  await expect(result(page)).toBeAttached();
  await page.waitForTimeout(700); // longer than scrolling takes
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.getByRole("button", { name: "Try again" }).click(); // the next one is shown as ever
  await expect(page.getByText("Get the sign ready…").first()).toBeAttached();
  await whole(result(page));
});

/** Has the API answer late, and adds up how much each page opened after this moves. */
async function measureShift(page: Page) {
  await page.route("**/api/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700)); // long enough to be painted without it
    await route.fallback();
  });
  await page.addInitScript(() => {
    window.e2eShift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.e2eShift += (entry as unknown as { value: number }).value;
    }).observe({ type: "layout-shift", buffered: true });
  });
}

test("nothing jumps when what a page loads arrives", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await measureShift(page);
  for (const [path, heading] of [
    ["/lessons/alphabet", "Fingerspelling A-Z"],
    ["/lessons/alphabet/practice", "Practise: A"],
    ["/lessons/alphabet/quiz", "Quiz: Fingerspelling A-Z"],
    ["/account", "Your account"],
    ["/progress", "Your progress"],
    ["/translate", "Translate"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText("Loading…")).toHaveCount(0);
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => window.e2eShift), path).toBeLessThan(0.05);
  }
});

for (const [who, seed, last] of [
  ["who has done nothing yet", {}, "Start Fingerspelling A-Z"],
  ["with progress", { tried: ["A", "B"] }, "Continue Fingerspelling A-Z"],
  ["with nothing left to do", { tried: [..."ABCEFGHIJ"], attempts: [0, 1, 2, 3, 4].map((i) => ["B", 1, i > 1]) }, "Practise what you missed most"],
  ["with nothing at all to do", { tried: [..."ABCEFGHIJ"] }, "see your progress"],
  ["with signs due", { due: ["A", "B", "C"], tried: ["D"] }, "Review 3 signs"],
] as const) {
  test(`the home page does not jump for somebody ${who}`, async ({ page, api }) => {
    await api.reset({ ...seed } as Seed);
    await measureShift(page);
    for (const [width, height] of [[320, 568], [390, 844], [768, 1024], [1280, 720], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await page.goto("/");
      await expect(page.getByRole("main").getByRole("link", { name: last })).toBeVisible();
      await expect(page.getByRole("main").getByRole("link", { name: "Translate", exact: true })).toBeVisible();
      await page.waitForTimeout(100);
      expect.soft(await page.evaluate(() => window.e2eShift), `${width} wide`).toBeLessThan(0.02);
    }
  });
}

test("the home page does not jump for somebody whose sign-in has run out", async ({ page, context, consoleErrors }) => {
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("link", { name: "Start Fingerspelling A-Z" })).toBeVisible();
  await context.clearCookies();
  await measureShift(page);
  for (const [width, height] of [[320, 568], [390, 844], [768, 1024], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(page.getByRole("main").getByRole("link", { name: "Sign in to go on" })).toBeVisible();
    await page.waitForTimeout(100);
    expect.soft(await page.evaluate(() => window.e2eShift), `${width} wide`).toBeLessThan(0.02);
  }
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

for (const [dev, way] of [[true, "the local sign-in"], [false, "plain words"]] as const)
  test(`without Google there is ${way} in its place, and nothing jumps`, async ({ page, context, consoleErrors }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Your account: Local developer" })).toBeVisible();
    await context.clearCookies();
    let answer = () => {};
    await page.route("**/api/auth/methods", async (route) => {
      await new Promise<void>((resolve) => (answer = resolve));
      await route.fulfill({ json: { google: false, dev } });
    });
    const main = page.getByRole("main");
    const google = page.locator('a[href="/api/auth/login"]').filter({ visible: true });
    const local = page.locator('a[href="/api/auth/dev-login"]').filter({ visible: true });
    for (const [width, height] of [[320, 568], [390, 844], [1280, 720]]) {
      await page.setViewportSize({ width, height });
      for (const [path, below] of [["/", "Basic words"], ["/lessons/alphabet", "Z"], ["/translate", "Sign in to translate."]]) {
        await page.goto(path);
        await expect(main.getByText(below, { exact: true }).first()).toBeVisible();
        await expect(google).toHaveCount(2); // in the header and on the page
        const height = await main.evaluate((m) => m.scrollHeight);
        answer();
        await expect(google).toHaveCount(0);
        await expect(local).toHaveCount(dev ? 2 : 0);
        await expect(main.getByText("Signing in is not set up on this server yet.")).toHaveCount(dev ? 0 : 1);
        expect.soft(await main.evaluate((m) => m.scrollHeight), `${path}, ${width} wide`).toBe(height);
      }
    }
    forgive(consoleErrors, /401 \(Unauthorized\)/);
  });

test("a bar that stands at none shows nothing", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const bar = page.getByRole("progressbar", { name: "Fingerspelling A-Z: signs practised" });
  await expect(bar).toBeVisible();
  const inside = () => bar.evaluate((b) => b.firstElementChild!.getBoundingClientRect().right - b.getBoundingClientRect().left);
  await expect.poll(inside).toBeLessThan(-1);
});

/** Text that is off the screen or sticks out of the box it is in, what makes the page scroll sideways, and what overlaps in the header. */
function cutOff(): string[] {
  const wide = document.documentElement.clientWidth;
  const found = document.documentElement.scrollWidth > wide ? [`the page is ${document.documentElement.scrollWidth} wide`] : [];
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const parent = texts.currentNode.parentElement!;
    // Key names are for whoever has a keyboard; a touch screen does not show them. The landmarks scroll by themselves.
    if (!parent.checkVisibility({ visibilityProperty: true }) || parent.closest(".sr-only, .max-sm\\:sr-only, kbd, aside[aria-label='Landmark output']")) continue;
    const range = document.createRange();
    range.selectNodeContents(texts.currentNode);
    const text = range.getBoundingClientRect();
    if (text.width === 0) continue;
    for (let box: Element | null = parent; box; box = box.parentElement) {
      const style = getComputedStyle(box);
      if (/auto|scroll/.test(style.overflowX)) break; // can be scrolled to
      const edge = box === document.documentElement || style.overflowX !== "visible" || parseFloat(style.borderRightWidth) > 0;
      const { left, right } = box.getBoundingClientRect();
      if (style.display === "inline" || !edge || (text.right <= right + 1 && text.left >= left - 1)) continue;
      found.push(`"${texts.currentNode.textContent}" is ${Math.round(Math.max(text.right - right, left - text.left))} px out of its box`);
      break;
    }
  }
  for (const box of document.querySelectorAll("dl > div")) {
    const { right } = box.getBoundingClientRect();
    const past = right - box.parentElement!.getBoundingClientRect().right;
    if (past > 1) found.push(`the box "${box.textContent}" is ${Math.round(past)} px wider than its place`);
  }
  for (const input of document.querySelectorAll("input[type=file]")) {
    // Its button is cut off without a trace in the document.
    const over = parseFloat(getComputedStyle(input, "::file-selector-button").width) - input.clientWidth;
    if (over > 0) found.push(`a file field's button is ${Math.round(over)} px wider than the field`);
  }
  const controls = [...document.querySelectorAll("header a:not(.sr-only), header button")].filter((c) => c.checkVisibility());
  const boxes = controls.map((c) => ({ name: c.textContent, box: c.getBoundingClientRect() }));
  boxes.forEach((a, i) => {
    for (const b of boxes.slice(i + 1)) {
      const beside = a.box.right <= b.box.left + 1 || b.box.right <= a.box.left + 1;
      if (!beside && a.box.bottom > b.box.top + 1 && b.box.bottom > a.box.top + 1) found.push(`"${a.name}" overlaps "${b.name}"`);
    }
  });
  return found;
}

test("the home page fits a small phone with text at twice its size", async ({ page, api }) => {
  await api.reset({ tried: ["A", "B"] });
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/");
  await expect(page.getByRole("main").getByText(/2 signs come back/)).toBeVisible();
  await expect(page.getByRole("main").getByRole("link", { name: "Translate", exact: true })).toBeVisible();
  await page.addStyleTag({ content: "html { font-size: 32px }" });
  expect(await page.evaluate(cutOff)).toEqual([]);
});

test("past translations take little room on a phone, with every button large enough to press", async ({ page, api, context }) => {
  await context.grantPermissions(["clipboard-write"]);
  await api.reset({ translations: 3 });
  for (const [width, most] of [[390, 165], [360, 165], [320, 215]]) {
    await page.setViewportSize({ width, height: 664 });
    await page.goto("/translations");
    const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "Sentence 2." });
    await expect(row.getByRole("button")).toHaveText(["Show large", "Correct", "Copy", "Speak", "Delete"]);
    const height = async () => (await row.boundingBox())!.height;
    const before = await height();
    expect(before, `${width} wide`).toBeLessThan(most);
    for (const button of await row.getByRole("button").all()) {
      const box = (await button.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
    await row.getByRole("button", { name: "Copy translation: Sentence 2." }).click();
    await expect(row.getByRole("button")).toHaveText(["Show large", "Correct", "Copied", "Speak", "Delete"]);
    expect(await height()).toBe(before);
    await row.getByRole("button", { name: "Delete translation: Sentence 2." }).click();
    const asked = row.getByRole("group", { name: "Confirm delete" });
    await expect(asked).toBeVisible();
    if (width > 320) expect(await height()).toBe(before); // on the smallest it takes a second line
    const [yes, no] = await Promise.all(["Yes, delete translation: Sentence 2.", "Cancel"].map((name) => asked.getByRole("button", { name }).boundingBox()));
    // Beside each other or one below the other, never touching.
    expect(Math.max(no!.x - yes!.x - yes!.width, no!.y - yes!.y - yes!.height), `${width} wide`).toBeGreaterThanOrEqual(8);
  }
});

for (const [where, viewport, fontSize] of [
  ["on a small phone with text at twice its size", { width: 320, height: 568 }, 32],
  ["on a phone with text at twice its size", { width: 390, height: 844 }, 32],
  ["on a laptop with text at twice its size", { width: 1280, height: 720 }, 32],
  ["on a laptop zoomed in to 400%", { width: 320, height: 180 }, 16],
] as const) test.describe("large text", () => {
  test.use({ viewport, contextOptions: { reducedMotion: "reduce" } });

  test(`nothing is cut off ${where}`, async ({ page, api, context, consoleErrors }) => {
    test.setTimeout(120_000);
    await api.reset({ tried: [..."ABCEFGHIJ"] });
    await page.goto("/");
    await expect(page.getByRole("main").getByText("You can still translate or see your progress.")).toBeVisible();
    await page.addStyleTag({ content: `html { font-size: ${fontSize}px }` });
    expect.soft(await page.evaluate(cutOff), "home with nothing to do").toEqual([]);
    await api.reset({
      translations: 1,
      due: ["A"],
      tried: ["B"],
      attempts: [["A", 0, true], ...Array.from({ length: 4 }, (): [string, number, boolean, string] => ["A", 1, false, "B"])],
      clips: { A: 1, UNDERSTAND: 1 },
    });
    const check = async (where: string) => {
      await expect(page.getByText("Loading…")).toHaveCount(0);
      await page.addStyleTag({ content: `html { font-size: ${fontSize}px }` });
      expect.soft(await page.evaluate(cutOff), where).toEqual([]);
    };
    for (const [path, shown] of [
      ["/", "Review 1 sign"],
      ["/lessons/alphabet", "Take a quiz"],
      ["/lessons/alphabet/learn", "Sign 1 of 5"],
      ["/lessons/alphabet/spell", "Start spelling"],
      ["/lessons/alphabet/practice", "Press Record"],
      ["/lessons/alphabet/quiz", "Make the sign"],
      ["/review", "Sign 1 of 1"],
      ["/progress", "Due for review"],
      ["/progress/practice", "Sign 1 of 1"],
      ["/progress/practice/1-2", "Sign 1 of 4"],
      ["/translate", "Right hand"],
      ["/translate/video", "Translate a video"],
      ["/translations", "Sentence 1."],
      ["/record", "Press Record."],
      ["/record/clips", "Your recorded clips"],
      ["/train", "Press Record."],
      ["/account", "What is stored"],
      ["/check", "Tracking rate"],
    ]) {
      await page.goto(path);
      await expect(page.getByRole("main").getByText(shown).first()).toBeVisible();
      await check(path);
    }
    await page.goto("/train?signs=UNDERSTAND,HELLO&takes=1");
    await page.getByRole("button", { name: "Record" }).click();
    await expect(page.getByText("That is all. Thank you!")).toBeVisible();
    await check("the end of what a link to /train asks for");
    await page.getByRole("button", { name: "Delete all my takes" }).click();
    await check("deleting all takes");
    await page.route("**/api/training/signs", (route) => route.fulfill({ status: 403 }));
    await page.reload();
    await page.getByLabel("Access code").waitFor();
    await check("the code of /train");
    forgive(consoleErrors, /403 \(Forbidden\)/);
    await page.goto("/");
    await page.getByLabel("Find a sign").fill("un");
    await expect(page.getByRole("link", { name: "UNDERSTAND" })).toBeVisible();
    await check("a sign found");
    await page.getByRole("button", { name: "Menu" }).click();
    await check("the menu");
    await page.goto("/lessons/alphabet/practice");
    await show(page, "B");
    await page.getByRole("button", { name: "Record" }).click();
    await expect(result(page)).toBeVisible();
    await check("the outcome of an attempt");
    await page.goto("/record");
    await handComesLate(page);
    await page.getByRole("button", { name: "Record", exact: true }).click();
    await expect(page.getByRole("button", { name: "Keep it anyway" })).toBeVisible();
    await check("a take that was not saved");
    await saveClip(page, "B", 12);
    await page.goto("/record/clips");
    await page.getByRole("button", { name: "Show clips of B" }).click();
    await expect(page.getByRole("switch", { name: /^Only those with no hand seen/ })).toBeVisible();
    await check("clips with no hand for most of the time");

    await context.clearCookies();
    for (const path of ["/", "/progress"]) {
      await page.goto(path);
      await expect(page.getByRole("banner").getByRole("link", { name: "Sign in with Google" })).toBeVisible();
      await check(`${path}, signed out`);
    }
    forgive(consoleErrors, /401 \(Unauthorized\)/);
  });
});
