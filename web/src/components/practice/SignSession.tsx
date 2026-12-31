"use client";

import { type ReactNode, useEffect, useRef } from "react";

import { PracticeLayout } from "@/components/practice/PracticeLayout";
import { PracticeSession } from "@/components/practice/PracticeSession";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Meter } from "@/components/ui/Meter";
import { SessionSummary } from "@/components/ui/SessionSummary";
import { Shell } from "@/components/ui/Shell";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { useStepFocus } from "@/hooks/useStepFocus";
import type { Progress } from "@/lib/api";
import { outcomeOf, type ReviewSign, type Session, withoutReviewed } from "@/lib/review";

const start = (queue: ReviewSign[]): Session => ({ queue, at: 0, passed: new Map() });

/** Leaving the page only hides it. A session under way is still there on coming back; else more may be due. */
const underWay = (session: Session | null) => session !== null && session.at < session.queue.length;

/** Goes through signs one at a time, then sums up how they went: a review, or the next few of a lesson. */
export function SignSession({
  name,
  back,
  backLabel,
  load,
  recheck,
  loadKey,
  signIn,
  empty,
  more,
  leave,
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
  /**
   * Asks for the progress when a session under way is come back to, which then leaves out the signs that
   * were practised elsewhere and are not due. Null when it is to stay as it is.
   */
  recheck?: () => Promise<Progress | null>;
  /** Loads again when it changes. */
  loadKey?: string;
  /** What signing in is for, as in SignInPrompt. */
  signIn: string;
  /** Shown when there are no signs to go through. */
  empty: ReactNode;
  /** Shown first at the end, to go on with other signs. */
  more?: (go: (queue: ReviewSign[]) => void, skipped: ReviewSign[]) => ReactNode;
  /** Shown at the end in place of the link back; `main` when it is the main thing to do there. */
  leave?: (main: boolean) => ReactNode;
  /** Shown below the summary at the end. */
  after?: ReactNode;
  /** What one thing in the queue is called. */
  unit?: string;
  /**
   * Shown above each sign, for example the word it is part of. `stop` goes to the end with what has been done so far,
   * once there is any.
   */
  header?: (session: Session, stop?: () => void) => ReactNode;
  /** Goes on by itself once a sign is recognised. */
  moveOn?: boolean;
  /** As in PracticeSession. */
  extra?: boolean;
  /** `load` always gives the same signs, so one that is done is still there on coming back as well. */
  keepDone?: boolean;
}) {
  /** Where an attempt has been begun since the page was last shown. */
  const begun = useRef<number>(undefined);
  /** The `loadKey` of a session that was under way when the page was last shown, also once it has ended. */
  const goingOn = useRef<{ key?: string }>(null);
  useEffect(
    () => () => {
      begun.current = undefined;
      goingOn.current = null;
    },
    [],
  );
  const { state, setData, retry } = useLoad<Session | null>(
    async (shown = null) => {
      if (shown && underWay(shown)) goingOn.current = { key: loadKey };
      // It may have ended before this was known. How it went is then not to give way to other signs.
      if (shown && goingOn.current && goingOn.current.key === loadKey) {
        const progress = await recheck?.();
        const left = progress ? withoutReviewed(shown, progress, begun.current) : shown;
        if (left.queue.length > 0) return left; // else there may be others by now
      }
      const queue = await load();
      return queue && start(queue);
    },
    {
      key: loadKey,
      keep: keepDone ? (session) => session !== null : recheck ? undefined : underWay,
      stay: true,
      // Nothing to go through: there may be by now.
      fresh: (session) => session?.queue.length === 0,
    },
  );
  const session = state.status === "ready" ? state.data : null;
  const Unit = unit[0].toUpperCase() + unit.slice(1);
  const line = useStepFocus<HTMLParagraphElement>(session ? (underWay(session) ? session.at : "end") : state.status);

  const shell = (children: ReactNode, title = name, eyebrow?: string, wide = false) => (
    <Shell
      back={back}
      backLabel={backLabel}
      title={title}
      eyebrow={eyebrow}
      width={wide ? "default" : "narrow"}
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

  const { queue, at, passed, elsewhere } = session;
  if (queue.length === 0) return shell(empty);

  const sign = queue[at];
  if (!sign) {
    const which = (outcome: string) => queue.filter((_, i) => outcomeOf(i, passed) === outcome);
    const recognised = which("recognised");
    const again = [...which("missed"), ...which("skipped")].filter((s) => !elsewhere?.has(s.id));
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
            { title: "Missed", signs: which("missed") },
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
              {leave?.(again.length === 0) ?? (
                <ButtonLink href={back} variant={more || again.length > 0 ? "secondary" : "primary"}>
                  {backLabel}
                </ButtonLink>
              )}
            </>
          }
        />
        {after}
      </>,
      name,
      queue.every((s) => s.lesson === queue[0].lesson) ? queue[0].lessonTitle : undefined,
    );
  }

  const last = at + 1 === queue.length;
  const advance = () => setData((r) => r && { ...r, at: r.at + 1 });
  /** Leaves out what is still to come, and the sign it is at unless that was scored. */
  const stop = () =>
    setData((r) => {
      if (!r) return r;
      const done = r.queue.slice(0, r.at + (r.passed.has(r.at) ? 1 : 0));
      return { ...r, queue: done, at: done.length };
    });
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
        {header?.(session, at > 0 || passed.has(at) ? stop : undefined)}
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
          signBank={sign.sign_bank_url}
          turn={at}
          moveOn={moveOn}
          extra={extra || elsewhere?.has(sign.id)}
          onBegin={() => {
            begun.current = at;
          }}
          onResult={(r) => record(r.passed)}
          next={{ label: last ? "Finish" : `Next: ${queue[at + 1].gloss}`, go: advance, primary: passed.get(at) }}
        />
      </PracticeLayout>
    </>,
    `${name}: ${sign.gloss}`,
    sign.lessonTitle,
    true,
  );
}
