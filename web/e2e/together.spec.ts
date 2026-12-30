import type { Page } from "@playwright/test";

import { comeBack, expect, forgive, main, signIn, test } from "./test";

declare global {
  interface Window {
    /** How often Next has looked whether there is a connection. */
    e2eLooks: number;
  }
}

// What a page needs is asked for together, and until it is known who is there nobody is told what is not so.

/** Notes what the pages opened after this ask of the API, and keeps the answers of `held` until told which may go. */
async function hold(page: Page, ...held: string[]) {
  const asked: string[] = [];
  const waiting = held.map((path) => ({ path, ...Promise.withResolvers<void>() }));
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    asked.push(path);
    const response = await route.fetch(); // with the cookie as it is now
    await waiting.find((w) => w.path === path)?.promise;
    await route.fulfill({ response }).catch(() => {}); // the page may be gone
  });
  const times = (path: string) => asked.filter((a) => a === path).length;
  return { asked, times, answer: (path: string) => waiting.find((w) => w.path === path)!.resolve() };
}

/** What the page's main part ever says from the start of the next one on, so that a moment is enough. */
async function everSaid(page: Page) {
  await page.addInitScript(() => {
    const said: string[] = [];
    Object.assign(window, { said });
    const look = () => {
      for (const e of document.querySelectorAll("main a, main p, header [role=status]"))
        if (e.checkVisibility({ visibilityProperty: true })) said.push((e as HTMLElement).innerText);
      requestAnimationFrame(look);
    };
    look();
  });
  return () => page.evaluate(() => [...new Set((window as unknown as { said: string[] }).said)]);
}

/** Has been here before, signed in. */
async function known(page: Page) {
  await page.goto("/");
  // Not "Start with …", as newcomers have it and a new browser at first: their progress has been asked for by now.
  await expect(main(page).getByRole("link", { name: /^(Start (?!with)|Continue|Review)/ }).first()).toBeVisible();
  await expect(page.getByRole("banner").getByRole("link", { name: /^Your account/ })).toBeVisible();
}

test("home asks for a returning learner's progress together with who they are, once, and promises nothing wrong", async ({ page, api }) => {
  await api.reset({ due: ["A"], tried: ["B"] });
  await known(page);
  const { times, answer } = await hold(page, "/api/me", "/api/progress");
  const said = await everSaid(page);
  await page.goto("/");
  await expect.poll(() => times("/api/progress")).toBe(1);
  await page.waitForTimeout(300);
  answer("/api/progress");
  await page.waitForTimeout(300);
  await expect(main(page).getByRole("link", { name: /^(Start|Continue|Review|Browse|Sign in)/ })).toHaveCount(0);
  answer("/api/me");
  await expect(main(page).getByRole("link", { name: "Continue Fingerspelling A-Z" })).toBeVisible();
  await expect(main(page).getByRole("link", { name: "Review 1 sign" })).toBeVisible();
  await page.waitForTimeout(300);
  expect(times("/api/progress")).toBe(1);
  expect((await said()).filter((text) => /^(Start|Browse)/.test(text))).toEqual([]);
});

test("home says nothing for a newcomer to a learner while it finds out what is next", async ({ page, api }) => {
  const missed: [string, number, boolean][] = [0, 1, 2, 3, 4].map((i) => ["B", 1, i > 1]);
  await api.reset({ tried: [..."ABCEFGHIJ"], attempts: missed });
  // Also in a browser that has not seen them before, from when it is known that somebody is signed in.
  const { times, answer } = await hold(page, "/api/progress", "/api/progress/recent");
  await page.goto("/");
  await expect(page.getByRole("banner").getByRole("link", { name: /^Your account/ })).toBeVisible();
  const start = main(page).getByRole("link", { name: /^(Start|Browse)/ });
  await expect(start).toHaveCount(0);
  answer("/api/progress");
  await expect.poll(() => times("/api/progress/recent")).toBe(1);
  await page.waitForTimeout(300);
  await expect(start).toHaveCount(0);
  answer("/api/progress/recent");
  await expect(main(page).getByRole("link", { name: "Practise what you missed most" })).toBeVisible();
});

test("the button for newcomers is not shown to a learner before the page's code is there either", async ({ page, consoleErrors }) => {
  await known(page);
  await page.route("**/_next/static/chunks/**/*.js*", () => {});
  const start = main(page).getByText("Start with Fingerspelling A-Z");
  const seen = () => start.evaluate((e) => e.checkVisibility({ visibilityProperty: true }));
  await page.goto("/", { waitUntil: "commit" });
  await expect(start).toBeAttached();
  await expect(main(page).getByRole("heading", { name: "More in aSigner" })).toBeVisible();
  expect(await seen()).toBe(false);
  await page.evaluate(() => localStorage.clear());
  await page.goto("/", { waitUntil: "commit" });
  await expect(start).toBeAttached();
  expect(await seen()).toBe(true);
  forgive(consoleErrors, /ERR_ABORTED/);
});

test("nobody's progress is asked for where nobody was signed in, and once at most where a sign-in has run out", async ({
  page,
  context,
  consoleErrors,
}) => {
  await context.clearCookies();
  const { asked, times } = await hold(page);
  const visit = async (says: string) => {
    asked.length = 0;
    await page.goto("/");
    await expect(main(page).getByRole("link", { name: says })).toBeVisible();
    await expect(page.getByRole("banner").getByRole("link", { name: /^Sign in/ }).first()).toBeVisible();
    await page.waitForTimeout(300);
    return times("/api/progress");
  };
  expect(await visit("Start with Fingerspelling A-Z")).toBe(0);

  await signIn(page, "developer");
  await known(page);
  await context.clearCookies();
  expect(await visit("Sign in to go on")).toBe(1); // that it has run out is not known before
  expect(await visit("Sign in to go on")).toBe(0);

  for (const out of ["Sign out", "Sign out everywhere"]) {
    await signIn(page, "developer");
    await known(page);
    if (out !== "Sign out") await page.goto("/account");
    asked.length = 0;
    await page.getByRole("button", { name: out, exact: true }).click();
    await expect(main(page).getByRole("link", { name: "Sign in to go on" })).toBeVisible();
    expect(times("/api/progress"), out).toBe(0);
  }
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("the progress of somebody who signed in meanwhile is not shown as that of the one before", async ({ page, api }) => {
  await api.reset({ due: ["A"], tried: ["B"] });
  await known(page);
  const theirs = await (await page.request.get("/api/progress")).json();
  await page.route("**/api/progress", (route) => route.fulfill({ json: { ...theirs, user_id: theirs.user_id + 1 } }));
  await page.goto("/");
  await expect(main(page).getByRole("link", { name: "Browse lessons" })).toBeVisible();
  await expect(main(page)).not.toContainText(/Review|practised/);
  await page.unroute("**/api/progress");
  await comeBack(page);
  await expect(main(page).getByRole("link", { name: "Review 1 sign" })).toBeVisible();

  await signIn(page, "somebody else"); // who has none
  await comeBack(page);
  await expect(main(page).getByRole("link", { name: "Start Fingerspelling A-Z" })).toBeVisible();
  await expect(main(page)).not.toContainText("Review 1 sign");
});

test("a learner whose progress cannot be had is not taken for a newcomer", async ({ page, api, consoleErrors }) => {
  await api.reset({ tried: ["B"] });
  await known(page);
  for (const path of ["**/api/progress", "**/api/me"]) {
    await page.route(path, (route) => route.abort());
    await page.goto("/");
    await expect(main(page).getByRole("link", { name: "Browse lessons" })).toBeVisible();
    await expect(main(page).getByRole("link", { name: /^Start/ })).toHaveCount(0);
    await page.unroute(path);
  }
  await page.getByRole("button", { name: /^Try again/ }).first().click();
  await expect(main(page).getByRole("link", { name: "Continue Fingerspelling A-Z" })).toBeVisible();
  forgive(consoleErrors, /ERR_FAILED/);
});

for (const [path, first, heading] of [
  ["/review", "/api/progress", "Review: A"],
  ["/progress/practice", "/api/progress/recent", "Extra practice: B"],
  ["/progress/practice/1-2", "/api/progress", "In turn: A"],
] as const)
  test(`${path} asks for its signs together with which they are`, async ({ page, api }) => {
    await api.reset({ due: ["A"], attempts: [0, 1, 2, 3, 4].map((i): [string, number, boolean] => ["B", 1, i > 1]) });
    const { asked, times, answer } = await hold(page, first);
    await page.goto(path);
    await expect.poll(() => times("/api/signs")).toBe(1);
    answer(first);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    expect(asked.filter((a) => a.startsWith("/api/lessons"))).toEqual([]);
    expect(times("/api/signs")).toBe(1);
  });

test("a request that the browser broke off, as Safari does when a download begins, is not taken for being offline", async ({ page }) => {
  const said = await everSaid(page);
  // What links in view lead to, fetched ahead, up to Next's first look whether there is a connection. Broken off in
  // the page, because Next takes a look that is not over within 0.2 s for a connection.
  await page.addInitScript(() => {
    const real = window.fetch;
    window.e2eLooks = 0;
    window.fetch = (what, how) => {
      const look = how?.method === "HEAD";
      const breaks = window.e2eLooks === 0 && (look || String(what).includes("_rsc"));
      if (look) window.e2eLooks += 1;
      return breaks ? Promise.reject(new TypeError("Load failed")) : real(what, how);
    };
  });
  await page.goto("/account");
  await expect(page.getByRole("button", { name: "Download my data" })).toBeVisible();
  const top = async () => (await page.getByRole("main").boundingBox())!.y;
  const before = await top();
  await expect.poll(() => page.evaluate(() => window.e2eLooks)).toBe(2);
  await page.waitForTimeout(300);
  expect(await top()).toBe(before);
  expect((await said()).filter((text) => text.includes("offline"))).toEqual([]);
});
