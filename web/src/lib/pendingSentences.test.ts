import { describe, expect, it } from "vitest";
import { addPending, losePending, type PendingSentence, settlePending } from "./pendingSentences";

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

  it("changes nothing when nothing is lost, so React has nothing to do", () => {
    const list: PendingSentence[] = [];
    expect(losePending(list)).toBe(list);
  });
});
