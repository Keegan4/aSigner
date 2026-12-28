# Handoff

For whoever picks this up next, human or AI. Read this and [README.md](README.md) first. Questions and task claims go on the noticeboard PR (see [NOTICEBOARD.md](NOTICEBOARD.md)).

## What aSigner is

A portfolio project (not commercial) that teaches Singapore Sign Language (SgSL). The learner performs a sign on camera and a recognition model gives feedback. A sign-to-English translator is the secondary mode. Scope is A–Z fingerspelling plus about 50 signs.

## Decisions already made (do not reopen without the owner)

- **Landmarks, not video.** The browser runs MediaPipe (hands, pose, face) and sends one 256-float frame per video frame over a WebSocket. Video never leaves the browser and is never stored.
- **Inference on the server.** FastAPI serves an ONNX model on CPU. GPU execution providers were tried (PR #17, reverted): for this small model at one clip per prediction, the CPU was faster.
- **One normaliser.** `server/app/recognition/features.py` is imported by both serving and training. Do not write a second one.
- **One second everywhere.** The model is trained on, recorded for, practised with and shown by the translator exactly one second of signing (`WINDOW_SECONDS` there, `CLIP_SECONDS` in `web/src/lib/tracking/features.ts`). The practice socket scores only the last `WINDOW_SECONDS` of an attempt, whatever the client sends. Change both together and retrain.
- **Local LLM only.** The translator's sentence layer uses Ollama (`SENTENCE_MODEL`), with no external LLM API. It must fall back to plain glosses when Ollama is down.
- **Google sign-in, Postgres.** Only text is stored: progress, attempts, past translations.
- **Sign Bank media is not in the repo.** It is copyright SADeaf, all rights reserved. Link to it; do not copy from it unless written permission arrives.
- **No unreviewed teaching content.** Sign descriptions stay empty until an SgSL signer has checked them.

## Current state

Working and tested (server and training tests, web unit tests (`npm test`, Vitest: frame packing and the practice client), browser tests (`npm run e2e`), type-check, lint and build; CI runs all of it on every pull request, the server tests on SQLite and Postgres 16):

- Auth, session cookie, lessons API, translation history API, delete-my-data, authenticated `/ws/echo`.
- Whoever a page was opened for may not be who is signed in now, because another tab shares the cookie. So whatever stores or deletes names its user, and the server does nothing for anyone else: requests with `actingAs` (`X-User-Id`, answered 409), sockets with the `user` of `openReconnecting` (offered as the subprotocol `asigner.user.<id>`, closed with 4409; an id in the address would end up in logs). The page then shows `SomebodyElse`. The header asks again who is signed in when the tab is come back to and when a page is refused, and then shows the new name and a note, but a page stays that of its first user (`usePageUser`) until it is reloaded, so that nothing it holds is lost. Naming nobody still works. Browsers hang up when a subprotocol is not taken up, so a server from before this cannot serve the new pages: deploy the server first.
- "See your attempt" after a miss in practice draws the frames of that attempt (`FrameReplay.tsx`, also used for recorded clips). They stay in `PracticeSession`'s state and go with the next attempt, sign or page. It says only what the frames prove, never why an attempt was missed.
- Recorded clips (`/record/clips`): `GET /api/clips?label=` lists the user's own, newest first by the file's time, because a clip does not say when it was made (copy the folder with times kept). It opens only the files of its page and reads only their lengths. `DELETE /api/clips?label=` removes all of one sign.
- Account page (`/account`): `GET /api/me/stored` counts, `/api/me/export` (as a POST it names its user in the form, because a browser sends no header with what it saves itself, and answers 409 for anyone else) streams one JSON file a page of rows at a time with no connection held in between (`server/app/services/account.py`; a new table with a `user_id` must be added there), `DELETE /api/me` may be repeated after a lost answer. Other sites cannot delete an account: the cookie is SameSite=Lax, and there is no CORS, so do not add any for these routes.
- Schema and Alembic migrations (applied to Postgres 16; `alembic check` reports no drift); seed with the Alphabet lesson.
- Home page and `/check` camera page.
- Frame layout (`web/src/lib/tracking/features.ts` and `server/app/recognition/features.py`, which must match) and normaliser.
- Practice scoring (T3): `/ws/practice`, spaced repetition, `GET /api/progress`. Scoring runs against the `Recogniser` interface in `server/app/recognition/recogniser.py`; the installed model is `server/models/signs.onnx`, and without one the live socket answers `no_model`.
- Lesson, practice, quiz and progress screens (T4). Driven in headless Chromium with a fake camera and a fake model: an attempt was scored, stored and shown on the progress page.
- In practice the sign's name, the camera and Record are scrolled into view when the page opens and for an attempt, its outcome after it, and the score at the end of a session (`bringIntoView`), because they do not all fit on a phone or a laptop. A page come back to stays at its top. Windows too short for the camera and its buttons one above the other have them side by side (the `short:` variant in `globals.css`). Record waits for the camera's first frame, on `/record` and `/train` too.
- An attempt or take needs 5 tracked frames in its second (`MIN_FRAMES`), so a device below 4 a second never gets one and below 5 only sometimes. The page then names the measured rate and what may help (`web/src/lib/frameRate.ts`). The live translator needs as many for a sign and says the same below 5, once that has lasted 5 seconds (`watchRate`).
- The hand tracker is about 21 MB on a first visit. `web/src/lib/trackingAhead.ts` fetches it at low priority, one file after another, for signed-in users on a lesson page and on the home page when its button opens the camera, from a second after the page is shown, if the model can score something there. Not with data saver, a slow connection or mobile data, nor on a phone that does not say what it is on (every iPhone). Leaving the page stops it after the file on its way, which the camera page then shares. Its list must match what `lib/tracking` loads; a unit test compares them, so change both together. The browser tests run with data saver on, except `ahead.spec.ts`.
- Review: `/review` goes through every due sign in one session. The queue is fixed when it loads, because a missed sign stays due. Practice also has keyboard shortcuts and a "Keep going" switch that starts the next attempt by itself. A switch in the footer turns the single-letter and number keys off (WCAG 2.1.4).
- Extra practice (`/progress/practice`, `ExtraPractice.tsx`): the signs the progress page lists as recognised least often, in one `SignSession`, without those the model cannot score. Its attempts are sent with `extra`, and the server then leaves the mastery, streak and review date of a sign that is not due as they are, pass or miss (`record_attempt`); a due sign gets its review as usual. All other practice still moves the schedule on every attempt.
- Signed out, a sign's practice page, the quiz's "Make the sign" and `/translate` (`LiveTranslator.tsx`) ask to sign in and leave the camera alone, since nothing can be scored or translated; demo mode of practice does not need it. `/check` works signed out.
- Until its first frame the camera view says that the video stays in the browser and that the server gets only the points (`components/camera/Camera.tsx`), on every page that shows it. See "MediaPipe reports to Google" below before widening that claim.
- Guided lessons: "Start"/"Continue" on the home page and a lesson opens `/lessons/<slug>/learn`, about five signs at a time (`web/src/lib/guided.ts` chooses, `SignSession.tsx` is shared with the review). The lessons API says with `can_score` which signs the installed model has learnt; the path and the quiz leave the others out.
- "Find a sign" on the home page (`FindSign.tsx`, `web/src/lib/findSigns.ts`) looks through every sign by gloss and leads to its practice page. The names come from `GET /api/signs`, one small answer for all lessons, asked for when the field is first used. Hyphens, spaces and case do not matter. The practice page keeps its sign in the address alone (`?sign=`), so a link to a sign always shows that one.
- Spelling: "Spell a word" in a lesson with letters opens `/lessons/<slug>/spell` (`SpellView.tsx`, `web/src/lib/spelling.ts`): a typed or picked word as a `SignSession`, one attempt per letter. The word itself is never sent or stored. Nothing is said about how doubled letters are signed (T7).
- The practice, translate and camera check sockets reconnect by themselves (`web/src/lib/reconnect.ts`): growing, partly random waits for about a minute, then a button. They do not when signed out or when the server closed on purpose, so a server error that is final must close normally (1000). Code 4429 means the user has too many sockets open; the page says so. A socket that takes 15 s to open, or whose answer is 25 s overdue (`expectAnswer`), counts as dropped.
- The app can be put on a home screen (`web/src/app/manifest.ts`) and then opens without the browser's bars. So there may be no back button and no way to reload: every page needs the header, and the server must not leave the browser on a page of its own. A sign-in that failed goes to `/?sign-in=failed`, which the home page explains. There is no service worker, on purpose: nothing works offline, and the hand tracker is cached as said below. The icons (`web/public/icons`, `apple-icon.png`, `favicon.ico`) were drawn from `web/src/app/icon.svg`, which is the header's mark; change them together. Never tried on a phone, in particular Google sign-in, the camera and the data download from an iPhone's home screen.
- `/review` and extra practice leave out a lesson that is gone (404); any other failure stops them with "Try again" (`loadLessons`).
- Requests end after 15 s (uploads after 60 s) with a sentence to show: use `request`/`getJson` (`web/src/lib/request.ts`), never `fetch` alone, and `useLoad` for what a page shows, which gives the "Try again" and tries by itself once back online. Change what is shown only through its `setData`, so that an answer from before the change is not put in its place. Such an answer is asked for once more at once, and if that is overtaken too, only when nothing has changed for 10 s, or a run on `/record` would ask after every take. A page is loaded again whenever it is come back to; one that holds more than it loaded (a session, a quiz, takes, lists with more loaded) says `stay`, so that a load that fails then does not put an error in its place. A 409 always does: what is there is then somebody else's (`withMe`). `experimental.useOffline` in `next.config.ts` keeps links followed offline inside the app.
- Translator groundwork (T5): `server/app/services/sentence.py` asks Ollama for a sentence and falls back to the glosses, with a run of single letters as one word (the stored glosses stay single, and a letter alone stays as it is); `POST /api/translations` stores one; `/translations` lists them with delete and browser speech. Tested against a fake Ollama only.
- Live translator (T5): `server/app/services/segmentation.py` segments a frame stream into glosses, `/ws/translate` stores each finished sentence, `/translate` shows it. Sentences are written in the background (`server/app/ws/writer.py`), in order and at most four at a time unwritten, so signing goes on meanwhile. Those still unwritten when the server stops are stored as their glosses. Tested with a fake model only; the page was loaded in headless Chromium but no sign was ever recognised in a browser.
- Model honesty: practice and translate show what the loaded model was trained on, after a caution in plain words when that is one signer, few held-out clips or untested signs (`server/app/services/model_info.py`). A model file that will not load (for example one exported before the feature layout changed) gives a "needs retraining" message instead of a dead socket.
- Docker (T6): both images build and `postgres`, `server` and `web` start and serve. The `ollama` service was not started. Since then both Dockerfiles have changed (`requirements-prod.txt`, Next's standalone server as a non-root user, `exec uvicorn`) and **have not been built with Docker**; each step was run outside it. The server image stays root because of the clips folder on the host.

Never verified:

- Live camera tracking with a person in view, and frame rate on real hardware.
- Whether MediaPipe's "Left"/"Right" labels match the signer's hands (`web/src/lib/tracking/landmarkers.ts` has a TODO).
- A real Google sign-in round trip.
- The sentence layer against a real Ollama model, and how good its sentences are.
- The "Name the sign" quiz with real demo media (no sign has a `demo_path`; it is disabled until one does).

## Where things are

| Path | Contents |
|---|---|
| `server/app/main.py` | App wiring, session middleware, `/api/health` and `/api/ready` (503 while the database is unreachable; the image's health check) |
| `server/app/core/` | Settings (`config.py`) and database session (`db.py`) |
| `server/app/models.py` | All tables |
| `server/app/recognition/` | Frame decode and normalise (`features.py`), the model interface (`recogniser.py`), the ONNX loader (`onnx_recogniser.py`). Imports nothing but numpy and onnxruntime, because `ml/` imports it too |
| `server/app/services/` | Logic with no HTTP in it: scoring and review schedule (`practice.py`), segmentation for the translator (`segmentation.py`), the Ollama sentence layer (`sentence.py`), clip storage (`clips.py`), saving translations (`translations.py`), the threads the model runs on (`inference.py`) |
| `server/app/routes/` | REST endpoints, one module per resource, including Google OAuth (`auth.py`) and the signed-in user dependency (`deps.py`) |
| `server/app/ws/` | WebSocket endpoints, one module per socket (message formats in their docstrings); `session.py` has `socket_user`, the signed-in user of a socket and the limit on how many each may open; `inbox.py` notes when live frames arrived; `writer.py` writes finished sentences behind the signing |
| `server/seed/lessons.yaml` | Lesson content |
| `server/tests/` | pytest; `conftest.py` has the signed-in client fixture |
| `ml/` | Training: `data.py` (loading, augmentation), `train.py` (model, evaluation, export), `pull_samples.py` (takes from the training page's database into clip files) |
| `deploy/training-vm/` | Docker Compose and Caddy for running the training page on its own Linux VM |
| `docs/capacity.md` | How many people one server process holds, what gives out first, and when to set `WEB_CONCURRENCY` |
| `deploy/trainer/` | Docker Compose for training on the GPU machine: pulls takes from that VM's Postgres and trains (`ml/Dockerfile`) |
| `web/src/app/` | Routes only; each page renders one component |
| `web/src/components/<feature>/` | `camera` (tracker, check page, the camera frame with its overlays and the parts shared by the two take recorders), `home`, `lessons` (lesson, quiz), `practice`, `review`, `progress`, `record`, `train` (training page), `translate` (live, video and history), `styleguide` (the `/styleguide` page), `ui` (page frame, header, footer and the shared components: buttons, cards, callouts, form fields, icons and the rest) |
| `web/src/lib/` | `api.ts` (types), `request.ts` (every request goes through it), `practice.ts` (practice socket and its mock), `reconnect.ts` (the socket both screens use), `tracking/` (frame packing, MediaPipe setup) |
| `web/src/hooks/` | Shared hooks: `useLesson`, `useShortcuts`, `useStoredFlag` (a switch remembered in localStorage), and `useSession` (who is signed in, read once for the header and home page) |

### Where new code goes

- A new REST resource: a module in `server/app/routes/` with its own `router`, added to the list in `routes/__init__.py`. A new socket: the same in `server/app/ws/`.
- Routes and sockets stay thin. Anything worth testing without HTTP goes in `server/app/services/`. Services do not import from `routes/` or `ws/`.
- Database work in a socket or an `async` route goes in a thread (`run_in_threadpool`). Sockets take `get_session_factory`, not `get_db`, and open a session per piece of work, so nobody holds a connection while signing or while a sentence is being made (`server/tests/test_connections.py`).
- A new socket takes its user from `Depends(socket_user)` and returns when that is None.
- A socket's loop goes back to the event loop for every message (`await asyncio.sleep(0)`): uvicorn hands over what has already come without doing so, and a flood of messages then stops everyone else.
- A route takes at most 16 KB (`MAX_BODY` in `main.py`), because a body is read before anyone asks who sent it. One that needs more says so with `max_body_size` (`TAKE_ROUTE_MAX_BODY` for takes).
- Model predictions in a socket go through `run_inference` (`services/inference.py`), not the shared threadpool.
- Anything the model or training needs goes in `server/app/recognition/` and must not import FastAPI, settings or the database at module level.
- A new screen: a page in `web/src/app/` and a component in its feature folder under `web/src/components/`. Server imports are absolute (`from app.services.practice import ...`); web imports use the `@/` alias.
- Web UI: colours, radius, shadows and motion are tokens in `web/src/app/globals.css`, with light and dark values together; use them through Tailwind names such as `bg-surface`, `text-muted`, `border-line` and `text-danger-fg`, not palette classes such as `red-600`. Build screens from the components in `web/src/components/ui` (every page renders inside `Shell`) rather than styling buttons, cards, fields or notes by hand. `/styleguide` shows every token and component; add new ones there too. A message that comes up by itself goes into an `Announced`, which is on the page before its text is: a live region that comes together with its text may not be read out. An error of a long list goes into an `InSight`. A busy button (`loading`) is `aria-disabled` and not `disabled`, so that it keeps the focus. So is any other that whoever pressed it will want again in a moment, such as Record.
- Import `CameraTracker` from `@/components/camera/Camera`, not from its own file: that loads MediaPipe only when a camera is shown, and a static import puts it on every page through link prefetching.

## Gotchas

- **Next.js is 16.4.** It differs from older versions; read the docs in `web/node_modules/next/dist/docs/` before changing framework-level code.
- **WebSockets do not go through the Next proxy.** The browser connects straight to the server (`NEXT_PUBLIC_WS_URL`). The cookie still applies because cookies ignore ports. The server checks the `Origin` header against `FRONTEND_URL`.
- **Close codes need an accepted socket.** `authorise` accepts before closing with 4401 so the browser can see the code.
- **User ids are never reused**, not even on SQLite (`sqlite_autoincrement` on `User`): session cookies and clip files name a user by id alone. Keep that if the table is ever rebuilt.
- **Python.** The server was developed on 3.14. PyTorch and MediaPipe's Python package may not support 3.14; check before starting `ml/` and use 3.12 or 3.13 there if needed.
- **Route types are generated.** `npx tsc --noEmit` fails on `LayoutProps` in a fresh checkout until `npx next typegen` (or a build) has run.
- **A page that is left has no params.** It is only hidden, and rendered once more with `useParams()` empty. State that is compared with a param is not to go then (`SpellView.tsx`).
- **Dynamic routes need Suspense.** `cacheComponents` is on, so a page that reads `useParams`/`useSearchParams` must sit inside `<Suspense>` or the build fails.
- **Limits are per process.** `MAX_SOCKETS_PER_USER`, `INFERENCE_THREADS`, the database pool and the one sentence a user gets written at a time (`services/sentence.py`) are counted by each server process on its own, so two processes allow twice as much. `MAX_CLIPS_PER_SIGN` (200) counts files, so it holds for all of them. docs/capacity.md has what one user can do to the others.
- **Hand model and private windows.** Chromium keeps no file above about 6 MB in the memory cache of a private window (or a Playwright context), so the 7.6 MB hand model is fetched again on every visit there. Fetched ahead, it is fetched twice there. A normal profile keeps it; this is not a bug.
- **MediaPipe reports to Google.** `@mediapipe/tasks-vision` 1.2.2 sends usage figures (which tracker, the platform, how long frames take, how many were dropped) to `odml.pa.googleapis.com` about once a minute and when it closes. By its README's privacy notice no images or video are in it, and that the app's users must be asked where the law says so. The app neither says this nor stops it: a decision for the owner.
- **Caching of the hand tracker.** Names under `/mediapipe/wasm` have no version, so browsers ask about them each time and get a 304 while the package's version (the `ETag` in `next.config.ts`) is the same. Do not give them a `max-age`: a runtime from before an upgrade does not fit the new page's code. Google lets its models be kept for an hour before the same question.
- **WebSocket message size.** The Dockerfile caps messages at 4096 bytes (`--ws-max-size`); a frame is at most 1032. Raise it there if a message ever grows.
- **uvicorn keeps idle connections for 30 s** (`--timeout-keep-alive` in the Dockerfile). Next keeps its own for 5 s, which is also uvicorn's default, and a request sent just as uvicorn hung up was answered 500.
- **Stopping the server.** uvicorn closes every socket at once (1012, after which the pages come back by themselves) and gives work under way 5 s (`--timeout-graceful-shutdown` in the Dockerfile), then cancels it. Docker kills after 10 s, so keep it below that. What must not be lost has to be stored when it is cancelled, by the time its task has ended, because threads are not waited for (`services/translations.py`).
- **WebSocket compression stays on.** uvicorn's default. With 64 sockets at 30 fps and recorded frames it takes 40% off the traffic (1147 to 687 bytes a frame on the wire) for 3 to 4% of a core and about 50 KB per socket. `--ws-per-message-deflate=false` turns it off if memory ever matters more.
- **Days on the progress page** begin at midnight in the browser's time zone (`server/app/services/insights.py`). Signs are compared from `MIN_ATTEMPTS` attempts on. Demo mode stores no attempts, so nothing shows up there.
- **One user's rows in the order of `id`.** With `WHERE user_id = … ORDER BY id LIMIT …` Postgres may go through everybody's rows by id for a user who has many. Read translations with `of_user` (`services/translations.py`), and check a new query like it with a user who has 5% of a large table, all of them old. docs/capacity.md has what else was looked at.
- **Tests on Postgres.** Set `TEST_DATABASE_URL` to an empty database; every table in it is dropped for each test.
- **Web unit tests.** `npm test` runs Vitest on `src/**/*.test.ts`, in Node with no browser. Keep them to code without React or DOM APIs, or add a DOM environment first.
- **Browser tests.** `npm run e2e` in `web/` runs Playwright and axe on a build of its own (`.next-e2e`), against the real server on a throwaway SQLite file (`web/e2e/server.py`). Six tests run at once (`WORKERS` in `e2e/ports.ts`; most of a test is waiting for countdowns), each worker with its own API server, database and Next server, on ports from 8100 and 3100 on. So a test may do as it likes with its server, but what must happen within a second of the page's time is timed in the page (`handComesLate` in `replay.spec.ts`), not by the test, which can be held up. `e2e/FakeTracker.tsx` takes the place of `CameraTracker`, so the tracking itself, the camera and MediaPipe are not covered. It needs the server's Python packages (`PYTHON=` names the interpreter) and once `npx playwright install chromium`. `@playwright/test` is pinned to its browser version. Afterwards run `npx next typegen` if `tsc` misses route types. Practice is mocked there unless a test calls `realPractice(page)`; that switch, the fake camera and the fake video tracker are files that replace the real ones in that build only, and CI checks that the normal build has neither the switch nor the camera. WebKit is not covered: the Safari fixes (speech needs a tap first, iOS loads no video before it is played) were made from reading the code.
- **Security headers** are in `web/next.config.ts`: the camera for this site only, no framing. There is no `script-src`, because the prerendered pages have inline scripts that cannot carry a nonce.
- **Trying the practice UI without a model.** Build the web app with `NEXT_PUBLIC_MOCK_PRACTICE=1`: results are made up and nothing is stored.

## Open tasks

Each task can be done independently unless it lists a dependency. Claim one on the noticeboard before starting so two people do not build the same thing.

### T1. Sample recorder: done
`/record` page and `/api/clips` (`server/app/routes/clips.py`, `server/app/services/clips.py`). One `.npz` per clip under `server/data/clips/<label>/`: raw frames `(time, 256)`, `label`, an opaque `signer` id, `fps`. A "No sign" class (`_idle`) is recorded the same way. Clips are deleted with the account. Each take is sent with an id made up in the browser (`take`), here and on `/train`, so a take whose answer was lost can be sent again and is kept once. `DEV_LOGIN=true` gives a localhost-only sign-in so clips can be recorded without Google OAuth.
Verified with a live camera by the owner.
`/record` and `/train` are one component (`TakeRecorder.tsx`, `useTakes.ts`; `web/src/lib/takes.ts` decides). The signs the installed model has not learnt come first, then those with the fewest takes. "Keep going" records take after take (about 6 s each), goes on at 25 to the sign that needs takes most, and stops when no hand is seen. The countdown is shared with practice (`COUNTDOWN_SECONDS`). This was run with a fake camera only.

### T2. Training pipeline (`ml/`): done, with a model installed that knows the letters and 8 of the 24 basic words
`ml/train.py` loads clips, augments them (mirror, roll, scale, jitter, frame drop, face dropout; every clip is cut to a one-second window, some straddling two signs), trains, holds out a whole signer when there is more than one, and writes `report.json` (top-1 and top-5 on the middle second of each held-out clip, top-1 on every one-second window, pass-score curve, signs with no held-out clip) and `confusion.csv` under `ml/runs/`. It exports one file, `server/models/signs.onnx`, with labels, pass score and training info in its metadata, moved into place atomically; the server picks it up on the next connection.
The installed model (trained 11 Dec 2026) says of itself, in the metadata of `server/models/signs.onnx`: 39,912 training clips, 458 recorded in the app and 39,454 letters cut from Google's ASL fingerspelling data; 94.4% top-1 on 4,553 held-out clips; pass score 0.5. Of the held-out clips, 4,446 are letters by 9 signers who are in none of the training. P (71%) and Q (78%) are the weakest letters.
Its limits: 16 of the 24 basic words are not learnt. The other 8 (BAD, FRIEND, GOOD, HELP, NAME, NO, PLEASE, YES) come from one signer, with 9 to 21 training clips each, and were tested on 2 to 5 clips each by that same signer. "No sign" has 12 training clips, and 1 of 3 held-out ones was right. So `signers` is 1 and the app keeps its caution (`services/model_info.py`).
Still needed: about 25 clips each of the 16 other words, more "No sign" clips, and a second signer for all the words, so that their accuracy is measured on someone the model has not seen.

### T3. Practice scoring and progress (server): done
A `/ws/practice` endpoint: client names the target sign, server buffers frames, runs the model, returns score, pass/fail and the closest confusion, then writes `attempts` and updates `progress` (spaced repetition: review date moves out on success, resets on failure).
Can start now against a stub model interface. Done when: tests replay recorded frames and assert the stored attempt and progress.

### T4. Lesson and practice UI (web): done, apart from what needs demo media
Lesson page (sign list, demo slot, description, Sign Bank link), practice screen using `CameraTracker`, quiz in both directions, progress dashboard.
Can start now against the existing lessons API and a mocked practice socket.

### T5. Translator mode: built, untested with a real model
Sign segmentation (idle and transition detection, confidence threshold), gloss buffer, Ollama client with fallback, saving to `translations`, a history page with delete, browser speech output.
Done in code: Ollama client with fallback, storage, history page with delete, speech output, segmentation (`server/app/services/segmentation.py`), `/ws/translate` and the `/translate` screen. Segmentation shows the model the last second of frames every 0.2 s (`WINDOW_SECONDS` in `recognition/features.py`; takes on `/record` and `/train`, practice attempts and training windows are all that long); its constants were chosen without a trained model and need tuning against real signing once one exists.

### T6. Infrastructure: done, apart from the `ollama` service, which has not been started
Run `docker compose up --build` and fix what breaks, run the migration on Postgres, add GitHub Actions for pytest, type-check and lint.
Can start now.

### T8. Training page on a VM: built, not yet deployed
`/train` (`web/src/components/train/Trainer.tsx`) and `/api/training` (`server/app/routes/training.py`, `server/app/services/training.py`). Takes go into Postgres (`training_samples`: raw frames as bytea, label, frame count, fps, anonymous contributor hash, time); signs added on the page go into `training_signs`. No Google sign-in: a shared `TRAINING_ACCESS_CODE`, required unless `FRONTEND_URL` is localhost. `ml/pull_samples.py` syncs the takes into clip files that `train.py` reads. `deploy/training-vm/` runs Postgres, server, web and Caddy (HTTPS, needed for the camera) on a Linux VM. Optional Cloudflare tunnel profiles (`tunnel` with the owner's free account and a fixed hostname, `quick-tunnel` with none) let people outside the network reach it without opening router ports.
Tested: server endpoints (pytest, SQLite), the pull script against made-up rows, and the page's code, sign list, add and remove flows in a browser against a stubbed API. The Docker stack was run under Docker Engine in WSL (Ubuntu 22.04): migrations on Postgres 16, takes through Caddy over HTTPS, a pull, and the training container (`ml/Dockerfile`, `deploy/trainer/`) training on the CPU from that database. The tunnel route (Caddy's internal port 8080) was checked inside Docker; no tunnel was connected to Cloudflare. Not yet: a real take recorded through `/train`, a real VM, a live Cloudflare tunnel, or the training container on the GTX 1660 Super (the image has sm_75 kernels, but no NVIDIA GPU was available to run it).

### T7. Human-only tasks (owner)
- Create the Google OAuth client and `.env`.
- Open `/check` in a normal browser and confirm tracking, frame rate and hand labelling.
- Email `sgsl_linguistics@sadeaf.org.sg` to ask permission to use Sign Bank material for a portfolio project.
- Choose the ~50-sign vocabulary and get descriptions reviewed by an SgSL signer.
- Record training clips on `/record`: about 25 per sign plus "No sign" takes, and get a second person to record a set.
- Record reference (demo) clips for each sign.
- Say how doubled letters are fingerspelled in SgSL (the translator only repeats a letter after a pause).
- Decide whether a failed attempt resets a sign's mastery to 0 or steps it down one level.

## Running and testing

See [README.md](README.md). Before opening a PR: `pytest` in `server/`, and `npx next typegen`, `npx tsc --noEmit`, `npm run lint`, `npm test` and `npm run e2e` in `web/`.
