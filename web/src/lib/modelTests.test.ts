import { expect, test } from "vitest";

import { testedKinds } from "./modelTests";

const sign = (label: string, test_clips: number | null, top1: number | null) => ({ label, clips: 20, test_clips, top1 });

test("letters and words are counted apart, and no sign with neither", () => {
  expect(testedKinds({ signs: [sign("A", 300, 1), sign("P", 100, 0.6), sign("GOOD", 3, 1), sign("NO", 1, 0), sign("_idle", 3, 0)] })).toEqual([
    { kind: "letter", clips: 400, top1: 0.9 },
    { kind: "word", clips: 4, top1: 0.75 },
  ]);
});

test("what was not tested is left out", () => {
  expect(testedKinds({ signs: [sign("A", 4, 0.5), sign("GOOD", 0, null), sign("BAD", null, null)] })).toEqual([
    { kind: "letter", clips: 4, top1: 0.5 },
  ]);
  expect(testedKinds({})).toEqual([]);
});
