import { afterEach, expect, it, vi } from "vitest";

import { dayText, timeText } from "./dates";

const at = new Date(2026, 11, 31, 4, 5, 9);

afterEach(() => vi.unstubAllEnvs());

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

it("follows whoever travels while the page is open, also to where summer is as far from UTC as winter was at home", () => {
  vi.stubEnv("TZ", "America/New_York");
  expect(timeText(new Date("2026-01-15T17:00:00Z"), "en-GB")).toContain("12:00:00");
  vi.stubEnv("TZ", "America/Chicago");
  expect(timeText(new Date("2026-07-15T17:00:00Z"), "en-GB")).toContain("12:00:00");
});
