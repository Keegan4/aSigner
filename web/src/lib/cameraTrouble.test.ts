import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import { cameraTrouble, DENIED, NONE_FOUND, NOT_ALLOWED_HERE, NOT_STARTED, STOPPED } from "./cameraTrouble";

it("knows what CameraTracker says", () => {
  const code = readFileSync(new URL("../components/camera/CameraTracker.tsx", import.meta.url), "utf8");
  for (const words of [DENIED, NONE_FOUND, NOT_STARTED, NOT_ALLOWED_HERE, STOPPED]) expect(code).toContain(words);
  expect(code).toContain('role={status === "error" ? "alert" : "status"}'); // which Camera.tsx looks for
});

it.each([
  [`!${DENIED} Allow camera access for this site and reload.`, /^The camera is not allowed for this site\./],
  [`!${NONE_FOUND}`, /^No camera was found\./],
  [`!${NOT_STARTED}${NOT_ALLOWED_HERE}`, /open it in Safari or Chrome instead\.$/],
  // Chromium, Firefox and Safari for a camera that is in use.
  [`!${NOT_STARTED}Could not start video source`, /may be using it/],
  [`!${NOT_STARTED}Device in use`, /may be using it/],
  [`!${NOT_STARTED}Failed to allocate videosource`, /may be using it/],
  [`!${NOT_STARTED}Starting videoinput failed`, /may be using it/],
  // And for a download that failed; the last is a script.
  [`!${NOT_STARTED}Failed to fetch`, /^The hand tracker could not be downloaded\./],
  [`!${NOT_STARTED}Failed to fetch model: https://example.org/device.task (404)`, /could not be downloaded/],
  [`!${NOT_STARTED}NetworkError when attempting to fetch resource.`, /could not be downloaded/],
  [`!${NOT_STARTED}Load failed`, /could not be downloaded/],
  [`!${NOT_STARTED}[object Event]`, /could not be downloaded/],
  [`!${NOT_STARTED}kGpuService`, /^The camera view could not be started \(kGpuService\)\./],
  ["", /^The camera view could not be started\. Try again/],
])("puts %j into plain words", (said, words) => {
  const { text } = cameraTrouble(said);
  expect(text).toMatch(words);
  expect(text).not.toContain("reload");
});

it("tells a refusal, after which the browser is not to be asked again by itself", () => {
  expect(cameraTrouble(DENIED).refused).toBe(true);
  expect(cameraTrouble(NONE_FOUND).refused).toBeFalsy();
});

it("tells a download that failed, which is begun again by itself, from a camera that is in use", () => {
  expect(cameraTrouble(`!${NOT_STARTED}Failed to fetch`).lost).toBe(true);
  expect(cameraTrouble(`!${NOT_STARTED}Could not start video source`).lost).toBeFalsy();
});
