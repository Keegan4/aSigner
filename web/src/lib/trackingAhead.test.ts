import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";

import { expect, it, vi } from "vitest";

import { loadTrackers } from "./tracking/landmarkers";
import { mayFetchAhead, TRACKING_FILES, watchTracking } from "./trackingAhead";

const models = vi.hoisted(() => [] as string[]);
const runtime = vi.hoisted(() => new Set<string>());
// As built where the models could be fetched, or the test would not notice a tracker that still loads Google's.
vi.hoisted(() => vi.stubEnv("NEXT_PUBLIC_OWN_MODELS", "1"));

/** MediaPipe's own choice of runtime files, but models that are only noted. */
vi.mock("@mediapipe/tasks-vision", async (original) => {
  const { FilesetResolver } = await original<typeof import("@mediapipe/tasks-vision")>();
  const landmarker = {
    createFromOptions: async (
      files: { wasmLoaderPath: string; wasmBinaryPath: string },
      { baseOptions }: { baseOptions: { modelAssetPath: string } },
    ) => {
      runtime.add(files.wasmLoaderPath).add(files.wasmBinaryPath);
      models.push(baseOptions.modelAssetPath);
    },
  };
  return { FilesetResolver, HandLandmarker: landmarker, PoseLandmarker: landmarker, FaceLandmarker: landmarker };
});

it("fetches ahead exactly what the tracker then loads", async () => {
  await loadTrackers();
  expect([...runtime, ...models].sort()).toEqual([...TRACKING_FILES].sort());
});

it("knows of every file the tracking code names", () => {
  const folder = new URL("./tracking/", import.meta.url);
  const code = readdirSync(folder).map((name) => readFileSync(new URL(name, folder), "utf8"));
  const named = code.join("\n").match(/[\w-]+\.(task|wasm)\b/g) ?? [];
  expect(named).not.toEqual([]);
  expect(TRACKING_FILES.map((url) => basename(url))).toEqual(expect.arrayContaining(named));
});

it.each([
  ["a computer on a fast connection", { saveData: false, effectiveType: "4g" }, false, true],
  ["a phone on Wi-Fi", { saveData: false, effectiveType: "4g", type: "wifi" }, true, true],
  ["a phone on mobile data", { saveData: false, effectiveType: "4g", type: "cellular" }, true, false],
  ["data saver", { saveData: true, effectiveType: "4g" }, false, false],
  ["a slow connection", { saveData: false, effectiveType: "3g" }, false, false],
  ["a computer whose browser does not say", undefined, false, true],
  ["a phone whose browser does not say", undefined, true, false],
])("on %s", (_, connection, touch, may) => {
  expect(mayFetchAhead(connection, touch)).toBe(may);
});

it("does not count a file that broke off halfway", () => {
  let tell: (files: object[]) => void = () => {};
  vi.stubGlobal("window", { location: { href: "https://example.org/check" } });
  vi.stubGlobal(
    "PerformanceObserver",
    class {
      constructor(told: (list: { getEntries: () => object[] }) => void) {
        tell = (files) => told({ getEntries: () => files });
      }
      observe() {}
      disconnect() {}
    },
  );
  const told: number[] = [];
  const stop = watchTracking((mb) => told.push(mb));
  const wasm = { name: `https://example.org${TRACKING_FILES[1]}`, responseStatus: 200 };
  tell([{ ...wasm, encodedBodySize: 1_900_000 }]);
  tell([{ ...wasm, encodedBodySize: 3_290_101 }]);
  stop();
  vi.unstubAllGlobals();
  expect(told).toEqual([0, 3.3]);
});
