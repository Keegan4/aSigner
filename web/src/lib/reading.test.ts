import { describe, expect, it } from "vitest";

import { readingText, weakText } from "./reading";

describe("readingText", () => {
  const read = (closest: string | null, before: [number, number] | null = null, unsure = false) =>
    readingText({ closest, before: before && { times: before[0], of: before[1], sign_id: null }, unsure }, "M");

  it("names the other sign, and says how often it was that one before", () => {
    expect(read("N")).toBe("It looked more like N.");
    expect(read("N", [1, 1])).toBe("It looked more like N. So did the try before.");
    expect(read("N", [3, 3])).toBe("It looked more like N. So did the 3 tries before.");
    expect(read("N", [1, 4])).toBe("It looked more like N. So did 1 of the 4 tries before.");
  });

  it("tells a near miss from another sign", () => {
    expect(read(null, null, true)).toBe("It looked most like M, but not clearly enough to count.");
  });

  it("says nothing of a pass, or when no sign was seen", () => {
    expect(read(null)).toBeNull();
  });
});

describe("weakText", () => {
  const sign = (gloss: string, misread?: number, tested = 0) => ({
    gloss,
    weak: misread === undefined ? null : { misread, tested },
  });

  it("gives the model's own test of the signs it is weak at", () => {
    expect(weakText([sign("P", 28, 97)])).toBe(
      "The sign model is weak at P: it misread 28 of 97 clips in its own test.",
    );
    expect(weakText([sign("P", 28, 97), sign("A"), sign("Q", 4, 18), sign("X", 1, 5)])).toBe(
      "The sign model is weak at P, Q and X: it misread 28 of 97, 4 of 18 and 1 of 5 clips in its own test.",
    );
  });

  it("is silent about the others", () => {
    expect(weakText([sign("A")])).toBeNull();
    expect(weakText([])).toBeNull();
  });
});
