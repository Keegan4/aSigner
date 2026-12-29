import { expect, test } from "vitest";

import { fillingSize, shownText, writtenAround } from "@/lib/translation";

test("a correction is shown in place of the sentence", () => {
  expect(shownText({ glosses: ["A"], sentence: "A", corrected: "B" })).toBe("B");
  expect(shownText({ glosses: ["A"], sentence: "A", corrected: null })).toBe("A");
  expect(shownText({ glosses: ["A"], sentence: "A" })).toBe("A"); // an older server
});

test("the signs themselves are told from a sentence written around them", () => {
  expect(writtenAround({ glosses: ["NAME", "S", "A", "M"], sentence: "NAME SAM" })).toBe(false);
  expect(writtenAround({ glosses: ["THANK YOU", "A"], sentence: "THANK YOU A" })).toBe(false);
  expect(writtenAround({ glosses: ["NAME", "S", "A", "M"], sentence: "My name is Sam." })).toBe(true);
});

test("a long word and a long sentence are written smaller", () => {
  const size = (text: string) => fillingSize(text).match(/[\d.]+(?=v)/g)!.map(Number);
  expect(size("A")).toEqual([40, 40]);
  expect(size("COFFEE")[0]).toBeLessThan(size("NAME")[0]);
  expect(size("I want to go home now.")[1]).toBeLessThan(size("COFFEE")[1]);
  expect(fillingSize("")).toBe(fillingSize("A"));
});
