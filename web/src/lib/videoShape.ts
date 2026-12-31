import { FACE, LEFT_HAND, POSE, RIGHT_HAND } from "@/lib/tracking/features";

/** Width by height of the picture the app asks a camera for, in which the model has seen signing. */
const CAMERA = 640 / 480;

/** Hands and body made wider by `scale` about the middle of the picture. One that was not seen stays zeros. */
function widened(frame: Float32Array, scale: number): Float32Array {
  if (scale === 1) return frame;
  const out = frame.slice();
  for (const [start, end] of [[LEFT_HAND, RIGHT_HAND], [RIGHT_HAND, POSE], [POSE, FACE]]) {
    if (frame.subarray(start, end).every((v) => v === 0)) continue;
    for (let i = start; i < end; i += 3) {
      out[i] = 0.5 + (frame[i] - 0.5) * scale;
      out[i + 2] = frame[i + 2] * scale;
    }
  }
  return out;
}

/**
 * What was tracked in a picture of another shape, as in the camera's. MediaPipe gives x and z as shares of the
 * width and y of the height, so a hand in an upright picture would seem more than twice as wide as the model
 * knows it. ml/fingerspelling.py (X_SCALE) does the same to the x of what the model is trained on. At 4:3, or
 * while the size is not known (0 by 0), it is the frame itself.
 */
export const inCameraShape = (frame: Float32Array, width: number, height: number) =>
  width && height ? widened(frame, width / height / CAMERA) : frame;

/** The way back, to draw it as the picture had it. `shape` is width by height. */
export const inPictureShape = (frame: Float32Array, shape: number) => widened(frame, CAMERA / shape);
