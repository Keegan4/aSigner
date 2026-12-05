import { describe, expect, it } from "vitest";
import {
  BLENDSHAPES,
  FACE,
  FRAME_SIZE,
  HAND_POINTS,
  HEAD,
  LEFT_HAND,
  POSE,
  POSE_POINTS,
  RIGHT_HAND,
  headAngles,
  packFrame,
  type Point,
} from "./features";

const points = (count: number, base: number): Point[] =>
  Array.from({ length: count }, (_, i) => ({ x: base + i, y: base + i + 0.25, z: base + i + 0.5 }));

// Column-major 4x4 rotation about one axis.
function rotation(axis: "x" | "y" | "z", angle: number): number[] {
  const c = Math.cos(angle), s = Math.sin(angle);
  const rows =
    axis === "x" ? [[1, 0, 0], [0, c, -s], [0, s, c]]
    : axis === "y" ? [[c, 0, s], [0, 1, 0], [-s, 0, c]]
    : [[c, -s, 0], [s, c, 0], [0, 0, 1]];
  const m = new Array(16).fill(0);
  for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) m[col * 4 + row] = rows[row][col];
  m[15] = 1;
  return m;
}

describe("frame layout", () => {
  // server/app/recognition/features.py decodes exactly this layout.
  it("matches the server's offsets", () => {
    expect([LEFT_HAND, RIGHT_HAND, POSE, FACE, HEAD, FRAME_SIZE]).toEqual([0, 63, 126, 201, 253, 256]);
  });
});

describe("packFrame", () => {
  it("is all zeros when nothing is tracked", () => {
    const frame = packFrame({});
    expect(frame).toHaveLength(FRAME_SIZE);
    expect(frame.every((v) => v === 0)).toBe(true);
  });

  it("writes each part at its offset as x, y, z triples", () => {
    const frame = packFrame({
      leftHand: points(HAND_POINTS, 1),
      rightHand: points(HAND_POINTS, 100),
      pose: points(POSE_POINTS, 200),
      blendshapes: Array.from({ length: BLENDSHAPES }, (_, i) => i / 100),
    });
    expect(Array.from(frame.subarray(LEFT_HAND, LEFT_HAND + 3))).toEqual([1, 1.25, 1.5]);
    expect(frame[RIGHT_HAND - 1]).toBeCloseTo(21.5); // last left-hand z
    expect(Array.from(frame.subarray(RIGHT_HAND, RIGHT_HAND + 3))).toEqual([100, 100.25, 100.5]);
    expect(Array.from(frame.subarray(POSE, POSE + 3))).toEqual([200, 200.25, 200.5]);
    expect(frame[FACE]).toBe(0);
    expect(frame[FACE + 51]).toBeCloseTo(0.51);
    expect(Array.from(frame.subarray(HEAD))).toEqual([0, 0, 0]);
  });

  it("ignores extra points and blendshapes instead of spilling into the next part", () => {
    const frame = packFrame({
      leftHand: points(HAND_POINTS + 5, 1),
      pose: points(33, 1), // MediaPipe gives 33 pose landmarks; only the first 25 are used
      blendshapes: new Array(BLENDSHAPES + 10).fill(1),
    });
    expect(frame.subarray(RIGHT_HAND, POSE).every((v) => v === 0)).toBe(true);
    expect(frame.subarray(HEAD).every((v) => v === 0)).toBe(true);
  });

  it("leaves a missing hand as zeros", () => {
    const frame = packFrame({ rightHand: points(HAND_POINTS, 5) });
    expect(frame.subarray(LEFT_HAND, RIGHT_HAND).every((v) => v === 0)).toBe(true);
    expect(frame[RIGHT_HAND]).toBe(5);
  });

  it("stores head angles from the face matrix", () => {
    const frame = packFrame({ faceMatrix: rotation("z", 0.3) });
    expect(frame[HEAD]).toBeCloseTo(0);
    expect(frame[HEAD + 1]).toBeCloseTo(0);
    expect(frame[HEAD + 2]).toBeCloseTo(0.3);
  });
});

describe("headAngles", () => {
  it("is zero for no rotation", () => {
    for (const angle of headAngles(rotation("x", 0))) expect(angle).toBeCloseTo(0);
  });

  it("reads yaw, pitch and roll from single-axis rotations", () => {
    expect(headAngles(rotation("y", 0.4))[0]).toBeCloseTo(0.4);
    expect(headAngles(rotation("x", -0.2))[1]).toBeCloseTo(-0.2);
    expect(headAngles(rotation("z", 0.6))[2]).toBeCloseTo(0.6);
  });

  it("clamps yaw when rounding pushes the sine past one", () => {
    const m = rotation("y", Math.PI / 2);
    m[2] = -1.0000001;
    expect(headAngles(m)[0]).toBeCloseTo(Math.PI / 2);
  });
});
