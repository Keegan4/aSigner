"use client";

import { SignSession } from "@/components/practice/SignSession";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconCircleCheck } from "@/components/ui/Icons";
import { getJson, type Lesson, type Progress } from "@/lib/api";
import { dueLessons, reviewQueue } from "@/lib/review";

async function load() {
  const progress = await getJson<Progress>("/api/progress");
  if (!progress) return null;
  const lessons = await Promise.all(
    dueLessons(progress).map((slug) => getJson<Lesson>(`/api/lessons/${encodeURIComponent(slug)}`)),
  );
  return reviewQueue(progress, lessons.filter((l) => l !== null));
}

/** One session over every sign that is due, whichever lesson it is in. */
export function ReviewView() {
  return (
    <SignSession
      name="Review"
      back="/progress"
      backLabel="Your progress"
      load={load}
      signIn="review the signs you have practised"
      empty={
        <EmptyState
          icon={<IconCircleCheck size={24} />}
          title="Nothing is due for review."
          actions={
            <ButtonLink href="/" variant="primary">
              Browse lessons
            </ButtonLink>
          }
        >
          Signs you have practised come back here when it is time to repeat them.
        </EmptyState>
      }
    />
  );
}
