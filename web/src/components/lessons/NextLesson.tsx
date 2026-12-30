"use client";

import { Button, ButtonLink } from "@/components/ui/Button";
import { IconArrowRight } from "@/components/ui/Icons";
import { useLoad } from "@/hooks/useLoad";
import { getJson, type LessonSummary, type Progress } from "@/lib/api";
import { nextLesson, reviewFirst } from "@/lib/guided";

async function load() {
  const [progress, lessons] = await Promise.all([
    getJson<Progress>("/api/progress"),
    getJson<LessonSummary[]>("/api/lessons"),
  ]);
  return progress && lessons && !reviewFirst(progress) ? nextLesson(lessons, progress) : null;
}

/**
 * At the end of a session, straight on to new signs, as from the home page. `otherwise` stands there alone when there
 * are none, or that is not known, or so much is due that home would not lead to them either.
 */
export function NextLesson({ main = true, otherwise }: { main?: boolean; otherwise?: (main: boolean) => React.ReactNode }) {
  const { state } = useLoad(load);
  const next = state.status === "ready" ? state.data : null;
  const look = { variant: main ? "primary" : "secondary", iconAfter: <IconArrowRight size={18} /> } as const;
  return (
    <>
      {next ? (
        <ButtonLink {...look} href={`/lessons/${encodeURIComponent(next.lesson.slug)}/learn`}>
          {next.begun ? "Continue" : "Start"} {next.lesson.title}
        </ButtonLink>
      ) : (
        state.status === "loading" && (
          <Button {...look} disabled>
            Continue
          </Button>
        )
      )}
      {otherwise?.(main && !next && state.status !== "loading")}
    </>
  );
}
