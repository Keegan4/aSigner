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

/** A body is lost for a moment too, and whoever sits down or leans over is soon back. */
export const BODY_GONE_AFTER_MS = 3000;
export const BODY_BACK_AFTER_MS = 1000;

/**
 * The same for a body that is missing while a hand is there, as when somebody is too near. Pictures without either
 * tell nothing: what was said last stays, and the time without a body is counted afresh.
 */
export function watchBody(onChange: (missing: boolean) => void) {
  let settled = false;
  let latest = false;
  let since = 0;
  let last = -Infinity;
  return (frame: Float32Array, nowMs: number) => {
    const missing = !hasBody(frame);
    if (missing && !hasHand(frame)) return;
    if (missing !== latest || nowMs - last > BODY_BACK_AFTER_MS) since = nowMs;
    latest = missing;
    last = nowMs;
    if (missing !== settled && nowMs - since >= (missing ? BODY_GONE_AFTER_MS : BODY_BACK_AFTER_MS)) {
      settled = missing;
      onChange(missing);
    }
  };
}
