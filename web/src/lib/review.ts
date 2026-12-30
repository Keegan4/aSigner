import type { Lesson, Progress, Sign } from "@/lib/api";
import { dayText } from "@/lib/dates";
import { canScore } from "@/lib/guided";
import { actingAs, getJson, isOtherUser, RequestError } from "@/lib/request";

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

/** A way through some signs, one after another. */
export type Session = {
  queue: ReviewSign[];
  at: number;
  /** By place in the queue, for what was scored: whether any attempt was recognised. */
  passed: ReadonlyMap<number, boolean>;
  /** Signs, by id, that need no practice any more, because of what was done elsewhere since the session began. */
  elsewhere?: ReadonlySet<number>;
};

/** The user's progress by now. Null when that is not to be known: nobody is signed in, or somebody else. */
export async function progressOf(user: number | null | undefined): Promise<Progress | null> {
  if (!user) return null;
  return getJson<Progress>("/api/progress", { headers: actingAs(user) }).catch((error) => {
    if (isOtherUser(error)) return null;
    throw error;
  });
}

/**
 * A session that is come back to, without the signs to come that have been practised and are not due any
 * more. What has been gone through stays, and so does the sign it is at once there is an attempt; `begun`
 * is the place of one under way.
 */
export function withoutReviewed(session: Session, progress: Progress, begun?: number): Session {
  const { queue, at, passed } = session;
  const done = new Set(progress.signs.filter((s) => !s.due).map((s) => s.sign_id));
  return {
    ...session,
    queue: queue.filter((s, i) => i < at || !done.has(s.id) || (i === at && (passed.has(i) || i === begun))),
    elsewhere: new Set(queue.filter((s, i) => done.has(s.id) && !passed.get(i)).map((s) => s.id)),
  };
}

/** `at` is the place in the session: a sign may come more than once. */
export function outcomeOf(at: number, passed: ReadonlyMap<number, boolean>): Outcome {
  const result = passed.get(at);
  return result === undefined ? "skipped" : result ? "recognised" : "missed";
}

const isDay = (at: Date, day: Date, later = 0) =>
  at.toDateString() === new Date(day.getFullYear(), day.getMonth(), day.getDate() + later).toDateString();

/**
 * To the minute after, since a sign is not due before its time. That may be the next day. Most are due from midnight;
 * one passed before that was so, or in another time zone, has an hour of its own.
 */
const minuteOf = (next: string) => new Date(Math.ceil(Date.parse(next) / 60_000) * 60_000);
const isMidnight = (at: Date) => at.getHours() === 0 && at.getMinutes() === 0;
const timeOf = (at: Date, locale?: string) => at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

/** The day of a review to come, in the reader's own time zone; for today the time, before which it is not due. */
export function reviewDay(next: string, now = new Date(), locale?: string): string {
  const at = minuteOf(next);
  return isDay(at, now) ? `Today ${timeOf(at, locale)}` : dayText(at, locale);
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
  if (isMidnight(first)) return `${signs} ${day}.`;
  return `${signs} ${day}${many === 1 ? "" : ", the first"} at ${timeOf(first, locale)}.`;
}
