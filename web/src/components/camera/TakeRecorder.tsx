"use client";

import { type ReactNode, useCallback, useEffect, useState } from "react";

import { CameraStage, type StageOverlay, StagePill } from "@/components/camera/CameraStage";
import { CameraTracker } from "@/components/camera/Camera";
import { CaptureControls, CaptureSign, type SignChipItem, SignChips } from "@/components/camera/CapturePanel";
import { Button } from "@/components/ui/Button";
import { Callout } from "@/components/ui/Callout";
import { Card } from "@/components/ui/Card";
import { Meter } from "@/components/ui/Meter";
import { Announced } from "@/components/ui/States";
import { useBroughtBack } from "@/hooks/useBroughtBack";
import { useShortcuts } from "@/hooks/useShortcuts";
import { useStepFocus } from "@/hooks/useStepFocus";
import { useStoredFlag } from "@/hooks/useStoredFlag";
import { type TakeStore, useTakes } from "@/hooks/useTakes";
import { watchHand } from "@/lib/handWatch";
import { byNeed, IDLE_LABEL, minutesToGo, moves, overall, signName, takesToGo, type TakeSign, TARGET_PER_SIGN } from "@/lib/takes";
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
  countText,
  details,
  about,
  privacy,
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
  /** For example "3 of 25 for this sign". */
  countText: (sign: TakeSign) => string;
  details?: (sign: TakeSign) => ReactNode;
  /** Anything else about the sign. */
  about?: (sign: TakeSign) => ReactNode;
  /** What is saved and what is not. */
  privacy: ReactNode;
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

  const [handsFree, setHandsFree] = useStoredFlag("keep-recording", false);
  const takes = useTakes({ sign, signs, handsFree, onSelect, store });
  const { phase, running, message } = takes;

  // null until it is clear.
  const [handInView, setHandInView] = useState<boolean | null>(null);
  const [watch] = useState(() => watchHand(setHandInView));
  // As in practice, the page is there long before the camera, and is only hidden when it is left.
  const [cameraRuns, setCameraRuns] = useState(false);
  useEffect(() => () => setCameraRuns(false), []);
  useBroughtBack(() => setCameraRuns(false));
  const { onFrame: keep } = takes;
  const onFrame = useCallback(
    (frame: Float32Array) => {
      setCameraRuns(true);
      keep(frame);
      watch(frame, performance.now());
    },
    [keep, watch],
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
  const next = `Next: ${name}`;
  const prompt = {
    idle: running
      ? `${next}. ${how}`
      : cameraRuns
        ? `Press Record. ${how}`
        : "You can record once the camera is running.",
    countdown: `Get the sign ready… ${phase.name === "countdown" ? phase.left : ""}`,
    recording: "Recording: keep signing.",
    saving: "Saving…",
    pause: phase.name === "pause" ? `${phase.label}. ${phase.detail}` : "",
  }[phase.name];
  const overlay: StageOverlay =
    phase.name === "countdown"
      ? { kind: "countdown", left: phase.left }
      : phase.name === "recording"
        ? { kind: "recording", seconds: CLIP_SECONDS }
        : phase.name === "saving"
          ? { kind: "busy", label: "Saving…" }
          : phase.name === "pause"
            ? { kind: "result", passed: phase.saved, label: phase.label, detail: phase.detail }
            : running
              ? { kind: "message", label: next, detail: "Get ready for a new sign." }
              : { kind: "none" };
  const noHand = !idle && cameraRuns && handInView === false && (phase.name === "idle" || phase.name === "countdown");

  const all = overall(signs);
  const query = filter.trim().toUpperCase();
  const listed = sorted.filter((s) => signName(s.label).toUpperCase().includes(query));
  const chips = (some: TakeSign[]) => (
    <SignChips
      items={some.map((s) => ({
        key: s.label,
        label: signName(s.label),
        count: s.takes,
        current: s === sign,
        done: s.takes >= TARGET_PER_SIGN,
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
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:grid-rows-[auto_1fr]">
      <div className="lg:col-start-2 lg:row-start-1">
        <CaptureSign
          label={name}
          count={sign.takes}
          target={TARGET_PER_SIGN}
          countText={countText(sign)}
          details={details?.(sign)}
        >
          {sign.learnt === false && (
            <p className="text-sm text-muted">The model has not learnt this sign yet, so its takes help most.</p>
          )}
          {about?.(sign)}
        </CaptureSign>
      </div>

      <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <CameraStage
          overlay={overlay}
          corner={
            running && (
              <StagePill>
                <span className="font-mono">{name}</span>
                <span className="tabular-nums">
                  {sign.takes} of {TARGET_PER_SIGN}
                </span>
              </StagePill>
            )
          }
        >
          <CameraTracker onFrame={onFrame} />
        </CameraStage>

        <div className="flex flex-col gap-1">
          <p ref={line} tabIndex={-1} role="status" className="text-lg font-medium text-foreground outline-none">
            {prompt}
          </p>
          <p role="status" className="text-sm text-muted">
            {noHand && "No hand in view yet. Hold it up where the camera can see it."}
            {!cameraRuns && "The first time, about 20 MB is downloaded to track your hands, body and face."}
          </p>
        </div>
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
              {takes.aside.length === 1 ? takes.aside[0].why : "No hand was seen for more than half of each."}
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

        <p className="text-sm text-muted">
          Each take is {CLIP_SECONDS === 1 ? "one second" : `${CLIP_SECONDS} seconds`}. Between takes, change your
          distance, position and hand angle a little. {privacy}
        </p>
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
            {all.signs} of {signs.length} signs have {TARGET_PER_SIGN} takes · {all.target - all.takes} takes to go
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
