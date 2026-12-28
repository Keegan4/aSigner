import type { Lesson, Progress, Sign } from "@/lib/api";

export type ReviewSign = Sign & { lesson: string; lessonTitle: string };

/** How a sign went: recognised in any attempt, only missed, or never scored. */
export type Outcome = "recognised" | "missed" | "skipped";

/** The lessons that hold a due sign, each once. */
export function dueLessons(progress: Progress): string[] {
  return [...new Set(progress.signs.filter((s) => s.due).map((s) => s.category))];
}

export const signsById = (lessons: Lesson[]): ReadonlyMap<number, ReviewSign> =>
  new Map(
    lessons.flatMap((l) => l.signs.map((s) => [s.id, { ...s, lesson: l.slug, lessonTitle: l.title }] as const)),
  );

/**
 * The signs to review, longest overdue first. Decided once, before the first
 * attempt: a missed sign stays due, so asking again after each one would never end.
 */
export function reviewQueue(progress: Progress, lessons: Lesson[]): ReviewSign[] {
  const signs = signsById(lessons);
  const since = (at: string | null) => (at ? Date.parse(at) : 0);
  return progress.signs
    .filter((s) => s.due)
    .sort((a, b) => since(a.next_review_at) - since(b.next_review_at))
    .flatMap((s) => signs.get(s.sign_id) ?? []);
}

/** `at` is the place in the session: a sign may come more than once. */
export function outcomeOf(at: number, passed: ReadonlyMap<number, boolean>): Outcome {
  const result = passed.get(at);
  return result === undefined ? "skipped" : result ? "recognised" : "missed";
}
