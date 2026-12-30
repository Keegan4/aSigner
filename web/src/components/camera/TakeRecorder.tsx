"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { CameraNote, CameraStage, type StageOverlay, StagePill } from "@/components/camera/CameraStage";
import { CameraTracker } from "@/components/camera/Camera";
import { CaptureControls, CaptureSign, type SignChipItem, SignChips } from "@/components/camera/CapturePanel";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Meter } from "@/components/ui/Meter";
import { Announced } from "@/components/ui/States";
import { useCameraRuns } from "@/hooks/useCameraRuns";
import { useShortcuts } from "@/hooks/useShortcuts";
import { useScreenOn } from "@/hooks/useScreenOn";
import { useStepFocus } from "@/hooks/useStepFocus";
import { useStoredFlag } from "@/hooks/useStoredFlag";
import { type TakeStore, useTakes } from "@/hooks/useTakes";
import { bringIntoView } from "@/lib/bringIntoView";
import { watchHand } from "@/lib/handWatch";
import { byNeed, IDLE_LABEL, isDone, minutesToGo, moves, overall, signName, takesToGo, type TakeSign, targetOf } from "@/lib/takes";
import { CLIP_SECONDS } from "@/lib/tracking/features";

/**
 * Records takes of signs, the ones that need them most first: the whole of
 * /record and /train, which differ in where the signs and takes are kept.
 */
export function TakeRecorder({
  signs,
  selected,
  onSelect,
  store,
  asked = false,
  countText,
  details,
  about,
  privacy,
  cameraHelp,
  ending,
  chip,
  filter = "",
  listAction,
  listTools,
  listNote,
}: {
  /** At least one. */
  signs: TakeSign[];
  /** The label of the sign to record; anything else stands for the one that needs takes most. */
  selected: string | null;
  onSelect: (label: string) => void;
  store: TakeStore;
  /** For somebody who was sent here to record these signs: "Keep going" is on until they switch it off. */
  asked?: boolean;
  /** For example "3 of 25 for this sign". */
  countText: (sign: TakeSign) => string;
  details?: (sign: TakeSign) => ReactNode;
  /** Anything else about the sign. */
  about?: (sign: TakeSign) => ReactNode;
  /** What is saved and what is not. */
  privacy: ReactNode;
  /** What to do if no picture comes. Shown until one does. */
  cameraHelp?: ReactNode;
  /** Said once every sign has its takes, in place of what a run would say. */
  ending?: ReactNode;
  /** More about a sign's button in the list. */
  chip?: (sign: TakeSign) => Partial<SignChipItem>;
  /** Shows only the signs with this in their name. */
  filter?: string;
  listAction?: ReactNode;
  listTools?: ReactNode;
  listNote?: ReactNode;
}) {
  // Sorted once: signs that changed places after every take would be hard to find again.
  const [order] = useState(() => byNeed(signs).map((s) => s.label));
  const place = new Map(order.map((label, i) => [label, i]));
  const sorted = [...signs].sort((a, b) => (place.get(a.label) ?? -1) - (place.get(b.label) ?? -1)); // added since: first
  const sign = sorted.find((s) => s.label === selected) ?? sorted[0];
  const idle = sign.label === IDLE_LABEL;

  const [handsFree, setHandsFree] = useStoredFlag(asked ? "keep-recording-asked" : "keep-recording", asked);
  const takes = useTakes({ sign, signs, handsFree, onSelect, store, saysEnd: Boolean(ending) });
  const { phase, running, message } = takes;
  useScreenOn(running);

  // null until it is clear.
  const [handInView, setHandInView] = useState<boolean | null>(null);
  const [watch] = useState(() => watchHand(setHandInView));
  const [cameraRuns, cameraSeen, cameraEnded] = useCameraRuns();
  const { onFrame: keep } = takes;
  const onFrame = useCallback(
    (frame: Float32Array) => {
      cameraSeen();
      keep(frame);
      watch(frame, performance.now());
    },
    [cameraSeen, keep, watch],
  );

  const step = (by: number) => onSelect(sorted[(sorted.indexOf(sign) + by + sorted.length) % sorted.length].label);
  const waiting = phase.name === "idle" && !running;
  const canRecord = waiting && cameraRuns;
  const stop = running || phase.name === "countdown" || phase.name === "recording" ? takes.stop : undefined;
  const line = useStepFocus<HTMLParagraphElement>(takes.settled);
  const busy = (what: "saving" | "discarding") => ({
    loading: takes.settling === what,
    disabled: !waiting || (takes.settling !== null && takes.settling !== what),
  });
  const saving = phase.name === "saving";
  const undo = takes.canUndo && !takes.undoing && !saving ? takes.undo : undefined;
  // On a phone Record is so far below the camera that its picture would be cut off while signing.
  const stage = useRef<HTMLDivElement>(null);
  // For each take of a run: turning the phone moves everything on the page.
  const countingDown = phase.name === "countdown";
  useEffect(() => {
    if (countingDown) bringIntoView(stage.current);
  }, [countingDown]);
  useShortcuts({
    space: stop ?? (canRecord ? takes.record : undefined),
    escape: stop,
    arrowright: () => step(1),
    arrowleft: () => step(-1),
    backspace: undo,
  });

  const how = idle
    ? "Keep your hands in view and move them as you would between signs, without making one. Record a few takes with your hands resting too."
    : moves(sign.label)
      ? "Start from the first handshape and make the whole movement during the take."
      : "Have the sign ready before the countdown ends and keep it up for the whole take.";
  const name = signName(sign.label);
  const target = targetOf(sign);
  const all = overall(signs);
  const ended = Boolean(ending) && all.takes === all.target;
  const next = `Next: ${name}`;
  const prompt = {
    idle: running
      ? `${next}. ${how}`
      : cameraRuns
        ? ended
          ? "Every sign has its takes."
          : `${next}. Press Record. ${how}`
        : "You can record once the camera is running.",
    countdown: `Get the sign ready… ${phase.name === "countdown" ? phase.left : ""}`,
    recording: "Recording: keep signing.",
    saving: "Saving…",
    pause: phase.name === "pause" ? `${phase.label}. ${phase.detail}` : "",
  }[phase.name];
  const overlay: StageOverlay =
    phase.name === "countdown"
      ? { kind: "countdown", left: phase.left, sign: name }
      : phase.name === "recording"
        ? { kind: "recording", seconds: CLIP_SECONDS }
        : phase.name === "saving"
          ? { kind: "busy", label: "Saving…" }
          : phase.name === "pause"
            ? { kind: "result", passed: phase.saved, label: phase.label, detail: phase.detail }
            : running
              ? { kind: "message", label: next, detail: idle ? "Rest your hands or move them, but sign nothing." : "Get ready for a new sign." }
              : { kind: "none" };
  const noHand = !idle && cameraRuns && handInView === false && (phase.name === "idle" || phase.name === "countdown");

  const query = filter.trim().toUpperCase();
  const listed = sorted.filter((s) => signName(s.label).toUpperCase().includes(query));
  const chips = (some: TakeSign[]) => (
    <SignChips
      items={some.map((s) => ({
        key: s.label,
        label: signName(s.label),
        count: s.takes,
        current: s === sign,
        done: isDone(s),
        ...chip?.(s),
      }))}
      onSelect={onSelect}
    />
  );
  const unlearnt = listed.filter((s) => s.learnt === false);
  const others = listed.filter((s) => s.learnt !== false);
  const missing = takesToGo(unlearnt);
  const minutes = minutesToGo(unlearnt);

  return (
    // Beside the list the camera is only as large as leaves Record in view under it.
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[min(60%,max(24rem,calc((100svh-25rem)*4/3)))_minmax(0,1fr)] lg:grid-rows-[auto_1fr]">
      <div className="lg:col-start-2 lg:row-start-1">
        <CaptureSign
          label={name}
          count={sign.takes}
          target={target}
          countText={countText(sign)}
          details={details?.(sign)}
        >
          {about?.(sign)}
        </CaptureSign>
      </div>

      <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <div ref={stage} className="scroll-my-3">
          <CameraStage
            overlay={overlay}
            // Always: on a phone the sign's name and count above the camera are out of sight once one has recorded.
            corner={
              cameraRuns && (
                <StagePill>
                  <span className="font-mono">{name}</span>
                  <span className="tabular-nums">
                    {sign.takes} of {target}
                  </span>
                </StagePill>
              )
            }
          >
            <CameraTracker
              onFrame={onFrame}
              onEnd={() => {
                cameraEnded();
                takes.cameraEnded();
              }}
            />
          </CameraStage>
        </div>

        <div className="flex flex-col gap-1">
          <p ref={line} tabIndex={-1} role="status" className="font-medium text-foreground outline-none">
            {prompt}
          </p>
          <CameraNote noHand={noHand} starting={!cameraRuns} />
          {!cameraRuns && cameraHelp && <p className="text-sm text-muted">{cameraHelp}</p>}
        </div>
        <Announced>{waiting && ended && ending}</Announced>
        <Announced>
          {waiting && takes.aside.length > 0 && (
            <Callout
              tone="warning"
              title={takes.aside.length === 1 ? "That take was not saved" : `${takes.aside.length} takes were not saved`}
              actions={
                <Button size="sm" onClick={takes.keepAside} {...busy("saving")}>
                  {takes.aside.length === 1 ? "Keep it anyway" : "Keep them anyway"}
                </Button>
              }
            >
              {takes.aside.length === 1 ? takes.aside[0].why : "Your hand or your shoulders were not seen for more than half of each."}
            </Callout>
          )}
        </Announced>
        {message?.tone === "danger" && (
          <Callout tone="danger" role="alert">
            {message.text}
          </Callout>
        )}
        <Announced>
          {message && message.tone !== "danger" && <Callout tone={message.tone}>{message.text}</Callout>}
        </Announced>

        <Announced>
          {takes.unsaved > 0 && (
            <Callout
              tone="warning"
              title={takes.unsaved === 1 ? "A take is waiting" : `${takes.unsaved} takes are waiting`}
              actions={
                <>
                  <Button size="sm" variant="primary" onClick={takes.saveAgain} {...busy("saving")}>
                    Save again
                  </Button>
                  <Button size="sm" onClick={takes.discard} {...busy("discarding")}>
                    Discard
                  </Button>
                </>
              }
            >
              The server did not confirm {takes.unsaved === 1 ? "it" : "them"}, but may have it all the same. Saving again
              never keeps a take twice, and discarding removes it there too.
            </Callout>
          )}
        </Announced>

        <CaptureControls
          onPrevious={() => step(-1)}
          onRecord={takes.record}
          onStop={stop}
          onNext={() => step(1)}
          onUndo={takes.undo}
          canRecord={canRecord}
          canUndo={takes.canUndo}
          saving={saving}
          undoing={takes.undoing}
          handsFree={handsFree}
          onHandsFree={(on) => {
            setHandsFree(on);
            if (!on && running) takes.stop();
          }}
        />

        <div className="flex flex-col gap-2 text-sm text-muted">
          <p>
            Each take is {CLIP_SECONDS === 1 ? "one second" : `${CLIP_SECONDS} seconds`}. Between takes, change your
            distance, position and hand angle a little, with your shoulders and hands always in the picture. Use the
            hand you usually sign with.
          </p>
          <p>{privacy}</p>
        </div>
      </div>

      <Card
        as="section"
        aria-labelledby="take-signs"
        className="flex flex-col gap-4 lg:col-start-2 lg:row-start-2 lg:self-start"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="take-signs" className="mr-auto text-lg font-semibold tracking-tight">
            Signs
          </h2>
          {listAction}
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted tabular-nums">
            {all.signs} of {signs.length} signs have {target} takes · {all.target - all.takes} takes to go
          </p>
          <Meter
            kind="progress"
            tone={all.takes === all.target ? "success" : "accent"}
            value={all.takes}
            max={all.target}
            label="Takes towards the target for all signs"
            valueText={`${all.takes} of ${all.target}`}
          />
        </div>
        {listTools}
        {listed.length === 0 ? (
          <p className="text-sm text-muted">No sign matches “{filter}”.</p>
        ) : unlearnt.length > 0 ? (
          <>
            <Group title="Not learnt by the model yet">
              {missing > 0 && (
                <p className="text-sm text-muted tabular-nums">
                  {missing} takes to go, about {minutes} {minutes === 1 ? "minute" : "minutes"} with Keep going
                </p>
              )}
              {chips(unlearnt)}
            </Group>
            {others.length > 0 && <Group title="Everything else">{chips(others)}</Group>}
          </>
        ) : (
          chips(others)
        )}
        <p className="text-xs text-muted">The signs that need takes most come first. {listNote}</p>
      </Card>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {children}
    </section>
  );
}
