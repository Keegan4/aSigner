"use client";

import { useState } from "react";

import { NextLesson } from "@/components/lessons/NextLesson";
import { SignSession } from "@/components/practice/SignSession";
import { ComeBack } from "@/components/review/ComeBack";
import { ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconCircleCheck } from "@/components/ui/Icons";
import { usePageUser } from "@/hooks/useSession";
import { getJson, type Progress } from "@/lib/api";
import { comeBack, dueLessons, loadLessons, progressOf, reviewQueue } from "@/lib/review";

/** From this many signs on it is said that one may stop partway. */
const LONG = 10;

/** `onNext` is told when signs come back that are not due yet. */
async function load(onNext: (when: string | null) => void) {
  const progress = await getJson<Progress>("/api/progress");
  if (!progress) return null;
  onNext(comeBack(progress));
  return reviewQueue(progress, await loadLessons(dueLessons(progress)));
}

/** One session over every sign that is due, whichever lesson it is in. */
export function ReviewView() {
  const user = usePageUser();
  const [next, setNext] = useState<string | null>(null);
  return (
    <SignSession
      name="Review"
      back="/progress"
      backLabel="Your progress"
      load={() => load(setNext)}
      recheck={() => progressOf(user)}
      signIn="review the signs you have practised"
      header={({ queue }) =>
        queue.length >= LONG && <p className="text-sm text-muted">Stop at any time. Each result is saved.</p>
      }
      leave={(main) => (
        <NextLesson
          main={main}
          otherwise={(main) => (
            <ButtonLink href="/progress" variant={main ? "primary" : "secondary"}>
              Your progress
            </ButtonLink>
          )}
        />
      )}
      after={<ComeBack />}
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
          {next ?? "Signs you have practised come back here when it is time to repeat them."}
        </EmptyState>
      }
    />
  );
}
