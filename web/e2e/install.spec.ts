import { WEB } from "./ports";
import { expect, test } from "./test";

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
  expect(consoleErrors.filter((e) => !e.includes("401 (Unauthorized)"))).toEqual([]);
  consoleErrors.length = 0;
});
