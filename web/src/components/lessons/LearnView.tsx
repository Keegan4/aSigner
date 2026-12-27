"use client";

import { useParams } from "next/navigation";
import { type RefObject, useRef } from "react";

import { SignSession } from "@/components/practice/SignSession";
import { Button, ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconArrowRight, IconCircleCheck } from "@/components/ui/Icons";
import { loadLesson } from "@/hooks/useLesson";
import { useLoad } from "@/hooks/useLoad";
import { nextSigns } from "@/lib/guided";
import { RequestError } from "@/lib/request";
import type { ReviewSign } from "@/lib/review";

async function load(slug: string, later?: ReadonlySet<number>) {
  const loaded = await loadLesson(slug);
  if (!loaded) throw new RequestError("This lesson does not exist.", 404);
  return loaded.progress && nextSigns(loaded.lesson, loaded.progress, later);
}

/** The next few signs of a lesson, chosen for the learner, over and over until it is done. */
export function LearnView() {
  const { slug } = useParams<{ slug: string }>();
  /** Signs skipped on this visit. */
  const later = useRef(new Set<number>());
  const lesson = `/lessons/${encodeURIComponent(slug)}`;
  return (
    <SignSession
      name="Learn"
      back={lesson}
      backLabel="Back to lesson"
      load={() => load(slug, later.current)}
      loadKey={slug}
      signIn="learn step by step and keep your progress"
      empty={
        <EmptyState
          icon={<IconCircleCheck size={24} />}
          title="Nothing left to do here for now."
          actions={
            <ButtonLink href="/" variant="primary">
              Browse lessons
            </ButtonLink>
          }
        >
          You have tried every sign in this lesson that can be scored. Each comes back when it is due.
        </EmptyState>
      }
      more={(go, skipped) => <Next slug={slug} later={later} skipped={skipped} go={go} />}
    />
  );
}

/** Asks the server afresh, since the session just done has changed what comes next. */
function Next({
  slug,
  later,
  skipped,
  go,
}: {
  slug: string;
  later: RefObject<Set<number>>;
  skipped: ReviewSign[];
  go: (queue: ReviewSign[]) => void;
}) {
  const { state, retry } = useLoad(() => {
    for (const sign of skipped) later.current.add(sign.id);
    return load(slug, later.current);
  });
  if (state.status === "error") {
    return (
      <Button variant="primary" onClick={retry}>
        Load the next signs again
      </Button>
    );
  }
  const queue = state.status === "ready" ? (state.data ?? []) : null;
  if (queue?.length === 0) return null;
  return (
    <Button
      variant="primary"
      disabled={!queue}
      iconAfter={<IconArrowRight size={18} />}
      onClick={() => queue && go(queue)}
    >
      Next {queue?.length ?? ""}
    </Button>
  );
}
