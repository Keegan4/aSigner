"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/Button";
import { IconRefresh } from "@/components/ui/Icons";
import { LoadingBlock, ServerUnreachable } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { pointsOf } from "@/lib/clips";
import { hasHand } from "@/lib/handWatch";
import { RequestError } from "@/lib/request";
import { LEFT_HAND, POSE, RIGHT_HAND } from "@/lib/tracking/features";
import { inPictureShape } from "@/lib/videoShape";

const WIDTH = 480;
// Shoulder, elbow and wrist of each side, and the line between the shoulders.
const ARMS = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
].map(([start, end]) => ({ start, end }));

const STILL = "(prefers-reduced-motion: reduce)";
const onMotionChange = (change: () => void) => {
  const query = window.matchMedia(STILL);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};

/**
 * Draws recorded frames as the camera view did: once, at their own speed, then
 * again when asked. For those who prefer reduced motion it shows one frame
 * until they ask for the rest.
 */
export function FrameReplay({
  frames,
  fps,
  shape = 4 / 3,
}: {
  frames: Float32Array[];
  fps: number;
  /** Width by height of the camera's picture, to draw all of it and no more. The frames are 4:3 whatever it is (Camera.tsx). */
  shape?: number;
}) {
  // Fetched here, not with the page: most visits never replay anything.
  const { state, retry } = useLoad(() =>
    import("@mediapipe/tasks-vision").catch(() => {
      throw new RequestError("The drawing could not be loaded. Check your connection.");
    }),
  );
  const vision = state.status === "ready" ? state.data : null;
  const still = useSyncExternalStore(onMotionChange, () => window.matchMedia(STILL).matches, () => true);
  const canvas = useRef<HTMLCanvasElement>(null);
  /** How often it was asked for. */
  const [asked, setAsked] = useState(0);
  const height = Math.round(WIDTH / shape);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !vision || frames.length === 0) return;
    const { DrawingUtils, HandLandmarker } = vision;
    const draw = new DrawingUtils(ctx);
    const show = (kept: Float32Array) => {
      const frame = inPictureShape(kept, shape);
      ctx.clearRect(0, 0, WIDTH, height);
      const pose = pointsOf(frame, POSE);
      if (pose) draw.drawConnectors(pose, ARMS, { color: "#38bdf8", lineWidth: 2 });
      for (const start of [LEFT_HAND, RIGHT_HAND]) {
        const hand = pointsOf(frame, start);
        if (!hand) continue;
        draw.drawConnectors(hand, HandLandmarker.HAND_CONNECTIONS, { color: "#f59e0b", lineWidth: 2 });
        draw.drawLandmarks(hand, { color: "#fef3c7", radius: 2 });
      }
    };
    let raf = 0;
    if (still && asked === 0) show(frames.find(hasHand) ?? frames[0]);
    else {
      const began = performance.now();
      const play = () => {
        const at = Math.min(frames.length - 1, Math.floor(((performance.now() - began) / 1000) * fps));
        show(frames[at]);
        if (at < frames.length - 1) raf = requestAnimationFrame(play);
      };
      play();
    }
    return () => {
      cancelAnimationFrame(raf);
      draw.close();
    };
  }, [vision, frames, fps, shape, height, still, asked]);

  if (state.status === "loading") return <LoadingBlock label="Loading the drawing…" lines={2} />;
  if (state.status === "error") return <ServerUnreachable message={state.message} onRetry={retry} />;
  return (
    <div className="flex flex-col items-start gap-2">
      <canvas
        ref={canvas}
        width={WIDTH}
        height={height}
        role="img"
        aria-label="The recorded points of your hands and arms"
        // Mirrored, as the camera view is. An upright picture is kept narrower, to fit a screen.
        className="w-full -scale-x-100 rounded-control bg-stage"
        style={{ aspectRatio: shape, maxWidth: shape < 1 ? "15rem" : "24rem" }}
      />
      <Button size="sm" icon={<IconRefresh size={16} />} onClick={() => setAsked((n) => n + 1)}>
        {still && asked === 0 ? "Play" : "Play again"}
      </Button>
    </div>
  );
}
