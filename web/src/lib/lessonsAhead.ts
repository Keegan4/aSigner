import { cacheLife } from "next/cache";
import { cookies } from "next/headers";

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

/** At most ten seconds old, so that many who open a lesson at once are one question to the API. */
async function lessonOf(slug: string): Promise<Lesson | null> {
  "use cache";
  cacheLife({ stale: 30, revalidate: 5, expire: 10 });
  return ask<Lesson>(`/api/lessons/${encodeURIComponent(slug)}`);
}

export type LessonAhead = {
  lesson: Lesson;
  /** The browser has a session, though it may be over: enough to choose what to keep room for, and nothing more. */
  session: boolean;
};

/** For a lesson's page, which is put together for each visit. */
export async function lessonAhead(params: Promise<{ slug: string }>): Promise<LessonAhead | null> {
  const { slug } = await params;
  const session = (await cookies()).has("asigner_session"); // server/app/main.py
  const lesson = await lessonOf(slug);
  return lesson && { lesson, session };
}
