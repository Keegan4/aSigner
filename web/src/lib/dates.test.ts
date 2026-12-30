import { expect, it } from "vitest";

import { dayText, timeText } from "./dates";

const at = new Date(2026, 11, 31, 4, 5, 9);

it.each([
  ["en-GB", "31 Dec 2026"],
  ["en-US", "Dec 31, 2026"],
])("writes the month as a word in %s", (locale, day) => {
  expect(dayText(at, locale)).toBe(day);
  expect(timeText(at, locale)).toContain(day);
  expect(timeText(at, locale)).toMatch(/0?4:05:09/);
});

it("says of what is no date that it is none, and does not take the page down", () => {
  expect(dayText(new Date("last week"))).toBe("Invalid Date");
});
