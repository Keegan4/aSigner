import { afterEach, describe, expect, it, vi } from "vitest";
import type { Lesson, Progress } from "./api";
import { comeBack, dueLessons, outcomeOf, reviewDay, reviewQueue, withoutReviewed } from "./review";

const row = (sign_id: number, category: string, due: boolean, next_review_at: string | null) => ({
  sign_id,
  gloss: `S${sign_id}`,
  category,
  mastery: 1,
  streak: 1,
  next_review_at,
  can_score: true,
  due,
});
const lesson = (slug: string, ...ids: number[]) =>
  ({
    slug,
    title: slug.toUpperCase(),
    signs: ids.map((id) => ({ id, gloss: `S${id}`, description: null, demo_path: null, sign_bank_url: null })),
  }) as unknown as Lesson;

const progress: Progress = {
  max_mastery: 5,
  signs: [
    row(1, "alphabet", true, "2026-03-02T00:00:00Z"),
    row(2, "alphabet", false, "2026-09-01T00:00:00Z"),
    row(3, "greetings", true, "2026-03-01T00:00:00Z"),
    row(4, "alphabet", true, null),
  ],
};

describe("review", () => {
  it("asks only for lessons with something due", () => {
    expect(dueLessons(progress)).toEqual(["alphabet", "greetings"]);
  });

  it("puts due signs of all lessons in one queue, longest overdue first", () => {
    const queue = reviewQueue(progress, [lesson("alphabet", 1, 2, 4), lesson("greetings", 3)]);
    expect(queue.map((s) => [s.id, s.lesson, s.lessonTitle])).toEqual([
      [4, "alphabet", "ALPHABET"],
      [3, "greetings", "GREETINGS"],
      [1, "alphabet", "ALPHABET"],
    ]);
  });

  it("leaves out a sign its lesson no longer has", () => {
    expect(reviewQueue(progress, [lesson("alphabet", 1)]).map((s) => s.id)).toEqual([1]);
  });

  it("tells a miss from a sign that was never tried", () => {
    const passed = new Map([
      [1, true],
      [2, false],
    ]);
    expect([1, 2, 3].map((at) => outcomeOf(at, passed))).toEqual(["recognised", "missed", "skipped"]);
  });
});

describe("a review come back to", () => {
  const signs = lesson("alphabet", 1, 2, 3, 4).signs.map((s) => ({ ...s, lesson: "alphabet", lessonTitle: "ALPHABET" }));
  const after = (at: number, passed: [number, boolean][], due: number[], begun?: number) => {
    const now = { max_mastery: 5, signs: [1, 2, 3, 4].map((id) => row(id, "alphabet", due.includes(id), null)) };
    const { queue, elsewhere, ...rest } = withoutReviewed({ queue: signs, at, passed: new Map(passed) }, now, begun);
    expect(rest).toEqual({ at, passed: new Map(passed) });
    return [queue.map((s) => s.id), [...elsewhere!]];
  };

  it("leaves out signs to come that are not due any more, also the one it is at", () => {
    expect(after(0, [], [1, 3])).toEqual([[1, 3], [2, 4]]);
    expect(after(0, [], [2])).toEqual([[2], [1, 3, 4]]);
    expect(after(0, [], [])).toEqual([[], [1, 2, 3, 4]]);
  });

  it("keeps what was gone through, and the sign it is at once there is an attempt", () => {
    expect(after(2, [[0, true]], [3, 4])).toEqual([[1, 2, 3, 4], [2]]); // 2 was skipped
    expect(after(1, [[0, false], [1, true]], [3])).toEqual([[1, 2, 3], [1, 4]]);
    expect(after(1, [], [1, 3, 4], 1)).toEqual([[1, 2, 3, 4], [2]]);
    expect(after(1, [], [1, 3, 4], 0)).toEqual([[1, 3, 4], [2]]);
  });

  it("keeps signs that have not been practised at all", () => {
    const now = { max_mastery: 5, signs: [row(1, "alphabet", true, null), row(2, "alphabet", false, null)] };
    const { queue, elsewhere } = withoutReviewed({ queue: signs, at: 0, passed: new Map() }, now);
    expect([queue.map((s) => s.id), [...elsewhere!]]).toEqual([[1, 3, 4], [2]]);
  });
});

describe("when to come back", () => {
  afterEach(() => vi.unstubAllEnvs());
  // 11 in the evening in Singapore and 7 in the morning in Los Angeles.
  const now = new Date("2026-12-28T15:00:00Z");
  const next = (...times: string[]) =>
    comeBack({ max_mastery: 5, signs: times.map((t, i) => row(i, "alphabet", new Date(t) <= now, t)) }, now, "en-GB");
  const day = (at: string) => reviewDay(at, now, "en-GB");

  it("goes by the days of the learner's own time zone", () => {
    const times = ["2026-12-28T17:00:00Z", "2026-12-29T09:30:00Z", "2026-12-29T17:00:00Z"] as const;
    vi.stubEnv("TZ", "Asia/Singapore");
    expect(next(...times)).toBe("2 signs come back tomorrow, the first at 1:00.");
    expect(day(times[0])).toBe("29 Dec 2026");
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(next(...times)).toBe("1 sign comes back today at 9:00.");
    expect(day(times[0])).toBe("Today 9:00");
  });

  it("names a time at which the sign is due, not one just before", () => {
    vi.stubEnv("TZ", "UTC");
    expect(day("2026-12-28T17:00:01Z")).toBe("Today 17:01");
    expect(day("2026-12-28T23:59:30Z")).toBe("29 Dec 2026");
    expect(next("2026-12-28T23:59:30Z")).toBe("1 sign comes back tomorrow.");
  });

  it("names no time for signs that are due from the morning", () => {
    vi.stubEnv("TZ", "Asia/Singapore");
    expect(next("2026-12-28T16:00:00Z", "2026-12-28T16:00:00Z")).toBe("2 signs come back tomorrow.");
    expect(next("2026-12-28T16:00:00Z", "2026-12-29T01:00:00Z")).toBe("2 signs come back tomorrow.");
  });

  it("gives a date further off, and across a new year", () => {
    vi.stubEnv("TZ", "Asia/Singapore");
    expect(next("2027-01-04T02:00:00Z", "2027-01-20T02:00:00Z")).toBe("1 sign comes back on 4 January.");
    const newYear = new Date("2026-12-31T04:00:00Z");
    expect(reviewDay("2027-01-01T04:00:00Z", newYear, "en-GB")).toBe("1 Jan 2027");
  });

  it("counts from the first sign that is not due, and says nothing without one", () => {
    vi.stubEnv("TZ", "UTC");
    expect(next("2026-12-01T00:00:00Z", "2026-12-29T09:30:00Z")).toBe("1 sign comes back tomorrow at 9:30.");
    expect(next("2026-12-01T00:00:00Z")).toBeNull();
    expect(next()).toBeNull();
  });

  it("leaves out signs that the model cannot score", () => {
    const at = "2027-01-04T02:00:00Z";
    const forgotten = { ...row(1, "alphabet", false, at), can_score: false };
    expect(comeBack({ max_mastery: 5, signs: [forgotten] }, now, "en-GB")).toBeNull();
    expect(comeBack({ max_mastery: 5, signs: [forgotten, row(2, "alphabet", false, at)] }, now, "en-GB")).toMatch(/^1 sign /);
  });
});
