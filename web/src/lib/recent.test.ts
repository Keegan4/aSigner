import { describe, expect, it } from "vitest";
import { axisTop, dayLabel, percent } from "./recent";

describe("percent", () => {
  it("rounds, but never up to all or down to none", () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(999, 1000)).toBe(99);
    expect(percent(1, 1000)).toBe(1);
    expect([percent(0, 5), percent(5, 5), percent(0, 0)]).toEqual([0, 100, 0]);
  });
});

describe("axisTop", () => {
  it("is round, with a whole half", () => {
    expect([0, 1, 3, 5, 7, 11, 21, 60, 61, 101].map(axisTop)).toEqual([2, 2, 4, 6, 10, 20, 40, 60, 100, 200]);
  });
});

describe("dayLabel", () => {
  it("does not depend on where the reader is", () => {
    const before = process.env.TZ;
    try {
      for (const zone of ["Pacific/Honolulu", "Asia/Singapore"]) {
        process.env.TZ = zone;
        expect(dayLabel("2026-12-27", "en-GB")).toBe("27 Dec");
      }
    } finally {
      process.env.TZ = before;
      if (before === undefined) delete process.env.TZ;
    }
  });
});
