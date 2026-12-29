import type { Point } from "@/lib/tracking/features";

declare global {
  interface Window {
    /** Loading the trackers takes until this is done. */
    e2eTrackers?: Promise<void>;
    /** How many of them are there: each takes a lot of memory until it is closed. */
    e2eTrackersOpen?: number;
  }
}

type Trackers = { closed: boolean };

/** Takes the place of src/lib/tracking/landmarkers.ts: a video in which "A" is held up all along (see FakeTracker), or no hand when `e2eSign` is null. */
export async function loadTrackers(): Promise<Trackers> {
  await window.e2eTrackers;
  window.e2eTrackersOpen = (window.e2eTrackersOpen ?? 0) + 1;
  return { closed: false };
}
export function closeTrackers(trackers: Trackers) {
  if (!trackers.closed) window.e2eTrackersOpen!--;
  trackers.closed = true;
}

const point = (x: number, y: number): Point => ({ x, y, z: 0 });

export function detect(trackers: Trackers) {
  if (trackers.closed) throw new Error("These trackers are closed.");
  if (window.e2eBroken) {
    window.e2eBroken = false;
    trackers.closed = true; // it is of no use from then on
    throw new Error("INTERNAL: CalculatorGraph::Run() failed");
  }
  const rightHand = Array.from({ length: 21 }, () => point(0.5, 0.5));
  rightHand[9] = point(0.5, 0.4);
  const pose = Array.from({ length: 33 }, () => point(0.5, 0.5));
  pose[11] = point(0.6, 0.5);
  pose[12] = point(0.4, 0.5);
  return { rightHand: window.e2eSign === null ? undefined : rightHand, pose, hands: [] };
}
