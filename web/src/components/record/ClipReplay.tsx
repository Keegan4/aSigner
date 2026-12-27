"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { IconRefresh } from "@/components/ui/Icons";
import { LoadingBlock, ServerUnreachable, SignInPrompt } from "@/components/ui/States";
import { useLoad } from "@/hooks/useLoad";
import { type Clip, clipFrames, handShare, pointsOf } from "@/lib/clips";
import { LEFT_HAND, POSE, RIGHT_HAND } from "@/lib/tracking/features";

const WIDTH = 480;
const HEIGHT = 360;
// Shoulder, elbow and wrist of each side, and the line between the shoulders.
const ARMS = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
].map(([start, end]) => ({ start, end }));

/** Draws a clip as the camera view did while it was recorded: once, at its own speed, then again when asked. */
export function ClipReplay({ user, label, clip }: { user: number; label: string; clip: Clip }) {
  const { state, retry } = useLoad(async () => {
    // Fetched here, not with the page: most visits never replay anything.
    const [frames, vision] = await Promise.all([clipFrames(user, label, clip.id), import("@mediapipe/tasks-vision")]);
    return frames && { frames, vision };
  });
  const loaded = state.status === "ready" ? state.data : null;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx || !loaded) return;
    const { frames, vision } = loaded;
    const { DrawingUtils, HandLandmarker } = vision;
    const draw = new DrawingUtils(ctx);
    const began = performance.now();
    let raf = 0;
    const show = () => {
      const at = Math.min(frames.length - 1, Math.floor(((performance.now() - began) / 1000) * (clip.fps || 30)));
      ctx.clearRect(0, 0, WIDTH, HEIGHT);
      const pose = pointsOf(frames[at], POSE);
      if (pose) draw.drawConnectors(pose, ARMS, { color: "#38bdf8", lineWidth: 2 });
      for (const start of [LEFT_HAND, RIGHT_HAND]) {
        const hand = pointsOf(frames[at], start);
        if (!hand) continue;
        draw.drawConnectors(hand, HandLandmarker.HAND_CONNECTIONS, { color: "#f59e0b", lineWidth: 2 });
        draw.drawLandmarks(hand, { color: "#fef3c7", radius: 2 });
      }
      if (at < frames.length - 1) raf = requestAnimationFrame(show);
    };
    show();
    return () => {
      cancelAnimationFrame(raf);
      draw.close();
    };
  }, [loaded, clip.fps, turn]);

  if (state.status === "loading") return <LoadingBlock label="Loading the clip…" lines={2} />;
  if (state.status === "error") return <ServerUnreachable message={state.message} onRetry={retry} />;
  if (!loaded) return <SignInPrompt to="see your clips" />;
  const { frames } = loaded;
  return (
    <div className="flex flex-col items-start gap-2">
      <canvas
        ref={canvas}
        width={WIDTH}
        height={HEIGHT}
        role="img"
        aria-label="The recorded points of your hands and arms, moving as you did"
        // Mirrored, as the camera view is.
        className="aspect-[4/3] w-full max-w-sm -scale-x-100 rounded-control bg-stage"
      />
      <p className="text-sm text-muted">
        A hand was seen in {handShare(frames)} of {frames.length} frames.
      </p>
      <Button size="sm" icon={<IconRefresh size={16} />} onClick={() => setTurn((n) => n + 1)}>
        Play again
      </Button>
    </div>
  );
}
