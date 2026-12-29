import { type ConsoleMessage, expect, type Page, test as base } from "@playwright/test";

import { API, WEB } from "./ports";
import type {} from "./practiceMode";
import { ApiServer } from "./server";

export { expect };

type Fixtures = {
  /** Errors in the browser's console. A test that expects some empties it. */
  consoleErrors: string[];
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
  consoleErrors: [
    async ({ page, api }, provide) => {
      const errors: string[] = [];
      page.on("console", (m: ConsoleMessage) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      await api.reset();
      await signIn(page, "developer");
      // The access code of /train, as remembered from an earlier visit.
      await page.addInitScript(() => localStorage.setItem("asigner.training.code", "e2e"));
      await provide(errors);
      expect(errors, "errors in the console").toEqual([]);
    },
    { auto: true },
  ],
});

/** Changes what the fake camera sees from now on. */
export function show(page: Page, sign: "A" | "B" | "C" | null) {
  return page.evaluate((s) => {
    window.e2eSign = s;
  }, sign);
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

/** Has attempts scored and stored by the server, on every page opened after this. */
export function realPractice(page: Page) {
  return page.addInitScript(() => {
    window.e2eRealPractice = true;
  });
}
