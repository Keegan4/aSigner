import path from "node:path";

import type { Page, WebSocketRoute } from "@playwright/test";

import { POSE } from "../src/lib/tracking/features";
import { alert, comeBack, expect, forgive, main, realPractice, show, test } from "./test";

/** Every page that asks the server for something, and what it shows once it has it. */
const PAGES: [path: string, content: (page: Page) => ReturnType<Page["locator"]>][] = [
  ["/", (p) => p.getByRole("link", { name: "Fingerspelling A-Z", exact: true })],
  ["/lessons/alphabet", (p) => p.getByRole("link", { name: "Take a quiz" })],
  ["/lessons/alphabet/learn", (p) => p.getByText("Sign 1 of 5")],
  ["/lessons/alphabet/spell", (p) => p.getByRole("button", { name: "Start spelling" })],
  ["/lessons/alphabet/practice", (p) => p.getByRole("button", { name: "Record" })],
  ["/lessons/alphabet/quiz", (p) => p.getByRole("button", { name: "Start" }).first()],
  ["/review", (p) => p.getByText("Sign 1 of 1")],
  ["/progress", (p) => p.getByRole("region", { name: "Last 14 days" })],
  ["/progress/practice", (p) => p.getByText("No signs to pick out for now.")],
  ["/translations", (p) => p.getByText("Sentence 1.", { exact: true })],
  ["/account", (p) => p.getByRole("button", { name: "Delete my account…" })],
  ["/train", (p) => p.getByRole("region", { name: "Sign to record" })],
  ["/record/clips", (p) => p.getByText("No clips yet.")],
  ["/record", (p) => p.getByRole("region", { name: "Sign to record" })],
];

const retry = (page: Page) => alert(page).getByRole("button", { name: "Try again" });

/** Fails the test if the page is loaded afresh from here on. */
async function noReload(page: Page) {
  await page.evaluate(() => Object.assign(window, { stillHere: true }));
  return async () => expect(await page.evaluate(() => "stillHere" in window)).toBe(true);
}

test.beforeEach(({ api }) => api.reset({ due: ["A"], translations: 1 }));

test("every page says when the server fails, and tries again in place", async ({ page, consoleErrors }) => {
  for (const [path, content] of PAGES) {
    await test.step(path, async () => {
      await page.route("**/api/**", (route) => route.fulfill({ status: 500, body: "Internal Server Error" }));
      await page.goto(path);
      await expect(alert(page)).toContainText(/problem|could not be loaded|answered 500/);
      const stayed = await noReload(page);
      await page.getByRole("button", { name: "Try again to connect to the server" }).press("Enter");
      await expect(main(page)).toBeFocused();
      await expect(alert(page)).toBeVisible(); // still down
      await page.unroute("**/api/**");
      await retry(page).click();
      await expect(content(page)).toBeVisible();
      await expect(alert(page)).toHaveCount(0);
      await expect(main(page)).toBeFocused(); // where the button was, for whoever has only a keyboard
      // The header had failed as well, and is back with the page.
      await expect(page.getByRole("banner").getByText("Local developer").first()).toBeVisible();
      await stayed();
    });
  }
  forgive(consoleErrors, /500 \(Internal Server Error\)/);
});

test("a lesson that is gone does not take the others along, but signs that could not be had are asked for again", async ({
  page,
  api,
  consoleErrors,
}) => {
  const missed = (gloss: string) => Array.from({ length: 5 }, (): [string, number, boolean] => [gloss, 1, false]);
  await api.reset({ due: ["GOOD", "A"], attempts: [...missed("GOOD"), ...missed("A")], learnt: ["GOOD"] });
  const signs = "**/api/signs";
  for (const [path, heading] of [["/review", "Review: A"], ["/progress/practice", "Extra practice: A"]]) {
    await page.route(signs, async (route) => {
      const lessons: { slug: string }[] = await (await route.fetch()).json();
      await route.fulfill({ json: lessons.filter(({ slug }) => slug !== "basic-words") });
    });
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page.getByText("Sign 1 of 1")).toBeVisible();
    await page.unroute(signs);
    await page.route(signs, (route) => route.abort());
    await page.reload();
    await expect(alert(page)).toContainText("cannot be reached right now");
    await page.unroute(signs);
    await retry(page).click();
    await expect(page.getByText("Sign 1 of 2")).toBeVisible();
  }
  forgive(consoleErrors, /ERR_FAILED/);
});

test("no page waits forever for a server that does not answer", async ({ page }) => {
  await page.clock.install();
  for (const [path, content] of PAGES) {
    await test.step(path, async () => {
      await page.route("**/api/**", () => {});
      const asked = page.waitForRequest("**/api/**");
      await page.goto(path, { waitUntil: "commit" });
      await asked;
      await expect(async () => {
        await page.clock.runFor(5000);
        await expect(alert(page)).toContainText("taking too long", { timeout: 100 });
      }).toPass();
      await page.unroute("**/api/**");
      await retry(page).click();
      await expect(async () => {
        await page.clock.runFor(100);
        await expect(content(page)).toBeVisible({ timeout: 100 });
      }).toPass();
    });
  }
});

test("going offline is said, and a page opened then loads once back online", async ({
  page,
  context,
  consoleErrors,
}) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Fingerspelling A-Z", exact: true })).toBeVisible();
  const stayed = await noReload(page);
  await context.setOffline(true);
  const note = page.getByRole("banner").getByRole("status").filter({ hasText: "offline" });
  await expect(note).toContainText("You are offline.");
  await page.getByRole("link", { name: "Progress" }).first().click();
  await context.setOffline(false);
  await expect(page.getByRole("region", { name: "Last 14 days" })).toBeVisible();
  await expect(note).toBeHidden();
  await stayed();
  forgive(consoleErrors, /ERR_INTERNET_DISCONNECTED/);
});

test("a page that failed while offline loads by itself once back online", async ({ page, context, consoleErrors }) => {
  let gone = false;
  await page.route("**/api/progress", (route) => (gone ? route.abort("internetdisconnected") : route.fallback()));
  await page.goto("/progress");
  await expect(page.getByRole("region", { name: "Last 14 days" })).toBeVisible();
  await page.getByRole("link", { name: "Translate", exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Translate" })).toBeVisible();
  gone = true;
  await page.goBack();
  await expect(alert(page)).toContainText("cannot be reached");
  await context.setOffline(true);
  gone = false;
  await context.setOffline(false);
  await expect(page.getByRole("region", { name: "Last 14 days" })).toBeVisible();
  forgive(consoleErrors, /ERR_INTERNET_DISCONNECTED/);
});

test("a page that failed while the server was away loads by itself on coming back to it", async ({ page, consoleErrors }) => {
  await page.route("**/api/**", (route) => route.fulfill({ status: 500, body: "Internal Server Error" }));
  await page.goto("/progress");
  await expect(alert(page)).toBeVisible();
  await expect(page.getByRole("banner").getByText("Not connected").first()).toBeAttached();
  await page.unroute("**/api/**");
  await comeBack(page);
  await expect(page.getByRole("region", { name: "Last 14 days" })).toBeVisible();
  await expect(page.getByRole("banner").getByText("Local developer").first()).toBeVisible();
  forgive(consoleErrors, /500 \(Internal Server Error\)/);
});

test("a practice attempt cut off by the network can be made again", async ({ page, context, consoleErrors }) => {
  await realPractice(page);
  await page.goto("/lessons/alphabet/practice");
  await page.getByRole("button", { name: "Record" }).click();
  await expect(page.getByText("Recording: keep signing.")).toBeVisible();
  await context.setOffline(true);
  await expect(alert(page)).toContainText("The connection dropped during that attempt.");
  await context.setOffline(false);
  await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Record" })).toBeFocused();
  await page.getByRole("button", { name: "Record" }).click();
  await expect(page.getByText("90% match for A")).toBeVisible();
  forgive(consoleErrors, /WebSocket connection|ERR_INTERNET_DISCONNECTED/);
});

test("the translator notices a connection that has died without a word", async ({ page }) => {
  await page.clock.install();
  let dead = false;
  let connections = 0;
  let answers = 0;
  await page.routeWebSocket("**/ws/translate", (ws) => {
    const first = ++connections === 1;
    const server = ws.connectToServer();
    server.onMessage((message) => {
      if (first && dead) return;
      ws.send(message);
      answers++;
    });
  });
  await page.goto("/translate");
  const signing = async (seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) await page.clock.runFor(100);
  };
  await signing(1);
  await expect(page.getByText("Connected", { exact: true }).first()).toBeVisible();
  // From here on no time passes in the page but what is signed, however long that takes here.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  // The server answers at its own pace, and the question from before the clock was stopped must not be left open.
  const before = answers;
  await expect(async () => {
    await signing(0.1);
    expect(answers).toBeGreaterThan(before);
  }).toPass({ intervals: [100] });
  dead = true;
  await signing(20); // the server may only be busy writing a sentence
  expect(connections).toBe(1);
  await signing(9);
  expect(connections).toBe(2);
  await expect(page.getByText("Connected", { exact: true }).first()).toBeVisible();
});

test("a take that could not be sent says so and leaves the recorder usable", async ({ page, consoleErrors }) => {
  for (const [path, url] of [["/record", "**/api/clips?*"], ["/train", "**/api/training/samples?*"]]) {
    await page.route(url, (route) => route.abort());
    await page.goto(path);
    await show(page, "A");
    await page.getByRole("button", { name: "Record" }).click();
    await expect(alert(page)).toContainText(/was not saved\. The aSigner server cannot be reached/);
    await expect(page.getByRole("button", { name: "Record" })).toBeEnabled();
  }
  forgive(consoleErrors, /ERR_FAILED/);
});

test("the camera view asks again for code that did not load", async ({ page, consoleErrors }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Fingerspelling A-Z", exact: true })).toBeVisible();
  const chunks = "**/_next/static/chunks/**";
  await page.goto("/check", { waitUntil: "commit" });
  await expect(page.getByTestId("fake-camera")).toBeVisible();
  // Which chunk holds the tracker is the bundler's business: find it by what it contains.
  const tracker = await page.evaluate(async () => {
    const urls = performance.getEntriesByType("resource").map((e) => e.name).filter((n) => n.includes("/chunks/"));
    for (const url of urls) if ((await (await fetch(url)).text()).includes("fake-camera")) return url;
  });
  expect(tracker).toBeTruthy();
  await page.route(chunks, (route) => (route.request().url() === tracker ? route.abort() : route.fallback()));
  await page.reload();
  await expect(alert(page)).toContainText("The camera view could not be loaded.");
  const stayed = await noReload(page);
  await page.unroute(chunks);
  await retry(page).or(page.getByRole("main").getByRole("button", { name: "Try again" })).first().click();
  await expect(page.getByTestId("fake-camera")).toBeVisible();
  await expect(main(page)).toBeFocused();
  await stayed();
  forgive(consoleErrors, /ERR_FAILED/);
});

test("a video is translated, and a server that falls silent does not keep it waiting", async ({ page }) => {
  let silent = false;
  await page.routeWebSocket("**/ws/translate-video", (ws) => {
    const server = ws.connectToServer();
    server.onMessage((message) => {
      if (!(silent && String(message).includes('"done"'))) ws.send(message);
    });
  });
  await page.goto("/translate/video");
  await page.getByLabel("Video file").setInputFiles(path.join(__dirname, "clip.webm"));
  const start = page.getByRole("button", { name: /^Translate( again)?$/ });
  await start.click();
  const read = page.getByRole("region", { name: "Translation" });
  await expect(read).toContainText("A");
  await expect(page.getByRole("button", { name: /Download/ })).toBeVisible();
  await expect(start).toHaveText("Translate again"); // it ran to the end
  const row = page.getByRole("row").nth(4);
  const at = parseFloat(await row.getByRole("cell").first().innerText());
  await row.click();
  const video = page.locator("video");
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(at, 1);

  await page.clock.install();
  silent = true;
  await start.click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "100%");
  await page.clock.runFor(31_000);
  await expect(alert(page)).toContainText("The connection to the aSigner server was lost.");
  await expect(start).toBeEnabled();
});

test("the camera check gives up on a server that stays away, and connects when asked", async ({ page }) => {
  await page.clock.install();
  let away = true;
  await page.routeWebSocket("**/ws/echo", (ws) => (away ? ws.close({ code: 1011 }) : ws.connectToServer()));
  await page.goto("/check");
  await expect(async () => {
    await page.clock.runFor(5000);
    await expect(alert(page)).toContainText("connection", { timeout: 100 });
  }).toPass({ intervals: [100] });
  away = false;
  await retry(page).click();
  await expect(page.getByText(/^Connected, \d+ frames received$/)).toBeVisible();
  await expect(alert(page)).toHaveCount(0);
});

test("a translator left in a tab behind others keeps its connection and unfinished sentence", async ({ page }) => {
  await page.clock.install();
  let connections = 0;
  await page.routeWebSocket("**/ws/translate", (ws) => {
    connections++;
    ws.connectToServer();
  });
  await page.goto("/translate");
  const sign = page.getByRole("region", { name: "Signs so far" }).getByText("A", { exact: true });
  await expect(async () => {
    await page.clock.runFor(100);
    await expect(sign).toBeVisible({ timeout: 20 });
  }).toPass({ intervals: [20] });
  // The last frame before the pause comes too soon after the one before to be answered.
  await page.waitForTimeout(300);
  await page.clock.runFor(34);
  await page.waitForTimeout(100);
  await page.clock.runFor(34);
  await page.evaluate(() => (window.e2ePaused = true));
  await page.clock.runFor(40_000);
  await page.waitForTimeout(500);
  expect(connections).toBe(1);
  await expect(sign).toBeVisible();
});

test("the translator is usable again once the server has a model", async ({ page }) => {
  let installed = false;
  await page.routeWebSocket("**/ws/translate", (ws) => {
    if (installed) return void ws.connectToServer();
    ws.send(JSON.stringify({ type: "error", code: "no_model", message: "No sign model is installed." }));
    ws.close({ code: 1000 });
  });
  await page.goto("/translate");
  await expect(alert(page)).toContainText("No sign model is installed.");
  installed = true;
  await page.getByRole("link", { name: "Past translations" }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Past translations" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("region", { name: "Signs so far" }).getByText("A", { exact: true })).toBeVisible();
  await expect(alert(page)).toHaveCount(0);
});

test("a frame the server cannot read does not end the attempt", async ({ page }) => {
  await realPractice(page);
  await page.routeWebSocket("**/ws/practice", (ws) => {
    const server = ws.connectToServer();
    let spoilt = false;
    ws.onMessage((message) => {
      server.send(typeof message === "string" || spoilt ? message : Buffer.from([0]));
      spoilt ||= typeof message !== "string";
    });
  });
  await page.goto("/lessons/alphabet/practice");
  await page.getByRole("button", { name: "Record" }).click();
  await expect(page.getByText("90% match for A")).toBeVisible();
});

test.describe("translating a video", () => {
  const start = (page: Page) => page.getByRole("button", { name: /^Translate( again)?$/ });
  const stop = (page: Page) => page.getByRole("button", { name: "Stop" });
  const read = (page: Page) => page.getByRole("region", { name: "Translation" });
  const choose = async (page: Page) => {
    await page.goto("/translate/video");
    await page.getByLabel("Video file").setInputFiles(path.join(__dirname, "clip.webm"));
  };

  test("can be stopped while it connects", async ({ page }) => {
    await page.routeWebSocket("**/ws/translate-video", () => {});
    await choose(page);
    const asked = page.waitForEvent("websocket").catch(() => null);
    await start(page).click();
    await Promise.race([asked, page.waitForTimeout(1000)]);
    await stop(page).click();
    await expect(start(page)).toHaveText("Translate again");
    await page.waitForTimeout(500);
    await expect(alert(page)).toHaveCount(0);
  });

  test("does not connect once it was stopped", async ({ page }) => {
    let connections = 0;
    await page.routeWebSocket("**/ws/translate-video", () => void connections++);
    await choose(page);
    const { promise: slow, resolve: load } = Promise.withResolvers<void>();
    await page.route("**/_next/static/chunks/**", async (route) => {
      await slow;
      await route.fallback();
    });
    await start(page).click();
    await stop(page).click();
    load();
    await page.waitForTimeout(1000);
    expect(connections).toBe(0);
  });

  test("can be started again before the stopped one has its trackers", async ({ page }) => {
    await page.addInitScript(() => {
      let done = () => {};
      window.e2eTrackers = new Promise((resolve) => (done = resolve));
      Object.assign(window, { loaded: done });
    });
    await choose(page);
    await start(page).click();
    await page.waitForTimeout(500); // connected, and waiting for the trackers
    await stop(page).click();
    await start(page).click();
    await page.waitForTimeout(500);
    await page.evaluate(() => (window as unknown as { loaded: () => void }).loaded());
    await expect(read(page)).toContainText("A sentence.");
    await expect(start(page)).toHaveText("Translate again");
    await expect(alert(page)).toHaveCount(0);
  });

  test("uses the trackers that came after the connection had failed", async ({ page }) => {
    await page.addInitScript(() => {
      let done = () => {};
      window.e2eTrackers = new Promise((resolve) => (done = resolve));
      Object.assign(window, { loaded: done });
    });
    let away = true;
    await page.routeWebSocket("**/ws/translate-video", (ws) => {
      if (away) void ws.close();
      else ws.connectToServer();
    });
    await choose(page);
    await start(page).click();
    await expect(alert(page)).toContainText("The aSigner server cannot be reached right now.");
    away = false;
    await page.evaluate(() => (window as unknown as { loaded: () => void }).loaded());
    await start(page).click();
    await expect(read(page)).toContainText("A sentence.");
    expect(await page.evaluate(() => window.e2eTrackersOpen)).toBe(1);
  });

  test("asks to sign in after signing out in another tab, also when only the end is awaited", async ({ page }) => {
    await page.routeWebSocket("**/ws/translate-video", (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((message) => {
        if (String(message).includes('"end"')) void ws.close({ code: 4401 });
        else server.send(message);
      });
    });
    await choose(page);
    await start(page).click();
    await expect(alert(page)).toContainText("Sign in with Google to translate.");
    await expect(start(page)).toBeEnabled();
  });

  test("works again after leaving the page and coming back", async ({ page }) => {
    await page.routeWebSocket("**/ws/translate-video", (ws) => {
      const server = ws.connectToServer();
      server.onMessage((message) => {
        if (!String(message).includes('"done"') || back) ws.send(message);
      });
    });
    let back = false;
    // The live page is only passed through. Once a socket is routed, Playwright stands in for all of them, and
    // it throws in the page, as a browser does not, when a message comes for one the page is just closing.
    await page.routeWebSocket("**/ws/translate", () => {});
    await choose(page);
    await start(page).click();
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "100%");
    await page.getByRole("link", { name: "Translate live from the camera" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Translate", exact: true })).toBeVisible();
    await page.goBack();
    back = true;
    await expect(start(page)).toHaveText("Translate again");
    // The browser reads the rest of a long video only when it gets there.
    const video = page.locator("video");
    expect(await video.evaluate((v: HTMLVideoElement) => fetch(v.src).then((r) => r.ok, () => false))).toBe(true);
    await start(page).click();
    await expect(read(page)).toContainText("A sentence.");
    await expect(alert(page)).toHaveCount(0);
  });

  test("ends with a recording that does not say how long it is", async ({ page }) => {
    // As Chromium has it for one that a browser recorded: the length is known once the end was looked for.
    await page.addInitScript(() => {
      const media = HTMLMediaElement.prototype;
      const time = Object.getOwnPropertyDescriptor(media, "currentTime")!;
      const duration = Object.getOwnPropertyDescriptor(media, "duration")!;
      let known = false;
      Object.defineProperty(media, "currentTime", {
        ...time,
        set(t: number) {
          known ||= t > 1000;
          time.set!.call(this, t);
        },
      });
      Object.defineProperty(media, "duration", {
        ...duration,
        get() {
          return known ? duration.get!.call(this) : Infinity;
        },
      });
    });
    await choose(page);
    await start(page).click();
    await expect(start(page)).toHaveText("Translate again");
    await expect(read(page)).toContainText("ended at 2.");
  });

  /** A video that can be read up to 1.7 s, and a server that answers as late as `late` says, in ms. */
  async function damaged(page: Page, late = 0) {
    await page.addInitScript(() => {
      const time = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "currentTime")!;
      Object.defineProperty(HTMLMediaElement.prototype, "currentTime", {
        ...time,
        set(t: number) {
          if (t > 1.7) setTimeout(() => this.dispatchEvent(new Event("error")));
          else time.set!.call(this, t);
        },
      });
    });
    const sockets: { ws: WebSocketRoute; ended: boolean; closed: boolean }[] = [];
    await page.routeWebSocket("**/ws/translate-video", (ws) => {
      const server = ws.connectToServer();
      const socket = { ws, ended: false, closed: false };
      sockets.push(socket);
      ws.onMessage((message) => {
        socket.ended ||= String(message).includes('"end"');
        server.send(message);
      });
      ws.onClose(() => {
        socket.closed = true;
        void server.close();
      });
      server.onMessage((message) => {
        const send = () => socket.closed || ws.send(message);
        if (String(message).includes('"ready"')) send();
        else setTimeout(send, late);
      });
    });
    await choose(page);
    await start(page).click();
    return sockets;
  }
  const BROKE = "The video could not be read any further than 1.73s.";

  test("says how far a video could be read, and keeps what was read in it", async ({ page }) => {
    await damaged(page);
    await expect(alert(page)).toContainText(BROKE);
    await page.waitForTimeout(300); // for its connection to be closed as well
    await expect(alert(page)).toContainText(BROKE);
    await expect(read(page)).toContainText("A");
    await expect(page.getByRole("button", { name: /Download/ })).toBeVisible();
  });

  test("keeps what the server had yet to read when a video broke off", async ({ page }) => {
    const sockets = await damaged(page, 2000);
    await expect(alert(page)).toContainText(BROKE);
    await expect(read(page)).toContainText("A sentence.");
    await expect(alert(page)).toHaveCount(1);
    await expect.poll(() => sockets[0].closed).toBe(true);
    await page.evaluate(() => Object.defineProperty(HTMLMediaElement.prototype, "duration", { get: () => 1.5 }));
    await start(page).click();
    await expect(read(page)).toContainText("A sentence.");
    await expect(start(page)).toHaveText("Translate again"); // this one ran to the end
    await expect(alert(page)).toHaveCount(0);
  });

  test("does not wait for it once the connection is lost, or it is stopped", async ({ page }) => {
    const sockets = await damaged(page, 60_000);
    await expect.poll(() => sockets[0]?.ended).toBe(true);
    await expect(alert(page)).toHaveCount(0);
    await sockets[0].ws.close({ code: 1011 });
    await expect(alert(page)).toContainText(BROKE, { timeout: 2000 });
    await start(page).click();
    await expect.poll(() => sockets[1]?.ended).toBe(true);
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(start(page)).toHaveText("Translate again", { timeout: 2000 });
    await expect.poll(() => sockets[1].closed).toBe(true);
    await expect(alert(page)).toHaveCount(0);
  });

  test("does not wait for ever for a server that says nothing more", async ({ page }) => {
    await page.clock.install();
    const sockets = await damaged(page, 600_000);
    await expect.poll(() => sockets[0]?.ended).toBe(true);
    await page.clock.runFor(20_000);
    await expect(alert(page)).toHaveCount(0);
    await page.clock.runFor(12_000);
    await expect(alert(page)).toContainText(BROKE);
    await expect.poll(() => sockets[0].closed).toBe(true);
  });

  test("says at once that the browser cannot play a file, or that it has no picture", async ({ page }) => {
    await page.goto("/translate/video");
    const file = page.getByLabel("Video file");
    await file.setInputFiles({ name: "friend.mov", mimeType: "video/quicktime", buffer: Buffer.from("not a video") });
    await expect(alert(page)).toContainText("This browser cannot play that video.");
    await expect(start(page)).toBeDisabled();
    await page.evaluate(() => {
      const width = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, "videoWidth")!;
      Object.assign(window, { width });
      Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { ...width, get: () => 0 });
    });
    await file.setInputFiles(path.join(__dirname, "clip.webm"));
    await expect(alert(page)).toContainText("There is no picture in that file.");
    await expect(start(page)).toBeDisabled();
  });

  test("starts the hand tracker anew after it broke", async ({ page }) => {
    await choose(page);
    await page.evaluate(() => void (window.e2eBroken = true));
    await start(page).click();
    await expect(alert(page)).toContainText("The hand tracker has stopped working. Try again.");
    await start(page).click();
    await expect(read(page)).toContainText("A sentence.");
    await expect(alert(page)).toHaveCount(0);
  });

  test("says when there was no hand in the video", async ({ page }) => {
    await choose(page);
    await page.evaluate(() => void (window.e2eSign = null));
    await start(page).click();
    await expect(read(page)).toContainText("No hand was seen in the video.");
    await page.evaluate(() => void (window.e2eSign = "A"));
    await start(page).click();
    await expect(read(page)).toContainText("A sentence.");
  });

  test("sends what is tracked in an upright video as a camera would see it", async ({ page }) => {
    const shoulders: number[] = [];
    await page.routeWebSocket("**/ws/translate-video", (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((message) => {
        if (typeof message !== "string") for (const at of [11, 12]) shoulders.push(message.readFloatLE((POSE + at * 3) * 4));
        server.send(message);
      });
    });
    await page.addInitScript(() => {
      Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { get: () => 1080 });
      Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { get: () => 1920 });
    });
    await choose(page);
    await start(page).click();
    await expect(start(page)).toHaveText("Translate again");
    // Tracked at 0.6 and 0.4 of the width.
    expect(shoulders[0]).toBeCloseTo(0.5 + (0.1 * (9 / 16)) / (4 / 3));
    expect(shoulders[1]).toBeCloseTo(0.5 - (0.1 * (9 / 16)) / (4 / 3));
  });

  test("asks to sign in before a video is chosen", async ({ page, consoleErrors }) => {
    await page.request.post("/api/auth/logout");
    await choose(page);
    await expect(main(page)).toContainText("Sign in with Google to translate.");
    await expect(start(page)).toBeDisabled();
    forgive(consoleErrors, /401 \(Unauthorized\)/);
  });

  test("shows the whole picture beside or above what is read in it, and mirrored when asked", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await page.addInitScript(() => {
      const scale = CanvasRenderingContext2D.prototype.scale;
      CanvasRenderingContext2D.prototype.scale = function (x, y) {
        Object.assign(window, { mirrored: x < 0 });
        scale.call(this, x, y);
      };
    });
    await choose(page);
    const picture = main(page).locator("canvas");
    await expect(picture).toHaveAttribute("width", "64");
    expect((await picture.boundingBox())!.height).toBeLessThanOrEqual(300);
    await page.getByRole("switch", { name: "Mirror the video" }).press("Space");
    await expect.poll(() => page.evaluate(() => "mirrored" in window && window.mirrored)).toBe(true);
  });
});
