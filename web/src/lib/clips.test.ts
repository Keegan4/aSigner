import { describe, expect, it } from "vitest";
import { handText, lengthText, pointsOf, splitFrames, unseenText } from "./clips";
import { FRAME_SIZE, LEFT_HAND, POSE, RIGHT_HAND } from "./tracking/features";

describe("a clip read back", () => {
  it("is the frames that were sent", () => {
    const sent = new Float32Array(FRAME_SIZE * 2);
    sent.set([0.1, 0.2, 0.3], FRAME_SIZE + RIGHT_HAND + 3); // second frame, second point
    const frames = splitFrames(sent.buffer);
    expect(frames).toHaveLength(2);
    expect(handText(frames)).toBe("A hand was seen in 1 of 2 frames.");
    expect(pointsOf(frames[0], RIGHT_HAND)).toBeNull();
    expect(pointsOf(frames[1], LEFT_HAND)).toBeNull();
    const hand = pointsOf(frames[1], RIGHT_HAND)!;
    expect(hand).toHaveLength(21);
    expect(hand[1].x).toBeCloseTo(0.1);
    expect(hand[1].y).toBeCloseTo(0.2);
    frames[0][POSE + 24 * 3] = 0.5;
    expect(pointsOf(frames[0], POSE)![24].x).toBe(0.5);
  });

  it("has a length unless it is damaged", () => {
    const clip = { id: "u1_a", saved_at: "" };
    expect(lengthText({ ...clip, frames: 29, fps: 30 })).toBe("1.0 seconds");
    expect(lengthText({ ...clip, frames: null, fps: null })).toMatch(/Damaged/);
    expect(unseenText({ ...clip, frames: 20, fps: 20, hand: 9 })).toBe("no hand seen for 0.6 of them");
  });
});
