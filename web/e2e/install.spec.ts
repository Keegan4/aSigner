import { WEB } from "./ports";
import { expect, forgive, test } from "./test";

test("a sign-in that did not work leads back into the app, which says so", async ({ page, context, consoleErrors }) => {
  await context.clearCookies();
  await page.goto("/api/auth/callback?error=access_denied"); // as Google does when it is cancelled
  await expect(page).toHaveURL(`${WEB}/?sign-in=failed`);
  const said = page.getByRole("main").getByRole("alert");
  await expect(said).toContainText("Signing in was cancelled or did not work.");
  await expect(said.getByRole("link", { name: "Sign in with Google" })).toBeVisible();

  await page.request.get("/api/auth/dev-login", { maxRedirects: 0 });
  await page.reload();
  await expect(page.getByRole("link", { name: "Your account: Local developer" })).toBeVisible();
  await expect(said).toHaveCount(0);
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("a sign-in that cannot work says so, and what there is to do", async ({ page, context, consoleErrors }) => {
  await context.clearCookies();
  const said = page.getByRole("main").getByRole("alert");
  await page.goto("/?sign-in=set-up-wrong");
  await expect(said).toContainText("set up wrongly on this server. Trying again will not help");
  await page.route("**/api/auth/methods", (route) => route.fulfill({ json: { google: false, dev: false } }));
  await page.goto("/?sign-in=failed");
  await expect(said).toContainText("Signing in is not set up on this server yet.");
  await expect(said.getByRole("link")).toHaveCount(0);
  forgive(consoleErrors, /401 \(Unauthorized\)/);
});

test("the app can be put on a home screen, with icons of its own", async ({ page }) => {
  await page.goto("/");
  const browser = await page.context().newCDPSession(page);
  const { url, data, errors } = await browser.send("Page.getAppManifest");
  expect(errors).toEqual([]);
  const manifest = JSON.parse(data!);
  expect(new URL(manifest.start_url, url).href).toBe(`${WEB}/`);
  expect(manifest.display).toBe("standalone");
  const { installabilityErrors } = await browser.send("Page.getInstallabilityErrors");
  // The tests run in a private window, where nothing can be installed.
  expect(installabilityErrors.map((e) => e.errorId).filter((id) => id !== "in-incognito")).toEqual([]);

  const linked = page.locator("link[rel='icon'], link[rel='apple-touch-icon']");
  const icons = [
    ...(manifest.icons as { src: string; sizes: string }[]),
    ...(await linked.evaluateAll((links) => links.map((l) => ({ src: l.getAttribute("href")!, sizes: l.getAttribute("sizes")! })))),
  ];
  expect(icons).toHaveLength(6);
  for (const { src, sizes } of icons) {
    const size = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      return `${image.naturalWidth}x${image.naturalHeight}`;
    }, src);
    if (sizes !== "any") expect(size, src).toBe(sizes);
  }
});
