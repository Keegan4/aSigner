import { expect, it } from "vitest";

import { findSigns } from "./findSigns";

const lesson = (slug: string, ...glosses: string[]) => ({
  slug,
  title: slug,
  signs: glosses.map((gloss, id) => ({ id, gloss, description: null, demo_path: null, sign_bank_url: null, can_score: true })),
});
const index = [
  lesson("letters", "A", "E", "T", "Y"),
  lesson("words", "WHAT", "EAT", "THANK-YOU", "NEW YEAR", "YES", "WATER", "T-SHIRT"),
];
const found = (typed: string) => findSigns(index, typed).map((s) => s.gloss);

it.each([
  ["the letter itself, then what a word of it begins with", "y", ["Y", "YES", "NEW YEAR", "THANK-YOU"]],
  ["a letter that begins nothing else", "a", ["A"]],
  ["the start before the middle", "at", ["EAT", "WATER", "WHAT"]],
  ["the whole before the start", "t", ["T", "T-SHIRT", "THANK-YOU"]],
  ["a space for a hyphen", "thank you", ["THANK-YOU"]],
  ["nothing for a hyphen", " Thankyou ", ["THANK-YOU"]],
  ["a hyphen for a space", "new-y", ["NEW YEAR"]],
  ["a hyphen just typed", "t-", ["T", "T-SHIRT", "THANK-YOU"]],
  ["no match", "xyz", []],
  ["nothing typed", "  ", []],
  ["no letter typed", "-?", []],
])("%s", (_, typed, glosses) => {
  expect(found(typed)).toEqual(glosses);
});

it("says which lesson a sign is in", () => {
  expect(findSigns(index, "yes")).toEqual([
    { id: 4, gloss: "YES", description: null, demo_path: null, sign_bank_url: null, can_score: true, lesson: "words", lessonTitle: "words" },
  ]);
});
