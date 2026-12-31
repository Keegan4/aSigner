import { describe, expect, it } from "vitest";
import type { Lesson } from "./api";
import { axisTop, dayLabel, hardestQueue, percent, type RecentPractice } from "./recent";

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

describe("hardestQueue", () => {
  const listed = (...ids: number[]) => ({ lowest: ids.map((sign_id) => ({ sign_id })) }) as RecentPractice;
  const lesson = (slug: string, signs: Record<number, boolean | null>) =>
    ({
      slug,
      title: slug.toUpperCase(),
      signs: Object.entries(signs).map(([id, can_score]) => ({ id: Number(id), can_score })),
    }) as Lesson;

  it("keeps the order of the list across lessons", () => {
    const queue = hardestQueue(listed(3, 1, 2), [lesson("alphabet", { 1: true, 2: true, 4: true }), lesson("words", { 3: true })]);
    expect(queue.map((s) => [s.id, s.lesson, s.lessonTitle])).toEqual([
      [3, "words", "WORDS"],
      [1, "alphabet", "ALPHABET"],
      [2, "alphabet", "ALPHABET"],
    ]);
  });

  it("leaves out what the model cannot score and what its lesson no longer has", () => {
    const queue = hardestQueue(listed(1, 2, 3, 9), [lesson("alphabet", { 1: false, 2: true, 3: null })]);
    expect(queue.map((s) => s.id)).toEqual([2, 3]); // without a model there is no telling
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
