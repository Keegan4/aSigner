# Bringing the open pull requests together

Tried on 30 December 2026 in this order, last with commit `188f07a`. What has to be changed by hand is in the patches in
[`merging/`](merging). Delete this file and that folder once all are in.

| Order | Pull request | What it brings | What it touches | Conflicts | Afterwards |
|---|---|---|---|---|---|
| 1 | **38** (holds all of 37) | The app as described in `HANDOFF.md` | `server`, `web`, `docs`, `deploy`, a little of `ml` | None | |
| 2 | **33** `mannequin-demos` | Drawn demonstrations | `web`: `demo/`, `Shell.tsx`, `public/demos`; `lessons.yaml`; `ml/export_demos.py` | None | [`33.patch`](merging/33.patch) |
| 3 | **27** `feat/parallel-tracking` | Hand tracking beside the page, twice the guesses | `web`: `CameraTracker.tsx`, `lib/tracking`, `Translator.tsx`, `DebugPanels.tsx`; `segmentation.py` | 4 files | [`27.patch`](merging/27.patch) |
| 4, or sooner | **31** `ml/masked-landmark-pretraining` | Pretraining without labels | `ml/pretrain.py`, `train.py`, new files | 1 file | [`31.patch`](merging/31.patch) |
| after 31 | **30** `ml/hand-graph-conv` | A graph convolution, off by default | `ml/pretrain.py`, `train.py`, `ablate.py`, `docs/figures` | 3 files | [`30.patch`](merging/30.patch) |
| never | **28** `ml/asl-signs-pretraining` | Pretraining on asl-signs | the same files of `ml` | 4 files | Close it, see below |

None adds a migration. 31 and 30 leave the app as it is.

## 1. Pull request 38

1. On GitHub, change its base from 37's branch to `main`. No CI run follows, and none is needed while `main` is still at
   `bf3e2af`: the files are those that CI last tested.
2. Merge it with **"Create a merge commit"**. GitHub then counts 37 as merged too. Do not squash 37 and merge 38
   after it: that gives over 130 conflicts.
3. [Update](../README.md#update) the installation.

## 2. to 5. The others, one at a time

For each, with its branch and its patch (27 as the example), and only after the one before it is in `main`:

```bash
git fetch origin && git switch feat/parallel-tracking && git pull
git merge -X theirs origin/main        # where both changed the same lines, main's are taken
git apply docs/merging/27.patch        # and what is needed of the pull request is put back
git commit -am "Fit in with main"
```

Between the last two the code does not work, so do not push there. Run the checks below, push, let CI run and merge.
If `git apply` refuses, `main` has changed since: `git apply --3way` puts what does not fit between conflict markers.

**33.** Without the patch browser tests fail. `Mannequin.tsx`: lessons are in the HTML, where nobody knows about reduced
motion, so the first button must not depend on it; the buttons must wrap on a small phone with large text. Two tests: with
demonstrations there is a second quiz to start, and drawing them for each moment of a clock moved on takes too long.
Without Docker, run `python -m app.seed` afterwards.

**27.** What the patch does, so that it can be reviewed:

- Resolves the four conflicts. In `segmentation.py` only `STRIDE_SECONDS = 0.1` is taken: the window stays the one second
  that the model knows, not 27's two. `landmarkers.ts` is 27's with our `MODELS` and `allOrNone`.
- Three things that no conflict and no browser test shows:
  - The workers load other files (`vision_wasm_module_internal`), which `trackingAhead.ts` has to name, or 3 MB are
    fetched for nothing. Taking 27's `landmarkers.ts` whole would load the models from Google again. A unit test notices both.
  - The page is not told what its workers fetch: on a second visit it said "17 MB to load" of a tracker that was there
    already. Now they tell it.
  - The body came 4 s later than the hands (software drawing; less on a real graphics chip), and signs are often misread
    without one. Now the first frame waits for it, and a body that can no longer be tracked counts as not seen.

**31, 30.** Besides the conflicts, the patches add `--init` and `--graph-conv` to what an interrupted `pretrain.py` compares
before it goes on. Without that, it would silently go on with a run that began in another way. The one for 31 also gives
`pretrain_masked.py` the letters. The one for 30 needs 31 in `main`.

**28.** `main` has had a later version since November: the same data, whole signers held out, `x` put right.
Only `--freeze-backbone` in `train.py` is not there. If it is wanted, take that alone.

## Checks

```bash
(cd server && python -m pytest -q)
(cd web && npm install && npx next typegen && npx tsc --noEmit && npm run lint && npm test && npm run build && npm run e2e)
(cd ml && python -m pytest -q)         # after 33, 31 and 30
grep -rl storage.googleapis web/.next/static   # after 27: nothing, if npm install could fetch the models
```

After 27, on a computer and a phone with a real camera, untested here:

- `/translate` with the debug panels, against `/translate?tracking=main`: "Tracking" says "workers", and frame rate and
  latency are better, not worse. Each worker draws on the graphics chip for itself; with software drawing it was no faster.
- A first attempt right after the camera starts, and a second visit.
- A lesson and practice, with a demonstration moving beside the camera.

## Is 27 worth it?

| Measured on 30 December, medians with the range | Without 27 | With 27 |
|---|---|---|
| Runs of 5 in which one server process kept up (frames waited 20 ms or less) with 64 / 80 / 96 / 112 people | 5 / 5 / 5 / 3 | 4 / 2 / 0 / 0 |
| How long frames waited with 96 people | 10 (6-12) ms | 880 (25-1,347) ms |
| Processor of the server at 64 and 80 people | 0.98 (0.91-1.16), 1.25 (1.11-1.41) cores | 1.45 (1.40-1.72), 2.00 (1.74-2.17) cores |
| The page's main thread, slowed 4 times, busy (6 runs) | 100% | 21 (20-22)% |
| Its work for each tracked frame | 538 (492-584) ms | 122 (103-143) ms |
| Longest time in which the page could not react | 1.3 (1.1-1.5) s | 0.08 (0.07-0.09) s |
| Frames tracked a second, with software drawing | 1.9 (1.7-2.0) | 1.8 (1.5-1.9) |
| Letters read of 270 in a row, 1 / 0.7 / 0.5 s each | 263 / 230 / 164 | 267 / 260 / 229 |
| Recorded clips in which another sign was read, of 550 | 7 | 19 |

So about 65 people for each process instead of 100. The page's figures are from headless Chromium without a graphics chip,
and the slowing does not reach the workers: they do not say how fast a phone tracks.

The rows about people and letters come from guessing twice as often. To have the workers without that:

```bash
git apply --exclude=server/app/services/segmentation.py --exclude=HANDOFF.md docs/merging/27.patch
```

What is worse: a tracker that breaks is started again after 4 s and not at once, and before the first
frame only "This is taking long" says so, a minute after its files are there.

## The branch `palm-frame-x-units`: not a pull request, and one silent trap

After 27 it conflicts in 13 files, `CameraTracker.tsx` among them; no more was tried.

It multiplies x and z by the picture's width / height, so it needs no 4:3, and a retrained model: the one in it was trained
on the old units. Our correction (`web/src/lib/videoShape.ts`) then has to go. **Git does not say so**, and every upright
picture would be corrected twice.

- `Camera.tsx`: in `seen`, `onFrame?.(frame)`, and no import of `inCameraShape`. Keep `keepSize` and the two `object-contain`.
- `CameraTracker.tsx`, in `show`: `packFrame(result, video.videoWidth, video.videoHeight)`. `VideoTranslator.tsx`: the same.
- Delete `videoShape.ts` and its test. In `e2e/upright.spec.ts`, `e2e/FakeTracker.tsx` has to pack as the tracker does.
- `FrameReplay.tsx` draws x as a share of the width: divide it by `shape`. Saved clips come in both units, so
  `/api/clips/{label}/{id}` has to say which, or to give one. So do the demonstrations of 33.
- Takes without `x_units` are taken for 4:3 in the old units when they are loaded, which is right for all saved with our
  correction. But the branch sends `x_units` from `/record` alone: `/train` needs it as well, with a column in
  `training_samples` and in what `ml/pull_samples.py` writes, or each new take from there is stretched once too often.
- `ml/fingerspelling.py`, `ml/asl_signs.py` and `ml/letter_clips.py` are newer than the branch and make frames as of
  a 4:3 picture: convert those too (`to_height_units` with `LEGACY_ASPECT`).
- The server, the model and the web app go in together. A page that is still open sends the old units.
