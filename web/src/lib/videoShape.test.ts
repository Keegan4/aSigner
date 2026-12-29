import { describe, expect, it } from "vitest";

import { inCameraShape } from "./videoShape";

describe("inCameraShape", () => {
  /** A hand as wide as it is high, as tracked in a picture of this size. */
  const square = (width: number, height: number) => [
    { x: 0.5, y: 0.5, z: 0 },
    { x: 0.5 + 96 / width, y: 0.5 + 96 / height, z: 96 / width },
  ];

  it.each([
    [640, 480],
    [1280, 720],
    [1080, 1920],
  ])("keeps a hand in a video of %i by %i as wide as it is high", (width, height) => {
    const hand = square(width, height);
    const [from, to] = inCameraShape({ rightHand: hand }, width, height).rightHand!;
    // In the camera's own picture, in pixels.
    expect((to.x - from.x) * 640).toBeCloseTo((to.y - from.y) * 480);
    expect(to.z * 640).toBeCloseTo((to.y - from.y) * 480);
  });

  it("leaves out what was not seen, and the face as it is", () => {
    const parts = { blendshapes: [0.1], faceMatrix: [1] };
    expect(inCameraShape(parts, 9, 16)).toEqual({ ...parts, leftHand: undefined, rightHand: undefined, pose: undefined });
  });
});
