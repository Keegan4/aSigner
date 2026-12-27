import { describe, expect, it } from "vitest";
import { BACK_AFTER_MS, GONE_AFTER_MS, hasHand, watchHand } from "./handWatch";
import { FRAME_SIZE, LEFT_HAND, POSE, RIGHT_HAND } from "./tracking/features";

function frame(at?: number): Float32Array {
  const out = new Float32Array(FRAME_SIZE);
  if (at !== undefined) out[at] = 0.4;
  return out;
}
const HAND = frame(RIGHT_HAND);
const NONE = frame();

/** Runs [hand in view?, for how many ms] stretches at 30 frames a second. */
function run(...stretches: [boolean, number][]) {
  const changes: [boolean, number][] = [];
  let now = 1000;
  const push = watchHand((inView) => changes.push([inView, now]));
  for (const [hand, ms] of stretches) for (let t = 0; t < ms; t += 33) push(hand ? HAND : NONE, (now += 33));
  return changes.map(([inView]) => inView);
}

describe("hasHand", () => {
  it("looks at both hands and nothing else", () => {
    expect([LEFT_HAND, RIGHT_HAND, POSE - 1].map((i) => hasHand(frame(i)))).toEqual([true, true, true]);
    expect([undefined, POSE, FRAME_SIZE - 1].map((i) => hasHand(frame(i)))).toEqual([false, false, false]);
  });
});

describe("watchHand", () => {
  it("reports a change once, however many frames follow", () => {
    expect(run([false, 5000], [true, 5000], [false, 5000])).toEqual([false, true, false]);
  });

  it("ignores a hand lost for a moment, again and again", () => {
    const flicker = Array.from({ length: 20 }, (_, i): [boolean, number] => [i % 2 === 0, i % 2 ? GONE_AFTER_MS / 2 : 400]);
    expect(run(...flicker)).toEqual([true]);
  });

  it("ignores a hand imagined for a moment", () => {
    expect(run([false, 3000], [true, BACK_AFTER_MS / 2], [false, 3000])).toEqual([false]);
  });

  it("says nothing before it is sure", () => {
    expect(run([false, GONE_AFTER_MS / 2])).toEqual([]);
  });
});
