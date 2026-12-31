import { describe, expect, it } from "vitest";
import { addFinished, addPending, losePending, MOST_LOST, MOST_SHOWN, type PendingSentence, settlePending } from "./pendingSentences";

const show = (list: PendingSentence[]) => list.map((p) => `${p.glosses.join(" ")}${p.lost ? " (lost)" : ""}`);

describe("pending sentences", () => {
  it("shows the newest first until each is written", () => {
    let list = addPending(addPending([], 1, ["A"]), 2, ["B", "C"]);
    expect(show(list)).toEqual(["B C", "A"]);
    list = settlePending(list, 1);
    expect(show(list)).toEqual(["B C"]);
    expect(settlePending(list, 2)).toEqual([]);
  });

  it("does not mix up a lost sentence with one of the next connection", () => {
    let list = losePending(addPending([], 1, ["A"]));
    list = addPending(list, 1, ["B"]);
    expect(show(list)).toEqual(["B", "A (lost)"]);
    expect(new Set(list.map((p) => p.key)).size).toBe(2);
    expect(show(settlePending(list, 1))).toEqual(["A (lost)"]);
  });

  it("keeps the newest lost ones and no more, however often the connection drops", () => {
    let list: PendingSentence[] = [];
    for (let n = 1; n <= 4 * MOST_LOST; n++) list = losePending(addPending(list, 1, [`${n}`]));
    expect(list).toHaveLength(MOST_LOST);
    expect(show(list)[0]).toBe(`${4 * MOST_LOST} (lost)`);
  });

  it("changes nothing when nothing is lost, so React has nothing to do", () => {
    const list: PendingSentence[] = [];
    expect(losePending(list)).toBe(list);
  });
});

it("keeps the newest finished sentences and no more, however long the page is open", () => {
  let list: number[] = [];
  for (let n = 1; n <= 3 * MOST_SHOWN; n++) list = addFinished(list, n);
  expect(list).toHaveLength(MOST_SHOWN);
  expect(list[0]).toBe(3 * MOST_SHOWN);
});
