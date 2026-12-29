import { describe, expect, it } from "vitest";

import type { Lesson } from "./api";
import { inTurn, lessonsOf, pairHref, pairOf } from "./pair";

describe("the address of two signs in turn", () => {
  it("names both, the first one first", () => {
    expect(pairOf(pairHref(14, 3).split("/").at(-1))).toEqual([14, 3]);
  });

  it("is nothing else", () => {
    for (const signs of [undefined, "", "14", "14-", "14-3-2", "a-b", "-1-2", "3-3"]) expect(pairOf(signs)).toEqual([]);
  });
});

describe("inTurn", () => {
  const lesson = (slug: string, signs: Record<number, boolean>) =>
    ({
      slug,
      title: slug,
      signs: Object.entries(signs).map(([id, can_score]) => ({ id: Number(id), can_score })),
    }) as Lesson;
  const lessons = [lesson("alphabet", { 1: true, 2: false }), lesson("words", { 3: true }), lesson("more", { 4: true })];

  it("asks for each sign twice, across lessons", () => {
    expect(inTurn([3, 1], lessons).map((s) => [s.id, s.lesson])).toEqual([
      [3, "words"],
      [1, "alphabet"],
      [3, "words"],
      [1, "alphabet"],
    ]);
    expect(lessonsOf([3, 1], lessons as never)).toEqual(["alphabet", "words"]);
  });

  it("is nothing without both", () => {
    expect([inTurn([1, 2], lessons), inTurn([1, 9], lessons), inTurn([], lessons)]).toEqual([[], [], []]);
  });
});
