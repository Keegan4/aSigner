"use client";

import { type Ref, useCallback, useEffect, useRef, useState } from "react";

import { CameraNote, CameraStage, type StageOverlay } from "@/components/camera/CameraStage";
import { CameraTracker } from "@/components/camera/Camera";
import { FrameReplay } from "@/components/camera/FrameReplay";
import { SignBankLink } from "@/components/practice/PracticeLayout";
import { Button, ButtonLink, TextLink } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { IconAlert, IconArrowRight, IconCircleCheck, IconClose, IconRecord } from "@/components/ui/Icons";
import { Kbd } from "@/components/ui/Kbd";
import { Meter } from "@/components/ui/Meter";
import { ModelNote } from "@/components/ui/ModelNote";
import { Demo } from "@/components/ui/Shell";
import { Announced, ServerUnreachable, SignInPrompt, SomebodyElse } from "@/components/ui/States";
import { Switch } from "@/components/ui/Switch";
import { useCameraRuns } from "@/hooks/useCameraRuns";
import { SHORTCUT_SETTING, useCharacterKeys } from "@/hooks/useCharacterKeys";
import { usePageUser } from "@/hooks/useSession";
import { useScreenOn } from "@/hooks/useScreenOn";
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
import { bringIntoView } from "@/lib/bringIntoView";
import { cn } from "@/lib/cn";
import { measureRate, tooFewFrames } from "@/lib/frameRate";
import { handsFreeStep, MAX_MISSES, RESULT_PAUSE_MS } from "@/lib/handsFree";
import { pairHref } from "@/lib/pair";
import { readingText, weakText } from "@/lib/reading";
import { type ConnectionState, TOO_MANY_TEXT } from "@/lib/reconnect";
import { hasHand, watchHand } from "@/lib/handWatch";
import { COUNTDOWN_SECONDS, unseenIn } from "@/lib/takes";

// The countdown and the length are those of the takes the model is trained on
// (hooks/useTakes.ts), so that an attempt looks like them.
const RECORD_MS = CLIP_SECONDS * 1000;

/** The signs whose last result was lost on the way, or left before it came: that attempt may be stored. */
const unsure = new Set<number>();

const LEFT = "That attempt was cut short when you left the page. Try it again.";
const CAMERA_ENDED = "The camera stopped during that attempt. Try it again.";

type Link_ = "connecting" | ConnectionState;
type Phase =
  | { name: "idle"; error?: string }
  | { name: "countdown"; left: number }
  | { name: "starting" }
  | { name: "recording" }
  | { name: "scoring" }
  /** `then` is what "Keep going" is about to do. */
  | { name: "result"; result: PracticeResult; attempt?: Attempt; then?: "next" | "retry" };

/** What the camera saw during an attempt. It is only ever in this component's memory. */
type Attempt = { frames: Float32Array[]; fps: number; shape?: number };

/** What is left of a phase once nothing more will come of it. */
function dropped(phase: Phase, error?: string): Phase {
  if (phase.name === "result") return { ...phase, then: undefined };
  return phase.name === "idle" ? phase : { name: "idle", error };
}

/** The same once the sign or the page is left: what the camera saw goes too. */
function left(phase: Phase): Phase {
  const kept = dropped(phase);
  return kept.name === "result" ? { ...kept, attempt: undefined } : kept;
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
  onBegin,
  onSent,
  onResult,
  next,
  retryMisses = true,
  turn = 0,
  moveOn = false,
  extra,
  offerPair = false,
  signBank,
}: {
  sign: Pick<Sign, "id" | "gloss" | "demo_path" | "can_score">;
  /** Told of each attempt as its countdown begins. */
  onBegin?: () => void;
  /** Told of each attempt as it is sent to be scored: from then on it may be stored. */
  onSent?: () => void;
  onResult?: (result: PracticeResult) => void;
  next?: NextStep;
  /** Set false where only the first try counts: "Keep going" then moves on after a miss too. */
  retryMisses?: boolean;
  /** The place in the session, where the same sign may come twice running. */
  turn?: number;
  /** Goes on by itself once the sign is recognised, also without "Keep going". */
  moveOn?: boolean;
  /** Practice besides the reviews: it leaves the schedule of a sign that is not due as it is. */
  extra?: boolean;
  /** Offers to practise the sign in turn with one it keeps being read as. Not in a session, which that would lead out of. */
  offerPair?: boolean;
  /** Where the sign can be seen. A miss shows it, because the link above the camera is out of sight by then. */
  signBank?: string | null;
}) {
  const user = usePageUser();
  const link = useRef<PracticeLink | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stage = useRef<HTMLDivElement>(null);
  const banner = useRef<HTMLDivElement>(null);
  const trouble = useRef<HTMLDivElement>(null);
  const shownTag = useRef<string>(undefined);
  const shownEnd = useRef<PracticeResult | string>(undefined);
  const recording = useRef(false);
  const frames = useRef<Float32Array[]>([]);
  const seconds = useRef(0);
  const awaitingReady = useRef(false);
  /** The sign being scored. */
  const awaitingResult = useRef<number>(undefined);
  const sawHand = useRef(false);
  const misses = useRef(0);
  const latest = useRef({ onBegin, onSent, onResult, next, extra });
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
  const [tracking] = useState(measureRate);
  // An attempt begun before it does has nothing in it to score.
  const [cameraRuns, cameraSeen, cameraEnded] = useCameraRuns();
  // "Keep going" is the remembered switch; a run is one stretch of it, from Record until something stops it.
  const [keepGoing, setKeepGoing] = useStoredFlag("keep-going", false);
  const [running, setRunning] = useState(false);
  useScreenOn(running);
  const runningRef = useRef(false);
  const [stopped, setStopped] = useState<string | null>(null);
  const setRun = useCallback((on: boolean) => {
    runningRef.current = on;
    setRunning(on);
  }, []);
  const signId = sign.id;
  const setPhase = useCallback((next: Phase) => setTagged({ tag, phase: next }), [tag]);
  /** Drops what is under way. A result that has not come may have been stored all the same. */
  const forget = useCallback(() => {
    clearTimeout(timer.current);
    if (awaitingResult.current !== undefined) unsure.add(awaitingResult.current);
    recording.current = awaitingReady.current = false;
    awaitingResult.current = undefined;
  }, []);
  /** Ends a run and drops an attempt under way, back to where Record can be pressed; a result stays on screen. */
  const abandon = useCallback((error?: string) => {
    forget();
    setRun(false);
    setTagged(({ tag, phase }) => ({ tag, phase: dropped(phase, error) }));
  }, [forget, setRun]);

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
    bringIntoView(stage.current);
    latest.current.onBegin?.();
    const tick = (left: number) => {
      if (left === 0) {
        setPhase({ name: "starting" });
        awaitingReady.current = true;
        // If that one is stored, this one must not move the review a second time. A sign that is still due counts.
        link.current?.start(signId, latest.current.extra || unsure.has(signId));
        return;
      }
      setPhase({ name: "countdown", left });
      timer.current = setTimeout(() => tick(left - 1), 1000);
    };
    tick(COUNTDOWN_SECONDS);
  }, [setPhase, signId]);

  useEffect(() => {
    latest.current = { onBegin, onSent, onResult, next, extra };
  });

  const handlers = useRef<(event: PracticeEvent) => void>(() => {});
  useEffect(() => {
    handlers.current = (event) => {
      switch (event.type) {
        case "open":
          setStatus("open");
          break;
        case "reconnecting":
        case "closed":
          setStatus(event.type === "reconnecting" ? "reconnecting" : (event.why ?? "closed"));
          abandon(
            awaitingResult.current !== undefined
              ? "The connection dropped before the result came. Try it again: it moves the sign's next review only once."
              : "The connection dropped during that attempt. Try it again.",
          );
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
          frames.current = [];
          const startedAt = performance.now();
          recording.current = true;
          setPhase({ name: "recording" });
          timer.current = setTimeout(() => {
            recording.current = false;
            seconds.current = (performance.now() - startedAt) / 1000;
            awaitingResult.current = signId;
            link.current?.score();
            latest.current.onSent?.();
            setPhase({ name: "scoring" });
          }, RECORD_MS);
          break;
        case "result": {
          if (event.sign_id !== signId || awaitingResult.current === undefined) break;
          awaitingResult.current = undefined;
          unsure.delete(signId);
          const attempt = {
            frames: frames.current,
            fps: frames.current.length / seconds.current,
            shape: pictureShape(stage.current),
          };
          frames.current = [];
          misses.current = event.passed ? 0 : misses.current + 1;
          latest.current.onResult?.(event);
          const step = runningRef.current
            ? handsFreeStep({ passed: event.passed, sawHand: sawHand.current, misses: misses.current, retryMisses })
            : moveOn && event.passed && "next";
          if (step === "retry" || (step === "next" && latest.current.next)) {
            setPhase({ name: "result", result: event, attempt, then: step });
            timer.current = setTimeout(() => (step === "retry" ? begin() : latest.current.next?.go()), RESULT_PAUSE_MS);
            break;
          }
          setRun(false);
          setPhase({ name: "result", result: event, attempt });
          if (step === "stop-no-hand") setStopped("Stopped, because no hand was seen.");
          if (step === "stop-misses") setStopped(`Stopped after ${MAX_MISSES} misses in a row.`);
          break;
        }
        case "error":
          if (event.code === "bad_frame") break; // the server leaves that frame out and goes on
          awaitingResult.current = undefined; // nothing was stored
          forget();
          setRun(false);
          if (["no_model", "bad_model", "unsupported_sign"].includes(event.code)) {
            setUnavailable(event.message);
            setPhase({ name: "idle" });
          } else {
            const error =
              event.code === "too_short" ? tooFewFrames(frames.current.length, tracking.rate()) : event.message;
            setPhase({ name: "idle", error });
          }
          break;
      }
    };
  }, [abandon, begin, forget, moveOn, retryMisses, setPhase, setRun, signId, tracking]);

  useEffect(() => {
    if (user === undefined) return; // not known yet
    const opened = openPractice((event) => handlers.current(event), user);
    link.current = opened;
    return () => {
      opened.close();
      // Leaving the page only hides it, so it must be fit to be shown again.
      setStatus("connecting");
      abandon();
    };
  }, [abandon, user]);

  // A new sign abandons whatever attempt was in flight; a run carries on with it.
  useEffect(() => {
    if (runningRef.current) {
      misses.current = 0;
      timer.current = setTimeout(begin);
    }
    return () => {
      forget();
      frames.current = [];
      setUnavailable(null); // it was said of the sign that is left
      setTagged(({ tag, phase }) => ({ tag, phase: left(phase) })); // for coming back to this sign
    };
  }, [begin, forget]);

  // On most screens the camera and what comes of an attempt do not both fit, so each is shown in its turn.
  // So is Record, for whoever opens the page: it is below the camera, and nothing above says that it is there.
  useEffect(() => {
    if (shownTag.current !== tag) bringIntoView(stage.current);
    shownTag.current = tag;
  }, [tag]);
  // Not when the next attempt is about to start by itself: that outcome is drawn on the video.
  const settled = phase.name === "result" && !phase.then ? phase.result : undefined;
  const error = phase.name === "idle" ? phase.error : undefined;
  useEffect(() => {
    // Once each: this runs again when the page is come back to, which begins at its top.
    if (settled && settled !== shownEnd.current) bringIntoView(banner.current);
    if (error && error !== shownEnd.current) bringIntoView(trouble.current);
    shownEnd.current = settled ?? error;
  }, [settled, error]);

  const onFrame = useCallback((frame: Float32Array) => {
    cameraSeen();
    if (recording.current) {
      link.current?.frame(frame);
      frames.current.push(frame);
      sawHand.current ||= hasHand(frame);
    }
    const now = performance.now();
    tracking.frame(now);
    watch(frame, now);
  }, [cameraSeen, tracking, watch]);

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
  const canRecord = !busy && status === "open" && cameraRuns;
  const [characterKeys] = useCharacterKeys();
  const recordOrStop = running ? stop : canRecord ? record : undefined;
  useShortcuts({
    space: recordOrStop,
    r: recordOrStop,
    escape: running ? stop : undefined,
    n: busy && phase.name !== "countdown" ? undefined : next?.go,
  });

  const prompt = {
    idle: running
      ? "Next sign…"
      : cameraRuns
        ? "Press Record and have the sign ready before the countdown ends."
        : "You can record once the camera is running.",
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
    cameraRuns && handInView === false && status === "open" && (phase.name === "idle" || phase.name === "countdown");

  const overlay: StageOverlay =
    phase.name === "countdown"
      ? { kind: "countdown", left: phase.left, sign: sign.gloss }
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

  // One main button at a time: once the sign has been recognised that is the next one.
  const recordIsMain = !running && !(phase.name === "result" && next?.primary);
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

  // Not while the next attempt is about to take its place.
  const pair = offerPair && settled?.before?.sign_id;

  return (
    <div className="flex flex-col gap-4 short:grid short:grid-cols-[calc((100svh-7.5rem)*4/3)_minmax(0,1fr)] short:items-start">
      {MOCK_PRACTICE && (
        <Callout tone="warning" title="Demo mode" className="short:col-span-2">
          Demo mode: results are made up and nothing is saved.
        </Callout>
      )}
      {/* The margins keep the sign's name above it and Record below it on screen as well. On a phone also what is said
          below Record, as far as there is room: what is left of its height without the camera and the sign's name. */}
      <div
        ref={stage}
        className="mx-auto w-full max-w-[max(20rem,calc((100svh-14rem)*4/3))] scroll-my-28 max-sm:scroll-mb-[clamp(7rem,100svh-75vw-5.5rem,11.5rem)] lg:scroll-mt-4 short:max-w-none short:scroll-mt-24 short:scroll-mb-4"
      >
        <CameraStage overlay={overlay}>
          <CameraTracker
            onFrame={onFrame}
            onEnd={() => {
              cameraEnded();
              if (recording.current) abandon(CAMERA_ENDED); // its last picture was tracked until this was noticed
            }}
          />
        </CameraStage>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        {status === "signed-out" ? (
          <SignInPrompt role="alert" to="practise and keep your progress" />
        ) : status === "other-user" ? (
          <SomebodyElse />
        ) : status === "closed" || status === "too-many" ? (
          <ServerUnreachable
            message={status === "too-many" ? TOO_MANY_TEXT : undefined}
            onRetry={() => link.current?.retry()}
          />
        ) : (
          <>
            <div className="flex flex-col gap-3 rounded-card border border-line bg-surface p-3 shadow-card">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4 short:flex-col short:items-stretch short:gap-3">
                <Button
                  variant={recordIsMain ? "primary" : "secondary"}
                  size="lg"
                  icon={running ? <IconClose size={20} /> : <IconRecord size={20} />}
                  onClick={recordOrStop}
                  // During an attempt it only says so, because `disabled` would take the focus from whoever pressed it.
                  disabled={!running && !busy && !canRecord}
                  {...(!running && busy && { "aria-disabled": true })}
                  className="flex-wrap sm:min-w-44"
                >
                  {running ? "Stop" : phase.name === "result" ? "Try again" : "Record"}
                  <KeyHint onAccent={recordIsMain}>Space</KeyHint>
                </Button>
                {/* Out of the way on a phone once there is nothing to say, but there for screen readers to hear the next. */}
                <div className={cn("flex min-h-10 flex-col justify-center gap-1", phase.name === "result" && !prompt && status === "open" && cameraRuns && "max-sm:sr-only short:sr-only")}>
                  <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm font-medium text-foreground">
                    {status !== "open" && <span aria-hidden className="spinner size-4" />}
                    {status === "connecting" ? "Connecting…" : status === "reconnecting" ? "Connection lost. Reconnecting…" : prompt}
                  </p>
                  <CameraNote noHand={noHand} starting={!cameraRuns && status === "open"} />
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
                  {/* Space is on the button. */}
                  {characterKeys && (
                    <>
                      <Kbd>R</Kbd> records too ·
                      {next && (
                        <>
                          <Kbd>N</Kbd> next ·
                        </>
                      )}
                    </>
                  )}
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
            {/* Before anyone makes the sign for nothing. An attempt asks again: there may be a model by then. */}
            {sign.can_score === null && !MOCK_PRACTICE && !model && !unavailable && (
              <Callout tone="warning">No working sign model was found when this page was loaded, and attempts cannot be scored without one.</Callout>
            )}
            {unavailable && (
              <Callout tone="warning" role="alert" actions={nextButton}>
                {unavailable}
              </Callout>
            )}
            {error && (
              <div ref={trouble} className="scroll-my-4">
                <Callout tone="danger" role="alert">
                  {error}
                </Callout>
              </div>
            )}
          </>
        )}

        <Announced>
          {phase.name === "result" && (
            <ResultBanner ref={banner} result={phase.result} attempt={phase.attempt} gloss={sign.gloss} signBank={phase.then ? null : signBank}>
              {nextButton}
              {pair && (
                <ButtonLink href={pairHref(sign.id, pair)}>
                  Practise {sign.gloss} and {settled.closest} in turn
                </ButtonLink>
              )}
            </ResultBanner>
          )}
        </Announced>
        {/* After a miss alone: after a pass what matters is the next sign, and it would only be one more button.
            Not while the next attempt or sign is about to take its place. */}
        {phase.name === "result" && !phase.result.passed && !phase.then && Boolean(phase.attempt?.frames.length) && (
          <AttemptReplay attempt={phase.attempt!} sign={sign} />
        )}

        <ModelNote model={model} />
      </div>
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

/** Width by height of what the camera shows. The track's own settings may be those of a phone held the other way. */
function pictureShape(stage: HTMLElement | null): number | undefined {
  const video = stage?.querySelector("video");
  return video?.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : undefined;
}

/** The attempt that was just scored, to look at when asked, beside how the sign is made if that can be shown. */
function AttemptReplay({ attempt, sign }: { attempt: Attempt; sign: Pick<Sign, "gloss" | "demo_path"> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col items-start gap-3">
      <Button aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide your attempt" : "See your attempt"}
      </Button>
      {open && (
        <section
          aria-label="Your attempt"
          className="flex w-full flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-card"
        >
          <div className={cn("grid gap-4", sign.demo_path && "sm:grid-cols-2")}>
            <FrameReplay {...attempt} />
            {sign.demo_path && <Demo path={sign.demo_path} gloss={sign.gloss} />}
          </div>
          <p className="text-sm text-muted">
            These are the points the camera tracking found, which is all that is scored. They are only on this page and go
            with your next attempt.
          </p>
        </section>
      )}
    </div>
  );
}

const outcome = (result: PracticeResult) => (result.passed ? "Recognised" : "Not recognised yet");

/** The outcome of one attempt: an icon and words as well as colour, and the score as a bar. */
function ResultBanner({
  ref,
  result,
  attempt,
  gloss,
  signBank,
  children,
}: {
  ref: Ref<HTMLDivElement>;
  result: PracticeResult;
  attempt?: Attempt;
  gloss: string;
  signBank?: string | null;
  children?: React.ReactNode;
}) {
  const percent = Math.round(result.score * 100);
  const reading = readingText(result, gloss);
  const weak = !result.passed && weakText([{ gloss, weak: result.weak }]);
  return (
    <div
      ref={ref}
      className={cn(
        "flex scroll-my-4 flex-col gap-3 rounded-card border p-4 sm:p-5 short:scroll-my-2 short:p-4",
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
          {reading && <p className="text-sm text-foreground">{reading}</p>}
          {result.no_sign && (
            <p className="text-sm text-foreground">No clear sign was seen. Check that your hand is in view.</p>
          )}
          {!result.passed &&
            unseenIn(gloss, attempt?.frames ?? []).map((text) => (
              <p key={text} className="text-sm text-foreground">
                {text}
              </p>
            ))}
          {weak && <p className="text-sm text-foreground">{weak}</p>}
        </div>
      </div>
      {signBank && !result.passed && (
        <p data-sign-bank className="text-sm sm:pl-10 short:pl-0">
          <SignBankLink href={signBank} gloss={gloss} className="max-lg:after:-bottom-2" />
        </p>
      )}
      {children && <div className="flex flex-wrap gap-2 sm:pl-10 short:pl-0">{children}</div>}
    </div>
  );
}
