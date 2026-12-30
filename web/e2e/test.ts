import { randomBytes } from "node:crypto";

import { type ConsoleMessage, expect, type Locator, type Page, type Route, test as base } from "@playwright/test";

import { FRAME_SIZE, POSE, RIGHT_HAND } from "../src/lib/tracking/features";
import { API, WEB } from "./ports";
import type {} from "./practiceMode";
import { ApiServer } from "./server";

export { expect };

type Fixtures = {
  /** Errors in the browser's console. A test that expects some empties it. */
  consoleErrors: string[];
  /** Data saver is on, so that no test fetches the hand tracker ahead (lib/trackingAhead.ts) unless that is what it is about. */
  saveData: boolean;
};

/** Every test starts signed in, with no data; `api.reset` gives it some. */
export const test = base.extend<Fixtures, { api: ApiServer }>({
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
    { scope: "worker", auto: true },
  ],
  saveData: [true, { option: true }],
  page: async ({ page }, provide) => {
    // When a page's last route has had its `times`, Playwright turns routes off without waiting for it, and one
    // added just then is lost with them. One that no request matches keeps them on.
    const route = page.route.bind(page);
    page.route = async (url, handler, options) => {
      if (options?.times) await route("http://nothing.invalid/", (r) => r.abort());
      return route(url, handler, options);
    };
    await provide(page);
    // A request that a route still has under way fails as the page closes, and Playwright counts that against the next test.
    await page.unrouteAll({ behavior: "ignoreErrors" });
  },
  consoleErrors: [
    async ({ page, api, saveData }, provide) => {
      const errors: string[] = [];
      page.on("console", (m: ConsoleMessage) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      await api.reset();
      await signIn(page, "developer");
      // The access code of /train, as remembered from an earlier visit.
      await page.addInitScript(() => {
        if (!localStorage.getItem("asigner.training.code")) localStorage.setItem("asigner.training.code", "e2e");
      });
      await page.addInitScript((on) => {
        const { connection } = navigator as unknown as { connection: object };
        Object.defineProperty(connection, "saveData", { value: on });
      }, saveData);
      await provide(errors);
      expect(errors, "errors in the console").toEqual([]);
    },
    { auto: true },
  ],
});

/** Has /train ask for the code, which is "e2e", as on a first visit. */
export const askForCode = (page: Page) =>
  page.addInitScript(() => {
    if (localStorage.getItem("been here")) return;
    localStorage.setItem("been here", "yes");
    localStorage.removeItem("asigner.training.code");
  });

/** Empties `consoleErrors`, in which the browser reports what a test had fail on purpose, and nothing else. */
export function forgive(consoleErrors: string[], expected: RegExp) {
  expect(consoleErrors.filter((e) => !expected.test(e))).toEqual([]);
  consoleErrors.length = 0;
}

/** Changes what the fake camera sees from now on. */
export function show(page: Page, sign: "A" | "B" | "C" | null) {
  return page.evaluate((s) => {
    window.e2eSign = s;
  }, sign);
}

/** No hand from now on, until so many ms into the next recording. Timed in the page, where the recording is timed too. */
export const handComesLate = (page: Page, after = 600) =>
  page.evaluate((after) => {
    window.e2eSign = null;
    const watch = new MutationObserver(() => {
      if (!document.body.innerText.includes("Recording: keep signing.")) return;
      watch.disconnect();
      setTimeout(() => (window.e2eSign = "A"), after);
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  }, after);

/** The page's own part: one that was left is only hidden. */
export const main = (page: Page) => page.getByRole("main").filter({ visible: true });
export const alert = (page: Page) => page.getByRole("main").getByRole("alert");
export const record = (page: Page) => page.getByRole("button", { name: /^(Record|Try again)/ });

/** When a sign that was practised comes back, as the server has it. */
export async function schedule(page: Page, gloss: string) {
  const { signs } = await (await page.request.get("/api/progress")).json();
  const { mastery, streak, next_review_at, due } = signs.find((s: { gloss: string }) => s.gloss === gloss);
  return { mastery, streak, next_review_at, due };
}

/** The banner under the camera with the outcome of an attempt. */
export const result = (page: Page) =>
  page.getByRole("status").filter({ has: page.getByRole("meter", { name: /^Match for/ }) });

/** Signs the browser in, as another of its tabs could: the page on screen is not told. */
export async function signIn(page: Page, who: "developer" | "somebody else") {
  const answer =
    who === "developer"
      ? await page.request.get(`${WEB}/api/auth/dev-login`, { maxRedirects: 0 })
      : await page.request.post(`${API}/e2e/other-user`);
  expect(answer.status()).toBeLessThan(400);
}

/** How many of a drawing's pixels have something on them. */
export function drawnOn(canvas: Locator) {
  return canvas.evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
    return data.filter((v, i) => i % 4 === 3 && v > 0).length;
  });
}

/**
 * Answers the next request to delete the account, and no other of that address: the header asks there
 * who is signed in whenever the window gets the focus, and would now and then take the answer.
 */
export async function onDeletion(page: Page, answer: (route: Route) => Promise<void>) {
  let due = true;
  await page.route("**/api/me", (route) => {
    if (!due || route.request().method() !== "DELETE") return route.fallback();
    due = false;
    return answer(route);
  });
}

/** Goes to another page with no page load, so that this one is only hidden. */
export async function leave(page: Page) {
  await page.getByRole("link", { name: "Camera check" }).first().click();
  await expect(page).toHaveURL(/check/);
}

/** Comes back to the page, as to a tab that was not in front. */
export const comeBack = (page: Page) =>
  page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));

/** Goes to another tab, with no picture from the camera, 0.4 s after the page says `words`. Timed in the page, as `handComesLate`. */
export const leaveOnce = (page: Page, words: string) =>
  page.evaluate((words) => {
    new MutationObserver((_, watching) => {
      if (!document.body.innerText.includes(words)) return;
      watching.disconnect();
      setTimeout(() => {
        window.e2ePaused = true;
        Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }, 400);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, words);

/** Comes back after `leaveOnce`. */
export const returnTo = (page: Page) =>
  page.evaluate(() => {
    window.e2ePaused = false;
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
  });

/** Stores a take for whoever is signed in: a hand moving to the side for so many frames of 30, then nothing. */
export async function saveClip(page: Page, label: string, seen = 15) {
  const frames = new Float32Array(FRAME_SIZE * 30);
  for (let i = 0; i < seen; i++) {
    const frame = frames.subarray(i * FRAME_SIZE);
    const x = 0.35 + i * 0.01;
    // Shoulders, elbows and wrists, then the hand: five fingers of four points above the wrist.
    [[0.65, 0.5], [0.35, 0.5], [0.72, 0.75], [0.28, 0.75], [0.7, 0.95], [x, 0.6]].forEach(([px, py], n) =>
      frame.set([px, py, 0], POSE + (11 + n) * 3),
    );
    frame.set([x, 0.6, 0], RIGHT_HAND);
    for (let p = 0; p < 20; p++)
      frame.set([x + (Math.floor(p / 4) - 2) * 0.025, 0.53 - (p % 4) * 0.035, 0], RIGHT_HAND + (p + 1) * 3);
  }
  const answer = await page.request.post(`/api/clips?label=${label}&fps=30&take=${randomBytes(16).toString("hex")}`, {
    data: Buffer.from(frames.buffer),
    headers: { "Content-Type": "application/octet-stream" },
  });
  expect(answer.status()).toBe(201);
}

/** Has attempts scored and stored by the server, on every page opened after this. */
export function realPractice(page: Page) {
  return page.addInitScript(() => {
    window.e2eRealPractice = true;
  });
}
