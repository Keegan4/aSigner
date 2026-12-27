import { describe, expect, it } from "vitest";
import type { Lesson, Progress } from "./api";
import { dueLessons, outcomeOf, reviewQueue } from "./review";

const row = (sign_id: number, category: string, due: boolean, next_review_at: string | null) => ({
  sign_id,
  gloss: `S${sign_id}`,
  category,
  mastery: 1,
  streak: 1,
  next_review_at,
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
    expect([1, 2, 3].map((id) => outcomeOf(id, passed))).toEqual(["recognised", "missed", "skipped"]);
  });
});
