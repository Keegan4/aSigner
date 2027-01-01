import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PracticeEvent } from "./practice";
import { FRAME_SIZE, LEFT_HAND } from "./tracking/features";

/** When the days of whoever practises here begin. */
const { timeZone: timezone } = Intl.DateTimeFormat().resolvedOptions();

/** Enough of the browser WebSocket for openSocket, with the test playing the server. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static last: FakeSocket;
  readyState = FakeSocket.CONNECTING;
  binaryType = "blob";
  sent: (string | Float32Array)[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;

  constructor(public url: string) {
    FakeSocket.last = this;
  }
  send(data: string | Float32Array) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  serverOpens() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }
  serverSends(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}

/** practice.ts reads NEXT_PUBLIC_MOCK_PRACTICE when it is first imported. */
async function load(mock: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_MOCK_PRACTICE", mock ? "1" : "");
  return import("./practice");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("practice socket", () => {
  beforeEach(() => vi.stubGlobal("WebSocket", FakeSocket));

  it("speaks the /ws/practice protocol", async () => {
    const { openPractice, MOCK_PRACTICE } = await load(false);
    expect(MOCK_PRACTICE).toBe(false);
    const events: PracticeEvent[] = [];
    const link = openPractice((e) => events.push(e), 7);
    const ws = FakeSocket.last;
    expect(ws.url).toMatch(/\/ws\/practice$/);
    expect(ws.binaryType).toBe("arraybuffer");

    link.start(7); // not open yet: dropped rather than thrown
    expect(ws.sent).toEqual([]);

    ws.serverOpens();
    const frame = new Float32Array(FRAME_SIZE);
    link.start(7);
    link.frame(frame);
    link.score();
    expect(ws.sent).toEqual([JSON.stringify({ type: "start", sign_id: 7, timezone }), frame, JSON.stringify({ type: "score" })]);

    link.start(7, true);
    expect(ws.sent.at(-1)).toBe(JSON.stringify({ type: "start", sign_id: 7, extra: true, timezone }));

    ws.serverSends({ type: "ready", sign_id: 7, gloss: "A", model: null });
    expect(events).toEqual([{ type: "open" }, { type: "ready", sign_id: 7, gloss: "A", model: null }]);
  });

  it("reports a 4401 close as signed out", async () => {
    const { openPractice } = await load(false);
    const events: PracticeEvent[] = [];
    openPractice((e) => events.push(e), 7);
    FakeSocket.last.onclose?.({ code: 4401 });
    expect(events).toEqual([{ type: "closed", why: "signed-out" }]);

    events.length = 0;
    openPractice((e) => events.push(e), 7);
    FakeSocket.last.onclose?.({ code: 4429 });
    expect(events).toEqual([{ type: "closed", why: "too-many" }]);
  });

  it("reconnects after a drop and reports when it has given up", async () => {
    vi.useFakeTimers();
    const { openPractice } = await load(false);
    const events: PracticeEvent[] = [];
    const link = openPractice((e) => events.push(e), 7);
    FakeSocket.last.serverOpens();
    FakeSocket.last.onclose?.({ code: 1006 });
    vi.advanceTimersByTime(1000);
    FakeSocket.last.serverOpens();
    FakeSocket.last.onclose?.({ code: 1000 });
    expect(events).toEqual([
      { type: "open" },
      { type: "reconnecting" },
      { type: "open" },
      { type: "closed", why: undefined },
    ]);
    link.retry();
    link.start(7);
    FakeSocket.last.serverOpens();
    link.start(8);
    expect(FakeSocket.last.sent).toEqual([JSON.stringify({ type: "start", sign_id: 8, timezone })]);
  });

  it("does not report its own close", async () => {
    const { openPractice } = await load(false);
    const events: PracticeEvent[] = [];
    const link = openPractice((e) => events.push(e), 7);
    const ws = FakeSocket.last;
    link.close();
    ws.onclose?.({ code: 1005 });
    expect(ws.closed).toBe(true);
    expect(ws.onclose).toBeNull();
    expect(events).toEqual([]);
  });
});

describe("mock practice", () => {
  beforeEach(() => vi.useFakeTimers());

  function withHand(): Float32Array {
    const frame = new Float32Array(FRAME_SIZE);
    frame[LEFT_HAND] = 0.5;
    return frame;
  }

  it("passes an attempt with a hand in view and counts it once, like the server", async () => {
    const { openPractice, MOCK_PRACTICE } = await load(true);
    expect(MOCK_PRACTICE).toBe(true);
    const events: PracticeEvent[] = [];
    const link = openPractice((e) => events.push(e), 7);
    for (let attempt = 0; attempt < 2; attempt++) {
      link.start(3);
      for (let i = 0; i < 10; i++) link.frame(withHand());
      link.score();
      await vi.runAllTimersAsync();
    }
    const results = events.filter((e) => e.type === "result");
    expect(events[0]).toEqual({ type: "open" });
    expect(results.map((r) => [r.passed, r.mastery, r.no_sign])).toEqual([
      [true, 1, false],
      [true, 1, false],
    ]);
  });

  it("fails with no_sign when no hand was seen", async () => {
    const { openPractice } = await load(true);
    const events: PracticeEvent[] = [];
    const link = openPractice((e) => events.push(e), 7);
    link.start(3);
    for (let i = 0; i < 10; i++) link.frame(new Float32Array(FRAME_SIZE));
    link.score();
    await vi.runAllTimersAsync();
    const result = events.find((e) => e.type === "result");
    expect(result).toMatchObject({ passed: false, score: 0, mastery: 0, no_sign: true });
  });

  it("ignores frames and score outside an attempt, and goes quiet once closed", async () => {
    const { openPractice } = await load(true);
    const events: PracticeEvent[] = [];
    const link = openPractice((e) => events.push(e), 7);
    link.frame(withHand());
    link.score();
    link.start(1);
    link.close();
    await vi.runAllTimersAsync();
    expect(events).toEqual([]);
  });
});
