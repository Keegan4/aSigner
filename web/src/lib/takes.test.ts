import { describe, expect, it } from "vitest";

import { FACE, FRAME_SIZE, POSE } from "@/lib/tracking/features";
import { byNeed, flaw, gap, IDLE_LABEL, minutesToGo, neediest, overall, pack, someoneThere, takeGap, takesToGo, type TakeSign, TARGET_PER_SIGN, unseenIn } from "./takes";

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

  it("puts a sign that was asked for and is begun before those that are not", () => {
    const asked = (label: string, takes: number, everyone: number) => ({ ...sign(label, takes, null, everyone), target: 10 });
    expect(labels(byNeed([asked("GOOD", 10, 10), asked("HELP", 0, 0), asked("BAD", 4, 30)]))).toEqual(["BAD", "HELP", "GOOD"]);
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

describe("what is still to be recorded", () => {
  it("goes by a sign's own target where it has one", () => {
    const signs = [{ ...sign("A", 10), target: 10 }, { ...sign("B", 4), target: 10 }];
    expect([takesToGo(signs), neediest(signs)?.label]).toEqual([6, "B"]);
    expect(overall(signs)).toEqual({ signs: 1, takes: 14, target: 20 });
  });

  it("counts what each sign lacks, and the time a hands-free run takes for it", () => {
    const signs = [sign("HOME", 0, false), sign("WATER", 24, false), sign("EAT", 40, false)];
    expect(takesToGo(signs)).toBe(26);
    expect(minutesToGo(signs)).toBe(3); // 26 of 5.5 s, and two signs to get ready for
    expect(minutesToGo([sign("WATER", 24, false)])).toBe(1);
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

  /** One frame for each character: x has a hand. */
  const seen = (pattern: string) => Array.from(pattern, (c) => frames(1, c === "x" ? 1 : 0)[0]);

  it("of a word is not worth saving without the shoulders", () => {
    const only = (withBody: number) => [...frames(withBody, withBody), ...frames(30 - withBody, 30 - withBody, false)];
    expect(takeGap("HELP", only(14))).toMatchObject({ worthSaving: false, what: "Your shoulders were not seen." });
    expect(takeGap("HELP", only(15))).toBeNull();
    for (const label of ["A", IDLE_LABEL]) expect(takeGap(label, only(0))).toBeNull();
    expect(takeGap("HELP", frames(30, 10, false))?.what).toBe("No hand was seen at the end."); // the hand comes first
  });

  it("says when no hand was seen, and is worth saving with one in half of it", () => {
    expect(gap("HELP", seen("......xxxxxx"))).toMatchObject({ worthSaving: true, what: "No hand was seen at the start." });
    expect(gap("HELP", seen(".......xxxxx"))).toMatchObject({ worthSaving: false, what: "No hand was seen at the start." });
    expect(gap("HELP", seen(".xxxx......."))).toMatchObject({ worthSaving: false, what: "No hand was seen at the end." });
    expect(gap("HELP", seen("xxxx....xxxx"))).toMatchObject({ worthSaving: true, what: "No hand was seen for part of it." });
    expect(gap("HELP", seen("..x...x...x."))).toMatchObject({ worthSaving: false, what: "No hand was seen for part of it." });
  });

  it("is fine without a hand for a moment, and says nothing of no sign or of nobody", () => {
    expect(gap("HELP", seen("...xxxxxxxxx"))).toBeNull();
    expect(gap("HELP", seen("............"))).toBeNull(); // see flaw
    expect(gap(IDLE_LABEL, seen("......xxxxxx"))).toBeNull();
  });

  it("says of a missed attempt what was not seen of it, and what may help", () => {
    expect(unseenIn("A", seen("xxxx"))).toEqual([]);
    expect(unseenIn("A", [])).toEqual([]);
    expect(unseenIn("A", seen("xxx.xxxxx"))).toEqual(["A hand was seen in 8 of 9 frames."]);
    expect(unseenIn("A", seen("....xxxx"))).toEqual([
      "A hand was seen in 4 of 8 frames. Have your hand in view before the countdown ends.",
    ]);
    const noBody = seen("xxxx").map((f) => f.map((v, i) => (i >= POSE && i < FACE ? 0 : v)));
    expect(unseenIn("A", noBody)).toEqual([expect.stringMatching(/^Your shoulders were not seen/)]);
    expect(unseenIn("A", [...noBody, ...seen("x")])).toEqual([]);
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
