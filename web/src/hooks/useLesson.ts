"use client";

import { useAhead } from "@/hooks/useAhead";
import { useLoad } from "@/hooks/useLoad";
import type { Lesson, Progress } from "@/lib/api";
import type { LessonAhead } from "@/lib/lessonsAhead";
import { getJson, request, RequestError } from "@/lib/request";

export type LessonState =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error"; message: string; retry: () => void }
  | { status: "ready"; lesson: Lesson; progress: Progress | null };

/** A lesson and the user's progress (null when signed out), or null when there is no such lesson. */
export async function loadLesson(slug: string): Promise<{ lesson: Lesson; progress: Progress | null } | null> {
  const [answer, progress] = await Promise.all([
    request(`/api/lessons/${encodeURIComponent(slug)}`),
    getJson<Progress>("/api/progress"),
  ]);
  if (answer.status === 404) return null;
  if (!answer.ok) throw new RequestError("This lesson could not be loaded.", answer.status);
  return { lesson: answer.json<Lesson>(), progress };
}

/** `stay` as in useLoad. */
export function useLesson(slug: string, { stay }: { stay?: boolean } = {}): LessonState {
  const { state, retry } = useLoad(() => loadLesson(slug), { key: slug, stay });
  if (state.status === "error") return { ...state, retry };
  if (state.status === "loading") return state;
  return state.data ? { status: "ready", ...state.data } : { status: "missing" };
}

/**
 * The same on a page that has the lesson in its HTML: it is shown while the browser asks for the lesson
 * and for the user's progress, which nobody knows until then.
 */
export function useLessonAhead(
  slug: string,
  ahead: Promise<LessonAhead | null>,
  options?: { stay?: boolean },
): LessonState | ({ status: "ahead" } & LessonAhead) {
  const first = useAhead(ahead);
  const state = useLesson(slug, options);
  // A page that is left is drawn once more, under the next address: `slug` is then undefined, as `first` may be null.
  return state.status === "loading" && first && first.lesson.slug === slug ? { status: "ahead", ...first } : state;
}
