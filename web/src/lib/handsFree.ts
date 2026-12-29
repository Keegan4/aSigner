/**
 * What "Keep going" does after each practice result, so a learner can stand
 * back from the camera. It must never run on by itself in an empty room, hence
 * the reasons to stop.
 */

/** How long a result is shown before the next attempt. */
export const RESULT_PAUSE_MS = 2500;
/** Misses in a row on one sign before it stops. */
export const MAX_MISSES = 3;

export type HandsFreeStep = "next" | "retry" | "stop-misses" | "stop-no-hand";

export function handsFreeStep(attempt: {
  passed: boolean;
  /** A hand was tracked in at least one frame of the attempt. */
  sawHand: boolean;
  /** Misses in a row on this sign, this one included. */
  misses: number;
  /** False where only the first try counts, as in a quiz: a miss moves on too. */
  retryMisses: boolean;
}): HandsFreeStep {
  if (!attempt.sawHand) return "stop-no-hand";
  if (attempt.passed || !attempt.retryMisses) return "next";
  return attempt.misses >= MAX_MISSES ? "stop-misses" : "retry";
}
