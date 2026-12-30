import { createServer, type RequestListener } from "node:http";

import type { APIRequestContext, Page } from "@playwright/test";

import { API, API_PORT } from "./ports";
import type { ApiServer } from "./server";
import { expect, forgive, realPractice, test } from "./test";

const LESSON = "/lessons/alphabet";
const PAGES = [LESSON, `${LESSON}/practice`];

/**
 * A page once it has its lessons. Of the home page the first copies are from before there was an API
 * server, and any page goes without when that takes over 0.3 s, as on a busy machine, and says so for 5 s.
 */
async function withLessons(request: APIRequestContext, path = "/") {
  let answer!: { html: string; caching: string };
  await expect
    .poll(
      async () => {
        const response = await request.get(path);
        answer = { html: await response.text(), caching: response.headers()["cache-control"] };
        return answer.html;
      },
      { intervals: [500], message: path },
    )
    .toContain(path === "/" ? "The one-handed manual alphabet" : "Fingerspelling A-Z");
  return answer;
}

/** Puts `listener` in the place of the API server while `run` runs. */
async function inPlaceOf(api: ApiServer, listener: RequestListener, run: () => Promise<void>) {
  await api.stop();
  const other = createServer(listener);
  await new Promise<void>((resolve) => other.listen(API_PORT, "localhost", resolve));
  try {
    await run();
  } finally {
    other.closeAllConnections();
    await new Promise((resolve) => other.close(resolve));
    await api.start();
  }
}

/** Holds the page's code back until what it gives back is called. */
async function withoutCode(page: Page) {
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  await page.route("**/_next/static/chunks/**/*.js*", async (route) => {
    await held;
    await route.fallback();
  });
  return release;
}

test("nothing of whoever is signed in is in the HTML", async ({ page, api, playwright, baseURL }) => {
  await api.reset({ due: ["A"], tried: ["B"] });
  const nobody = await playwright.request.newContext({ baseURL });
  try {
    // One copy for everybody. It may be made again meanwhile, but not differently.
    const theirs = await withLessons(page.request);
    expect((await withLessons(nobody)).html).toBe(theirs.html);
    for (const path of ["/", ...PAGES]) {
      const { html, caching } = await withLessons(page.request, path);
      expect(html, path).toContain("Fingerspelling A-Z");
      expect(html, path).not.toMatch(/Local developer|dev@localhost|next_review_at|max_mastery|Mastery \d/);
      if (path !== "/") expect(caching, path).toMatch(/private.*no-store/);
    }
  } finally {
    await nobody.dispose();
  }
});

test("a lesson can be read, and its links used, before the page's code is there", async ({ page, consoleErrors }) => {
  await withLessons(page.request);
  await withLessons(page.request, LESSON);
  const main = page.getByRole("main");
  const start = await withoutCode(page);
  await page.goto("/", { waitUntil: "commit" });
  await expect(main.getByRole("link", { name: "Start with Fingerspelling A-Z" })).toBeVisible();
  await page.goto(LESSON, { waitUntil: "commit" });
  await expect(main.getByRole("heading", { level: 2, name: "A", exact: true })).toBeVisible();
  await expect(main.getByText("Sign in with Google")).toHaveCount(0);
  await main.getByRole("link", { name: "Practise B" }).click();
  await expect(main.getByRole("heading", { level: 1, name: "Practise: B" })).toBeVisible();
  await expect(main.getByTestId("fake-camera")).toHaveCount(0);
  await expect(main.getByLabel("Sign", { exact: true })).toBeDisabled();
  start();
  await expect(main.getByRole("button", { name: "Record" })).toBeEnabled();
  await main.getByLabel("Sign", { exact: true }).selectOption({ label: "C" });
  await expect(main.getByRole("heading", { level: 1, name: "Practise: C" })).toBeVisible();

  await page.context().clearCookies();
  await page.unroute("**/_next/static/chunks/**/*.js*");
  const again = await withoutCode(page);
  for (const path of PAGES) {
    await withLessons(page.request, path);
    await page.goto(path, { waitUntil: "commit" });
    await expect(main.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  }
  again();
  forgive(consoleErrors, /401 \(Unauthorized\)|ERR_ABORTED/);
});

test("a session that is over does not start the camera", async ({ page, context, baseURL, consoleErrors }) => {
  await realPractice(page);
  await context.clearCookies();
  await context.addCookies([{ name: "asigner_session", value: "over", url: baseURL! }]);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => {
      throw new Error("The camera was asked for.");
    };
  });
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByRole("main").getByRole("link", { name: "Sign in with Google" })).toBeVisible();
  }
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("a lesson's HTML is seconds old, is asked for with no cookie, and gives way to what the browser is told", async ({
  page,
  api,
}) => {
  const known = await (await page.request.get(`${API}/api/lessons/alphabet`)).json();
  const all = await (await page.request.get(`${API}/api/lessons`)).json();
  const cookies: (string | undefined)[] = [];
  let learnt = false;
  // As from a server whose model is changed while the page is open.
  const answer: RequestListener = (request, response) => {
    if (!request.url?.startsWith("/api/lessons")) return void response.writeHead(500).end();
    cookies.push(request.headers.cookie);
    const signs = known.signs.map((sign: object) => ({ ...sign, can_score: learnt }));
    response.setHeader("Content-Type", "application/json");
    if (request.url === "/api/lessons") return void response.end(JSON.stringify(all));
    response.end(JSON.stringify({ ...known, signs }));
  };
  await inPlaceOf(api, answer, async () => {
    const html = async () => (await page.request.get(LESSON)).text();
    learnt = true;
    const scored = (html: string) => html.includes("Practise this lesson") && !html.includes("Not scored yet");
    await expect.poll(async () => scored(await html())).toBe(true);
    learnt = false;
    await expect.poll(html).toContain("Not scored yet");
    expect(new Set(cookies)).toEqual(new Set([undefined]));

    await page.route("**/api/me", (route) => route.fulfill({ json: { id: 1, name: "Local developer", email: "" } }));
    await page.route("**/api/auth/methods", (route) => route.fulfill({ json: { google: true, dev: false } }));
    await page.route("**/api/progress", (route) => route.fulfill({ json: { max_mastery: 5, signs: [] } }));
    const start = await withoutCode(page);
    await page.goto(LESSON, { waitUntil: "commit" });
    await expect(page.getByText("Not scored yet").first()).toBeVisible();
    learnt = true;
    start();
    await expect(page.getByRole("link", { name: "Start The next 5 signs" })).toBeVisible();
    await expect(page.getByText("Not scored yet")).toHaveCount(0);
  });
});

test("a page does not wait long for an API server that is slow or gone", async ({ page, api, consoleErrors }) => {
  await inPlaceOf(api, () => {}, async () => {
    for (const path of ["/", ...PAGES]) {
      const asked = Date.now();
      expect((await page.request.get(path)).status()).toBe(200);
      expect(Date.now() - asked, path).toBeLessThan(3000);
    }
  });
  await api.stop();
  await page.goto(LESSON);
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await api.start();
  await page.getByRole("main").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("link", { name: "Take a quiz" })).toBeVisible();
  forgive(consoleErrors, /500 \(Internal Server Error\)/);
});

test("the translator can be read before the page's code is there, and starts nothing until it is known who is signed in", async ({
  page,
  context,
  baseURL,
  consoleErrors,
}) => {
  const sockets: string[] = [];
  page.on("websocket", (socket) => sockets.push(socket.url()));
  const main = page.getByRole("main");
  const start = await withoutCode(page);
  let answer!: () => void;
  const asked = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/api/me", async (route) => {
    await asked;
    await route.fallback();
  });
  await page.goto("/translate", { waitUntil: "commit" });
  await expect(main.getByRole("heading", { name: "Signs so far" })).toBeVisible();
  const asking = page.waitForRequest("**/api/me");
  start();
  await asking;
  await page.waitForTimeout(500);
  await expect(main.getByTestId("fake-camera")).toHaveCount(0);
  expect(sockets).toEqual([]);
  answer();
  await expect(main.getByTestId("fake-camera")).toBeVisible();
  await expect.poll(() => sockets.length).toBe(1);

  // A session that is over looks the same until the server has said so.
  await context.clearCookies();
  await context.addCookies([{ name: "asigner_session", value: "over", url: baseURL! }]);
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector("[data-testid=fake-camera]")) document.documentElement.dataset.camera = "started";
    }).observe(document, { childList: true, subtree: true });
  });
  sockets.length = 0;
  await page.goto("/translate");
  await expect(main).toContainText("Sign in to translate.");
  await expect(main.getByRole("heading", { name: "Signs so far" })).toHaveCount(0);
  await expect(page.locator("html")).not.toHaveAttribute("data-camera");
  expect(sockets).toEqual([]);

  // Without one there is nothing to show but the way to sign in.
  await context.clearCookies();
  expect(await (await page.request.get("/translate")).text()).not.toContain("Signs so far");
  forgive(consoleErrors, /401 \(Unauthorized\)|ERR_ABORTED/);
});
