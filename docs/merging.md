# Bringing the open pull requests together

Tried on 29 December 2026 with all of this branch (`feat/clip-management`) as it was at the end of that
day, then PR 33 (demonstrations, drawn from recorded takes) and PR 27 (hand tracking in workers), with
the changes below. All tests of the server and the web app, type-check and lint passed. Delete this
file once all are in. The conflict in `landmarkers.ts` came later: for that one type-check, lint and the unit
tests of the tracker were run.

**Order: 37, this branch, 33, 27.** This branch holds all of 37. The other orders end in the same
code, but 27 conflicts with `main` as it is, and merging it before 37 means resolving
`Translator.tsx` twice. A running installation can go straight to all of 37 and this branch: one
[update](../README.md#update) after both are merged. For 33 and 27, merge `main` into the pull request, make the changes below
there, and let CI run before merging it. There is no second Alembic head: neither has a migration.

## PR 33: no conflicts, two changes

Both in `web/src/components/demo/Mannequin.tsx`. Without them the browser tests fail.

- Lessons are in the HTML now, where nobody knows about reduced motion, so React finds another
  button than it expects (error 418). In place of the `playing` state:

  ```tsx
  const still = useSyncExternalStore(() => () => {}, prefersStillness, () => false);
  const [asked, setPlaying] = useState<boolean | null>(null);
  const playing = asked ?? !still;
  ```

- The row of buttons makes a small phone with large text scroll sideways: give it `flex-wrap`.

Then run `python -m app.seed` (the Docker image does it at every start).

## PR 27: four conflicts, one list

- `server/app/services/segmentation.py`: keep our lines, with its `STRIDE_SECONDS = 0.1` and the
  comment above it. **Not** its `WINDOW_SECONDS = 2.0` and `MIN_WINDOW_SECONDS = 1.0`: the window
  is the one second the model is trained on.
- `web/src/components/translate/DebugPanels.tsx`: keep both sets of imports. In its three new `<dt>`,
  `text-muted` for `opacity-70`.
- `web/src/components/translate/Translator.tsx`: `CameraTracker` stays imported from
  `@/components/camera/Camera`; add `import type { TrackingStats } from
  "@/components/camera/CameraTracker"`. Keep our `<CameraStage>` and add `onStats={onStats}` to the
  `<CameraTracker>` in it. The linter refuses the other import.
- `web/src/lib/tracking/landmarkers.ts`: take its side. Keep our `allOrNone`, above its `create`, and use it
  there for `Promise.all`, so that models are closed when another does not load.
- `web/src/lib/trackingAhead.ts`: the workers load `vision_wasm_module_internal.js` and `.wasm`.
  Put those names in the list, or 3 MB are fetched for nothing. In `trackingAhead.test.ts` the first
  test then has to load as a worker does:

  ```ts
  vi.mock("http://localhost/mediapipe/wasm/vision_wasm_module_internal.js", () => ({}));
  // in the test, for `await loadTrackers()`:
  vi.stubGlobal("self", { location: { origin: "http://localhost" } });
  await loadTrackers({ useModule: true });
  runtime.delete(""); // it loads the script itself, from the address above
  runtime.add("/mediapipe/wasm/vision_wasm_module_internal.js");
  ```

  The files are still asked for ahead and used by the workers, but a private window of Chromium then
  fetches the hand model twice on a first visit: workers take it from the cache, which does not keep it there.
- `CameraTracker.tsx` needs nothing: its messages and roles, which `Camera.tsx` and `cameraTrouble.ts` go
  by, are as they were.
- `HANDOFF.md` says "every 0.2 s" under T5. Twice the guesses cost about 45% more CPU
  (`docs/capacity.md`).

## The branch `palm-frame-x-units`: not a pull request yet, and one silent trap

It multiplies x and z by the picture's width / height (units of its height), so it needs no 4:3, and a retrained
model: the one in it was trained on the old units. Our correction (`web/src/lib/videoShape.ts`) then has to go.
**Git does not say so**: its line in `CameraTracker.tsx` merges without a conflict, and every upright picture would be
corrected twice.

- `web/src/components/camera/Camera.tsx`: in `seen`, `onFrame?.(frame)`, and no import of `inCameraShape`. Keep
  `keepSize` and the two `object-contain`: they are about what is seen.
- `VideoTranslator.tsx`: its side, `packFrame(result, video.videoWidth, video.videoHeight)`.
- Delete `videoShape.ts` and its test. In `e2e/upright.spec.ts`, `e2e/FakeTracker.tsx` has to pack as the tracker does.
- `FrameReplay.tsx` draws x as a share of the width: divide it by `shape`. Saved clips come in both units, so
  `/api/clips/{label}/{id}` has to say which, or to give one.
- Takes without `x_units` are taken for 4:3 in the old units when they are loaded. That is right for all takes saved
  with our correction, from any phone, so none has to be changed. But the branch sends `x_units` from `/record`
  alone: `/train` needs it as well, with a column in `training_samples` and in what `ml/pull_samples.py` writes, or
  each new take from there is stretched once too often.
- `ml/fingerspelling.py`, `ml/asl_signs.py` and `ml/letter_clips.py` are newer than the branch and make frames as of
  a 4:3 picture: convert those too (`to_height_units` with `LEGACY_ASPECT`).
- The server, the model and the web app go in together. A page that is still open sends the old units.

## Afterwards

Run everything under "Running and testing" in `HANDOFF.md`, and `python -m pytest
test_export_demos.py` in `ml/`. Then look at, on a real computer and a phone with a real camera:

- `/translate` with the debug panels, against `/translate?tracking=main`: frame rate, delay, and
  whether signs are read as well as before.
- A lesson, "Name the sign" and practice, with the demonstrations moving beside the running camera.
- The first attempt right after the camera starts: the body comes from a worker of its own, so the
  first frames can have hands and no body. What that costs is in `HANDOFF.md`, T2.
