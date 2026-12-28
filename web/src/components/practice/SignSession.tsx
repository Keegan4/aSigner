"use client";

import type { ReactNode } from "react";

import { PracticeLayout } from "@/components/practice/PracticeLayout";
import { PracticeSession } from "@/components/practice/PracticeSession";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Meter } from "@/components/ui/Meter";
import { SessionSummary } from "@/components/ui/SessionSummary";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { useStepFocus } from "@/hooks/useStepFocus";
import { outcomeOf, type ReviewSign } from "@/lib/review";

export type Session = {
  queue: ReviewSign[];
  at: number;
  /** By place in the queue, for what was scored: whether any attempt was recognised. */
  passed: ReadonlyMap<number, boolean>;
};

const start = (queue: ReviewSign[]): Session => ({ queue, at: 0, passed: new Map() });

/** Leaving the page only hides it. A session under way is still there on coming back; else more may be due. */
const underWay = (session: Session | null) => session !== null && session.at < session.queue.length;

/** Goes through signs one at a time, then sums up how they went: a review, or the next few of a lesson. */
export function SignSession({
  name,
  back,
  backLabel,
  load,
  loadKey,
  signIn,
  empty,
  more,
  after,
  unit = "sign",
  header,
  moveOn,
  extra,
  keepDone = false,
}: {
  /** In the page's title, before each sign. */
  name: string;
  back: string;
  backLabel: string;
  /** The signs to go through; null when signed out. */
  load: () => Promise<ReviewSign[] | null>;
  /** Loads again when it changes. */
  loadKey?: string;
  /** What signing in is for, as in SignInPrompt. */
  signIn: string;
  /** Shown when there are no signs to go through. */
  empty: ReactNode;
  /** Shown first at the end, to go on with other signs. */
  more?: (go: (queue: ReviewSign[]) => void, skipped: ReviewSign[]) => ReactNode;
  /** Shown below the summary at the end. */
  after?: ReactNode;
  /** What one thing in the queue is called. */
  unit?: string;
  /** Shown above each sign, for example the word it is part of. */
  header?: (session: Session) => ReactNode;
  /** Goes on by itself once a sign is recognised. */
  moveOn?: boolean;
  /** As in PracticeSession. */
  extra?: boolean;
  /** `load` always gives the same signs, so one that is done is still there on coming back as well. */
  keepDone?: boolean;
}) {
  const { state, setData, retry } = useLoad(
    async () => {
      const queue = await load();
      return queue && start(queue);
    },
    {
      key: loadKey,
      keep: keepDone ? (session) => session !== null : underWay,
      stay: true,
      // Nothing to go through: there may be by now.
      fresh: (session) => session?.queue.length === 0,
    },
  );
  const session = state.status === "ready" ? state.data : null;
  const Unit = unit[0].toUpperCase() + unit.slice(1);
  const line = useStepFocus<HTMLParagraphElement>(session ? session.at : state.status);

  const shell = (children: ReactNode, title = name, eyebrow?: string) => (
    <Shell
      back={back}
      backLabel={backLabel}
      title={title}
      eyebrow={eyebrow}
      width={eyebrow ? "default" : "narrow"}
    >
      {children}
    </Shell>
  );

  if (!session) {
    return shell(
      state.status === "ready" ? (
        <SignInPrompt to={signIn} />
      ) : state.status === "error" ? (
        <ServerUnreachable message={state.message} onRetry={retry} />
      ) : (
        <LoadingBlock lines={5} />
      ),
    );
  }

  const { queue, at, passed } = session;
  if (queue.length === 0) return shell(empty);

  const sign = queue[at];
  if (!sign) {
    const which = (outcome: string) => queue.filter((_, i) => outcomeOf(i, passed) === outcome);
    const recognised = which("recognised");
    const again = [...which("missed"), ...which("skipped")];
    return shell(
      <>
        <SessionSummary
          scoreRef={line}
          label={`${Unit}s recognised`}
          done={recognised.length}
          total={queue.length}
          spoken={`${recognised.length} of ${queue.length} ${unit}s were recognised.`}
          groups={[
            { title: "Recognised", signs: recognised },
            { title: "Try again", signs: which("missed") },
            { title: "Skipped", signs: which("skipped") },
          ]}
          actions={
            <>
              {more?.((next) => setData(start(next)), which("skipped"))}
              {again.length > 0 && (
                <Button variant={more ? "secondary" : "primary"} onClick={() => setData(start(again))}>
                  Go over {again.length === 1 ? "it" : `these ${again.length}`} again
                </Button>
              )}
              <ButtonLink href={back} variant={more || again.length > 0 ? "secondary" : "primary"}>
                {backLabel}
              </ButtonLink>
            </>
          }
        />
        {after}
      </>,
    );
  }

  const last = at + 1 === queue.length;
  const advance = () => setData((r) => r && { ...r, at: r.at + 1 });
  const record = (ok: boolean) =>
    setData((r) => r && { ...r, passed: new Map(r.passed).set(at, ok || r.passed.get(at) === true) });

  return shell(
    <>
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-3 text-sm">
          <p ref={line} tabIndex={-1} role="status" className="font-medium text-foreground outline-none">
            {Unit} {at + 1} of {queue.length}
            <span className="sr-only">: {sign.gloss}</span>
          </p>
          <p className="text-muted tabular-nums">{[...passed.values()].filter(Boolean).length} recognised so far</p>
        </div>
        <Meter
          kind="progress"
          size="sm"
          value={at}
          max={queue.length}
          label={`${name} progress`}
          valueText={`${at} of ${queue.length} done`}
        />
        {header?.(session)}
      </div>
      <PracticeLayout
        sign={sign}
        action={
          !passed.has(at) && (
            <Button variant="ghost" size="sm" onClick={advance}>
              Skip
            </Button>
          )
        }
      >
        <PracticeSession
          sign={sign}
          turn={at}
          moveOn={moveOn}
          extra={extra}
          onResult={(r) => record(r.passed)}
          next={{ label: last ? "Finish" : `Next: ${queue[at + 1].gloss}`, go: advance, primary: passed.get(at) }}
        />
      </PracticeLayout>
    </>,
    `${name}: ${sign.gloss}`,
    sign.lessonTitle,
  );
}
