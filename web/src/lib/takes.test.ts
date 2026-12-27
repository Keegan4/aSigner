import { describe, expect, it } from "vitest";

import { FRAME_SIZE, POSE } from "@/lib/tracking/features";
import { byNeed, flaw, IDLE_LABEL, neediest, overall, pack, someoneThere, type TakeSign, TARGET_PER_SIGN } from "./takes";

const sign = (label: string, takes: number, learnt: boolean | null = true, everyone?: number): TakeSign => ({
  label,
  takes,
  learnt,
  everyone,
});
const labels = (signs: TakeSign[]) => signs.map((s) => s.label);

describe("byNeed", () => {
  it("puts signs the model has not learnt first, then those with the fewest takes", () => {
    const signs = [sign("A", 3), sign("B", 0), sign("HOME", 9, false), sign("WATER", 2, false)];
    expect(labels(byNeed(signs))).toEqual(["WATER", "HOME", "B", "A"]);
  });

  it("puts a sign at the target behind the others it is with", () => {
    const signs = [sign("HOME", 25, false), sign("WATER", 24, false), sign("A", 25), sign("B", 24)];
    expect(labels(byNeed(signs))).toEqual(["WATER", "HOME", "B", "A"]);
  });

  it("goes by everyone's takes before one's own, and keeps the order otherwise", () => {
    const signs = [sign("A", 0, null, 40), sign("B", 5, null, 5), sign("C", 2, null, 5), sign("D", 2, null, 5)];
    expect(labels(byNeed(signs))).toEqual(["C", "D", "B", "A"]);
  });
});

describe("neediest", () => {
  it("skips signs at the target, also ones the model has not learnt", () => {
    expect(neediest([sign("HOME", TARGET_PER_SIGN, false), sign("A", 24)])?.label).toBe("A");
    expect(neediest([sign("A", TARGET_PER_SIGN), sign("B", 30)])).toBeNull();
  });
});

describe("overall", () => {
  it("does not let extra takes of one sign hide what another lacks", () => {
    expect(overall([sign("A", 40), sign("B", 5)])).toEqual({ signs: 1, takes: 30, target: 50 });
  });
});

describe("a take", () => {
  const frames = (total: number, withHand: number, body = true) =>
    Array.from({ length: total }, (_, i) => {
      const frame = new Float32Array(FRAME_SIZE);
      if (body) frame[POSE] = 0.5;
      if (i < withHand) frame[0] = 0.5;
      return frame;
    });

  it("is not kept without a hand in enough of it", () => {
    expect(flaw("A", frames(30, 0), 30)).toMatch(/^No hand/);
    expect(flaw("A", frames(30, 7), 30)).toMatch(/hardly/);
    expect(flaw("A", frames(30, 8), 30)).toBeNull();
    expect(flaw("A", frames(4, 4), 30)).toMatch(/^Too few/);
  });

  it("of no sign may be of resting hands", () => {
    expect(flaw(IDLE_LABEL, frames(30, 0), 30)).toBeNull();
    expect(flaw(IDLE_LABEL, frames(4, 0), 30)).toMatch(/^Too few/);
  });

  it("tells an empty room from somebody at rest", () => {
    expect(someoneThere(IDLE_LABEL, frames(30, 0))).toBe(true);
    expect(someoneThere(IDLE_LABEL, frames(30, 0, false))).toBe(false);
    expect(someoneThere("A", frames(30, 0))).toBe(false);
    expect(someoneThere("A", frames(30, 1))).toBe(true);
  });

  it("is sent as its frames in order", () => {
    const body = pack(frames(3, 1));
    expect(body.length).toBe(3 * FRAME_SIZE);
    expect([0, 1, 2].map((i) => body[i * FRAME_SIZE])).toEqual([0.5, 0, 0]);
  });
});
