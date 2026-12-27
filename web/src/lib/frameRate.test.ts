import { describe, expect, it } from "vitest";

import { measureRate, tooFewFrames, tooSlow } from "./frameRate";

/** The rate measured after frames with these gaps between them. */
function rateOf(gaps: number[]) {
  const measured = measureRate();
  let now = 1000;
  measured.frame(now);
  for (const gap of gaps) measured.frame((now += gap));
  return measured.rate();
}

const every = (ms: number, count = 30) => Array<number>(count).fill(ms);

describe("measureRate", () => {
  it("says nothing before there are a few frames", () => {
    expect(rateOf([])).toBeNull();
    expect(rateOf(every(250, 4))).toBeNull();
  });

  it("counts the frames a second, also when some take longer than others", () => {
    expect(rateOf(every(250))).toBeCloseTo(4);
    expect(rateOf([1, 2, 3, 4].flatMap(() => [400, 100, 250, 200, 150, 100]))).toBeCloseTo(5);
  });

  it("does not take a pause for a slow device", () => {
    expect(rateOf([...every(33), 9000, 33, 33])).toBeCloseTo(30, 0);
  });

  it("forgets how fast it used to be", () => {
    expect(rateOf([...every(33), ...every(250, 18)])).toBeCloseTo(4);
  });
});

describe("tooFewFrames", () => {
  const ADVICE = /Closing other tabs/;

  it("gives a slow device its rate and what may help", () => {
    expect(tooFewFrames(3, 3.86)).toMatch(/about 3\.8 a second here, and it takes at least 5/);
    expect(tooFewFrames(3, 3.86)).toMatch(ADVICE);
    expect(tooFewFrames(5, 4.98)).toMatch(/about 4\.9 a second/);
    expect(tooFewFrames(4, 7)).toMatch(/about 7 a second here, which leaves little to spare/);
    expect(tooFewFrames(4, 7)).toMatch(ADVICE);
  });

  it("does not blame a device that is fast enough", () => {
    expect(tooFewFrames(4, 30)).toMatch(/only 4 were tracked in that second.* usually about 30/);
    expect(tooFewFrames(0, 30)).toMatch(/No frames came from the camera/);
    expect(tooFewFrames(30, 30)).toMatch(/reached the server/);
    for (const [count, rate] of [[4, 30], [0, 30], [30, 30], [0, null], [3, null]] as const)
      expect(tooFewFrames(count, rate)).not.toMatch(ADVICE);
  });
});

it("calls a rate too slow only below what an attempt needs", () => {
  expect([null, 4.9, 5, 30].map(tooSlow)).toEqual([false, true, false, false]);
});
