import type { Lesson, Progress, Sign } from "@/lib/api";
import { canScore } from "@/lib/guided";
import { getJson, RequestError } from "@/lib/request";

export type ReviewSign = Sign & { lesson: string; lessonTitle: string };

/** How a sign went: recognised in any attempt, only missed, or never scored. */
export type Outcome = "recognised" | "missed" | "skipped";

/** The lessons that hold a due sign, each once. */
export function dueLessons(progress: Progress): string[] {
  return [...new Set(progress.signs.filter((s) => s.due).map((s) => s.category))];
}

/**
 * These lessons, without any that is gone, which would never come back however often it was asked for.
 * One that could not be had for another reason fails them all, so that no sign is left out unsaid.
 */
export async function loadLessons(slugs: string[]): Promise<Lesson[]> {
  const loaded = await Promise.all(
    slugs.map((slug) =>
      getJson<Lesson>(`/api/lessons/${encodeURIComponent(slug)}`).catch((error) => {
        if (error instanceof RequestError && error.status === 404) return null;
        throw error;
      }),
    ),
  );
  return loaded.filter((lesson) => lesson !== null);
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

const isDay = (at: Date, day: Date, later = 0) =>
  at.toDateString() === new Date(day.getFullYear(), day.getMonth(), day.getDate() + later).toDateString();

/** To the minute after, since a sign is not due before its time. That may be the next day. */
const minuteOf = (next: string) => new Date(Math.ceil(Date.parse(next) / 60_000) * 60_000);
const timeOf = (at: Date, locale?: string) => at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

/** The day of a review to come, in the reader's own time zone; for today the time, before which it is not due. */
export function reviewDay(next: string, now = new Date(), locale?: string): string {
  const at = minuteOf(next);
  return isDay(at, now) ? `Today ${timeOf(at, locale)}` : at.toLocaleDateString(locale);
}

/** When the next signs that are not due yet come back, and how many that day. Null when there are none that can be scored. */
export function comeBack(progress: Progress, now = new Date(), locale?: string): string | null {
  const times = progress.signs.flatMap((s) => (!s.due && canScore(s) && s.next_review_at ? minuteOf(s.next_review_at) : []));
  if (times.length === 0) return null;
  const first = new Date(Math.min(...times.map(Number)));
  const many = times.filter((t) => isDay(t, first)).length;
  const signs = many === 1 ? "1 sign comes back" : `${many} signs come back`;
  const day = isDay(first, now) ? "today" : isDay(first, now, 1) ? "tomorrow" : null;
  if (!day) return `${signs} on ${first.toLocaleDateString(locale, { day: "numeric", month: "long" })}.`;
  return `${signs} ${day}${many === 1 ? "" : ", the first"} at ${timeOf(first, locale)}.`;
}
