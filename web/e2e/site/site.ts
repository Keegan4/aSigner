import { expect, test, type WebSocket } from "@playwright/test";

const site = new URL(process.env.SITE!);

let said: string[] = [];

test.beforeEach(async ({ context, page }) => {
  said = [];
  page.on("console", (message) => said.push(message.text()));
  await context.addCookies([
    { name: "asigner_session", value: process.env.SITE_COOKIE!, url: site.origin, httpOnly: true, secure: true },
  ]);
});

// What the page and the browser said, to find out why.
test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus) console.log(said.join("\n"), await page.getByRole("main").innerText());
});

/** The page's socket, once the server has said on it that it is ready. Its address is fixed when the image is built. */
async function ready(ws: WebSocket, path: string) {
  expect(ws.url()).toBe(`wss://${site.host}${path}`);
  await ws.waitForEvent("framereceived", (frame) => String(frame.payload).includes('"ready"'));
}

test("the translator tracks the camera and sends what it sees to the site", async ({ page }) => {
  const [ws] = await Promise.all([page.waitForEvent("websocket"), page.goto("/translate")]);
  await ready(ws, "/ws/translate");
  // Chromium's made-up camera shows nobody, but each of its pictures goes through the real hand tracker.
  await ws.waitForEvent("framesent", { predicate: (frame) => frame.payload.length >= 1024, timeout: 90_000 });
});

test("practice reaches the site, signed in", async ({ page }) => {
  await page.goto("/lessons/alphabet");
  await expect(page.getByRole("banner").getByText("Site Test").first()).toBeVisible();
  const sockets = page.waitForEvent("websocket");
  await page.goto("/lessons/alphabet/practice");
  expect((await sockets).url()).toBe(`wss://${site.host}/ws/practice`);
  await expect(page.getByRole("button", { name: /^Record/ })).toBeVisible({ timeout: 90_000 });
});
