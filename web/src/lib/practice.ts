import { type ModelInfo, WS_URL } from "@/lib/api";
import { MOCK_PRACTICE } from "@/lib/practiceMode";
import type { Weak } from "@/lib/reading";
import { localZone } from "@/lib/recent";
import { openReconnecting } from "@/lib/reconnect";
import { LEFT_HAND, POSE } from "@/lib/tracking/features";

/** Mirrors the messages of the server's /ws/practice endpoint (server/app/ws/practice.py). */
export type PracticeResult = {
  sign_id: number;
  score: number;
  passed: boolean;
  /** Another sign that the model thought more likely. */
  closest: string | null;
  /** How many of the tries before (`of`) were read as `closest` too; null for none. `sign_id` is that sign, if the two are worth practising in turn. */
  before: { times: number; of: number; sign_id: number | null } | null;
  /** The model saw no sign at all, not a different one. */
  no_sign: boolean;
  /** The right sign was the most likely, but not by enough. */
  unsure: boolean;
  weak: Weak | null;
  mastery: number;
  streak: number;
  next_review_at: string;
};

export type PracticeEvent =
  | { type: "open" }
  | { type: "ready"; sign_id: number; gloss: string; model: ModelInfo | null }
  | ({ type: "result" } & PracticeResult)
  | { type: "error"; code: string; message: string }
  /** Dropped, and trying again by itself. Whatever attempt was under way is lost. */
  | { type: "reconnecting" }
  | { type: "closed"; why?: "signed-out" | "too-many" | "other-user" };

export type PracticeLink = {
  /** `extra` leaves the review date and mastery of a sign that is not due as they are. */
  start(signId: number, extra?: boolean): void;
  frame(frame: Float32Array): void;
  score(): void;
  /** Connect again after a "closed" event. */
  retry(): void;
  close(): void;
};

export { MOCK_PRACTICE };

export function openPractice(onEvent: (event: PracticeEvent) => void, user: number | null): PracticeLink {
  return MOCK_PRACTICE ? openMock(onEvent) : openSocket(onEvent, user);
}

function openSocket(onEvent: (event: PracticeEvent) => void, user: number | null): PracticeLink {
  const socket = openReconnecting(
    `${WS_URL}/ws/practice`,
    {
      state: (state) => {
        if (state === "open" || state === "reconnecting") onEvent({ type: state });
        else onEvent({ type: "closed", why: state === "closed" ? undefined : state });
      },
      message: (data) => onEvent(JSON.parse(data)),
    },
    user,
  );
  const ask = (command: object) => {
    socket.send(JSON.stringify(command));
    socket.expectAnswer();
  };
  return {
    start: (signId, extra) => ask({ type: "start", sign_id: signId, extra, timezone: localZone() }),
    frame: socket.send,
    score: () => ask({ type: "score" }),
    retry: socket.retry,
    close: socket.close,
  };
}

/** Passes an attempt when a hand was in view for most of it. It does not recognise signs. */
function openMock(onEvent: (event: PracticeEvent) => void): PracticeLink {
  let closed = false;
  let signId: number | null = null;
  let frames = 0;
  let withHand = 0;
  const mastery = new Map<number, number>();
  const later = (event: PracticeEvent, ms = 150) =>
    setTimeout(() => {
      if (!closed) onEvent(event);
    }, ms);
  later({ type: "open" }, 0);
  return {
    start(id) {
      signId = id;
      frames = withHand = 0;
      later({ type: "ready", sign_id: id, gloss: "", model: null });
    },
    frame(frame) {
      if (signId === null) return;
      frames += 1;
      if (frame.subarray(LEFT_HAND, POSE).some((v) => v !== 0)) withHand += 1;
    },
    score() {
      if (signId === null) return;
      const id = signId;
      signId = null;
      const score = frames ? (0.95 * withHand) / frames : 0;
      const passed = score >= 0.6;
      const level = passed ? Math.min((mastery.get(id) ?? 0) + 1, 5) : 0;
      mastery.set(id, level);
      later(
        {
          type: "result",
          sign_id: id,
          score,
          passed,
          closest: null,
          before: null,
          no_sign: frames > 0 && withHand === 0,
          unsure: false,
          weak: null,
          mastery: level,
          streak: level,
          next_review_at: new Date().toISOString(),
        },
        400,
      );
    },
    retry() {},
    close() {
      closed = true;
    },
  };
}
