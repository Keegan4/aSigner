import { describe, expect, it } from "vitest";

import { measureRate, SETTLE_MS, tooFewFrames, tooSlow, tooSlowToRead, watchRate } from "./frameRate";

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

describe("watchRate", () => {
  /** What is reported while frames come with these gaps between them. */
  function reports(gaps: number[]) {
    const said: (number | null)[] = [];
    const watch = watchRate((rate) => said.push(rate));
    let now = 1000;
    watch(now);
    for (const gap of gaps) watch((now += gap));
    return said.map((rate) => rate && Math.round(rate * 10) / 10);
  }

  it("tells a slow device once, and takes it back once it is fast enough", () => {
    expect(reports(every(250, 200))).toEqual([4]);
    expect(reports([...every(250, 60), ...every(33, 300)])).toEqual([4, null]);
    expect(tooSlowToRead(4.98)).toMatch(/about 4\.9 frames a second here\. Below 5, signs are missed\. Closing/);
  });

  it("waits for a slow start or a stutter to be over", () => {
    expect(reports([...every(400, Math.floor(SETTLE_MS / 400)), ...every(33, 300)])).toEqual([]);
    expect(reports([...every(33, 60), ...every(300, 14), ...every(33, 300)])).toEqual([]);
  });

  it("goes by nothing while the page is not looked at", () => {
    expect(reports([1, 2, 3, 4, 5, 6].flatMap(() => [...every(33), 60_000]))).toEqual([]);
    expect(reports([...every(400, 8), 60_000, ...every(400, 3), ...every(33)])).toEqual([]);
  });

  it("does not waver on a device at the edge", () => {
    const edge = Array.from({ length: 40 }, (_, i) => every(i % 2 ? 190 : 210, 40)).flat();
    expect(reports(edge)).toEqual([4.8]);
    expect(reports(every(200, 400))).toEqual([]);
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
