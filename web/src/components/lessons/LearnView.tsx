"use client";

import { useParams } from "next/navigation";
import { type RefObject, useRef, useState } from "react";

import { NextLesson } from "@/components/lessons/NextLesson";
import { SignSession } from "@/components/practice/SignSession";
import { ComeBack } from "@/components/review/ComeBack";
import { Button, ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconArrowRight, IconCircleCheck, IconInfo } from "@/components/ui/Icons";
import { loadLesson } from "@/hooks/useLesson";
import { useLoad } from "@/hooks/useLoad";
import { usePageUser } from "@/hooks/useSession";
import { canScore, nextSigns } from "@/lib/guided";
import { RequestError } from "@/lib/request";
import { progressOf, type ReviewSign } from "@/lib/review";

/** `onLesson` is told whether any sign of the lesson can be scored. */
async function load(slug: string, later: ReadonlySet<number>, onLesson?: (scored: boolean) => void) {
  const loaded = await loadLesson(slug);
  if (!loaded) throw new RequestError("This lesson does not exist.", 404);
  onLesson?.(loaded.lesson.signs.some(canScore));
  return loaded.progress && nextSigns(loaded.lesson, loaded.progress, later);
}

/** The next few signs of a lesson, chosen for the learner, over and over until it is done. */
export function LearnView() {
  const { slug } = useParams<{ slug: string }>();
  const user = usePageUser();
  /** Signs skipped on this visit. */
  const later = useRef(new Set<number>());
  const [scored, setScored] = useState(true);
  const lesson = `/lessons/${encodeURIComponent(slug)}`;
  return (
    <SignSession
      name="Learn"
      back={lesson}
      backLabel="Back to lesson"
      load={() => load(slug, later.current, setScored)}
      recheck={() => progressOf(user)}
      loadKey={slug}
      signIn="learn step by step and keep your progress"
      empty={
        <EmptyState
          icon={scored ? <IconCircleCheck size={24} /> : <IconInfo size={24} />}
          title={scored ? "Nothing left to do here for now." : "These signs cannot be scored yet."}
          actions={
            <ButtonLink href="/" variant="primary">
              Browse lessons
            </ButtonLink>
          }
        >
          {scored
            ? "You have tried every sign in this lesson that can be scored. Each comes back when it is due."
            : "The installed sign model has not learnt any sign in this lesson."}
        </EmptyState>
      }
      after={<ComeBack link />}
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
  if (queue?.length === 0) {
    return (
      <>
        <p className="basis-full font-medium">You have tried every sign in this lesson that can be scored.</p>
        <NextLesson />
      </>
    );
  }
  return (
    <Button
      variant="primary"
      disabled={!queue}
      iconAfter={<IconArrowRight size={18} />}
      onClick={() => queue && go(queue)}
    >
      {queue ? `Next ${queue.length} ${queue.length === 1 ? "sign" : "signs"}` : "Next"}
    </Button>
  );
}
