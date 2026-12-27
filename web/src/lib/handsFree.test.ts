import { describe, expect, it } from "vitest";
import { handsFreeStep, MAX_MISSES } from "./handsFree";

const after = (attempt: Partial<Parameters<typeof handsFreeStep>[0]>) =>
  handsFreeStep({ passed: false, sawHand: true, misses: 1, retryMisses: true, ...attempt });

describe("handsFreeStep", () => {
  it("moves on after a pass", () => {
    expect(after({ passed: true, misses: 0 })).toBe("next");
  });

  it("retries a miss, but not for ever", () => {
    const steps = Array.from({ length: MAX_MISSES }, (_, i) => after({ misses: i + 1 }));
    expect(steps).toEqual([...Array(MAX_MISSES - 1).fill("retry"), "stop-misses"]);
  });

  it("moves on after a miss where only the first try counts", () => {
    expect(after({ retryMisses: false })).toBe("next");
  });

  it("stops when nobody is there, whatever the model said", () => {
    expect(after({ sawHand: false })).toBe("stop-no-hand");
    expect(after({ sawHand: false, passed: true })).toBe("stop-no-hand");
    expect(after({ sawHand: false, retryMisses: false })).toBe("stop-no-hand");
  });
});
