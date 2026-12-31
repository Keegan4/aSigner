import type { ReactNode } from "react";

import { IconAlert, IconCircleCheck } from "@/components/ui/Icons";
import { cn } from "@/lib/cn";
import { TRACKING_MB } from "@/lib/trackingAhead";

/** What the camera view shows on top of the video. */
export type StageOverlay =
  | { kind: "none" }
  /** `sign` is what to make: its name on the page is too small for somebody standing back. */
  | { kind: "countdown"; left: number; sign: string }
  /** A take in progress; the bar fills over `seconds`. */
  | { kind: "recording"; seconds: number }
  /** Waiting on something, for example "Checking…" or "Saving…". */
  | { kind: "busy"; label: string }
  /** How the last attempt went, readable from a distance. */
  | { kind: "result"; passed: boolean; label: string; detail?: string }
  /** What comes next, readable from a distance. */
  | { kind: "message"; label: string; detail?: string };

/**
 * The frame around a camera view (wrap CameraTracker in it), with the
 * countdown, recording and busy states drawn on the video where the learner is
 * looking. Overlays are purely visual: the page's own role="status" text
 * announces the same state, so they are hidden from assistive technology. They
 * are plain positioned elements with no blur, so tracking keeps the main thread.
 */
export function CameraStage({
  overlay = { kind: "none" },
  corner,
  children,
}: {
  overlay?: StageOverlay;
  /** A small status shown in the top-right corner, for example the connection. */
  corner?: ReactNode;
  children: ReactNode;
}) {
  const recording = overlay.kind === "recording";
  return (
    <div
      className={cn(
        // Never higher than the screen: on a phone laid on its side the hands would be below its edge.
        "relative mx-auto w-full max-w-[max(17rem,calc((100svh-5rem)*4/3))] rounded-card transition-shadow duration-150",
        recording && "ring-4 ring-danger ring-offset-2 ring-offset-background",
      )}
    >
      {children}
      <div aria-hidden className="@container pointer-events-none absolute inset-0 overflow-hidden rounded-card">
        {overlay.kind === "countdown" && (
          <div className="absolute inset-0 flex items-center justify-center bg-stage/25">
            <span
              key={overlay.left}
              className="flex size-24 animate-pop items-center justify-center rounded-full bg-stage/75 text-5xl font-semibold text-on-stage tabular-nums ring-2 ring-on-stage/40 sm:size-32 sm:text-7xl"
            >
              {overlay.left}
            </span>
            {/* Left out where large text leaves room for the number alone. */}
            <span className="absolute bottom-2 hidden max-w-[calc(100%-1rem)] truncate rounded-full bg-stage/75 px-4 py-1 font-mono text-3xl font-semibold text-on-stage @min-[17rem]:block sm:text-4xl">
              {overlay.sign}
            </span>
          </div>
        )}
        {recording && (
          <>
            <span className="absolute top-3 left-3 inline-flex items-center gap-2 rounded-full bg-danger px-3 py-1 text-xs font-semibold tracking-wider text-on-danger uppercase shadow-card">
              <span className="size-2 rounded-full bg-on-danger" />
              Recording
            </span>
            <span className="absolute inset-x-0 bottom-0 h-2 bg-stage/60">
              <span
                className="block h-full origin-left animate-record-bar bg-danger"
                style={{ animationDuration: `${overlay.seconds}s` }}
              />
            </span>
          </>
        )}
        {overlay.kind === "busy" && (
          <div className="absolute inset-0 flex items-center justify-center bg-stage/25">
            <span className="inline-flex items-center gap-2.5 rounded-full bg-stage/80 px-4 py-2 text-sm font-medium text-on-stage shadow-card">
              <span className="spinner size-4" />
              {overlay.label}
            </span>
          </div>
        )}
        {(overlay.kind === "result" || overlay.kind === "message") && (
          <div className="absolute inset-0 flex items-center justify-center bg-stage/25 p-4">
            <span
              className={cn(
                "flex animate-pop flex-col items-center gap-1 bg-stage/80 px-6 py-3 text-center text-on-stage shadow-card",
                overlay.detail ? "rounded-card" : "rounded-full",
              )}
            >
              <span className="inline-flex items-center gap-3 text-xl font-semibold sm:text-2xl">
                {overlay.kind === "result" &&
                  (overlay.passed ? <IconCircleCheck size={32} /> : <IconAlert size={32} />)}
                {overlay.label}
              </span>
              {overlay.detail && <span className="text-base sm:text-lg">{overlay.detail}</span>}
            </span>
          </div>
        )}
        {corner && <div className="absolute top-3 right-3">{corner}</div>}
      </div>
    </div>
  );
}

/** A dark pill for CameraStage's corner. */
export function StagePill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-stage/80 px-3 py-1 text-xs font-medium text-on-stage">
      {children}
    </span>
  );
}

/** What a page that records says besides its prompt while the camera is not ready for it. Always there, to be read out. */
export function CameraNote({ noHand, starting }: { noHand: boolean; starting: boolean }) {
  return (
    <p role="status" className="text-sm text-muted">
      {noHand && "No hand in view yet. Hold it up where the camera can see it."}
      {starting &&
        `The first time, ${Math.round(TRACKING_MB)} MB is downloaded to track your hands, body and face. That can take some minutes.`}
    </p>
  );
}
