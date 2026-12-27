"use client";

import { useEffect, useRef, useState } from "react";

import { PracticeLayout } from "@/components/practice/PracticeLayout";
import { PracticeSession } from "@/components/practice/PracticeSession";
import { Button, ButtonLink } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { IconCircleCheck } from "@/components/ui/Icons";
import { Meter } from "@/components/ui/Meter";
import { SessionSummary } from "@/components/ui/SessionSummary";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useStepFocus } from "@/hooks/useStepFocus";
import { getJson, type Lesson, type Progress } from "@/lib/api";
import { dueLessons, outcomeOf, reviewQueue, type ReviewSign } from "@/lib/review";

type State =
  | { status: "loading" | "signed-out" | "error" }
  | {
      status: "ready";
      queue: ReviewSign[];
      at: number;
      /** Per sign scored, whether any attempt was recognised. */
      passed: ReadonlyMap<number, boolean>;
    };

const start = (queue: ReviewSign[]): State => ({ status: "ready", queue, at: 0, passed: new Map() });

async function load(): Promise<State> {
  const progress = await getJson<Progress>("/api/progress");
  if (!progress) return { status: "signed-out" };
  const lessons = await Promise.all(
    dueLessons(progress).map((slug) => getJson<Lesson>(`/api/lessons/${encodeURIComponent(slug)}`)),
  );
  return start(reviewQueue(progress, lessons.filter((l) => l !== null)));
}

/** One session over every sign that is due, whichever lesson it is in. */
export function ReviewView() {
  const [state, setState] = useState<State>({ status: "loading" });

  // Leaving the page only hides it. A review under way is still there on
  // coming back; anything else is looked up again, since more may be due.
  const underWay = useRef(false);
  useEffect(() => {
    underWay.current = state.status === "ready" && state.at < state.queue.length;
  }, [state]);
  useEffect(() => {
    if (underWay.current) return;
    let left = false;
    load()
      .catch((): State => ({ status: "error" }))
      .then((next) => {
        if (!left) setState(next);
      });
    return () => {
      left = true;
    };
  }, []);

  const line = useStepFocus<HTMLParagraphElement>(state.status === "ready" ? state.at : state.status);

  const shell = (children: React.ReactNode, title = "Review", eyebrow?: string) => (
    <Shell
      back="/progress"
      backLabel="Your progress"
      title={title}
      eyebrow={eyebrow}
      width={eyebrow ? "default" : "narrow"}
    >
      {children}
    </Shell>
  );

  if (state.status !== "ready") {
    return shell(
      state.status === "signed-out" ? (
        <SignInPrompt to="review the signs you have practised" />
      ) : state.status === "error" ? (
        <ServerUnreachable />
      ) : (
        <LoadingBlock lines={5} />
      ),
    );
  }

  const { queue, at, passed } = state;
  if (queue.length === 0) {
    return shell(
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
      </EmptyState>,
    );
  }

  const sign = queue[at];
  if (!sign) {
    const which = (outcome: string) => queue.filter((s) => outcomeOf(s.id, passed) === outcome);
    const recognised = which("recognised");
    const again = [...which("missed"), ...which("skipped")];
    return shell(
      <SessionSummary
        scoreRef={line}
        label="Signs recognised"
        done={recognised.length}
        total={queue.length}
        spoken={`${recognised.length} of ${queue.length} signs were recognised.`}
        groups={[
          { title: "Recognised", signs: recognised },
          { title: "Try again", signs: which("missed") },
          { title: "Skipped", signs: which("skipped") },
        ]}
        actions={
          <>
            {again.length > 0 && (
              <Button variant="primary" onClick={() => setState(start(again))}>
                Go over {again.length === 1 ? "it" : `these ${again.length}`} again
              </Button>
            )}
            <ButtonLink href="/progress" variant={again.length > 0 ? "secondary" : "primary"}>
              See your progress
            </ButtonLink>
          </>
        }
      />,
    );
  }

  const last = at + 1 === queue.length;
  const advance = () => setState((s) => (s.status === "ready" ? { ...s, at: s.at + 1 } : s));
  const record = (id: number, ok: boolean) =>
    setState((s) =>
      s.status === "ready" ? { ...s, passed: new Map(s.passed).set(id, ok || s.passed.get(id) === true) } : s,
    );

  return shell(
    <>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <p ref={line} tabIndex={-1} role="status" className="font-medium text-foreground outline-none">
            Sign {at + 1} of {queue.length}
            <span className="sr-only">: {sign.gloss}</span>
          </p>
          <p className="text-muted tabular-nums">{[...passed.values()].filter(Boolean).length} recognised so far</p>
        </div>
        <Meter
          kind="progress"
          size="sm"
          value={at}
          max={queue.length}
          label="Review progress"
          valueText={`${at} of ${queue.length} done`}
        />
      </div>
      <PracticeLayout
        sign={sign}
        action={
          !passed.has(sign.id) && (
            <Button variant="ghost" size="sm" onClick={advance}>
              Skip
            </Button>
          )
        }
      >
        <PracticeSession
          sign={sign}
          onResult={(r) => record(sign.id, r.passed)}
          next={{ label: last ? "Finish" : `Next: ${queue[at + 1].gloss}`, go: advance, primary: passed.get(sign.id) }}
        />
      </PracticeLayout>
    </>,
    `Review: ${sign.gloss}`,
    sign.lessonTitle,
  );
}
