import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test as base } from "@playwright/test";

import { ApiServer } from "../server";
import { Browser, type Engine, lacks } from "./driver";

const test = base.extend<{ web: Browser }, { api: ApiServer; browserOfEngine: Browser }>({
  api: [
    async ({}, provide) => {
      const api = new ApiServer();
      try {
        await api.start();
        await provide(api);
      } finally {
        await api.dispose();
      }
    },
    { scope: "worker" },
  ],
  browserOfEngine: [
    async ({}, provide, { project }) => {
      const browser = new Browser(project.name as Engine);
      try {
        await browser.open();
        await provide(browser);
      } finally {
        await browser.close();
      }
    },
    { scope: "worker" },
  ],
  /** Signed in, on the home page, with attempts scored by the server. */
  web: async ({ api, browserOfEngine: web }, provide, testInfo) => {
    await api.reset({ due: ["A", "B"], translations: 1 });
    await web.size(1280, 900);
    await web.go("/api/auth/dev-login");
    await web.js("window.e2eRealPractice = true; localStorage.setItem('asigner.training.code', 'e2e')");
    web.troubles();
    await provide(web);
    if (testInfo.status !== testInfo.expectedStatus) writeFileSync(testInfo.outputPath("page.png"), await web.screenshot());
    expect(web.troubles(), "errors in the console").toEqual([]);
  },
});

test.beforeEach(({}, { project }) => {
  const why = lacks(project.name as Engine);
  test.skip(why !== undefined, why);
});

const show = (web: Browser, sign: string | null) => web.js("window.e2eSign = arguments[0]", sign);

test("a review from the home page, with a hit and a miss", async ({ web }) => {
  await web.press("Review 2 signs");
  await web.press("Record");
  await web.see(/90% match for A/);
  await web.press("Next");
  await web.press("Record");
  await web.see(/It looked more like A\./);
  await web.press("Finish");
  await web.see(/1 of 2 signs were recognised\./);
});

test("a hands-free run through a lesson", async ({ web }) => {
  await web.press("Continue");
  await web.press("Keep going");
  await web.press("Record");
  await web.see(/Sign 2 of 5/);
  await web.see(/It looked more like A\./);
  await web.press("Keep going");
});

test("live translation, and its sentence shown large", async ({ web }) => {
  await show(web, "A");
  await web.press("Translate");
  await web.see(/Signs so far\s+A/i);
  await show(web, null);
  await web.press("Show large");
  await web.see(/Turn upside down/);
  await web.press("Close");
});

test("a video translated", async ({ web }) => {
  await web.go("/translate/video");
  await web.see(/Translate a video/);
  await web.type("input[type=file]", join(__dirname, "../clip.webm"));
  await web.press("Translate");
  await web.see(/Download log/);
  await web.see(/Done\./);
});

test("a take recorded, replayed and deleted", async ({ web }) => {
  await web.go("/record");
  await web.press("Record");
  await web.see(/1 of 25 for this sign/);
  await web.press("Your recorded clips");
  await web.press("Show");
  await web.press("Replay");
  await web.see(/A hand was seen in \d+ of \d+ frames/);
  await web.press("Delete");
  await web.see(/Delete for good\?/);
  await web.press("Delete");
  await web.see(/Clip from .* deleted/);
});

test("practice goes on after the server was away", async ({ web, api }) => {
  await web.press("Continue");
  await web.see(/Press Record/);
  await api.stop();
  await web.see(/Reconnecting|dropped/i);
  await api.start();
  await web.press("Record");
  await web.see(/90% match for A/);
  web.troubles(); // of the connection
});

test("a page come back to starts its camera, and is not somebody's who has signed out", async ({ web }) => {
  await web.press("Continue");
  await web.see(/Press Record/);
  await web.js("window.kept = true");
  await web.go("/api/lessons");
  await web.back();
  // WebKitGTK shows the same page again and has ended its camera; Firefox may load a new one.
  await expect.poll(() => web.js("return window.kept ? window.e2eStarts > 1 : window.e2eStarts === 1")).toBe(true);
  await web.press("Record");
  await web.see(/\d+% match/); // made up, as the page is a new one where it is not kept
  await web.go("/translations");
  await web.see(/Sentence 1\./);
  await web.press("Sign out");
  await web.see(/Your progress is kept\./);
  await web.back();
  await web.see(/Sign in with Google to see your translations\./);
  await web.press("Local sign-in"); // back to this page, which the engine has to name to the server
  await web.see(/Sentence 1\./);
});

test("the account downloaded and deleted", async ({ web }) => {
  await web.go("/account");
  await web.press("Download my data");
  await web.press("Delete my account");
  await web.type("dialog input, main input:not([type=hidden])", "delete");
  await web.press("Delete my account for good");
  await web.see(/Your account is deleted/);
});

for (const [how, width, fontSize] of [
  ["on a wide screen", 1280, "16px"],
  // Neither engine makes a window that narrow, so the text grows by as much as is missing.
  ["320 px wide with text at twice its size", 320, "10vw"],
] as const)
  test(`nothing sticks out of any page ${how}`, async ({ web }) => {
    await web.size(width, 900);
    for (const path of [
      ...["/", "/lessons/alphabet", "/lessons/alphabet/practice", "/lessons/alphabet/quiz", "/lessons/alphabet/spell", "/review"],
      ...["/progress", "/translate", "/translate/video", "/translations", "/record", "/record/clips", "/train", "/check", "/account"],
    ]) {
      await web.go(path);
      await web.js("document.documentElement.style.fontSize = arguments[0]", fontSize);
      await expect.poll(() => web.js("return document.body.innerText.includes('Loading…') || !document.querySelector('main h1')")).toBe(false);
      const over = await web.js("return document.documentElement.scrollWidth - document.documentElement.clientWidth");
      expect.soft(over, path).toBe(0);
    }
  });
