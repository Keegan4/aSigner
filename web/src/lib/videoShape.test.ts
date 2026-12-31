import { describe, expect, it } from "vitest";

import { BLENDSHAPES, FACE, FRAME_SIZE, LEFT_HAND, packFrame, POSE, RIGHT_HAND } from "./tracking/features";
import { inCameraShape, inPictureShape } from "./videoShape";

const SHAPES = [
  [480, 640],
  [1280, 720],
  [1080, 1920],
];

describe("inCameraShape", () => {
  /** A hand as wide as it is high, as tracked in a picture of this size. */
  const square = (width: number, height: number) =>
    packFrame({
      rightHand: [
        { x: 0.5, y: 0.5, z: 0 },
        { x: 0.5 + 96 / width, y: 0.5 + 96 / height, z: 96 / width },
      ],
    });
  /** Something in every part but the left hand. */
  const full = () => {
    const frame = Float32Array.from({ length: FRAME_SIZE }, (_, i) => 0.1 + (i % 7) / 10);
    return frame.fill(0, LEFT_HAND, RIGHT_HAND);
  };

  it.each([[640, 480], ...SHAPES])("keeps a hand in a picture of %i by %i as wide as it is high", (width, height) => {
    const [x0, y0, , x1, y1, z1] = inCameraShape(square(width, height), width, height).subarray(RIGHT_HAND);
    // In the camera's own picture, in pixels.
    expect((x1 - x0) * 640).toBeCloseTo((y1 - y0) * 480, 3);
    expect(z1 * 640).toBeCloseTo((y1 - y0) * 480, 3);
  });

  it.each([[640, 480], [1280, 960], [0, 0]])("leaves a frame of %i by %i alone", (width, height) => {
    const frame = full();
    expect(inCameraShape(frame, width, height)).toBe(frame);
    expect(frame).toEqual(full());
  });

  it("leaves out what was not seen, and the face as it is", () => {
    const frame = packFrame({ blendshapes: Array.from({ length: BLENDSHAPES }, () => 0.1), faceMatrix: Array(16).fill(0.2) });
    expect(inCameraShape(frame, 9, 16)).toEqual(frame);
    const seen = inCameraShape(full(), 9, 16);
    expect(seen.subarray(LEFT_HAND, RIGHT_HAND).every((v) => v === 0)).toBe(true);
    expect(seen.subarray(FACE)).toEqual(full().subarray(FACE));
    expect(seen[POSE]).not.toBe(full()[POSE]);
  });

  it.each(SHAPES)("is undone for a drawing of a picture of %i by %i", (width, height) => {
    const back = inPictureShape(inCameraShape(full(), width, height), width / height);
    full().forEach((v, i) => expect(back[i]).toBeCloseTo(v, 5));
  });
});
