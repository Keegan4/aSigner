import type { FrameParts, Point } from "@/lib/tracking/features";

/** Width by height of the picture the app asks a camera for, in which the model has seen signing. */
const CAMERA = 640 / 480;

/**
 * What was tracked in a picture of another shape, as in the camera's. MediaPipe gives x and z as shares of the
 * width and y of the height, so a hand in an upright video would seem more than twice as wide as the model
 * knows it. ml/fingerspelling.py (X_SCALE) does the same to what the model is trained on.
 */
export function inCameraShape(parts: FrameParts, width: number, height: number): FrameParts {
  const scale = width / height / CAMERA;
  const fit = (points: Point[] | undefined) =>
    points?.map(({ x, y, z }) => ({ x: 0.5 + (x - 0.5) * scale, y, z: z * scale }));
  return { ...parts, leftHand: fit(parts.leftHand), rightHand: fit(parts.rightHand), pose: fit(parts.pose) };
}
