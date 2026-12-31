import { cacheLife } from "next/cache";
import { cookies } from "next/headers";
import { connection } from "next/server";

import type { Lesson, LessonSummary } from "@/lib/api";

/**
 * Lessons for the HTML of a page, so that they can be read before the page's code is there. They are
 * the same for everybody and are asked for with no cookie. Null when they cannot be had soon: the page
 * then does without them. The browser asks for itself either way, and what it is told counts.
 */

/** Only Next's server runs this, also while the app is built, when there is usually no API server. */
const API_URL = process.env.API_URL ?? "http://localhost:8000";

/** The rest of the page is waiting on the browser's side. */
const WAIT_MS = 300;

async function ask<T>(path: string): Promise<T | null> {
  try {
    const answer = await fetch(`${API_URL}${path}`, { signal: AbortSignal.timeout(WAIT_MS) });
    return answer.ok ? ((await answer.json()) as T) : null;
  } catch {
    return null;
  }
}

/** In the home page, one copy of which is kept for everybody: at most five minutes old, and renewed after one. */
export async function lessonsAhead(): Promise<LessonSummary[] | null> {
  "use cache";
  const lessons = await ask<LessonSummary[]>("/api/lessons");
  // Next leaves what expires sooner out of a page it keeps.
  cacheLife({ stale: 300, revalidate: lessons ? 60 : 1, expire: 300 });
  return lessons;
}

const KEEP_MS = 5000;
/** `until` goes by the time since the start, which a clock put right does not change. */
const kept = new Map<string, { until: number; answer: Promise<unknown> }>();

/**
 * At most five seconds old, so that many who open a lesson at once are one question to the API. Not
 * "use cache": in a page put together for each visit, Next 16.4 then keeps what it made of visits that
 * overlapped, 180 KB for each. Nothing is dropped here, so ask only for what there are few of.
 */
function askNowAndThen<T>(path: string): Promise<T | null> {
  const known = kept.get(path);
  if (known && performance.now() < known.until) return known.answer as Promise<T | null>;
  const answer = ask<T>(path);
  kept.set(path, { until: performance.now() + KEEP_MS, answer });
  return answer;
}

/** Whether the browser has a session, though it may be over: enough to choose what to keep room for, and nothing more. */
export const sessionAhead = async () => (await cookies()).has("asigner_session"); // server/app/main.py

export type LessonAhead = {
  lesson: Lesson;
  /** As `sessionAhead`. */
  session: boolean;
};

/** For a lesson's page, which is put together for each visit. */
export async function lessonAhead(params: Promise<{ slug: string }>): Promise<LessonAhead | null> {
  const { slug } = await params;
  const session = await sessionAhead();
  // Next goes through the page once before it answers a visit, and would break off what is asked for then.
  await connection();
  // Anyone can make up an address, so only a lesson that is in the list is asked for.
  const lessons = await askNowAndThen<LessonSummary[]>("/api/lessons");
  const lesson = lessons?.some((l) => l.slug === slug)
    ? await askNowAndThen<Lesson>(`/api/lessons/${encodeURIComponent(slug)}`)
    : null;
  return lesson && { lesson, session };
}
