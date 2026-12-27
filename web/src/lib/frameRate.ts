/**
 * How fast the camera is tracked, and what to say when that gave an attempt or
 * a take too few frames. It names what was measured and never why.
 */

/** Must match MIN_FRAMES in server/app/services/practice.py and TAKE_MIN_FRAMES in server/app/recognition/features.py. */
export const MIN_FRAMES = 5;
/** Below this many a second, one stutter is enough to fall short. */
const LITTLE_TO_SPARE = 2 * MIN_FRAMES;

// Some frames take longer than others, over and over in the same order of six (lib/tracking/landmarkers.ts).
const GAPS = 18;
/** A gap this many times the usual one is a pause, as in a tab that is not in front. */
const PAUSE = 4;

/** Measures the frames tracked a second while they come, leaving pauses out. */
export function measureRate() {
  let last: number | null = null;
  let gaps: number[] = [];
  return {
    frame(nowMs: number) {
      if (last !== null) gaps = [...gaps.slice(1 - GAPS), nowMs - last];
      last = nowMs;
    },
    /** null until there is something to go by. */
    rate(): number | null {
      if (gaps.length < MIN_FRAMES) return null;
      const usual = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
      const steady = gaps.filter((gap) => gap <= PAUSE * usual);
      return (1000 * steady.length) / steady.reduce((sum, gap) => sum + gap, 0);
    },
  };
}

/** Whether the next try cannot be expected to go better. */
export const tooSlow = (rate: number | null) => rate !== null && rate < MIN_FRAMES;

/** What to say after a second of recording with `count` frames in it, which turned out too few. */
export function tooFewFrames(count: number, rate: number | null): string {
  if (count >= MIN_FRAMES && !tooSlow(rate))
    return "Enough frames were tracked, but too few of them reached the server in time to be scored. Check your connection and try again.";
  if (rate !== null && rate < LITTLE_TO_SPARE) {
    const about = Math.floor(rate * 10) / 10; // never up to the least there has to be
    return (
      `Too few frames: tracking runs at about ${about} a second here, ` +
      `${tooSlow(rate) ? "and it takes" : "which leaves little to spare, as it takes"} at least ${MIN_FRAMES}. ` +
      "Closing other tabs and programs or turning off power saving may help, and so may a faster device. " +
      "The Camera check page shows the rate."
    );
  }
  if (count === 0)
    return "No frames came from the camera in that second. Check that it still shows a picture, and keep this tab in front.";
  return (
    `Too few frames: only ${count} ${count === 1 ? "was" : "were"} tracked in that second, and it takes at least ${MIN_FRAMES}. ` +
    (rate === null ? "Try again." : `It is usually about ${Math.round(rate)} here, so try again.`)
  );
}
