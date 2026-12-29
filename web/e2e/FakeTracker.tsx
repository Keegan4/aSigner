"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { FRAME_SIZE, POSE, RIGHT_HAND } from "@/lib/tracking/features";

declare global {
  interface Window {
    /** What the learner is doing in front of the camera. Undefined means "A". */
    e2eSign?: "A" | "B" | "C" | null;
    /** Whether nothing but a hand is found, as when somebody is too near. */
    e2eNoBody?: boolean;
    /** Whether the camera gives no frames, as in a browser tab that is not in front. */
    e2ePaused?: boolean;
    /** Ends the camera that is running, for good, as Safari does with a page it puts into its back/forward cache. */
    e2eEnded?: boolean;
    /** Has the tracker break while it runs. */
    e2eBroken?: boolean;
    /** Whether it gives the same picture again and again, as browsers do with one that has stopped. */
    e2eFrozen?: boolean;
    /** Whether a camera that is taken off the page gives one more picture at the last moment. */
    e2eLate?: boolean;
    /** Has the camera not start when it is asked for next, and say this. */
    e2eTrouble?: string;
    /** How often the camera was started. */
    e2eStarts?: number;
    /** Frames tracked a second, up to the usual 30: fewer on a slow device. */
    e2eFps?: number;
    /** Width and height of the camera's picture; without it there is no telling. */
    e2eCamera?: [number, number];
  }
}

const FPS = 30;

/** The frame server/tests/test_translate.py makes for a sign: the index fingertip says which. */
function frameOf(sign: "A" | "B" | "C" | null): Float32Array {
  const frame = new Float32Array(FRAME_SIZE);
  if (!window.e2eNoBody) frame.set([0.6, 0.5, 0, 0.4, 0.5, 0], POSE + 11 * 3); // shoulders
  if (sign) {
    frame.set([0.5, 0.5, 0], RIGHT_HAND); // wrist
    frame.set([0.5 + 0.1 * "ABC".indexOf(sign), 0.5, 0], RIGHT_HAND + 8 * 3);
    frame.set([0.5, 0.4, 0], RIGHT_HAND + 9 * 3);
  }
  return frame;
}

/**
 * Takes the place of CameraTracker in the browser tests (see next.config.ts):
 * no camera, no MediaPipe and no models to download, just a steady stream of frames. When told to fail it says so
 * as the real one does: src/lib/cameraTrouble.test.ts has its words.
 */
export function CameraTracker({
  onFrame,
  onVideoFrame,
}: {
  onFrame?: (frame: Float32Array) => void;
  onVideoFrame?: (presentedFrames: number) => void;
}) {
  const latest = useRef({ onFrame, onVideoFrame });
  useEffect(() => {
    latest.current = { onFrame, onVideoFrame };
  }, [onFrame, onVideoFrame]);
  const [trouble, setTrouble] = useState<string>();
  useEffect(() => {
    let due = 0;
    window.e2eStarts = (window.e2eStarts ?? 0) + 1;
    if (window.e2eTrouble) {
      const timer = setTimeout(() => setTrouble(window.e2eTrouble));
      return () => clearTimeout(timer);
    }
    window.e2eEnded = window.e2eFrozen = window.e2eBroken = false;
    let shown = 0;
    const give = () => latest.current.onFrame?.(frameOf(window.e2eSign === undefined ? "A" : window.e2eSign));
    const timer = setInterval(() => {
      if (window.e2eEnded) return clearInterval(timer);
      if (window.e2eBroken) {
        clearInterval(timer);
        return setTrouble("Tracking has stopped: WebGL context lost");
      }
      due += (window.e2eFps ?? FPS) / FPS;
      if (due < 1) return;
      due -= 1;
      if (window.e2ePaused) return;
      if (!window.e2eFrozen) latest.current.onVideoFrame?.((shown += 1));
      give();
    }, 1000 / FPS);
    return () => {
      clearInterval(timer);
      if (window.e2eLate) give();
    };
  }, []);
  const video = useCallback((element: HTMLVideoElement | null) => {
    if (!element) return;
    // Asked each time, as `e2eCamera` changes when the phone is turned.
    Object.defineProperties(element, {
      videoWidth: { get: () => window.e2eCamera![0] },
      videoHeight: { get: () => window.e2eCamera![1] },
    });
  }, []);
  if (trouble) return <p role="alert">{trouble}</p>;
  return (
    <div className="aspect-[4/3] w-full rounded-card bg-stage" data-testid="fake-camera">
      {window.e2eCamera && (
        <>
          <video ref={video} className="object-cover" hidden />
          <canvas hidden />
        </>
      )}
    </div>
  );
}
