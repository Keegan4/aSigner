import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onOtherUser } from "./otherUser";
import { actingAs, getJson, isOtherUser, problem, request, RequestError, TIMEOUT_MS } from "./request";

const answer = (status: number, body = "{}") => vi.fn(async () => new Response(body, { status }));
const failure = (promise: Promise<unknown>) => promise.then(() => "no error", problem);

/** Never answers, but ends as `fetch` does when it is aborted. */
const hangs = vi.fn(
  (_: string, init: RequestInit) =>
    new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(new Error("aborted")))),
);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("request", () => {
  it("gives the answer whatever its status, and leaves no timer behind", async () => {
    vi.stubGlobal("fetch", answer(409, '{"detail":"taken"}'));
    const res = await request("/x");
    expect([res.status, res.ok, res.json()]).toEqual([409, false, { detail: "taken" }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fails when somebody else is signed in than the user it names, and lets the header know", async () => {
    const heard = vi.fn();
    const stop = onOtherUser(heard);
    vi.stubGlobal("fetch", answer(409));
    const error = await request("/x", { headers: actingAs(1) }).catch((e) => e);
    stop();
    expect(isOtherUser(error)).toBe(true);
    expect(problem(error)).toMatch(/Somebody else has signed in/);
    expect(heard).toHaveBeenCalledOnce();
  });

  it("gives up on a server that does not answer", async () => {
    vi.stubGlobal("fetch", hangs);
    const told = failure(request("/x"));
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    expect(await told).toMatch(/too long/);
  });

  it("gives up on an answer that stops half way", async () => {
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      const body = new ReadableStream({
        start: (c) => init.signal!.addEventListener("abort", () => c.error(new Error("aborted"))),
      });
      return new Response(body);
    });
    const told = failure(request("/x"));
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS);
    expect(await told).toMatch(/too long/);
  });

  it("tells being offline from a server that is gone", async () => {
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("Failed to fetch")));
    vi.stubGlobal("navigator", { onLine: true });
    expect(await failure(request("/x"))).toMatch(/cannot be reached/);
    vi.stubGlobal("navigator", { onLine: false });
    expect(await failure(request("/x"))).toMatch(/offline/);
  });
});

describe("getJson", () => {
  it("is null when signed out and an error for any other refusal", async () => {
    vi.stubGlobal("fetch", answer(401));
    expect(await getJson("/x")).toBeNull();
    vi.stubGlobal("fetch", answer(500, "Internal Server Error"));
    await expect(getJson("/x")).rejects.toMatchObject({ status: 500 });
    vi.stubGlobal("fetch", answer(200, "<html>"));
    await expect(getJson("/x")).rejects.toBeInstanceOf(RequestError);
  });
});

it("problem() never shows a message meant for developers", () => {
  expect(problem(new TypeError("x is undefined"))).toMatch(/has a problem/);
});
