import { FACE, LEFT_HAND, POSE } from "@/lib/tracking/features";

/** Whether a frame has either hand in it: a hand that is not tracked is all zeros. */
export function hasHand(frame: Float32Array): boolean {
  for (let i = LEFT_HAND; i < POSE; i++) if (frame[i] !== 0) return true;
  return false;
}

/** Whether a frame has the body in it, shoulders included: they are found together or not at all. */
export function hasBody(frame: Float32Array): boolean {
  for (let i = POSE; i < FACE; i++) if (frame[i] !== 0) return true;
  return false;
}

// Tracking drops a hand for a frame or two all the time, so being gone takes
// longer to believe than being there.
export const GONE_AFTER_MS = 1200;
export const BACK_AFTER_MS = 200;

/**
 * Follows whether a hand is in view, frame by frame, and calls `onChange` only
 * when that has settled, so a screen can show it without flicker and without
 * rendering for every frame. Nothing is reported until the first answer is clear.
 */
export function watchHand(onChange: (inView: boolean) => void) {
  let settled: boolean | null = null;
  let latest: boolean | null = null;
  let since = 0;
  return (frame: Float32Array, nowMs: number) => {
    const seen = hasHand(frame);
    if (seen !== latest) {
      latest = seen;
      since = nowMs;
    }
    if (seen !== settled && nowMs - since >= (seen ? BACK_AFTER_MS : GONE_AFTER_MS)) {
      settled = seen;
      onChange(seen);
    }
  };
}
