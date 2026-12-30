import type { Page } from "@playwright/test";

import { comeBack, expect, forgive, handComesLate, leave, leaveOnce, returnTo, show, signIn, test } from "./test";

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const target = (page: Page) => page.getByRole("region", { name: "Sign to record" });
const keepGoing = (page: Page) => page.getByRole("switch", { name: /^Keep going/ });
const status = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });

// The stand-in model has not learnt D, and has learnt B.
test("a hands-free run goes on to the next sign that needs takes, and its last take can be undone", async ({ page, api }) => {
  await api.reset({ clips: { "*": 25, B: 24, D: 24 } });
  await page.goto("/record");
  await expect(target(page)).toContainText("D");
  await expect(target(page)).toContainText("24 of 25 for this sign");
  await expect(page.getByText("2 takes to go")).toBeVisible();
  await keepGoing(page).press("Space");
  await button(page, "Record").click();
  await expect(button(page, "Stop")).toBeVisible();

  await expect(status(page, "Next: B.")).toBeVisible({ timeout: 10_000 });
  await expect(target(page)).toContainText("24 of 25 for this sign");
  await expect(status(page, "Every sign has its 25 takes.")).toBeVisible({ timeout: 15_000 });
  await expect(button(page, "Record")).toBeEnabled();
  const counts = async () => (await page.request.get("/api/clips/counts")).json();
  expect(await counts()).toMatchObject({ B: 25, D: 25 });

  await page.keyboard.press("Backspace");
  await expect(status(page, "Deleted the last take of B.")).toBeVisible();
  await page.keyboard.press("Backspace");
  await expect(status(page, "Deleted the last take of D.")).toBeVisible();
  await expect(button(page, "Delete last take")).toBeDisabled();
  expect(await counts()).toMatchObject({ B: 24, D: 24 });
});

/** Begins a hands-free run on /train in which no time passes but by `taken` and `runFor`, however busy the machine is. */
const slowRun = async (page: Page) => {
  await page.clock.install();
  await page.goto("/train");
  await expect(target(page)).toContainText("0 of 25 from you");
  await keepGoing(page).press("Space");
  await expect(button(page, "Record")).toBeEnabled();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  await button(page, "Record").click();
};
/** Lets the time pass until there are `n` takes. */
const taken = (page: Page, n: number) =>
  expect(async () => {
    await page.clock.runFor(200);
    await expect(target(page)).toContainText(`${n} of 25 from you`, { timeout: 100 });
  }).toPass({ intervals: [50] });

test("a hands-free run records take after take until it is stopped", async ({ page }) => {
  await slowRun(page);
  await taken(page, 1);
  await expect(status(page, /^Saved 1 of 25\. Move a little/)).toBeVisible();
  await taken(page, 2);
  await page.keyboard.press("Escape");
  await expect(button(page, "Record")).toBeEnabled();
  await page.clock.runFor(10_000);
  await expect(target(page)).toContainText("2 of 25 from you");
});

test("a take without a hand is not saved, except of no sign", async ({ page }) => {
  let sent = 0;
  page.on("request", (r) => void (r.url().includes("/api/training/samples") && sent++));
  await page.goto("/train");
  await keepGoing(page).press("Space");
  await show(page, null);
  await button(page, "Record").click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("No hand was in view, so that take was not saved.");
  await expect(button(page, "Record")).toBeEnabled(); // and the run is over, after a second one
  expect(sent).toBe(0);
  await expect(target(page)).toContainText("0 of 25 from you");

  await button(page, /^No sign/).click();
  await keepGoing(page).press("Space");
  await button(page, "Record").click();
  await expect(target(page)).toContainText("1 of 25 from you");
  expect(sent).toBe(1);
});

const setAside = (page: Page) => page.getByRole("status").filter({ hasText: /takes? (was|were) not saved/ });

for (const path of ["/record", "/train"])
  test(`${path}: a take with no hand for most of it is not saved, unless it is kept anyway`, async ({ page }) => {
    let sent = 0;
    page.on("request", (r) => void (/\/api\/(clips|training\/samples)\?/.test(r.url()) && sent++));
    await page.goto(path);
    await expect(button(page, "Record")).toBeEnabled();
    await handComesLate(page);
    await button(page, "Record").press("Enter");
    await expect(setAside(page)).toContainText(
      "That take was not saved" + "No hand was seen at the start. Have your hand in view before the countdown ends.",
    );
    await expect(button(page, "Record")).toBeFocused();
    await expect(target(page)).toContainText("0 of 25");
    expect(sent).toBe(0);
    await button(page, "Keep it anyway").press("Enter");
    await expect(target(page)).toContainText("1 of 25");
    await expect(status(page, "The take was saved.")).toBeVisible();
    await expect(setAside(page)).toHaveCount(0);
    await expect(status(page, "Press Record.")).toBeFocused(); // the button is gone
    expect(sent).toBe(1);

    // With a hand in most of it, it is saved at once, and what was off is said.
    await handComesLate(page, 370);
    await button(page, "Record").click();
    await expect(status(page, "The take was saved. No hand was seen at the start.")).toBeVisible();
    await expect(target(page)).toContainText("2 of 25");
    await button(page, "Record").click();
    await expect(target(page)).toContainText("3 of 25");
    await expect(status(page, "No hand was seen")).toHaveCount(0);
  });

test("a run goes on after a take with no hand for most of it, and offers it at the end", async ({ page, consoleErrors }) => {
  await page.goto("/record");
  await keepGoing(page).press("Space");
  await handComesLate(page);
  await button(page, "Record").click();
  await expect(status(page, "Not saved. Have your hand in view before the countdown ends.")).toBeVisible();
  await expect(setAside(page)).toHaveCount(0); // nothing moves under somebody who is signing
  await expect(target(page)).toContainText("1 of 25 for this sign");
  await page.keyboard.press("Escape");
  await expect(setAside(page)).toContainText("That take was not saved");

  await page.route("**/api/clips?*", async (route) => {
    await route.fetch(); // it is stored, but the answer is lost
    await route.abort();
  }, { times: 1 });
  await button(page, "Keep it anyway").press("Enter");
  await expect(waiting(page)).toBeVisible();
  await expect(setAside(page)).toHaveCount(0);
  await button(page, "Save again").click();
  await expect(target(page)).toContainText("2 of 25 for this sign");
  expect(await (await page.request.get("/api/clips/counts")).json()).toEqual({ D: 2 });

  // One that is not wanted goes with the next Record.
  await keepGoing(page).press("Space");
  await handComesLate(page);
  await button(page, "Record").click();
  await expect(setAside(page)).toBeVisible();
  await button(page, "Record").click();
  await expect(setAside(page)).toHaveCount(0);
  await expect(target(page)).toContainText("3 of 25 for this sign");
  await expect(setAside(page)).toHaveCount(0);
  forgive(consoleErrors, /ERR_FAILED/);
});

test("the signs that the model has not learnt say how much is left to record", async ({ page, api }) => {
  await api.reset({ clips: { "*": 25, D: 24, HOME: 5 } });
  await page.goto("/record");
  await expect(page.getByRole("region", { name: "Not learnt by the model yet" })).toContainText(
    "21 takes to go, about 2 minutes with Keep going",
  );
});

test("a run on a device too slow for a take stops at once, and says what may help", async ({ page }) => {
  await page.addInitScript(() => {
    window.e2eFps = 3.8;
  });
  await page.goto("/record");
  await keepGoing(page).press("Space");
  await button(page, "Record").click();
  await expect(status(page, /^Get the sign ready… 1/)).toBeVisible();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    /^Too few frames: tracking runs at about 3\.\d a second here, and it takes at least 5\. Closing other tabs/,
    { timeout: 4000 }, // before the end of a second take
  );
  await expect(button(page, "Record")).toBeEnabled();
});

test("counts that take longer to come than a take does are not asked for again after every take", async ({ page }) => {
  await page.clock.install();
  await page.goto("/record");
  await expect(target(page)).toContainText("0 of 25 for this sign");
  await leave(page);

  // From now on each question is answered only once another take is saved.
  let asked = 0;
  let answer = () => {};
  await page.route("**/api/clips/counts", async (route) => {
    asked++;
    await new Promise<void>((resolve) => (answer = resolve));
    await route.continue();
  });
  await page.goBack();
  await expect.poll(() => asked).toBe(1);
  await keepGoing(page).press("Space");
  await button(page, "Record").click();
  const passes = async (seconds: number) => {
    for (let i = 0; i < seconds * 5; i++) await page.clock.runFor(200);
  };
  for (const n of [1, 2, 3, 4]) {
    await expect(async () => {
      await page.clock.runFor(200);
      await expect(target(page)).toContainText(`${n} of 25 for this sign`, { timeout: 100 });
    }).toPass({ intervals: [50] });
    const known = page.waitForResponse("**/api/clips/counts", { timeout: 1000 }).catch(() => null);
    answer();
    await known;
    await page.clock.runFor(200);
  }
  expect(asked).toBe(2); // the one that was out of date, and one more

  // Once no more takes come, the page asks what there is now, and uses it.
  await page.keyboard.press("Escape");
  await page.request.delete("/api/clips?label=D");
  await passes(15);
  await expect.poll(() => asked).toBe(3);
  answer();
  await expect(target(page)).toContainText("0 of 25 for this sign");
  await passes(15);
  expect(asked).toBe(3);
});

test("a take cannot be begun before the camera runs, nor on coming back to the page", async ({ page }) => {
  const held = page.getByText("You can record once the camera is running.");
  const cannotRecord = async () => {
    await expect(held).toBeVisible();
    await expect(button(page, "Record")).toBeDisabled();
    await page.keyboard.press("Space");
    await expect(status(page, "Get the sign ready")).toHaveCount(0);
  };
  await page.addInitScript(() => {
    window.e2ePaused = true; // as while the tracking models are still downloading
  });
  await page.goto("/record");
  await cannotRecord();
  await page.evaluate(() => (window.e2ePaused = false));
  await expect(status(page, "Press Record.")).toBeVisible();

  // The camera starts afresh with a page that was left, in the middle of a run too.
  await keepGoing(page).press("Space");
  await button(page, "Record").click();
  await expect(status(page, "Get the sign ready")).toBeVisible();
  await leave(page);
  await page.evaluate(() => (window.e2ePaused = true));
  await page.goBack();
  await cannotRecord();
  await page.evaluate(() => (window.e2ePaused = false));
  await button(page, "Record").click();
  await expect(target(page)).toContainText("1 of 25");
});

test("a sign left during its countdown can be recorded on coming back", async ({ page }) => {
  await page.goto("/record");
  await button(page, "Record").click();
  await expect(status(page, "Get the sign ready")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(button(page, "Record")).toBeEnabled();
});

test("a slow save does not end a take of the same sign begun since", async ({ page }) => {
  const { promise: slow, resolve: save } = Promise.withResolvers<void>();
  await page.route("**/api/clips?*", async (route) => {
    await slow;
    await route.continue();
  }, { times: 1 });
  await page.goto("/record");
  await button(page, "Record").click();
  await expect(status(page, "Saving…").first()).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await button(page, "Record").click();
  await expect(status(page, "Get the sign ready")).toBeVisible();
  save();
  await expect(target(page)).toContainText("1 of 25 for this sign");
  await expect(target(page)).toContainText("2 of 25 for this sign");
});

test("a slow save that fails does not end a take begun since", async ({ page, consoleErrors }) => {
  const { promise: slow, resolve: fail } = Promise.withResolvers<void>();
  await page.route("**/api/clips?*", async (route) => {
    await slow;
    await route.abort();
  }, { times: 1 });
  await page.goto("/record");
  await button(page, "Record").click();
  await expect(status(page, "Saving…").first()).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await button(page, "Record").click();
  await expect(status(page, "Get the sign ready")).toBeVisible();
  fail();
  await expect(page.getByRole("alert").filter({ hasText: "The take was not saved." })).toBeVisible();
  await expect(target(page)).toContainText("1 of 25 for this sign");
  await expect(button(page, "Save again")).toBeVisible();
  forgive(consoleErrors, /ERR_FAILED/);
});

for (const path of ["/record", "/train"])
  test(`${path}: the keyboard keeps its place while takes are recorded and deleted`, async ({ page }) => {
    // Longer than the browser takes to notice that a button with the focus cannot have it.
    await page.route(/\/api\/(clips|training\/samples)[?/](?!counts)/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue();
    });
    await page.goto(path);
    await expect(button(page, "Record")).toBeEnabled();
    await button(page, "Record").focus();
    for (const n of [1, 2]) {
      await page.keyboard.press("Enter");
      await expect(target(page)).toContainText(`${n} of 25`);
      await expect(button(page, "Record")).toBeFocused();
    }
    await button(page, "Delete last take").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter"); // nothing comes of this one
    await expect(target(page)).toContainText("1 of 25");
    await expect(button(page, "Delete last take")).toBeFocused();

    // One of a run is saved meanwhile.
    await keepGoing(page).press("Space");
    await button(page, "Record").click();
    await button(page, "Delete last take").focus();
    await expect(target(page)).toContainText("2 of 25");
    await expect(button(page, "Delete last take")).toBeFocused();
    await page.keyboard.press("Escape");

    await page.keyboard.press("Enter");
    await expect(target(page)).toContainText("1 of 25");
    await expect(button(page, "Delete last take")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(target(page)).toContainText(/(^|\D)0 of 25/);
    await expect(button(page, "Delete last take")).toBeDisabled(); // there is none left
    await expect(status(page, "Press Record.")).toBeFocused();
  });

test("a take of a sign that has as many as can be kept is refused, and does not wait to be saved again", async ({ page, api, consoleErrors }) => {
  await api.reset({ clips: { D: 200 } });
  await page.goto("/record");
  await button(page, /^D 200/).click();
  await button(page, "Record").click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "The take was not saved. You have as many takes of this sign as can be kept.",
  );
  await expect(waiting(page)).toHaveCount(0);
  await expect(target(page)).toContainText("200 of 25 for this sign");
  forgive(consoleErrors, /429 \(Too Many Requests\)/);
});

test("a take whose deletion was not confirmed can be deleted again, and those before it too", async ({ page, consoleErrors }) => {
  await page.goto("/record");
  for (const n of [1, 2]) {
    await button(page, "Record").click();
    await expect(target(page)).toContainText(`${n} of 25 for this sign`);
  }
  await page.route("**/api/clips/*/*", async (route) => {
    await route.fetch(); // it is deleted, but the answer is lost
    await route.abort();
  }, { times: 1 });
  await button(page, "Delete last take").click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("The last take could not be deleted.");
  await button(page, "Delete last take").click();
  await expect(target(page)).toContainText("1 of 25 for this sign");
  await button(page, "Delete last take").click();
  await expect(target(page)).toContainText("0 of 25 for this sign");
  forgive(consoleErrors, /ERR_FAILED|404 \(Not Found\)/);
});

test("a take that was deleted or stored although nobody heard of it is counted once, also after leaving the page", async ({ page, consoleErrors }) => {
  const comeBack = async () => {
    await leave(page);
    const counted = page.waitForResponse("**/api/clips/counts");
    await page.goBack();
    await counted;
  };
  await page.goto("/record");
  await button(page, "Record").click();
  await expect(target(page)).toContainText("1 of 25 for this sign");
  const lose = (url: string) =>
    page.route(url, async (route) => {
      await route.fetch(); // it is done, but the answer is lost
      await route.abort();
    }, { times: 1 });
  await lose("**/api/clips/*/*");
  await button(page, "Delete last take").click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("The last take could not be deleted.");
  await comeBack();
  await expect(target(page)).toContainText("0 of 25 for this sign");
  await button(page, "Delete last take").click();
  await expect(status(page, "Deleted the last take")).toBeVisible();
  await expect(target(page)).toContainText(/(^|\D)0 of 25 for this sign/);

  await lose("**/api/clips?*");
  await button(page, "Record").click();
  await expect(button(page, "Save again")).toBeVisible();
  await comeBack();
  await expect(target(page)).toContainText("1 of 25 for this sign");
  await button(page, "Save again").click();
  await expect(button(page, "Save again")).toHaveCount(0);
  await expect(target(page)).toContainText("1 of 25 for this sign");
  forgive(consoleErrors, /ERR_FAILED|404 \(Not Found\)/);
});

const waiting = (page: Page) => page.getByRole("status").filter({ hasText: "The server did not confirm" });

for (const { path, url, ofYours, stored } of [
  {
    path: "/record",
    url: "**/api/clips?*",
    ofYours: "for this sign",
    stored: async (page: Page) => (await (await page.request.get("/api/clips/counts")).json()).D ?? 0,
  },
  {
    path: "/train",
    url: "**/api/training/samples?*",
    ofYours: "from you",
    stored: async (page: Page) => {
      const signs = await page.request.get("/api/training/signs", { headers: { "X-Training-Code": "e2e" } });
      return (await signs.json()).find((s: { label: string }) => s.label === "D").total;
    },
  },
])
  test(`${path}: a take whose answer was lost can be saved again without being kept twice, or discarded`, async ({ page, consoleErrors }) => {
    const answers = { lost: true, arrives: true };
    await page.route(url, async (route) => {
      if (!answers.lost) return route.continue();
      if (answers.arrives) await route.fetch();
      await route.abort();
    });
    await page.goto(path);
    await expect(target(page)).toContainText("D");
    await button(page, "Record").click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("The take was not saved.");
    expect(await stored(page)).toBe(1);
    await button(page, "Save again").press("Enter"); // and the answer is lost again
    await expect(page.getByRole("main").getByRole("alert")).toContainText("The take was not saved.");
    await expect(button(page, "Save again")).toBeFocused();
    answers.lost = false;
    await page.keyboard.press("Enter");
    await expect(status(page, "The take was saved.")).toBeVisible();
    await expect(status(page, "Press Record.")).toBeFocused(); // the button is gone
    await expect(target(page)).toContainText(`1 of 25 ${ofYours}`);
    await expect(waiting(page)).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    expect(await stored(page)).toBe(1);
    await button(page, "Delete last take").click();
    await expect(target(page)).toContainText(`0 of 25 ${ofYours}`);
    expect(await stored(page)).toBe(0);

    // Two wait: one that arrived and one that did not. Neither is there afterwards.
    answers.lost = true;
    for (const n of [1, 2]) {
      answers.arrives = n === 1;
      await button(page, "Record").click();
      await expect(status(page, "Get the sign ready")).toBeVisible();
      await expect(page.getByRole("main").getByRole("alert")).toContainText("The take was not saved.");
    }
    expect(await stored(page)).toBe(1);
    await expect(waiting(page)).toContainText("2 takes are waiting");
    await button(page, "Discard").press("Enter");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("could not be discarded");
    await expect(button(page, "Discard")).toBeFocused();
    answers.lost = false;
    await page.keyboard.press("Enter");
    await expect(status(page, "2 takes were discarded.")).toBeVisible();
    await expect(status(page, "Press Record.")).toBeFocused();
    await expect(waiting(page)).toHaveCount(0);
    await expect(target(page)).toContainText(`0 of 25 ${ofYours}`);
    expect(await stored(page)).toBe(0);
    forgive(consoleErrors, /ERR_FAILED/);
  });

/** Has the browser give up on the next upload, which is on its way all the same. Returns what makes it arrive, and its answer's status. */
async function delayUpload(page: Page) {
  const { promise: given, resolve: giveUp } = Promise.withResolvers<() => Promise<number>>();
  await page.route(/\/api\/(clips|training\/samples)\?/, async (route) => {
    const sent = route.request();
    const headers = await sent.allHeaders();
    giveUp(async () => (await page.request.post(sent.url(), { headers, data: sent.postDataBuffer()! })).status());
    await route.abort();
  }, { times: 1 });
  return async () => (await given)();
}

for (const path of ["/record", "/train"])
  test(`${path}: a take that arrives only after it was discarded is not kept`, async ({ page, consoleErrors }) => {
    await page.goto(path);
    const arrive = await delayUpload(page);
    await button(page, "Record").click();
    await button(page, "Discard").click();
    await expect(status(page, "The take was discarded.")).toBeVisible();
    expect(await arrive()).toBe(410);
    await page.reload();
    await expect(target(page)).toContainText(/(^|\D)0 of 25/);

    // Discarded, though nobody heard of it, and then wanted after all: once.
    await page.route(/\/api\/(clips|training\/samples)\?/, (route) => route.abort(), { times: 1 });
    await button(page, "Record").click();
    await expect(waiting(page)).toBeVisible();
    await page.route(/\/api\/(clips|training\/samples)\?/, async (route) => {
      await route.fetch();
      await route.abort();
    }, { times: 1 });
    await button(page, "Discard").click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText("could not be discarded");
    await button(page, "Save again").click();
    await expect(status(page, "The take was saved.")).toBeVisible();
    await expect(target(page)).toContainText("1 of 25");
    forgive(consoleErrors, /ERR_FAILED|410 \(Gone\)/);
  });

test("deleting all takes also deletes one that arrives only afterwards", async ({ page, consoleErrors }) => {
  await page.goto("/train");
  await button(page, "Record").click();
  await expect(target(page)).toContainText("1 of 25 from you");
  const arrive = await delayUpload(page);
  await button(page, "Record").click();
  await expect(waiting(page)).toBeVisible();
  await deleteAllTakes(page);
  await expect(status(page, "All your takes were deleted.")).toBeVisible();
  await arrive();
  expect(await storedOnTrain(page)).toBe(0);
  forgive(consoleErrors, /ERR_FAILED/);
});

for (const [path, list] of [["/record", "**/api/signs"], ["/train", "**/api/training/signs"]] as const)
  test(`${path}: a take that waits is still there when the page could not be loaded again on coming back`, async ({ page, consoleErrors }) => {
    await page.goto(path);
    await page.route(/\/api\/(clips|training\/samples)\?/, (route) => route.abort(), { times: 1 });
    await button(page, "Record").click();
    await expect(waiting(page)).toBeVisible();
    await leave(page);
    await page.route(list, (route) => route.abort());
    const failed = page.waitForEvent("requestfailed", (r) => /api\/(training\/)?signs$/.test(r.url()));
    await page.goBack();
    await failed;
    await page.waitForTimeout(500);
    await expect(waiting(page)).toBeVisible();
    await page.unroute(list);
    await page.evaluate(() => window.dispatchEvent(new Event("online"))); // which asks again for what failed
    await page.waitForTimeout(500);
    await button(page, "Save again").click();
    await expect(status(page, "The take was saved.")).toBeVisible();
    await expect(target(page)).toContainText("1 of 25");
    forgive(consoleErrors, /ERR_FAILED/);
  });

test("/record: takes that wait outlast a sign-out in another tab, and are saved once signed in again", async ({ page, consoleErrors }) => {
  await page.goto("/record");
  await page.route("**/api/clips?*", (route) => route.abort(), { times: 1 });
  await button(page, "Record").click();
  await expect(waiting(page)).toBeVisible();
  await page.request.post("/api/auth/logout");

  const note = page.getByRole("main").getByRole("alert").filter({ hasText: "Sign in again in a new tab" });
  await button(page, "Save again").click();
  await expect(page.getByRole("main").getByRole("alert").filter({ hasText: "The take was not saved. You have been signed out." })).toBeVisible();
  await expect(note).toBeVisible();
  await expect(note.getByRole("link", { name: "Sign in in a new tab" })).toHaveAttribute("target", "_blank");
  await leave(page);
  await page.goBack(); // which asks who is signed in
  await page.waitForTimeout(500);
  await expect(waiting(page)).toBeVisible();

  await signIn(page, "developer");
  await comeBack(page);
  await expect(note).toHaveCount(0);
  await button(page, "Save again").click();
  await expect(target(page)).toContainText("1 of 25 for this sign");
  forgive(consoleErrors, /ERR_FAILED|401 \(Unauthorized\)/);
});

test("takes on a page left open are never stored under whoever signs in since", async ({ page, consoleErrors }) => {
  const stored = async () => (await page.request.get("/api/clips/counts")).json();
  await page.route("**/api/clips?*", async (route) => {
    await route.fetch(); // it is stored, but the answer is lost
    await route.abort();
  }, { times: 1 });
  await page.goto("/record");
  await expect(target(page)).toContainText("D");
  await button(page, "Record").click();
  await expect(waiting(page)).toBeVisible();

  await signIn(page, "somebody else"); // in another tab
  await button(page, "Save again").click();
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toContainText("Somebody else has signed in");
  expect(await stored()).toEqual({});
  // Told that it is gone, the first person would think so, and it is not.
  await button(page, "Discard").click();
  await expect(alert).toContainText("could not be discarded");
  await button(page, "Record").click();
  await expect(waiting(page)).toContainText("2 takes are waiting");
  expect(await stored()).toEqual({});

  await signIn(page, "developer");
  await button(page, "Save again").click();
  await expect(target(page)).toContainText("2 of 25 for this sign");
  expect(await stored()).toEqual({ D: 2 });

  // Coming back to the page as somebody else starts it afresh.
  await signIn(page, "somebody else");
  await leave(page);
  await page.goBack();
  await expect(target(page)).toContainText("0 of 25 for this sign");
  await expect(button(page, "Delete last take")).toBeDisabled();
  forgive(consoleErrors, /ERR_FAILED|409 \(Conflict\)/);
});

for (const [when, words] of [["while it is recorded", "Recording: keep signing."], ["in its countdown", "Get the sign ready"]])
  test(`a take cut short by leaving the page ${when} is not kept`, async ({ page }) => {
    let sent = 0;
    page.on("request", (r) => void (/\/api\/clips\?/.test(r.url()) && r.method() === "POST" && sent++));
    await page.goto("/record");
    await leaveOnce(page, words);
    await button(page, "Record").click();
    const cut = page.getByRole("main").getByRole("alert");
    await expect(cut).toContainText("That take was cut short when you left the page.");
    expect(sent).toBe(0);

    await returnTo(page);
    await button(page, "Record").click();
    await expect(target(page)).toContainText("1 of 25");
  });

test("/train: a take that waits is still there after a moment in which the server was in trouble", async ({ page, consoleErrors }) => {
  await page.goto("/train");
  await page.route("**/api/training/samples?*", (route) => route.abort(), { times: 1 });
  await button(page, "Record").click();
  await expect(waiting(page)).toBeVisible();
  await leave(page);
  // As out_of_order in server/app/main.py answers without a database.
  const trouble = { status: 503, json: { detail: "The server has a problem right now." } };
  await page.route("**/api/training/signs", (route) => route.fulfill(trouble));
  const answered = page.waitForResponse("**/api/training/signs");
  await page.goBack();
  await answered;
  await page.waitForTimeout(500);
  await expect(waiting(page)).toBeVisible();
  await page.unroute("**/api/training/signs");
  await button(page, "Save again").click();
  await expect(target(page)).toContainText("1 of 25 from you");

  // Nor is somebody who comes to the page then told that it was never set up.
  await page.route("**/api/training/signs", (route) => route.fulfill(trouble));
  await page.goto("/train");
  await expect(page.getByRole("main")).toContainText("The server has a problem right now.");
  await expect(page.getByText("Not open yet")).toHaveCount(0);
  await page.unroute("**/api/training/signs");
  await button(page, "Try again").click();
  await expect(target(page)).toContainText("1 take by you in total");
  forgive(consoleErrors, /ERR_FAILED|503 \(Service Unavailable\)/);
});

test("/train: takes that wait outlast a change of the access code, and are saved with the new one", async ({ page, consoleErrors }) => {
  await page.goto("/train");
  await page.route("**/api/training/samples?*", (route) => route.abort(), { times: 1 });
  await button(page, "Record").click();
  await expect(waiting(page)).toBeVisible();

  // The server's code is still "e2e", so what the page has must be another: the server refuses that now.
  let changed = true;
  await page.route("**/api/training/**", (route) => {
    const code = route.request().headers()["x-training-code"];
    if (changed && code === "e2e") return route.fulfill({ status: 403, json: { detail: "Wrong or missing access code." } });
    return route.continue({ headers: { ...route.request().headers(), "x-training-code": "e2e" } });
  });
  const asked = page.getByRole("main").getByRole("alert").filter({ hasText: "The access code has changed" });
  await button(page, "Save again").click();
  await expect(asked).toBeInViewport();
  await expect(waiting(page)).toBeVisible();
  await leave(page);
  await page.goBack(); // which asks for the signs again
  await expect(asked).toBeVisible();
  await expect(waiting(page)).toBeVisible();

  const code = page.getByLabel("Access code");
  await code.fill("e2e");
  await page.keyboard.press("Enter");
  await expect(page.getByText("That code was not accepted.")).toBeVisible();
  await expect(waiting(page)).toBeVisible();
  await code.fill("another");
  await page.keyboard.press("Enter");
  await expect(asked).toHaveCount(0);
  await expect(page.locator("main:focus")).toHaveCount(1); // the form is gone
  await button(page, "Save again").click();
  await expect(target(page)).toContainText("1 of 25 from you");
  changed = false;
  expect(await storedOnTrain(page)).toBe(1);
  forgive(consoleErrors, /ERR_FAILED|403 \(Forbidden\)/);
});

const storedOnTrain = async (page: Page) => {
  const signs = await page.request.get("/api/training/signs", { headers: { "X-Training-Code": "e2e" } });
  return (await signs.json()).reduce((n: number, s: { total: number }) => n + s.total, 0);
};
const deleteAllTakes = async (page: Page) => {
  await button(page, "Delete all my takes").click();
  await button(page, "Yes, delete all my takes").click();
};

test("deleting all takes takes one along that is still on its way", async ({ page }) => {
  await page.goto("/train");
  await button(page, "Record").click();
  await expect(target(page)).toContainText("1 of 25 from you");
  const { promise: slow, resolve: send } = Promise.withResolvers<void>();
  await page.route("**/api/training/samples?*", async (route) => {
    await slow;
    await route.continue();
  }, { times: 1 });
  await button(page, "Record").click();
  await expect(status(page, "Saving…").first()).toBeVisible();
  await deleteAllTakes(page);
  await page.waitForTimeout(500);
  send();
  await expect(status(page, "All your takes were deleted.")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(status(page, "All your takes were deleted.")).toBeVisible();
  await expect(target(page)).toContainText("0 of 25 from you");
  expect(await storedOnTrain(page)).toBe(0);
});

test("deleting all takes takes those along that a run goes on to save meanwhile", async ({ page }) => {
  await slowRun(page);
  await taken(page, 1);
  const { promise: heard, resolve: hear } = Promise.withResolvers<void>();
  await page.route("**/api/training/samples/mine", async (route) => {
    const answer = await route.fetch(); // done at once, but it takes a while to be heard of
    await taken(page, 2);
    await route.fulfill({ response: answer });
    hear();
  }, { times: 1 });
  await deleteAllTakes(page);
  await heard; // recording that take can take a busy machine longer than a message is waited for
  await expect(status(page, "All your takes were deleted.")).toBeVisible();
  await expect(target(page)).toContainText("0 of 25 from you");
  expect(await storedOnTrain(page)).toBe(0);
});
