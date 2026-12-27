/**
 * Fetches what the hand tracker needs (21 MB) into the browser's cache while the learner is still
 * on a page that leads to the camera. The tracker asks for the same addresses itself and finds
 * them there, or joins one that is still on its way.
 */

const MODELS = "https://storage.googleapis.com/mediapipe-models";

/**
 * What `loadTrackers` in lib/tracking/landmarkers.ts loads; trackingAhead.test.ts compares the two.
 * The hand model comes last because a private window does not keep a file that large, so that
 * fetching it ahead is for nothing there.
 */
export const TRACKING_FILES = [
  "/mediapipe/wasm/vision_wasm_internal.js",
  "/mediapipe/wasm/vision_wasm_internal.wasm",
  `${MODELS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
  `${MODELS}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`,
  `${MODELS}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
];

/** navigator.connection, which only Chromium has. `type` is on phones only. */
type Connection = { saveData?: boolean; effectiveType?: string; type?: string };

/**
 * Whether the connection can be used for something not asked for: not with data saver on, on a slow
 * connection or on mobile data. A phone or tablet that does not say what it is on (every iPhone)
 * may be on mobile data, so it is left alone too.
 */
export function mayFetchAhead(connection: Connection | undefined, touch: boolean): boolean {
  if (!connection) return !touch;
  return !connection.saveData && connection.effectiveType === "4g" && connection.type !== "cellular";
}

const allowed = () =>
  mayFetchAhead(
    (navigator as Navigator & { connection?: Connection }).connection,
    window.matchMedia("(pointer: coarse)").matches,
  );

let left = [...TRACKING_FILES];
/** One file at a time, also when another page goes on with it. */
let last = Promise.resolve();

/**
 * Fetches the files one after another, each once for as long as the tab is open. The function it
 * gives back stops that after the file on its way, which the camera page may be waiting for by then.
 */
export function fetchTrackingAhead(): () => void {
  let stopped = false;
  last = last.then(async () => {
    while (!stopped && left.length > 0 && allowed()) {
      const url = left.shift()!;
      try {
        // Not `request`, which gives up after a while and keeps the whole answer in memory.
        const res = await fetch(url, { priority: "low" });
        await res.body?.pipeTo(new WritableStream());
      } catch {
        return; // the tracker will ask again, and say so if it cannot be had
      }
    }
  });
  return () => {
    stopped = true;
  };
}

/** The camera is being shown: the tracker fetches the rest by itself, and nothing is needed ahead any more. */
export function trackingAsked() {
  left = [];
}
