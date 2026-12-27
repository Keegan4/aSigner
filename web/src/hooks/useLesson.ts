"use client";

import { useLoad } from "@/hooks/useLoad";
import type { Lesson, Progress } from "@/lib/api";
import { getJson, request, RequestError } from "@/lib/request";

export type LessonState =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error"; message: string; retry: () => void }
  | { status: "ready"; lesson: Lesson; progress: Progress | null };

/** Loads a lesson and, when signed in, the user's progress (null when signed out). */
export function useLesson(slug: string): LessonState {
  const { state, retry } = useLoad(
    async () => {
      const [answer, progress] = await Promise.all([
        request(`/api/lessons/${encodeURIComponent(slug)}`),
        getJson<Progress>("/api/progress"),
      ]);
      if (answer.status === 404) return null;
      if (!answer.ok) throw new RequestError("This lesson could not be loaded.", answer.status);
      return { lesson: answer.json<Lesson>(), progress };
    },
    { key: slug },
  );
  if (state.status === "error") return { ...state, retry };
  if (state.status === "loading") return state;
  return state.data ? { status: "ready", ...state.data } : { status: "missing" };
}
