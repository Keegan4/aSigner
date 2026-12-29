"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { CameraStage, type StageOverlay } from "@/components/camera/CameraStage";
import { CameraTracker } from "@/components/camera/Camera";
import { Button, TextLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { IconAlert, IconArrowRight, IconCircleCheck, IconClose, IconRecord } from "@/components/ui/Icons";
import { Kbd } from "@/components/ui/Kbd";
import { Meter } from "@/components/ui/Meter";
import { ModelNote } from "@/components/ui/ModelNote";
import { ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { Switch } from "@/components/ui/Switch";
import { SHORTCUT_SETTING, useCharacterKeys } from "@/hooks/useCharacterKeys";
import { useShortcuts } from "@/hooks/useShortcuts";
import { useStoredFlag } from "@/hooks/useStoredFlag";
import type { ModelInfo, Sign } from "@/lib/api";
import { CLIP_SECONDS } from "@/lib/tracking/features";
import {
  MOCK_PRACTICE,
  openPractice,
  type PracticeEvent,
  type PracticeLink,
  type PracticeResult,
} from "@/lib/practice";
import { cn } from "@/lib/cn";
import { handsFreeStep, MAX_MISSES, RESULT_PAUSE_MS } from "@/lib/handsFree";
import { TOO_MANY_TEXT } from "@/lib/reconnect";
import { hasHand, watchHand } from "@/lib/handWatch";
import { COUNTDOWN_SECONDS } from "@/lib/takes";

// The countdown and the length are those of the takes the model is trained on
// (hooks/useTakes.ts), so that an attempt looks like them.
const RECORD_MS = CLIP_SECONDS * 1000;

const LEFT = "That attempt was cut short when you left the page. Try it again.";
const CAMERA_ENDED = "The camera stopped during that attempt. Try it again.";

type Link_ = "connecting" | "open" | "reconnecting" | "signed-out" | "too-many" | "closed";
type Phase =
  | { name: "idle"; error?: string }
  | { name: "countdown"; left: number }
  | { name: "starting" }
  | { name: "recording" }
  | { name: "scoring" }
  /** `then` is what "Keep going" is about to do. */
  | { name: "result"; result: PracticeResult; then?: "next" | "retry" };

/** What is left of a phase once nothing more will come of it. */
function dropped(phase: Phase, error?: string): Phase {
  if (phase.name === "result") return { ...phase, then: undefined };
  return phase.name === "idle" ? phase : { name: "idle", error };
}

/** Where to go from this sign: a button under the result, the N key and "Keep going". */
export type NextStep = {
  label: string;
  /** Changes `sign`, or leaves the session. */
  go: () => void;
  /** The main thing to do after a result, rather than trying again. */
  primary?: boolean;
};

/**
 * Camera plus one scored attempt at a time for `sign`. The parent decides what
 * comes next through `next`, by changing `sign`.
 */
export function PracticeSession({
  sign,
  onResult,
  next,
  retryMisses = true,
  turn = 0,
  moveOn = false,
}: {
  sign: Pick<Sign, "id" | "gloss">;
  onResult?: (result: PracticeResult) => void;
  next?: NextStep;
  /** Set false where only the first try counts: "Keep going" then moves on after a miss too. */
  retryMisses?: boolean;
  /** The place in the session, where the same sign may come twice running. */
  turn?: number;
  /** Goes on by itself once the sign is recognised, also without "Keep going". */
  moveOn?: boolean;
}) {
  const link = useRef<PracticeLink | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const recording = useRef(false);
  const awaitingReady = useRef(false);
  const awaitingResult = useRef(false);
  const sawHand = useRef(false);
  const misses = useRef(0);
  const onResultRef = useRef(onResult);
  const [status, setStatus] = useState<Link_>("connecting");
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [model, setModel] = useState<ModelInfo | null>(null);
  // Tagged with the turn and sign so a new one starts idle without an effect.
  const tag = `${turn}:${sign.id}`;
  const [tagged, setTagged] = useState<{ tag: string; phase: Phase }>({ tag, phase: { name: "idle" } });
  const phase: Phase = tagged.tag === tag ? tagged.phase : { name: "idle" };
  // null until it is clear.
  const [handInView, setHandInView] = useState<boolean | null>(null);
  const [watch] = useState(() => watchHand(setHandInView));
  // "Keep going" is the remembered switch; a run is one stretch of it, from Record until something stops it.
  const [keepGoing, setKeepGoing] = useStoredFlag("keep-going", false);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const [stopped, setStopped] = useState<string | null>(null);
  const setRun = useCallback((on: boolean) => {
    runningRef.current = on;
    setRunning(on);
  }, []);
  const signId = sign.id;
  const setPhase = useCallback((next: Phase) => setTagged({ tag, phase: next }), [tag]);
  /** Ends a run and drops an attempt under way, back to where Record can be pressed; a result stays on screen. */
  const abandon = useCallback((error?: string) => {
    clearTimeout(timer.current);
    recording.current = awaitingReady.current = awaitingResult.current = false;
    setRun(false);
    setTagged(({ tag, phase }) => ({ tag, phase: dropped(phase, error) }));
  }, [setRun]);

  // The camera stops with the page, and what is left of the attempt would be scored as if it were the whole sign.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "hidden" && recording.current) abandon(LEFT);
    };
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [abandon]);

  /** Counts down, then asks the server to start. */
  const begin = useCallback(() => {
    setUnavailable(null);
    const tick = (left: number) => {
      if (left === 0) {
        setPhase({ name: "starting" });
        awaitingReady.current = true;
        link.current?.start(signId);
        return;
      }
      setPhase({ name: "countdown", left });
      timer.current = setTimeout(() => tick(left - 1), 1000);
    };
    tick(COUNTDOWN_SECONDS);
  }, [setPhase, signId]);

  const nextRef = useRef(next);
  useEffect(() => {
    onResultRef.current = onResult;
    nextRef.current = next;
  }, [onResult, next]);

  const handlers = useRef<(event: PracticeEvent) => void>(() => {});
  useEffect(() => {
    handlers.current = (event) => {
      switch (event.type) {
        case "open":
          setStatus("open");
          break;
        case "reconnecting":
        case "closed":
          setStatus(
            event.type === "reconnecting"
              ? "reconnecting"
              : event.signedOut
                ? "signed-out"
                : event.tooMany
                  ? "too-many"
                  : "closed",
          );
          abandon("The connection dropped during that attempt. Try it again.");
          break;
        case "ready":
          // Not the answer to a sign that has been left, or an attempt that was stopped, since.
          if (event.sign_id !== signId || !awaitingReady.current) break;
          awaitingReady.current = false;
          setModel(event.model);
          if (document.visibilityState === "hidden") {
            abandon(LEFT); // during the countdown
            break;
          }
          sawHand.current = false;
          recording.current = true;
          setPhase({ name: "recording" });
          timer.current = setTimeout(() => {
            recording.current = false;
            awaitingResult.current = true;
            link.current?.score();
            setPhase({ name: "scoring" });
          }, RECORD_MS);
          break;
        case "result": {
          if (event.sign_id !== signId || !awaitingResult.current) break;
          awaitingResult.current = false;
          misses.current = event.passed ? 0 : misses.current + 1;
          onResultRef.current?.(event);
          const step = runningRef.current
            ? handsFreeStep({ passed: event.passed, sawHand: sawHand.current, misses: misses.current, retryMisses })
            : moveOn && event.passed && "next";
          if (step === "retry" || (step === "next" && nextRef.current)) {
            setPhase({ name: "result", result: event, then: step });
            timer.current = setTimeout(() => (step === "retry" ? begin() : nextRef.current?.go()), RESULT_PAUSE_MS);
            break;
          }
          setRun(false);
          setPhase({ name: "result", result: event });
          if (step === "stop-no-hand") setStopped("Stopped, because no hand was seen.");
          if (step === "stop-misses") setStopped(`Stopped after ${MAX_MISSES} misses in a row.`);
          break;
        }
        case "error":
          if (event.code === "bad_frame") break; // the server leaves that frame out and goes on
          recording.current = awaitingReady.current = awaitingResult.current = false;
          clearTimeout(timer.current);
          setRun(false);
          if (["no_model", "bad_model", "unsupported_sign"].includes(event.code)) {
            setUnavailable(event.message);
            setPhase({ name: "idle" });
          } else {
            setPhase({ name: "idle", error: event.message });
          }
          break;
      }
    };
  }, [abandon, begin, moveOn, retryMisses, setPhase, setRun, signId]);

  useEffect(() => {
    const opened = openPractice((event) => handlers.current(event));
    link.current = opened;
    return () => {
      opened.close();
      // Leaving the page only hides it, so it must be fit to be shown again.
      setStatus("connecting");
      abandon();
    };
  }, [abandon]);

  // A new sign abandons whatever attempt was in flight; a run carries on with it.
  useEffect(() => {
    if (runningRef.current) {
      misses.current = 0;
      timer.current = setTimeout(begin);
    }
    return () => {
      clearTimeout(timer.current);
      recording.current = awaitingReady.current = awaitingResult.current = false;
      setTagged(({ tag, phase }) => ({ tag, phase: dropped(phase) })); // for coming back to this sign
    };
  }, [begin]);

  const onFrame = useCallback((frame: Float32Array) => {
    if (recording.current) {
      link.current?.frame(frame);
      sawHand.current ||= hasHand(frame);
    }
    watch(frame, performance.now());
  }, [watch]);

  function record() {
    clearTimeout(timer.current);
    misses.current = 0;
    setStopped(null);
    setRun(keepGoing);
    begin();
  }

  function stop() {
    // An attempt already being scored still counts, so its result is waited for.
    if (phase.name === "scoring") setRun(false);
    else abandon();
  }

  const busy = phase.name !== "idle" && phase.name !== "result";
  const canRecord = !busy && status === "open";
  const [characterKeys] = useCharacterKeys();
  const recordOrStop = running ? stop : canRecord ? record : undefined;
  useShortcuts({
    space: recordOrStop,
    r: recordOrStop,
    escape: running ? stop : undefined,
    n: busy && phase.name !== "countdown" ? undefined : next?.go,
  });

  const prompt = {
    idle: running ? "Next sign…" : "Press Record and have the sign ready before the countdown ends.",
    countdown: `Get the sign ready… ${phase.name === "countdown" ? phase.left : ""}`,
    starting: "Starting…",
    recording: "Recording: keep signing.",
    scoring: "Checking…",
    result:
      phase.name === "result" && phase.then
        ? phase.then === "next"
          ? "Moving on in a moment…"
          : "Trying again in a moment…"
        : (stopped ?? ""),
  }[phase.name];

  const noHand =
    handInView === false && status === "open" && (phase.name === "idle" || phase.name === "countdown");

  const overlay: StageOverlay =
    phase.name === "countdown"
      ? { kind: "countdown", left: phase.left }
      : phase.name === "recording"
        ? { kind: "recording", seconds: CLIP_SECONDS }
        : phase.name === "starting"
          ? { kind: "busy", label: "Starting…" }
          : phase.name === "scoring"
            ? { kind: "busy", label: "Checking…" }
            : phase.name === "result" && phase.then
              ? // Drawn on the video too: whoever is standing back cannot read the banner below it.
                { kind: "result", passed: phase.result.passed, label: outcome(phase.result) }
              : { kind: "none" };

  const nextButton = next && (
    <Button
      variant={next.primary ? "primary" : "secondary"}
      onClick={next.go}
      iconAfter={<IconArrowRight size={18} />}
    >
      {next.label}
      {characterKeys && <KeyHint onAccent={next.primary}>N</KeyHint>}
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      {MOCK_PRACTICE && (
        <Callout tone="warning" title="Demo mode">
          Demo mode: results are made up and nothing is saved.
        </Callout>
      )}
      <CameraStage overlay={overlay}>
        <CameraTracker
          onFrame={onFrame}
          onEnd={() => {
            if (recording.current) abandon(CAMERA_ENDED); // its last picture was tracked until this was noticed
          }}
        />
      </CameraStage>

      {status === "signed-out" ? (
        <SignInPrompt role="alert" to="practise and keep your progress" />
      ) : status === "closed" || status === "too-many" ? (
        <ServerUnreachable
          message={status === "too-many" ? TOO_MANY_TEXT : undefined}
          onRetry={() => link.current?.retry()}
        />
      ) : (
        <>
          <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-3 shadow-card">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
              <Button
                variant={running ? "secondary" : "primary"}
                size="lg"
                icon={running ? <IconClose size={20} /> : <IconRecord size={20} />}
                onClick={recordOrStop}
                disabled={!running && !canRecord}
                className="sm:min-w-44"
              >
                {running ? "Stop" : phase.name === "result" ? "Try again" : "Record"}
                <KeyHint onAccent={!running}>Space</KeyHint>
              </Button>
              <div className="flex min-h-10 flex-col justify-center gap-1">
                <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm font-medium text-foreground">
                  {status !== "open" && <span aria-hidden className="spinner size-4" />}
                  {status === "connecting" ? "Connecting…" : status === "reconnecting" ? "Connection lost. Reconnecting…" : prompt}
                </p>
                <p role="status" className="text-sm text-muted">
                  {noHand && "No hand in view yet. Hold it up where the camera can see it."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-2">
              <Switch
                checked={keepGoing}
                onChange={(e) => {
                  setKeepGoing(e.target.checked);
                  if (!e.target.checked && running) stop();
                }}
                label="Keep going"
                description="After each result, the next attempt starts by itself"
              />
              <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted pointer-coarse:hidden">
                <Kbd>Space</Kbd>
                {characterKeys && (
                  <>
                    or <Kbd>R</Kbd>
                  </>
                )}
                records
                {characterKeys && next && (
                  <>
                    · <Kbd>N</Kbd> next
                  </>
                )}
                ·
                <TextLink
                  native
                  href={`#${SHORTCUT_SETTING}`}
                  onClick={(e) => {
                    // Not left in the address: after a reload the switch would take the focus, and Space with it.
                    e.preventDefault();
                    document.getElementById(SHORTCUT_SETTING)?.focus();
                  }}
                >
                  Shortcut settings
                </TextLink>
              </p>
            </div>
          </div>
          {unavailable && (
            <Callout tone="warning" role="alert" actions={nextButton}>
              {unavailable}
            </Callout>
          )}
          {phase.name === "idle" && phase.error && (
            <Callout tone="danger" role="alert">
              {phase.error}
            </Callout>
          )}
        </>
      )}

      {phase.name === "result" && (
        <ResultBanner result={phase.result} gloss={sign.gloss}>
          {nextButton}
        </ResultBanner>
      )}

      <ModelNote model={model} />
    </div>
  );
}

/** The key that does the same as a button. Visual only, so the button keeps its plain name. */
function KeyHint({ onAccent = false, children }: { onAccent?: boolean; children: string }) {
  return (
    <Kbd
      className={cn(
        "ml-1 pointer-coarse:hidden",
        onAccent && "border-on-accent/40 bg-transparent text-on-accent shadow-none",
      )}
    >
      <span aria-hidden>{children}</span>
    </Kbd>
  );
}

const outcome = (result: PracticeResult) => (result.passed ? "Recognised" : "Not recognised yet");

/** The outcome of one attempt: an icon and words as well as colour, and the score as a bar. */
function ResultBanner({
  result,
  gloss,
  children,
}: {
  result: PracticeResult;
  gloss: string;
  children?: React.ReactNode;
}) {
  const percent = Math.round(result.score * 100);
  return (
    <div
      role="status"
      className={cn(
        "flex flex-col gap-3 rounded-card border p-4 sm:p-5",
        result.passed ? "border-success-line bg-success-soft" : "border-warning-line bg-warning-soft",
      )}
    >
      <div className="flex items-start gap-3">
        <span className={result.passed ? "text-success-fg" : "text-warning-fg"}>
          {result.passed ? <IconCircleCheck size={28} /> : <IconAlert size={28} />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-lg font-semibold text-foreground">
            {outcome(result)}
            <span className="sr-only"> · </span>
            <span className="block text-sm font-medium text-foreground">
              {percent}% match for {gloss}
            </span>
          </p>
          <Meter
            value={result.score}
            label={`Match for ${gloss}`}
            valueText={`${percent}%`}
            tone={result.passed ? "success" : "warning"}
          />
          {result.closest && <p className="text-sm text-foreground">It looked more like {result.closest}.</p>}
          {result.unsure && (
            <p className="text-sm text-foreground">It looked most like {gloss}, but not clearly enough to count.</p>
          )}
          {result.no_sign && (
            <p className="text-sm text-foreground">No clear sign was seen. Check that your hand is in view.</p>
          )}
        </div>
      </div>
      {children && <div className="flex flex-wrap gap-2 sm:pl-10">{children}</div>}
    </div>
  );
}
