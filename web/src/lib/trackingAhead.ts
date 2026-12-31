import { MODELS, OWN_MODELS } from "@/lib/trackingModels";

/**
 * Fetches what the hand tracker needs (17 MB, or 21 with Google's models) into the browser's cache while the learner is still
 * on a page that leads to the camera. The tracker asks for the same addresses itself and finds
 * them there, or joins one that is still on its way.
 */

/**
 * What `loadTrackers` in lib/tracking/landmarkers.ts loads, with about how many MB each is on its way;
 * trackingAhead.test.ts compares the two. The hand model comes last because a private window does not keep a
 * file that large, so that fetching it ahead is for nothing there.
 */
const FILES: [url: string, mb: number][] = [
  ["/mediapipe/wasm/vision_wasm_internal.js", 0.07],
  ["/mediapipe/wasm/vision_wasm_internal.wasm", 3.3],
  [`${MODELS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`, OWN_MODELS ? 3.3 : 3.8],
  [`${MODELS}/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task`, OWN_MODELS ? 4.9 : 5.8],
  [`${MODELS}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`, OWN_MODELS ? 5.8 : 7.8],
];
export const TRACKING_FILES = FILES.map(([url]) => url);
const sum = (files: typeof FILES) => files.reduce((mb, file) => mb + file[1], 0);
export const TRACKING_MB = sum(FILES);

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

/**
 * The camera is being shown, and nothing is needed ahead any more. The tracker itself asks for its program once the
 * camera runs, and for the models once that is compiled, so on a first visit all of it is asked for here.
 *
 * While the browser may still ask for the camera it goes by `allowed`, because the answer may be no.
 */
export async function trackingAsked() {
  const files = left;
  left = [];
  if (files.length === 0) return;
  const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
  if (!devices?.some((device) => device.kind === "videoinput")) return;
  // Not every browser knows this name.
  const camera = await navigator.permissions?.query({ name: "camera" as PermissionName }).catch(() => undefined);
  if (camera?.state === "granted" || (camera?.state !== "denied" && allowed())) void preloadAll(files);
  else camera?.addEventListener("change", () => camera.state === "granted" && void preloadAll(files), { once: true });
}

/**
 * The small one first: when the browser had it, it has the others too, and reading them all at once would hold up the
 * camera. The others side by side: one that waits for the program is asked for late, as the page is busy starting that.
 * But the program is to come first, or on a slow line nothing at all is there for minutes.
 */
async function preloadAll([first, ...others]: string[]) {
  await preload(first);
  if (first !== TRACKING_FILES[0] || !hadAlready(first)) others.forEach((href, i) => preload(href, i > 0));
}

/** Whether the last answer about a file of our own was less than the file itself: from the cache, or that it still holds. */
function hadAlready(url: string) {
  const [timing] = performance.getEntriesByName(new URL(url, window.location.href).href).slice(-1);
  return timing instanceof PerformanceResourceTiming && timing.transferSize < timing.encodedBodySize;
}

/**
 * Resolves once the file is there. If it never is, the tracker will ask again and say so. Not `fetch`: a preload is
 * handed on from memory, while a private window would fetch the hand model again.
 */
function preload(href: string, later = false) {
  const link = document.createElement("link");
  const fetchPriority = later ? "low" : "auto";
  Object.assign(link, { rel: "preload", as: href.endsWith(".js") ? "script" : "fetch", crossOrigin: "anonymous", fetchPriority, href });
  document.head.append(link);
  return new Promise((resolve) => link.addEventListener("load", resolve, { once: true }));
}

/**
 * Whether all of a file has come. One that broke off halfway is reported just the same, with what there was of it.
 * Of Google's the browser does not say how much came: 0.
 */
const isWhole = ({ encodedBodySize = 0 }: { encodedBodySize?: number }, mb: number) =>
  encodedBodySize === 0 || encodedBodySize > 0.8e6 * mb; // the Docker image has them smaller

/**
 * Calls `told` with how many MB of the tracker have come, now and as each file is there, the cache included. By whole
 * files, because the browser does not say how much of one on its way it has. Returns what ends it.
 */
export function watchTracking(told: (mb: number) => void): () => void {
  const there = new Set<string>();
  const observer = new PerformanceObserver((list) => {
    for (const file of list.getEntries() as PerformanceResourceTiming[]) {
      const known = FILES.find(([url]) => new URL(url, window.location.href).href === file.name);
      const { responseStatus = 200 } = file;
      if (known && responseStatus >= 200 && responseStatus < 400 && isWhole(file, known[1])) there.add(known[0]); // 0 when it never came
    }
    told(sum(FILES.filter(([url]) => there.has(url))));
  });
  observer.observe({ type: "resource", buffered: true });
  return () => observer.disconnect();
}
