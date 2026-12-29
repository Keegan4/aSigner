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

- Sign-in lasts 14 days. The cookie names a row of `user_sessions` (`server/app/services/sessions.py`), read together with the user in one query. Signing out deletes the row, `POST /api/auth/logout-everywhere` (on `/account`) all of the user's, and copies of the cookie are worth nothing from then on. An open socket ends with 4401 as soon as it has something to store. Cookies from before there were rows go on working, all of a user's as one session, for the two weeks that they last.
- Auth, session cookie, lessons API, translation history API, delete-my-data, authenticated `/ws/echo`.
- Account page (`/account`): `GET /api/me/stored` counts, `/api/me/export` streams one JSON file a page of rows at a time with no connection held in between (`server/app/services/account.py`; a new table with a `user_id`, or a new column of one, must be added there), `DELETE /api/me` may be repeated after a lost answer. No other site or app can do that or anything else for a user: the cookie is SameSite=Lax, there is no CORS, so do not add any, and `server/app/core/origin.py` refuses (403) every request but GET, HEAD and OPTIONS that a page of another origin sends, another port of the same host included. So a GET must never change anything. Requests that name no origin are let through: a browser that can run the app always does, so they come from curl and scripts, which have no one's cookie but their own.
- Schema and Alembic migrations (applied to Postgres 16; `alembic check` reports no drift); seed with the Alphabet lesson.
- Frame layout (`web/src/lib/tracking/features.ts` and `server/app/recognition/features.py`, which must match) and normaliser.
- Practice scoring (T3): `/ws/practice`, spaced repetition, `GET /api/progress`. Scoring runs against the `Recogniser` interface in `server/app/recognition/recogniser.py`; the installed model is `server/models/signs.onnx`, and without one the live socket answers `no_model`.
- Home, `/check`, lesson, practice, quiz and progress screens (T4). The browser tests go through them with a fake camera and a fake model.
- Review: `/review` goes through every due sign in one session. The queue is fixed when it loads, because a missed sign stays due. Coming back to one under way only takes out signs to come that were passed elsewhere since (`withoutReviewed` in `web/src/lib/review.ts`); the next few signs of a lesson do the same. Practice also has keyboard shortcuts and a "Keep going" switch that starts the next attempt by itself. A switch in the footer turns the single-letter and number keys off (WCAG 2.1.4).
- Guided lessons: "Start"/"Continue" on the home page and a lesson opens `/lessons/<slug>/learn`, about five signs at a time (`web/src/lib/guided.ts` chooses, `SignSession.tsx` is shared with the review). The lessons API says with `can_score` which signs the installed model has learnt; the path and the quiz leave the others out.
- A practised sign that the installed model cannot score, as after a retraining on fewer signs, is never `due` (`GET /api/progress`), so no page counts or offers it. Its mastery and review date are kept, and it is due again once a model knows it. Progress says how many there are.
- Spelling: "Spell a word" in a lesson with letters opens `/lessons/<slug>/spell` (`SpellView.tsx`, `web/src/lib/spelling.ts`): a typed or picked word as a `SignSession`, one attempt per letter. The word itself is never sent or stored. Nothing is said about how doubled letters are signed (T7).
- The practice, translate and camera check sockets reconnect by themselves (`web/src/lib/reconnect.ts`): growing, partly random waits for about a minute, then a button. They do not when signed out or when the server closed on purpose, so a server error that is final must close normally (1000). Code 4429 means the user has too many sockets open; the page says so. A socket that takes 15 s to open, or whose answer is 25 s overdue (`expectAnswer`), counts as dropped.
- Requests end after 15 s (uploads after 60 s) with a sentence to show: use `request`/`getJson` (`web/src/lib/request.ts`), never `fetch` alone, and `useLoad` for what a page shows (see "Loading" below). `experimental.useOffline` in `next.config.ts` keeps links followed offline inside the app.
- Translator groundwork (T5): `server/app/services/sentence.py` asks Ollama for a sentence and falls back to the glosses, with a run of single letters as one word (the stored glosses stay single, and a letter alone stays as it is); `POST /api/translations` stores one; `/translations` lists them with delete and browser speech. Tested against a fake Ollama only.
- What one person signs is for another to read. The newest sentence stands beside the camera (`LastSentence.tsx`), which also reads it out; below the caution it was off every screen. "Show large" fills the screen with it, upside down for somebody across the table (`LargeSentence.tsx`), and says that it is often wrong, which signs were read, and when the language model put words around them (`writtenAround` in `web/src/lib/translation.ts` compares the two, so nothing is stored for it).
- "Correct", there and in the history, keeps what the user says was meant in `translations.corrected` (`PATCH /api/translations/{id}`), beside the sentence and the glosses, which never change. It is free text of the user's own: it must not reach the sentence model, the log or training. Show, speak and copy `shownText`.
- While either is open no frames are sent from `/translate`: the hands in view then hold a phone or type. A sentence begun before goes on after.
- Live translator (T5): `server/app/services/segmentation.py` segments a frame stream into glosses, `/ws/translate` stores each finished sentence, `/translate` shows it. Sentences are written in the background (`server/app/ws/writer.py`), in order and at most four at a time unwritten, so signing goes on meanwhile. Those still unwritten when the server stops are stored as their glosses. Tested with a fake model only; the page was loaded in headless Chromium but no sign was ever recognised in a browser.
- Model honesty: practice and translate show what the loaded model was trained on, after a caution in plain words when that is one signer, few held-out clips or untested signs (`server/app/services/model_info.py`). A model file that will not load (for example one exported before the feature layout changed) gives a message instead of a dead socket, and the reason in the log. The last good model is not kept.
- Docker (T6): both images build and `postgres`, `server` and `web` start and serve. The `ollama` service was not started. Since then both Dockerfiles have changed (`requirements-prod.txt`, Next's standalone server as a non-root user, `exec uvicorn`) and **have not been built with Docker**; each step was run outside it. The server image stays root because of the clips folder on the host.

### How the pages work

Somebody else signs in (another tab shares the cookie):

- Whatever stores or deletes names the user its page was opened for (`usePageUser`), and the server does nothing for anyone else. Naming nobody still works.
- Requests do it with `actingAs` (`X-User-Id`). The server answers 409, which `request` turns into an error (`isOtherUser`); pages show it as `SomebodyElse`. The data download is a form and names its user in that, since a browser sends no such header with what it saves itself.
- Sockets do it with the `user` of `openReconnecting`, offered as the subprotocol `asigner.user.<id>` (an id in the address would end up in logs) and refused with 4409. Browsers hang up when a subprotocol is not taken up, so **deploy the server before the web app**: an older server cannot serve the new pages.
- The header asks again who is signed in when the tab is come back to and when a page is refused, and shows the new name and a note. The page stays its first user's until it is reloaded, so that nothing it holds is lost.

Loading (`useLoad`):

- A page loads again whenever it is come back to inside the app. Coming back to the tab, or to the app on a phone, does it only for what says `fresh`: what is due, on home, progress and an empty review. After a failure there is "Try again", and being back online does the same.
- Change what is shown only through `setData`. An answer from before a change is dropped and asked for again: at once, and if that is overtaken too, when nothing has changed for 10 s, or a run on `/record` would ask after every take.
- A page that holds more than it loaded (a session, a quiz, takes, a list with more loaded) says `stay`, and then keeps it when a later load fails. Not after a 409: it is somebody else's then.
- Lists of one's own things to delete from (`/translations`, `/record/clips`) share `useOwnList`.
- `/review` and extra practice leave out a lesson that is gone (404); any other failure stops them with "Try again" (`loadLessons`).

Lessons in the HTML (`web/src/lib/lessonsAhead.ts`), so that they can be read before the page's code has arrived, which takes a second longer on a slow phone:

- The home page, a lesson and a sign's practice page have them. Next's server asks the API at `API_URL`, read when it runs, with no cookie. The browser asks again as it always did, and what it is told replaces them, a failure included.
- The home page is one file for everybody, made again at most once a minute and never sent when older than five minutes. A lesson's page is put together for each visit (about 120 a second for one web process) from answers at most five seconds old. So the model or the lessons may change without a new web image. Put nothing of a user's into either (`web/e2e/html.spec.ts`).
- So the home page learns late who is signed in, and what comes with that must move nothing that can be read already: the buttons are under the title, when to come back takes the place of the button for what is due, a lesson's progress takes the line of "Open lesson", and the tools for the signed in come last. `web/e2e/layout.spec.ts` measures it.
- An API that takes over 0.3 s, is down, or is not there while the image is built only means a page without lessons in its HTML. The home page then tries again a second later.
- Do not use `"use cache"` in a page that is put together for each visit. Next 16.4 then keeps what it made of visits that overlapped (180 KB each): 17,000 made-up lesson addresses took 3.5 GB. `lessonAhead` keeps the answers itself, and asks only for lessons that are in the list.
- A lesson's page looks whether the browser has a session cookie, only to keep room for "Start" and the camera or to show the way to sign in at once.
- On a page moved to inside the app the browser asks at once and does not wait for these (`useAhead`).

Camera:

- Signed out, a sign's practice page, the quiz's "Make the sign" and `/translate` ask to sign in and leave the camera alone, since nothing can be scored or translated. `/check` and the demo mode of practice work signed out.
- Until its first frame the camera view says that the video stays in the browser and that the server gets only the points (`components/camera/Camera.tsx`). See "MediaPipe reports to Google" below before widening that claim. Record waits for that frame, on `/record` and `/train` too.
- Practice scrolls the camera, an attempt's outcome and the score at the end into view (`bringIntoView`), because they do not all fit on a phone or a laptop. A page come back to stays at its top. In a very low window the buttons are beside the camera (`short:` in `globals.css`).
- A take is not saved when no hand was seen in more than half of its frames, but set aside: "Keep it anyway" is offered once nothing is being recorded, and it goes with the next Record. From a quarter on it is saved and said, in a run in place of the advice between takes (`gap` in `web/src/lib/takes.ts`). It goes by the frames with a hand alone and says when none was seen, never why. "No sign" is left out.
- An attempt or take needs 5 tracked frames in its second (`MIN_FRAMES`), so a device below 4 a second never gets one and below 5 only sometimes. The page then names the measured rate and what may help (`web/src/lib/frameRate.ts`). The live translator says the same once it has been below 5 for 5 seconds.
- The hand tracker is about 21 MB on a first visit, so `web/src/lib/trackingAhead.ts` fetches it, one file after another, for signed-in users on a lesson page and on the home page when its button opens the camera, if the model can score something there. Not with data saver, a slow connection or mobile data, nor on a phone that does not say what it is on (every iPhone). Its list must match what `lib/tracking` loads; a unit test compares them. The browser tests run with data saver on, except `ahead.spec.ts`.

Pages:

- `/translate` shows the last 50 sentences (`MOST_SHOWN`). With 1,000 on the page every prediction took over three times as long to draw, time that the tracking needs.
- "See your attempt" after a miss draws that attempt's frames (`FrameReplay.tsx`, also used for recorded clips). They stay in the page's memory and go with the next attempt, sign or page. It says only what the frames prove, never why an attempt was missed.
- What a miss was read as is kept (`attempts.read_as`: the model's likeliest label, the sign's own and `_idle` included; null before 29 Dec 2026) and said in three kinds: another sign, with how many of the five tries before were read as it too; the right sign, but under the pass score; no sign. Say only that, never why.
- Two signs count as mixed up only when the model's own mistakes would explain so many equal readings less than one time in twenty (`mixed_up` in `server/app/services/insights.py`, from the test results in the model file). The model misread 28 of 97 held-out clips of P by itself. Two equal readings within ten tries would come up for 83% of those who make every P well, and pass this rule for 7%; over all letters it is 15% and 4%. Then progress, and a sign's practice page after the miss, offer `/progress/practice/<id>-<id>`: both signs in turn, twice each, as extra practice. For a sign with 15% or more misread (`WEAK`; today P and Q) the misses say so. The app trusts the model's own test for this, so a retrained model brings its own numbers.
- Which signs the model mixes up on people it has not seen cannot be told from the repository: the held-out clips of the letters are not in it, nor the confusion matrix of the installed model (`ml/runs/<time>/confusion.csv` on the machine that trained it).
- Extra practice (`/progress/practice`): one session of the signs recognised least often that the model can score. Its attempts are sent with `extra`, and `record_attempt` then leaves the mastery, streak and review date of a sign that is not due as they are, pass or miss. A due sign gets its review as usual, and all other practice moves the schedule on every attempt.
- A sign is due to the minute (`at + days`), not from midnight. So a review that comes later today is shown with its time (`reviewDay`, `comeBack` in `web/src/lib/review.ts`). Times the server sends must name their zone (`in_utc`), because SQLite drops it and a browser then takes them for its own time.
- When the connection drops between an attempt and its result, or the sign is left while it is checked, the attempt may be stored. The next one at that sign is then sent with `extra`, so that the schedule moves once at most; both attempts are kept and show in the chart. An attempt during which the page is hidden, or that would begin while it is, is dropped, since only part of the sign would be scored.
- A lesson shows its signs as small cards while none of them has a demonstration or description, and as large ones once any does; what is missing is then said once below them. Until then the way to see a sign is its link to the Sign Bank (`sign_bank_url`; for the letters the page with all of them), which practice shows beside its name.
- A sign the model has not learnt says so on its practice page in place of the camera, and "Next" passes over it.
- The home page links to what a learner needs. The pages for training and testing the model are in the header.
- "Find a sign" on the home page (`web/src/lib/findSigns.ts`) looks through the glosses of all lessons (`GET /api/signs`, asked for when the field is first used) and leads to the sign's practice page. That page keeps its sign in the address alone (`?sign=`), so a link always shows that one.
- Recorded clips (`/record/clips`) are listed newest first by the file's time, because a clip does not say when it was made: copy the folder with times kept. A page of the list opens only its own files and reads only their lengths.
- Clips with no hand in more than half of their frames, those the recorder would not save, are marked there and can be shown alone (`GET /api/clips/unseen`, asked for when a sign is opened; `MOSTLY_SEEN` is on both sides). It unpacks the newest `MAX_CLIPS_PER_SIGN` clips of that sign, so do not ask for it for all signs at once.
- Why only that (29 Dec 2026, the 565 clips in the repository, looked at by eye): in 80 of the 550 clips of signs no hand was seen for over a quarter of the time, in 25 for more than half; 64 of the 80 lack it at the start, because the hand was not up when the countdown ended. Other checks were wrong about as often as right, or more, and were left out: distance to the signer's other takes of the sign, nearest takes of another sign, sudden jumps, little movement.
- Leaving those 80 out of training made it worse: 92.4% to 88.0% top-1 on the same held-out clips, in 8 of 8 seeds, while leaving out as many others at random gave 92.1%. Leaving out only the 25 changed nothing that could be told from chance (92.6%; the difference varies by 2.7 points between seeds). One signer, 80 epochs, so it says nothing about other people. Do not delete clips for this without recording new ones.
- On a home screen (`web/src/app/manifest.ts`) the app opens without the browser's bars, so there may be no back button and no reload: every page needs the header, and the server must not leave the browser on a page of its own. A sign-in that failed goes to `/?sign-in=failed`, which the home page explains. There is no service worker, on purpose: nothing works offline. The icons were drawn from `web/src/app/icon.svg`, the header's mark; change them together.

Other browsers (run by hand on 28 Dec 2026, not in CI):

- Run in Firefox 162.0 (conda-forge, with geckodriver 0.37.1) and WebKitGTK 2.52.6 (Ubuntu's `webkit2gtk-driver` and its MiniBrowser): every page at desktop and phone width, dark and with 200% text, and each way to practise, translate, record, train, download and delete, on the build of the browser tests with practice asking the real server; MediaPipe with a made-up camera on the normal build.
- To repeat it: both under Xvfb, driven with selenium. Build with `E2E=1` for the made-up tracker (in a copy, with `MOCK_PRACTICE` false in `e2e/practiceMode.ts`), run `e2e/server.py`, and set `window.e2eSign`. Firefox takes the preferences `media.navigator.streams.fake` and `media.navigator.permission.disabled`; MiniBrowser takes `--automation --enable-media-stream=true --enable-mock-capture-devices=true --autoplay-policy=allow-without-sound`.
- Safari's engine keeps a page with a camera in its back/forward cache and ends the camera. Whatever must start again or be asked again then uses `useBroughtBack`; effects do not run again. A page kept from before a sign-out loads itself again.
- MediaPipe needs WebGL, also with its CPU delegate. `Camera.tsx` looks for it first. WebKitGTK has none on an `OffscreenCanvas`, which MediaPipe takes there, so the tracker starts in it only with `window.OffscreenCanvas` removed (Safari has had it since 17).
- What WebKitGTK does not prove about Safari or an iPhone: the camera and its permission, the speed of tracking on their graphics, video decoding (it uses GStreamer), speech (it has none), touch, the on-screen keyboard, the home screen, low power mode, and that Safari on a Mac gives a clicked button no focus.

Never verified:

- Live camera tracking with a person in view, and frame rate on real hardware.
- The app on a phone's home screen, in particular Google sign-in, the camera and the data download from an iPhone's.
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
| `docs/merging.md` | In which order to merge the open pull requests, and how to resolve what conflicts |
| `deploy/trainer/` | Docker Compose for training on the GPU machine: pulls takes from that VM's Postgres and trains (`ml/Dockerfile`) |
| `web/src/app/` | Routes only; each page renders one component |
| `web/src/components/<feature>/` | `camera` (tracker, check page, the camera frame with its overlays and the parts shared by the two take recorders), `home`, `lessons` (lesson, quiz), `practice`, `review`, `progress`, `record`, `train` (training page), `translate` (live, video and history), `styleguide` (the `/styleguide` page), `ui` (page frame, header, footer and the shared components: buttons, cards, callouts, form fields, icons and the rest) |
| `web/src/lib/` | `api.ts` (types), `request.ts` (every request goes through it), `practice.ts` (practice socket and its mock), `reconnect.ts` (the socket both screens use), `tracking/` (frame packing, MediaPipe setup) |
| `web/src/hooks/` | Shared hooks, among them `useLoad` (what a page shows), `useSession` (who is signed in), `useTakes` (the two recorders), `useOwnList`, `useShortcuts` and `useStoredFlag` (a switch remembered in localStorage) |

### Where new code goes

- A new REST resource: a module in `server/app/routes/` with its own `router`, added to the list in `routes/__init__.py`. A new socket: the same in `server/app/ws/`.
- Routes and sockets stay thin. Anything worth testing without HTTP goes in `server/app/services/`. Services do not import from `routes/` or `ws/`.
- Database work in a socket or an `async` route goes in a thread (`run_in_threadpool`). Sockets take `get_session_factory`, not `get_db`, and open a session per piece of work, so nobody holds a connection while signing or while a sentence is being made (`server/tests/test_connections.py`).
- A new socket takes its user from `Depends(socket_user)`, returns when that is None, and awaits `still_signed_in` before it stores something.
- A socket's loop goes back to the event loop for every message (`await asyncio.sleep(0)`): uvicorn hands over what has already come without doing so, and a flood of messages then stops everyone else.
- Whatever touches the clips folder runs on threads of its own: `@uses_clips` on a plain route, or `on_clip_thread` (`routes/deps.py`). A folder on another machine that stops answering then stops clips, the counts on `/account` and deleting an account (503 after 10 s), and nothing else. The model and the database have no such guard against a disk that hangs.
- A route takes at most 16 KB (`MAX_BODY` in `main.py`), because a body is read before anyone asks who sent it. One that needs more says so with `max_body_size` (`TAKE_ROUTE_MAX_BODY` for takes).
- A text with a NUL or an id beyond its column needs no check in a route: what the database refuses is answered with 422 (`refused_by_the_database` in `main.py`). A socket has to look itself, as `find_sign` does. Frames with a value above 1,000 are refused where they are decoded (`MAX_VALUE` in `features.py`), because the model answers NaN for very large ones.
- What fails every request at once, such as a full disk or a database that is away, is logged with `say` (`server/app/core/trouble.py`): one line per kind and hour. `out_of_order` in `main.py` does it for errors nobody catches, with 503 or 1011. Put nothing of a user's into it, SQLAlchemy's own text included.
- Model predictions in a socket go through `run_inference` (`services/inference.py`), not the shared threadpool.
- Anything the model or training needs goes in `server/app/recognition/` and must not import FastAPI, settings or the database at module level.
- A new screen: a page in `web/src/app/` and a component in its feature folder under `web/src/components/`. Server imports are absolute (`from app.services.practice import ...`); web imports use the `@/` alias.
- Web UI: colours, radius, shadows and motion are tokens in `web/src/app/globals.css`, with light and dark values together; use them through Tailwind names such as `bg-surface`, `text-muted`, `border-line` and `text-danger-fg`, not palette classes such as `red-600`. Build screens from the components in `web/src/components/ui` (every page renders inside `Shell`) rather than styling buttons, cards, fields or notes by hand. `/styleguide` shows every token and component; add new ones there too.
- Large text: a browser may enlarge the text alone, and `lg:` then still counts the screen as wide. Columns that would not fit go by the room for the text instead: `Shell` and the header are containers, so write `@min-[61rem]:` (what `lg:` is inside `Shell`) or `@5xl:` (the same in the header).
- Messages and focus: a message that comes up by itself goes into an `Announced`, because a live region that comes together with its text may not be read out; an error of a long list goes into an `InSight`. A button that is busy (`loading`), or that whoever pressed it will want again in a moment, such as Record, is `aria-disabled` and not `disabled`, so that it keeps the focus.
- Import `CameraTracker` from `@/components/camera/Camera`, not from its own file: that loads MediaPipe only when a camera is shown, and a static import puts it on every page through link prefetching. The linter refuses one, but for types.

## Gotchas

- **Next.js is 16.4.** It differs from older versions; read the docs in `web/node_modules/next/dist/docs/` before changing framework-level code.
- **WebSockets do not go through the Next proxy.** The browser connects straight to the server (`NEXT_PUBLIC_WS_URL`). The cookie still applies because cookies ignore ports. The server checks the `Origin` header against `FRONTEND_URL`.
- **Close codes need an accepted socket.** `authorise` accepts before closing with 4401 so the browser can see the code.
- **User ids are never reused**, not even on SQLite (`sqlite_autoincrement` on `User`): clip files name a user by id alone, and so do cookies from before there was `user_sessions`. Keep that if the table is ever rebuilt.
- **Python.** The server was developed on 3.14. PyTorch and MediaPipe's Python package may not support 3.14; check before starting `ml/` and use 3.12 or 3.13 there if needed.
- **Route types are generated.** `npx tsc --noEmit` fails on `LayoutProps` in a fresh checkout until `npx next typegen` (or a build) has run.
- **A page that is left has no params.** It is only hidden, and rendered once more with `useParams()` empty. Do not drop state then because it no longer fits the param (`SpellView.tsx`).
- **`/lessons/%E0%A4%A` answers 500.** Next 16.4 does that itself for a malformed address under any dynamic route, also in an empty app.
- **Dynamic routes need Suspense.** `cacheComponents` is on, so a page that reads `useParams`/`useSearchParams` must sit inside `<Suspense>` or the build fails.
- **Limits are per process.** Sockets and sentences of a user, inference threads and database connections are counted by each server process on its own, so two processes allow twice as much; the table at the end of docs/capacity.md lists them. Keep nothing in a process that another request must see: that one may go to another process. `MAX_CLIPS_PER_SIGN` (200) counts files, so it holds for all of them, but for a few more when many are sent at the same moment.
- **Hand model and private windows.** Chromium keeps no file above about 6 MB in the memory cache of a private window (or a Playwright context), so the 7.6 MB hand model is fetched again on every visit there. A normal profile keeps it; this is not a bug. Fetching it ahead makes that twice.
- **MediaPipe reports to Google.** `@mediapipe/tasks-vision` 1.2.2 sends usage figures (which tracker, the platform, how long frames take, how many were dropped) to `odml.pa.googleapis.com` about once a minute and when it closes. By its README's privacy notice no images or video are in it, and that the app's users must be asked where the law says so. The app neither says this nor stops it: a decision for the owner.
- **Caching of the hand tracker.** Do not give `/mediapipe/wasm` a `max-age`: its names have no version, and a runtime from before an upgrade does not fit the new page's code. Browsers ask each time and get a 304 while the package's version (the `ETag` in `next.config.ts`) is the same. Google's models are kept for an hour before the same question.
- **WebSocket message size.** The Dockerfile caps messages at 4096 bytes (`--ws-max-size`); a frame is at most 1032. Raise it there if a message ever grows.
- **uvicorn keeps idle connections for 30 s** (`--timeout-keep-alive` in the Dockerfile). Next keeps its own for 5 s, which is also uvicorn's default, and a request sent just as uvicorn hung up was answered 500.
- **Stopping the server.** uvicorn closes every socket at once (1012, after which the pages come back by themselves) and gives work under way 5 s (`--timeout-graceful-shutdown` in the Dockerfile), then cancels it. Docker kills after 10 s, so keep it below that. What must not be lost has to be stored when it is cancelled, by the time its task has ended, because threads are not waited for (`services/translations.py`).
- **WebSocket compression stays on.** uvicorn's default. With 64 sockets at 30 fps and recorded frames it takes 40% off the traffic (1147 to 687 bytes a frame on the wire) for 3 to 4% of a core and about 50 KB per socket. `--ws-per-message-deflate=false` turns it off if memory ever matters more.
- **Days on the progress page** begin at midnight in the browser's time zone (`server/app/services/insights.py`). Signs are compared from `MIN_ATTEMPTS` attempts on. Demo mode stores no attempts, so nothing shows up there.
- **One user's rows in the order of `id`.** With `WHERE user_id = … ORDER BY id LIMIT …` Postgres may go through everybody's rows by id for a user who has many. Read translations with `of_user` (`services/translations.py`), and check a new query like it with a user who has 5% of a large table, all of them old. docs/capacity.md has what else was looked at.
- **Tests on Postgres.** Set `TEST_DATABASE_URL` to an empty database; every table in it is dropped for each test.
- **Web unit tests.** `npm test` runs Vitest on `src/**/*.test.ts`, in Node with no browser. Keep them to code without React or DOM APIs, or add a DOM environment first.
- **Browser tests.** `npm run e2e` in `web/` runs Playwright and axe on a build of its own (`.next-e2e`), against the real server on a throwaway SQLite file (`web/e2e/server.py`). `e2e/FakeTracker.tsx` takes the place of `CameraTracker`, so the tracking itself, the camera and MediaPipe are not covered. It needs the server's Python packages (`PYTHON=` names the interpreter) and once `npx playwright install chromium`. `@playwright/test` is pinned to its browser version. Afterwards run `npx next typegen` if `tsc` misses route types. Practice is mocked there unless a test calls `realPractice(page)`; that switch, the fake camera and the fake video tracker are files that replace the real ones in that build only, and CI checks that the normal build has neither the switch nor the camera. They run in Chromium only; see "Other browsers" above. `engines.spec.ts` makes up there what other engines do.
- **Browser tests run six at once** (`WORKERS` in `e2e/ports.ts`), each worker with its own API server, database and Next server, on ports from 8100 and 3100 on. So a test may do as it likes with its server. What must happen within a second of the page's time is timed in the page (`handComesLate` in `replay.spec.ts`), because a test can be held up.
- **Security headers** are in `web/next.config.ts`: the camera for this site only, no framing. There is no `script-src`, because the prerendered pages have inline scripts that cannot carry a nonce.
- **Trying the practice UI without a model.** Build the web app with `NEXT_PUBLIC_MOCK_PRACTICE=1`: results are made up and nothing is stored.

- **Browser tests on a slow machine.** Look for races with busy processes beside the tests (`python -c "while True: pass"`, two or more for each core) and `--workers 9`; next to nothing shows without. A page's HTML may come without its lessons then, which is as intended (0.3 s, see above), so ask with `withLessons` in `html.spec.ts` first.

## Open tasks

Each task can be done independently unless it lists a dependency. Claim one on the noticeboard before starting so two people do not build the same thing.

### T1. Sample recorder: done
`/record` page and `/api/clips` (`server/app/routes/clips.py`, `server/app/services/clips.py`). One `.npz` per clip under `server/data/clips/<label>/`: raw frames `(time, 256)`, `label`, an opaque `signer` id, `fps`. A "No sign" class (`_idle`) is recorded the same way. Clips are deleted with the account. Each take is sent with an id made up in the browser (`take`), here and on `/train`, so a take whose answer was lost can be sent again and is kept once. `DEV_LOGIN=true` gives a localhost-only sign-in so clips can be recorded without Google OAuth.
Verified with a live camera by the owner.
`/record` and `/train` are one component (`TakeRecorder.tsx`, `useTakes.ts`; `web/src/lib/takes.ts` decides). The signs the installed model has not learnt come first, then those with the fewest takes. "Keep going" records take after take (about 6 s each), goes on at 25 to the sign that needs takes most, and stops when no hand is seen. The countdown is shared with practice (`COUNTDOWN_SECONDS`). This was run with a fake camera only.

### T2. Training pipeline (`ml/`): done, with a model installed that knows the letters and 8 of the 24 basic words
`ml/train.py` loads clips, augments them (mirror, roll, scale, jitter, frame drop, face dropout; every clip is cut to a one-second window, some straddling two signs), trains, holds out a whole signer when there is more than one, and writes `report.json` (top-1 and top-5 on the middle second of each held-out clip, top-1 on every one-second window, pass-score curve, signs with no held-out clip) and `confusion.csv` under `ml/runs/`. It exports one file, `server/models/signs.onnx`, with labels, pass score and training info in its metadata, moved into place atomically; the server picks it up on the next connection, and sockets that are open keep the model they began with.
The installed model (trained 11 Dec 2026) says of itself, in the metadata of `server/models/signs.onnx`: 39,912 training clips, 458 recorded in the app and 39,454 letters cut from Google's ASL fingerspelling data; 94.4% top-1 on 4,553 held-out clips; pass score 0.5. Of the held-out clips, 4,446 are letters by 9 signers who are in none of the training. P (71%) and Q (78%) are the weakest letters.
Its limits: 16 of the 24 basic words are not learnt. The other 8 (BAD, FRIEND, GOOD, HELP, NAME, NO, PLEASE, YES) come from one signer, with 9 to 21 training clips each, and were tested on 2 to 5 clips each by that same signer. "No sign" has 12 training clips, and 1 of 3 held-out ones was right. So `signers` is 1 and the app keeps its caution (`services/model_info.py`).
Still needed: about 25 clips each of the 16 other words, more "No sign" clips, and a second signer for all the words, so that their accuracy is measured on someone the model has not seen.

### T3. Practice scoring and progress (server): done
The client names the target sign, the server buffers frames, runs the model, answers with score, pass/fail and what a miss was read as, then writes `attempts` and updates `progress` (the review date moves out on success, resets on failure).

### T4. Lesson and practice UI (web): done, apart from what needs demo media
The demo slot, the descriptions and the "Name the sign" quiz wait for demo clips and reviewed text (T7).

### T5. Translator mode: built, untested with a real model
Segmentation (`server/app/services/segmentation.py`) shows the model the last second of frames every 0.2 s; its constants were chosen before there was a trained model and need tuning against real signing.
Measured on 29 Dec 2026 with the installed model and the recorded clips (one signer, nearly all of them clips it was trained on, so better than anyone else will get) through `/ws/translate`:
- A clip alone is read exactly once in 531 of 550. I is read as I and J in 11 of 17.
- In a row, moving from one sign to the next, it is nearly never read wrongly but left out: 28 of 270 letters held for 1 s, 68 held for 0.7 s, 131 held for 0.5 s. A doubled letter always comes once (COFFEE is COFE).
- A sentence ends 2.8 s after the hands go down. A pause of 2.5 s inside one cut it in two in 1 of 30, one of 3 s in 26 of 30.

### T6. Infrastructure: done, apart from the `ollama` service, which has not been started
See Docker under "Current state".

### T8. Training page on a VM: built, not yet deployed
`/train` (`web/src/components/train/Trainer.tsx`) and `/api/training` (`server/app/routes/training.py`, `server/app/services/training.py`). Takes go into Postgres (`training_samples`: raw frames as bytea, label, frame count, fps, anonymous contributor hash, time); signs added on the page go into `training_signs`. No Google sign-in: a shared `TRAINING_ACCESS_CODE`, required unless `FRONTEND_URL` is localhost. `ml/pull_samples.py` syncs the takes into clip files that `train.py` reads. `deploy/training-vm/` runs Postgres, server, web and Caddy (HTTPS, needed for the camera) on a Linux VM. Optional Cloudflare tunnel profiles (`tunnel` with the owner's free account and a fixed hostname, `quick-tunnel` with none) let people outside the network reach it without opening router ports.
Guessing the code: a wrong one waits a second and is logged, once a minute with how many more there were. Nobody is counted by address or locked out, because a right code must always work and no address can be trusted to be one person (one room, a tunnel, a made-up header). So a script that does not wait for its answers can still try some hundred a second, and only a code of 16 or more random characters stops it; the server warns at its start about a shorter one.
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
