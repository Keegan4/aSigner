import { describe, expect, it } from "vitest";

import type { Lesson } from "./api";
import { MAX_WORD, scoredLetters, spell, wordsFrom } from "./spelling";

const lesson = (glosses: string[], unlearnt: string[] = []) =>
  ({
    slug: "alphabet",
    title: "Alphabet",
    signs: glosses.map((gloss, id) => ({ id, gloss, can_score: !unlearnt.includes(gloss) })),
  }) as unknown as Lesson;
const ALPHABET = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

describe("spelling", () => {
  it("uses only single letters that can be scored", () => {
    const letters = scoredLetters(lesson(["A", "B", "GOOD", "C"], ["B"]));
    expect([...letters.keys()]).toEqual(["A", "C"]);
    expect(letters.get("C")).toMatchObject({ id: 3, lesson: "alphabet", lessonTitle: "Alphabet" });
  });

  it("offers only words made of those letters", () => {
    const some = wordsFrom(scoredLetters(lesson(ALPHABET, ["K"])));
    expect(some).toContain("CHAIR");
    expect(some.filter((w) => w.includes("K"))).toEqual([]);
    expect(wordsFrom(scoredLetters(lesson(["GOOD"])))).toEqual([]);
    for (const word of wordsFrom(scoredLetters(lesson(ALPHABET)))) expect(word.length).toBeLessThanOrEqual(MAX_WORD);
  });

  it("makes every letter a sign of its own, doubled ones too", () => {
    const { queue } = spell(" Anna ", scoredLetters(lesson(ALPHABET)));
    expect(queue?.map((s) => s.gloss).join("")).toBe("ANNA");
  });

  it("says what is wrong with a word it cannot use", () => {
    const letters = scoredLetters(lesson(ALPHABET, ["D", "K"]));
    const error = (typed: string) => spell(typed, letters).error;
    expect(error("  ")).toMatch(/^Type a word/);
    expect(error("Mary Ann")).toMatch(/^Use the letters A to Z/);
    expect(error("José")).toMatch(/^Use the letters A to Z/);
    expect(error("a".repeat(MAX_WORD))).toBeUndefined();
    expect(error("a".repeat(MAX_WORD + 1))).toMatch(/^Use up to/);
    expect(error("kidd")).toBe("The sign model cannot score K, D yet.");
  });
});
