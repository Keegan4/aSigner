import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_MS, CONNECT_MS, GROUP, HOLD_MS, MAX_TRIES, openReconnecting, retryDelay, type ConnectionState } from "./reconnect";

/** The test plays the server; every socket opened is kept. */
class FakeSocket {
  static readonly OPEN = 1;
  static all: FakeSocket[] = [];
  static get last() {
    return FakeSocket.all[FakeSocket.all.length - 1];
  }
  readyState = 0;
  binaryType = "blob";
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  close = vi.fn();
  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {
    FakeSocket.all.push(this);
  }
  send(data: unknown) {
    this.sent.push(data);
  }
  opens() {
    this.readyState = 1;
    this.onopen?.();
  }
  drops(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

function open() {
  const states: ConnectionState[] = [];
  const messages: string[] = [];
  const socket = openReconnecting("ws://test", { state: (s) => states.push(s), message: (m) => messages.push(m) });
  return { socket, states, messages };
}

beforeEach(() => {
  FakeSocket.all = [];
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("retryDelay", () => {
  it("doubles up to a limit", () => {
    expect([0, 1, 2, 3, 4, 5, 20].map((n) => retryDelay(n, () => 1))).toEqual([
      1000, 2000, 4000, 8000, 15_000, 15_000, 15_000,
    ]);
  });

  it("spreads clients over half of the wait, and never retries at once", () => {
    expect(retryDelay(3, () => 0)).toBe(4000);
    expect(retryDelay(3, () => 0.5)).toBe(6000);
    expect(new Set(Array.from({ length: 20 }, () => retryDelay(3))).size).toBeGreaterThan(1);
  });
});

describe("openReconnecting", () => {
  // 1012 is what uvicorn closes with when it stops, as for every deployment.
  it.each([1006, 1012])("comes back after a drop (%i) and carries messages both ways", (code) => {
    const { socket, states, messages } = open();
    socket.send("too early");
    FakeSocket.last.opens();
    FakeSocket.last.drops(code);
    socket.send("while down");
    expect(FakeSocket.all).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.last.opens();
    socket.send("hello");
    FakeSocket.last.onmessage?.({ data: "hi" });
    expect(states).toEqual(["open", "reconnecting", "open"]);
    expect(FakeSocket.all.map((s) => s.sent)).toEqual([[], ["hello"]]);
    expect(messages).toEqual(["hi"]);
  });

  it("names the user it is for each time, and nobody else's session is tried again", () => {
    const states: ConnectionState[] = [];
    openReconnecting("ws://test", { state: (s) => states.push(s), message: () => {} }, 7);
    FakeSocket.last.drops();
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all.map((s) => [s.url, s.protocols])).toEqual([
      ["ws://test", ["asigner.user.7"]],
      ["ws://test", ["asigner.user.7"]],
    ]);
    FakeSocket.last.opens();
    FakeSocket.last.drops(4409);
    vi.advanceTimersByTime(600_000);
    globalThis.dispatchEvent?.(new Event("online"));
    expect(FakeSocket.all).toHaveLength(2);
    expect(states).toEqual(["reconnecting", "open", "other-user"]);
    open();
    expect(FakeSocket.last.protocols).toEqual([]);
  });

  it("gives up after its tries, then starts afresh when asked", () => {
    const { socket, states } = open();
    for (let i = 0; i < MAX_TRIES; i++) {
      FakeSocket.last.drops();
      vi.advanceTimersByTime(15_000);
    }
    expect(FakeSocket.all).toHaveLength(MAX_TRIES + 1);
    FakeSocket.last.drops();
    expect(states[states.length - 1]).toBe("closed");
    vi.advanceTimersByTime(600_000);
    expect(FakeSocket.all).toHaveLength(MAX_TRIES + 1);

    socket.retry();
    socket.retry(); // already on its way
    expect(FakeSocket.all).toHaveLength(MAX_TRIES + 2);
    FakeSocket.last.drops();
    expect(states[states.length - 1]).toBe("reconnecting");
  });

  it("retries at once, not twice, when asked while waiting", () => {
    const { socket } = open();
    FakeSocket.last.drops();
    socket.retry();
    FakeSocket.last.opens();
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("gives up on a server that accepts and then drops straight away", () => {
    const { states } = open();
    for (let i = 0; i <= MAX_TRIES; i++) {
      FakeSocket.last.opens();
      FakeSocket.last.drops();
      vi.advanceTimersByTime(15_000);
    }
    expect(states[states.length - 1]).toBe("closed");
  });

  it("starts counting afresh after a connection that lasted", () => {
    const { states } = open();
    for (let i = 0; i < 3 * MAX_TRIES; i++) {
      FakeSocket.last.opens();
      vi.advanceTimersByTime(10_000);
      FakeSocket.last.drops();
      expect(states[states.length - 1]).toBe("reconnecting");
      vi.advanceTimersByTime(1000); // the first, shortest wait every time
      expect(FakeSocket.all).toHaveLength(i + 2);
    }
  });

  it.each([
    [4401, "signed-out"],
    [4403, "closed"],
    [4429, "too-many"],
    [1000, "closed"], // how the server closes after no_model and bad_model
  ])("does not come back after code %i", (code, state) => {
    const { states } = open();
    FakeSocket.last.opens();
    FakeSocket.last.drops(code);
    vi.advanceTimersByTime(600_000);
    expect(states).toEqual(["open", state]);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it("is silent once closed, also while waiting to retry", () => {
    const first = open();
    FakeSocket.last.opens();
    const live = FakeSocket.last;
    first.socket.close();
    expect(live.close).toHaveBeenCalled();
    live.drops();
    const second = open();
    FakeSocket.last.drops();
    second.socket.close();
    vi.advanceTimersByTime(600_000);
    expect(first.states).toEqual(["open"]);
    expect(second.states).toEqual(["reconnecting"]);
    expect(FakeSocket.all).toHaveLength(2);
  });
});

describe("a network that goes away without a word", () => {
  it("is noticed when the server does not answer", () => {
    const { socket, states } = open();
    FakeSocket.last.opens();
    socket.expectAnswer();
    vi.advanceTimersByTime(ANSWER_MS - 1);
    FakeSocket.last.onmessage?.({ data: "hi" });
    vi.advanceTimersByTime(ANSWER_MS * 2); // nothing is owed any more
    expect(states).toEqual(["open"]);

    socket.expectAnswer();
    vi.advanceTimersByTime(ANSWER_MS - 1);
    socket.expectAnswer(); // the first question still counts
    vi.advanceTimersByTime(1);
    expect(states).toEqual(["open", "reconnecting"]);
    expect(FakeSocket.all[0].close).toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    FakeSocket.last.opens();
    expect(states).toEqual(["open", "reconnecting", "open"]);
  });

  it("is noticed when a connection is never made", () => {
    const { states } = open();
    vi.advanceTimersByTime(CONNECT_MS);
    expect(states).toEqual(["reconnecting"]);
    vi.advanceTimersByTime(1000);
    expect(FakeSocket.all).toHaveLength(2);
  });

  it("is believed when the browser says so, and tried again when it is back", () => {
    const browser = new EventTarget();
    vi.stubGlobal("addEventListener", browser.addEventListener.bind(browser));
    vi.stubGlobal("removeEventListener", browser.removeEventListener.bind(browser));
    const { socket, states } = open();
    FakeSocket.last.opens();
    browser.dispatchEvent(new Event("offline"));
    expect(states).toEqual(["open", "reconnecting"]);
    browser.dispatchEvent(new Event("online"));
    expect(FakeSocket.all).toHaveLength(2); // at once
    FakeSocket.last.opens();

    FakeSocket.last.drops(4401);
    browser.dispatchEvent(new Event("online"));
    expect(FakeSocket.all).toHaveLength(2); // still signed out
    socket.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  describe("frames", () => {
    /** Two numbers for a frame, to tell them apart. */
    const frame = (n: number) => new Float32Array([n, n + 0.5]);
    const sent = () => FakeSocket.last.sent.map((m) => (m instanceof Float32Array ? Array.from(m) : m));

    it("go a few in a message, oldest first", () => {
      const { socket } = open();
      FakeSocket.last.opens();
      for (let n = 1; n < GROUP; n++) socket.send(frame(n));
      expect(sent()).toEqual([]);
      socket.send(frame(GROUP));
      expect(sent()).toEqual([Array.from({ length: GROUP }, (_, i) => [i + 1, i + 1.5]).flat()]);
      vi.advanceTimersByTime(HOLD_MS);
      expect(sent()).toHaveLength(1);
    });

    it("do not wait longer than a moment for others, whether or not more come", () => {
      const { socket } = open();
      FakeSocket.last.opens();
      socket.send(frame(1));
      vi.advanceTimersByTime(HOLD_MS - 1);
      socket.send(frame(2));
      expect(sent()).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(sent()).toEqual([[1, 1.5, 2, 2.5]]);
      vi.advanceTimersByTime(1000);
      expect(sent()).toHaveLength(1);
    });

    it("go before a text that is sent after them, and before the connection is closed", () => {
      const { socket } = open();
      FakeSocket.last.opens();
      socket.send(frame(1));
      socket.send("score");
      socket.send(frame(2));
      FakeSocket.last.close.mockImplementation(() => FakeSocket.last.sent.push("closed"));
      socket.close();
      expect(sent()).toEqual([[1, 1.5], "score", [2, 2.5], "closed"]);
    });

    it("are not kept for the next connection", () => {
      const { socket } = open();
      FakeSocket.last.opens();
      socket.send(frame(1));
      FakeSocket.last.drops();
      vi.advanceTimersByTime(1000);
      FakeSocket.last.opens();
      socket.send(frame(2));
      vi.advanceTimersByTime(HOLD_MS);
      expect(FakeSocket.all).toHaveLength(2);
      expect(sent()).toEqual([[2, 2.5]]);
    });
  });
});
