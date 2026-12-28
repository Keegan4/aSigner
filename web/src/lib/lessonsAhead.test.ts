import { expect, it, vi } from "vitest";

import { lessonAhead } from "./lessonsAhead";

vi.mock("next/cache", () => ({ cacheLife: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => new Map() }));
vi.mock("next/server", () => ({ connection: async () => {} }));

it("asks for a lesson only where there is one", async () => {
  vi.useFakeTimers({ toFake: ["Date", "performance"] });
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    const { pathname } = new URL(url);
    asked.push(pathname);
    return Response.json(pathname === "/api/lessons" ? [{ slug: "alphabet" }] : { slug: "alphabet", signs: [] });
  });
  const ahead = (slug: string) => lessonAhead(Promise.resolve({ slug }));

  expect(await ahead("alphabet")).toEqual({ lesson: { slug: "alphabet", signs: [] }, session: false });
  expect(asked).toContain("/api/lessons/alphabet");
  asked.length = 0;
  for (const madeUp of ["x1", "x2", "ALPHABET"]) expect(await ahead(madeUp)).toBeNull();
  expect(asked).toEqual([]);

  await ahead("alphabet");
  expect(asked).toEqual([]); // one question for all who come at about the same time

  vi.setSystemTime(Date.now() - 3_600_000); // a clock put right must not keep the old answer for an hour
  vi.advanceTimersByTime(10_000);
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(new URL(url).pathname);
    return new Response(null, { status: 500 });
  });
  expect(await ahead("x3")).toBeNull(); // nor while nobody can say which there are
  expect(asked).toEqual(["/api/lessons"]);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
