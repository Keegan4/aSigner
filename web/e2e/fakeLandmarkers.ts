import type { Point } from "@/lib/tracking/features";

/** Takes the place of src/lib/tracking/landmarkers.ts: a video in which "A" is held up all along (see FakeTracker). */
export const loadTrackers = async () => ({});
export const closeTrackers = () => {};

const point = (x: number, y: number): Point => ({ x, y, z: 0 });

export function detect() {
  const rightHand = Array.from({ length: 21 }, () => point(0.5, 0.5));
  rightHand[9] = point(0.5, 0.4);
  const pose = Array.from({ length: 33 }, () => point(0.5, 0.5));
  pose[11] = point(0.6, 0.5);
  pose[12] = point(0.4, 0.5);
  return { rightHand, pose, hands: [] };
}
