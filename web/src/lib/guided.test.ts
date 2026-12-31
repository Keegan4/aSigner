import { describe, expect, it } from "vitest";
import type { Lesson, LessonSummary, Progress } from "./api";
import { nextLesson, nextSigns, practised } from "./guided";

/** Signs 1 to `count`; those in `unlearnt` cannot be scored. */
const lesson = (count: number, unlearnt: number[] = []) =>
  ({
    slug: "words",
    title: "Words",
    signs: Array.from({ length: count }, (_, i) => ({ id: i + 1, can_score: !unlearnt.includes(i + 1) })),
  }) as unknown as Lesson;

/** Tried signs with the day of the month they come back; those before the 15th are due. */
const progress = (days: Record<number, number>, category = "words") =>
  ({
    signs: Object.entries(days).map(([id, day]) => ({
      sign_id: Number(id),
      category,
      due: day < 15,
      next_review_at: `2026-03-${String(day).padStart(2, "0")}T00:00:00Z`,
    })),
  }) as unknown as Progress;

const ids = (...args: Parameters<typeof nextSigns>) => nextSigns(...args).map((s) => s.id);

describe("practised", () => {
  const words = (known: number | null) => ({ slug: "words", sign_count: 24, can_score_count: known }) as LessonSummary;
  const tried = (...canScore: boolean[]) =>
    ({ signs: canScore.map((can_score, i) => ({ sign_id: i, category: "words", can_score })) }) as unknown as Progress;

  it("counts out of the signs that can be scored, so that a lesson can be complete", () => {
    expect(practised(words(8), tried(...Array(8).fill(true)))).toEqual({ done: 8, of: 8 });
    expect(practised(words(null), tried(true))).toEqual({ done: 1, of: 24 });
  });

  it("counts a sign that was practised with an earlier model on both sides", () => {
    expect(practised(words(8), tried(true, false))).toEqual({ done: 2, of: 9 });
  });
});

describe("nextSigns", () => {
  it("starts with the first signs, in the lesson's order", () => {
    expect(ids(lesson(8), progress({}))).toEqual([1, 2, 3, 4, 5]);
  });

  it("puts up to two due signs among the new ones, longest overdue first", () => {
    expect(ids(lesson(10), progress({ 1: 9, 2: 20, 3: 4, 4: 7 }))).toEqual([3, 5, 4, 6, 7]);
  });

  it("fills up with due signs when few new ones are left, and with new ones when few are due", () => {
    expect(ids(lesson(6), progress({ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 }))).toEqual([1, 6, 2, 3, 4]);
    expect(ids(lesson(9), progress({ 1: 1 }))).toEqual([1, 2, 3, 4, 5]);
    expect(ids(lesson(7), progress({ 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7 }))).toEqual([1, 2, 3, 4, 5]);
  });

  it("never offers a sign the model has not learnt, tried or not", () => {
    expect(ids(lesson(8, [1, 3, 4]), progress({ 3: 1 }))).toEqual([2, 5, 6, 7, 8]);
  });

  it("offers every sign when it cannot be known what the model has learnt", () => {
    const unknown = lesson(3);
    for (const sign of unknown.signs) sign.can_score = null;
    expect(ids(unknown, progress({}))).toEqual([1, 2, 3]);
  });

  it("leaves signs just skipped for last", () => {
    expect(ids(lesson(7), progress({}), new Set([1, 3]))).toEqual([2, 4, 5, 6, 7]);
    expect(ids(lesson(4), progress({}), new Set([1, 3]))).toEqual([2, 4, 1, 3]);
  });

  it("is empty when all are tried and none is due", () => {
    expect(ids(lesson(3, [3]), progress({ 1: 20, 2: 21 }))).toEqual([]);
  });
});

describe("nextLesson", () => {
  const summary = (slug: string, sign_count: number, can_score_count: number | null = sign_count) =>
    ({ slug, sign_count, can_score_count }) as LessonSummary;
  const next = (lessons: LessonSummary[], p: Progress) => {
    const found = nextLesson(lessons, p);
    return found && [found.lesson.slug, found.begun];
  };

  it("goes on with a lesson that was begun before starting another", () => {
    const lessons = [summary("letters", 3), summary("words", 3)];
    expect(next(lessons, progress({}))).toEqual(["letters", false]);
    expect(next(lessons, progress({ 1: 1 }))).toEqual(["words", true]);
    expect(next(lessons, progress({ 1: 1, 2: 1, 3: 1 }))).toEqual(["letters", false]);
  });

  it("is done with a lesson once every sign that can be scored was tried", () => {
    expect(next([summary("words", 9, 2)], progress({ 1: 1, 2: 1 }))).toBeNull();
    expect(next([summary("words", 9, null)], progress({ 1: 1, 2: 1 }))).toEqual(["words", true]);
    expect(next([summary("none", 9, 0)], progress({}))).toBeNull();
  });

  it("does not count signs tried that the model cannot score any more", () => {
    const tried = progress({ 1: 1, 2: 1, 3: 1 });
    tried.signs[0].can_score = tried.signs[1].can_score = false;
    expect(next([summary("words", 9, 2)], tried)).toEqual(["words", true]);
    expect(next([summary("words", 9, 1)], tried)).toBeNull();
  });
});
