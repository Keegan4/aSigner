# Handoff

For whoever picks this up next, human or AI. Read this and [README.md](README.md) first. Questions and task claims go on the noticeboard PR (see [NOTICEBOARD.md](NOTICEBOARD.md)).

1. [What aSigner is](#what-asigner-is), [decisions](#decisions-already-made-do-not-reopen-without-the-owner) and [current state](#current-state), with what was never verified
2. [Where things are](#where-things-are) and [where new code goes](#where-new-code-goes)
3. [How it works, and why](#how-it-works-and-why): look here before changing something
4. [Gotchas](#gotchas): the framework, the server, tests
5. [Open tasks](#open-tasks) and [what waits for the owner](#t7-human-only-tasks-owner)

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

Everything below is built, and has tests unless it says otherwise. CI runs the server tests (SQLite and Postgres 16), training tests, web unit tests, browser tests, type-check, lint and build on every pull request.

- Auth, session cookie, lessons API, translation history API, delete-my-data, authenticated `/ws/echo`.
- Schema and Alembic migrations (`alembic check` reports no drift); seed with the Alphabet lesson.
- Frame layout (`web/src/lib/tracking/features.ts` and `server/app/recognition/features.py`, which must match) and normaliser.
- What README.md lists under "Status". Without a model (`server/models/signs.onnx`, T2) the practice socket answers `no_model`.
- Docker (T6): both Compose files were built and run on 29 Dec 2026, all services of the main one and the training VM's without a tunnel. `ollama` answered the server, but no model could be fetched there. The server image stays root because of the clips folder on the host.
- The upgrade was rehearsed that day with the README's own commands, from `main` (as of 11 Dec) to pull request 37, to 38, and straight to 38, with pages open and takes being recorded: 300 users, 200,000 attempts, 20,000 translations, 3,000 takes. Going back, and restoring a backup here and into a fresh clone, left every row and clip as it was. All migrations together take 0.9 s with a million attempts, in one transaction, so nobody else can write (or, for most tables, read) for that long. The app was away for 24 s coming from `main`, whose server has to be killed after 10 s, and for 7 s from 37 to 38. Tried again the next day with 61 users, up and back between all three, with the same outcome; the 26 letters then have their link to the Sign Bank, which is all that changes in rows that were there.

Never verified:

- Live camera tracking with a person in view, and frame rate on real hardware.
- A sign read by the installed model on `/translate` in a browser. Only its socket was tried, with recorded clips (T5).
- The app on a phone's home screen, in particular Google sign-in, the camera and the data download from an iPhone's.
- Whether MediaPipe's "Left"/"Right" labels match the signer's hands (`web/src/lib/tracking/landmarkers.ts` has a TODO). In the recorded clips they agree with its body tracker: the hand called right is at the right wrist in 99% of frames. Nobody left-handed has tried the app.
- A real Google sign-in round trip.
- How good the sentences are in the eyes of a signer. CI makes them with the real model (`server/tests/test_real_ollama.py`), and ten models were compared by reading ([deploy/site](deploy/site/README.md#the-sentence-model)).
- `deploy/site` with a real domain, certificate and tunnel. CI starts it and uses it over HTTPS (`deploy/site/tests`, `web/e2e/site`).
- The "Name the sign" quiz with real demo media (no sign has a `demo_path`; it is disabled until one does).

## Where things are

| Path | Contents |
|---|---|
| `server/app/main.py` | App wiring, session middleware, `/api/health` and `/api/ready` (503 while the database is unreachable; the image's health check) |
| `server/app/core/` | Settings (`config.py`; a test holds `.env.example` to the same names and defaults) and database session (`db.py`) |
| `server/app/models.py` | All tables |
| `server/app/recognition/` | Frame decode and normalise (`features.py`), the model interface (`recogniser.py`), the ONNX loader (`onnx_recogniser.py`). Imports nothing but numpy and onnxruntime, because `ml/` imports it too |
| `server/app/takes.py` | Command for the owner: who has sent how much on `/train`, and links that ask for what is missing |
| `server/app/status.py` | Command for the owner: whether all is well, and how old the last backup is. `deploy/backup.sh`, which cron runs, leaves its time as the comment of the database, because the server cannot see the folder |
| `server/app/services/` | Logic with no HTTP in it: scoring and review schedule (`practice.py`), segmentation for the translator (`segmentation.py`), the Ollama sentence layer (`sentence.py`), clip storage (`clips.py`), saving translations (`translations.py`), the threads the model runs on (`inference.py`) |
| `server/app/routes/` | REST endpoints, one module per resource, including Google OAuth (`auth.py`) and the signed-in user dependency (`deps.py`) |
| `server/app/ws/` | WebSocket endpoints, one module per socket (message formats in their docstrings); `session.py` has `socket_user`, the signed-in user of a socket and the limit on how many each may open; `inbox.py` notes when live messages arrived; `frames.py` takes them apart into frames; `writer.py` writes finished sentences behind the signing |
| `server/seed/lessons.yaml` | Lesson content |
| `server/tests/` | pytest; `conftest.py` has the signed-in client fixture |
| `ml/` | Training: `data.py` (loading, augmentation), `train.py` (model, evaluation, export), `pull_samples.py` (takes from the training page's database into clip files) |
| `deploy/site/` | Docker Compose and Caddy for the whole app on a server of its own, with the sentence model. `tests/` uses it from outside, in CI |
| `deploy/training-vm/` | Docker Compose and Caddy for running the training page on its own Linux VM |
| `docs/capacity.md` | How many people one server process holds, what gives out first, and when to set `WEB_CONCURRENCY` |
| `docs/reviewing.md` | For the owner: in which order to read pull request 38, and where a mistake would cost most |
| `docs/merging.md` | In which order to merge the open pull requests, with a patch for each (`docs/merging/`) |
| `deploy/trainer/` | Docker Compose for training on the GPU machine: pulls takes from that VM's Postgres and trains (`ml/Dockerfile`) |
| `web/src/app/` | Routes only; each page renders one component |
| `web/src/components/<feature>/` | `camera` (tracker, check page, the camera frame with its overlays and the parts shared by the two take recorders), `home`, `lessons` (lesson, quiz), `practice`, `review`, `progress`, `record`, `train` (training page), `translate` (live, video and history), `styleguide` (the `/styleguide` page), `ui` (page frame, header, footer and the shared components: buttons, cards, callouts, form fields, icons and the rest) |
| `web/src/lib/` | `api.ts` (types), `request.ts` (every request goes through it), `practice.ts` (practice socket and its mock), `reconnect.ts` (the socket both screens use), `tracking/` (frame packing, MediaPipe setup) |
| `web/src/hooks/` | Shared hooks, among them `useLoad` (what a page shows), `useSession` (who is signed in), `useTakes` (the two recorders), `useOwnList`, `useShortcuts` and `useStoredFlag` (a switch remembered in localStorage) |

### Where new code goes

Server:

- A new REST resource: a module in `server/app/routes/` with its own `router`, added to the list in `routes/__init__.py`. A new socket: the same in `server/app/ws/`.
- Routes and sockets stay thin. Anything worth testing without HTTP goes in `server/app/services/`. Services do not import from `routes/` or `ws/`.
- Anything the model or training needs goes in `server/app/recognition/` and must not import FastAPI, settings or the database at module level.
- A dependency that waits for nothing is `async` (`learnt_signs` in `routes/deps.py`): FastAPI hands a plain one to a thread, which costs more than it does. One that asks the database or a file stays plain.
- Database work in a socket or an `async` route goes in a thread (`run_in_threadpool`). Sockets take `get_session_factory`, not `get_db`, and open a session per piece of work, so nobody holds a connection while signing or while a sentence is being made (`server/tests/test_connections.py`).
- A new socket takes its user from `Depends(socket_user)`, returns when that is None, and awaits `still_signed_in` before it stores something, or asks `signed_in_user` in the session it stores with (`keep` in `ws/practice.py`, where every learner waits for it).
- A socket's loop awaits `asyncio.sleep(0)` for every message: uvicorn hands over what has already come without going back to the event loop, and a flood would stop everyone else.
- Live frames come up to three in a message: `openReconnecting` (`web/src/lib/reconnect.ts`) holds them for at most 80 ms and sends what it holds before any text, and `ws/frames.py` gives each its time. A single frame in a message is as good. So **deploy the server before the web app**, and when going back, the web app first: an older server takes no groups.
- Model predictions in a socket go through `run_inference` (`services/inference.py`), not the shared threadpool.
- Whatever touches the clips folder runs on threads of its own: `@uses_clips` on a plain route, or `on_clip_thread` (`routes/deps.py`). A folder that hangs then stops clips, the counts on `/account` and deleting an account (503 after 10 s), and nothing else. The model and the database have no such guard.
- A route takes at most 16 KB (`MAX_BODY` in `main.py`), because a body is read before anyone asks who sent it. One that needs more says so with `max_body_size`.
- A text with a NUL or an id beyond its column needs no check in a route: what the database refuses is answered with 422 (`refused_by_the_database` in `main.py`). A socket has to look itself, as `find_sign` does. Frames with a value above 1,000 (`MAX_VALUE` in `features.py`) are refused, because the model answers NaN for very large ones.
- What fails every request at once, such as a full disk, is logged with `say` (`core/trouble.py`): one line per kind and hour. `out_of_order` in `main.py` does it for errors nobody catches, with 503 or 1011. Put nothing of a user's into it. SQLAlchemy leaves values out of its own text (`hide_parameters` in `core/db.py`): with them, two sign-ins at once of somebody new put their name and address into the log.
- A new table with a `user_id`, or a new column of one, must be added to the download (`services/account.py`).

Web:

- A new screen: a page in `web/src/app/` and a component in its feature folder under `web/src/components/`. Server imports are absolute (`from app.services.practice import ...`); web imports use the `@/` alias.
- Web UI: colours, radius, shadows and motion are tokens in `web/src/app/globals.css`, with light and dark values together; use them through Tailwind names such as `bg-surface`, `text-muted`, `border-line` and `text-danger-fg`, not palette classes such as `red-600`. Build screens from the components in `web/src/components/ui` (every page renders inside `Shell`) rather than styling buttons, cards, fields or notes by hand. `/styleguide` shows every token and component; add new ones there too.
- Large text: a browser may enlarge the text alone, and `lg:` still counts the screen as wide. Columns that would not fit go by the room for the text: `@min-[61rem]:` is what `lg:` is inside `Shell`, `@5xl:` the same in the header.
- A message that comes up by itself goes into an `Announced`, because a live region that comes with its text may not be read out; an error of a long list into an `InSight`. What came of a request for a user is shown with `Failed`.
- A button that is busy (`loading`), or that will be wanted again in a moment, such as Record, is `aria-disabled` and not `disabled`, so that it keeps the focus.
- Every request goes through `request`/`getJson` (`lib/request.ts`), never `fetch` alone, and what a page shows through `useLoad`.
- Import `CameraTracker` from `@/components/camera/Camera`, not from its own file: a static import puts MediaPipe on every page through link prefetching. The linter refuses one, but for types.

## How it works, and why

### Signing in

- Sign-in lasts 14 days. The cookie names a row of `user_sessions` (`services/sessions.py`), read together with the user in one query. Signing out deletes the row, "Sign out everywhere" on `/account` all of the user's, and copies of the cookie are worth nothing from then on. An open socket ends with 4401 as soon as it has something to store. Cookies from before there were rows go on working, all of a user's as one session, for the two weeks that they last.
- After those 14 days the learner is signed out, however often they came. Home then asks to sign in again and says that progress is kept: `asigner.signed-in-before` in localStorage says only that somebody has been signed in here, and deleting the account takes it back.
- `asigner.signed-in-lately` says whether somebody was when this browser last heard. Only then does home ask for the progress together with `/api/me` and not after it, so nobody else causes a 401 for it, but for one visit once a sign-in has run out. The answer names its user (`user_id`), and home shows no one else's.
- Signing in leads back to the page whose link was pressed (`page_left` in `routes/auth.py`). The browser names it (`Referer`), and no address does, so a link from elsewhere cannot choose it. Only words between single slashes and a simple `?` count; anything else, `/api` and what is over 100 characters lead home, and so does a browser that names no page. During the trip to Google it is in the signed cookie, under the `state` of that trip. A page whose address holds more than that needs `PAGE` widened, with care. "Start with …" on the home page opens the lesson as `?start`, so that somebody signed out can look at it first; once signed in, the lesson goes on from that address to its first signs by itself (`LessonView.tsx`). A link that is not to lead back has `referrerPolicy="origin"`, as on `/record`, where it opens beside takes that wait.
- No other site or app can do anything for a user: the cookie is SameSite=Lax, there is no CORS, so do not add any, and `core/origin.py` refuses (403) every request but GET, HEAD and OPTIONS from a page of another origin, another port of the same host included. So a GET must never change anything. Requests that name no origin are let through: they come from curl and scripts, which have no one's cookie but their own.
- `/api/me/export` streams one JSON file a page of rows at a time, with no connection held in between. `DELETE /api/me` may be repeated after a lost answer.

### Somebody else signs in

Another tab shares the cookie.

- Whatever stores or deletes names the user its page was opened for (`usePageUser`), and the server does nothing for anyone else. Naming nobody still works.
- Requests do it with `actingAs` (`X-User-Id`). The server answers 409, which `request` turns into an error (`isOtherUser`); pages show `SomebodyElse`. The data download is a form and names its user in that, since a browser sends no such header with what it saves itself.
- Sockets offer the user as the subprotocol `asigner.user.<id>` (an id in the address would end up in logs) and are refused with 4409. Browsers hang up when a subprotocol is not taken up, so **deploy the server before the web app**.
- The header asks again who is signed in when the tab is come back to and when a page is refused, and shows the new name and a note. The page stays its first user's until it is reloaded, so that nothing it holds is lost.

### Loading and connections

- Requests end after 15 s (uploads after 60 s) with a sentence to show. The server may have done what was asked all the same, so do not say that it was not. `experimental.useOffline` in `next.config.ts` keeps links followed offline inside the app.
- A page loads again whenever it is come back to inside the app. Coming back to the tab, or to the app on a phone, does it only for what says `fresh`: what is due, on home, progress and an empty review. After a failure there is "Try again". Being back online does the same, and so does coming back to the tab once the server answers again.
- Change what is shown only through `setData`. An answer from before a change is dropped and asked for again: at once, and if that is overtaken too, when nothing has changed for 10 s, or a run on `/record` would ask after every take.
- A page that holds more than it loaded (a session, a quiz, takes, a list with more loaded) says `stay`, and keeps it when a later load fails. Not after a 409: it is somebody else's then. Lists of one's own things to delete from share `useOwnList`.
- `/review` and extra practice take their signs from `/api/signs`, asked for beside what is due or missed, so that one answer does not wait for the other. A sign that is in no lesson any more is left out; any failure stops them with "Try again". So here too **deploy the server before the web app**: with that of `main` or pull request 37, which has no `/api/signs`, they and "Find a sign" only say "Try again".
- Safari breaks off the requests under way when a download begins, and Next takes that for being offline for half a second. So the header says "You are offline" at once only when the browser says so too, else after 1 s.
- Sockets reconnect by themselves (`lib/reconnect.ts`): growing, partly random waits for about a minute, then a button. Not when signed out or when the server closed on purpose, so a server error that is final must close normally (1000). Code 4429 means the user has too many sockets open. A socket that takes 15 s to open, or whose answer is 25 s overdue (`expectAnswer`), counts as dropped.

### Lessons in the HTML

So that the home page, a lesson and a sign's practice page can be read before their code has arrived, a second later on a slow phone (`lib/lessonsAhead.ts`).

- Next's server asks the API at `API_URL`, read when it runs, with no cookie. The browser asks again, and what it is told replaces the lessons, a failure included. On a page moved to inside the app it asks at once and does not wait for these (`useAhead`).
- The home page is one file for everybody, made again at most once a minute and never sent when older than five minutes. A lesson's page is put together for each visit (about 120 a second for one web process) from answers at most five seconds old. So the model or the lessons may change without a new web image. Put nothing of a user's into either (`e2e/html.spec.ts`).
- Until it is known what is next for whom, home shows a placeholder where its first button will be, and never "Start with …" to somebody who has been signed in here. In the HTML, the same for everybody, a line of script hides that button from them (`ForNewcomers` in `Home.tsx`).
- What comes with knowing who is signed in must move nothing that can be read already: `e2e/layout.spec.ts` measures it. A lesson's page looks whether there is a session cookie, only to keep room for "Start" and the camera or to show the way to sign in at once.
- `/translate` has all its text in the HTML for a browser with a session cookie, and asks for neither camera nor socket until `/api/me` has answered (`CameraWaits` in `Camera.tsx`). On a simulated slow phone the text is there after 0.8 s and not 2.2. Whoever has turned the debug panels off sees the columns move once on a wide screen, because the server cannot know it. Preloading `/api/me` was tried and made nothing usable sooner.
- An API that takes over 0.3 s, is down, or is not there while the image is built only means a page without lessons in its HTML. The home page then tries again a second later.
- Do not use `"use cache"` in a page that is put together for each visit. Next 16.4 keeps what it made of visits that overlapped (180 KB each): 17,000 made-up lesson addresses took 3.5 GB. `lessonAhead` keeps the answers itself, and asks only for lessons that are in the list.

### Camera and tracking

- Signed out, a sign's practice page, the quiz's "Make the sign" and `/translate` ask to sign in and leave the camera alone. `/check` and the demo mode of practice work signed out.
- A camera that a phone ended (locked, in a call, in another app) is started again (`useCameraEnd.ts`). Chromium goes on counting `currentTime` on the last picture, so the tracker would go on reading it, and a take would hold a hand that stands still. So a take or attempt during which the camera ended is dropped, also when the page was never hidden, as with a camera that was unplugged.
- A camera that gives no new picture for 4 s while its view is in sight counts as ended too. The number of pictures that the browser shows tells (`onVideoFrame`), not its time. It is started again by itself three times running at most.
- What goes wrong with the camera is noticed by the alert that `CameraTracker.tsx` puts on the page, and said in other words (`lib/cameraTrouble.ts`; a unit test looks for the words in both), with "Try again". It is tried by itself only when the page is come back to, once each time, and never after a refusal, because the browser might ask each time.
- The whole picture is shown, with bars beside one that is not 4:3 (`Camera.tsx`). `CameraTracker.tsx` by itself cuts an upright one down to its middle 56% and stretches the drawing over that, so that hands were tracked out of sight. An upright picture is small this way (201 by 268 px on a phone 390 px wide); more would take a higher box there, which has to be known before the camera starts, or the page jumps.
- What somebody standing two steps away has to read is drawn on the video: countdown, the sign, "Recognised". `CameraStage` is never higher than the screen, for a phone on its side.
- Until its first frame the camera view says that the video stays in the browser and that the server gets only the points (`Camera.tsx`). See "MediaPipe reports to Google" below before widening that claim. Record waits for that frame (`useCameraRuns`).
- Practice scrolls the camera, an attempt's outcome and the score at the end into view (`bringIntoView`), because they do not all fit on a phone or a laptop. A page come back to stays at its top. On a phone what is said below Record is in view with it, as far as there is room (the `scroll-mb` of the stage). In a very low window the buttons are beside the camera (`short:` in `globals.css`).
- An attempt or take needs 5 tracked frames in its second (`MIN_FRAMES`), so a device below 4 a second never gets one and below 5 only sometimes. The page then names the measured rate and what may help (`lib/frameRate.ts`). The live translator says the same once it has been below 5 for 5 seconds.
- The hand tracker is about 17 MB on a first visit (15 from the Docker image, which compresses it further; 21 with Google's models), so `lib/trackingAhead.ts` fetches it, one file after another, for signed-in users on a lesson page and on the home page when its button opens the camera, if the model can score something there, and on `/train` once somebody types the code. Not with data saver, a slow connection or mobile data, nor on a phone that does not say what it is on (every iPhone). Its list must match what `lib/tracking` loads; a unit test compares them.
- On a first visit a page with a camera asks for all of it at once (`trackingAsked`), where `CameraTracker` would wait for the camera, then for the WASM, and only then ask for the models. While the browser may still ask for the camera, the same rules as above hold; with the camera allowed there are none, because the tracker is about to ask itself. On later visits it does nothing: that was tried and made them no faster, since they wait for the processor and not for the network. What it asks for are preloads, not `fetch`: Safari's engine fetches a file twice when a second `fetch` comes while the first is on its way.
- A download of the tracker that fails is begun again by itself, five times at most, once the server answers (`Camera.tsx`). What had come of a file is lost. Of the files, the program is asked for first and the others with low priority, so that the number of MB moves sooner on a slow line; the whole takes as long. "Start again" is offered only after three minutes in which no file came, or one minute after all are there: pressing it earlier makes the wait longer.
- From opening practice until the tracker has all it needs, medians of 5 (29 Dec 2026, fake camera, real MediaPipe, headless Chromium with the main thread slowed four times): first visit at 9 Mbit/s and 150 ms 24.4 s before this and Brotli, 21.1 s with them; the same when the camera question is answered after 5 s, 29.5 and 21.2 s; first visit at 50 Mbit/s and 30 ms, 6.7 and 5.2 s; later visits 4.3 and 4.1 s, no real difference. Those 4 s are 1 s for the page and 3 s for starting the WASM and the models. The first frame came another 8 to 10 s later, also with nothing slowed: that is software drawing, and says nothing about a phone's graphics.
- What would help most now is in `lib/tracking` and `CameraTracker.tsx`, tried in a copy: keeping the trackers when a page is left brings a camera page come back to from 11.0 s to 0.8 s, most of it software drawing here; loading them while the camera opens saves the time that takes on later visits (0.7 of 0.8 s).
- Where a frame takes 200 ms or more (no graphics chip), leaving a camera page takes seconds, up to more than 25, because `CameraTracker.tsx` asks for the next frame at once and the page never gets its turn. Tried from outside: 50 ms between such frames make it 0.4 s. 27 tracks beside the page.
- Going between camera pages does not run out of memory or WebGL contexts (30 Dec 2026, 40 moves with the real tracker): 3 to 9 contexts, once 11, of the 16 or so a browser allows, 91 to 327 MB for the WASM, none lost. A closed tracker goes when the browser next collects its garbage. Only MediaPipe's script tags stay, three a visit.
- **MediaPipe reports to Google.** `@mediapipe/tasks-vision` 1.2.2 sends usage figures (which tracker, the platform, how long frames take, how many were dropped) to `odml.pa.googleapis.com` about once a minute and when it closes. By its README's privacy notice no images or video are in it, and the app's users must be asked where the law says so. The app neither says this nor stops it: a decision for the owner.
- Do not give `/mediapipe/wasm` a `max-age`: its names have no version, and a runtime from before an upgrade does not fit the new page's code. Browsers ask each time and get a 304 while the package's version (the `ETag` in `next.config.ts`) is the same. `npm install` also compresses these files with Brotli (`scripts/mediapipe.mjs`), because Next itself has only gzip. The models come from our own server too: the same script fetches them from Google, checks them against the sums in it and compresses them (13.9 MB instead of 17.4; 13.1 in the Docker image). Their path holds their version, so browsers keep them for good: a new model needs a new path. Where they cannot be fetched, the app is built to load them from Google, as before (`lib/trackingModels.ts`), and the script says so.
- Chromium keeps no file above about 6 MB in the memory cache of a private window (or a Playwright context), so Google's hand model (7.6 MB) is fetched again on every visit there, and twice when it was fetched ahead. Our own comes as 5.8 MB and is kept (30 Dec 2026), as either is in a normal profile.
- Safari's engine keeps a page with a camera in its back/forward cache and ends the camera. Whatever must start again or be asked again then uses `useBroughtBack`; effects do not run again. A page kept from before a sign-out loads itself again.
- MediaPipe needs WebGL, also with its CPU delegate. `Camera.tsx` looks for it first.

### Takes and recorded clips

- A take is not saved when no hand was seen in more than half of its frames, but set aside: "Keep it anyway" is offered once nothing is being recorded, and it goes with the next Record. From a quarter on it is saved and said (`gap` in `lib/takes.ts`). It says when no hand was seen, never why. "No sign" is left out. A word is set aside too when no shoulders were seen for more than half of the take (`takeGap`).
- A "Keep going" run keeps the phone's screen on (`useScreenOn.ts`), because nobody touches it meanwhile. So do one in practice and `/translate`.
- Takes that wait to be saved are in the page's memory alone, and it asks before a reload. So whatever happens, `TakeRecorder` stays on the page: `/train` asks for a changed code above it, `/record` to sign in in a new tab.
- A take that was discarded is refused with 410 for a quarter of an hour (`services/discarded.py`), because an upload that the browser gave up may arrive later. Each server process remembers its own, so with `WEB_CONCURRENCY` above 1 one may still slip through.
- `/train` tells a first visitor what it is, how long it takes and what is saved before it asks for the code, and only then for the camera. What it says is saved is `PRIVACY` in `Trainer.tsx`: change it with what is stored.
- `/train?signs=…&takes=…` shows only those signs and says when they are done (`askedFor` in `lib/training.ts`). There "Keep going" is on until it is switched off, which that page remembers apart from the others: 30 takes are one press and not 30. On another visit it begins with a sign that was left halfway, because `app.takes` counts a sign from 10 takes on. The link never has the code in it. "Not open yet" goes by the words of the 503 (`NOT_SET_UP`), because a server in trouble answers 503 as well. "Delete all my takes" goes by the browser's random token, so a cleared browser, another phone or another address of the site cannot delete them, and counts as another person.
- What a run does about nobody in view: it stops, but goes on once if there has been no hand since Record was pressed, for whoever is still stepping back from the phone. A camera that ends during a countdown or between takes ends the run too, because one that came back in the middle of the next take left only the end of the sign in it.
- `/record/clips` lists clips newest first by the file's time, because a clip does not say when it was made: copy the folder with times kept. A page of the list opens only its own files and reads only their lengths.
- Clips the recorder would not save now are marked there and can be shown alone (`GET /api/clips/unseen`; `MOSTLY_SEEN` is on both sides). It unpacks the newest `MAX_CLIPS_PER_SIGN` clips of a sign, so do not ask for it for all signs at once.
- Why only that (29 Dec 2026, the 565 clips in the repository, looked at by eye): in 80 of the 550 clips of signs no hand was seen for over a quarter of the time, in 25 for more than half; 64 of the 80 lack it at the start, because the hand was not up when the countdown ended. Other checks were wrong about as often as right, or more: distance to the signer's other takes of the sign, nearest takes of another sign, sudden jumps, little movement (the hand moves less than 0.16 shoulder widths in 3 of 186 clips of signs that move, and of the 16 words without clips nobody knows).
- Shoulders were seen in at least 92% of the frames of each of the 565 clips, so asking for half would have refused none. Three trainings with other splits (30 Dec 2026; 84 held-out clips of words and 228 of letters in all) read 83 words and 209 letters right. With no shoulders in any training clip of a word it was 16 words; with none in half of all clips 81 words and 211 letters, and without that half 78 and 192. So whoever sits too near for all takes of a word gives nothing, and letters are left alone.
- Leaving those 80 out of training made it worse: 92.4% to 88.0% top-1 on the same held-out clips, in 8 of 8 seeds, while leaving out as many others at random gave 92.1%. Leaving out only the 25 changed nothing that could be told from chance (92.6%; the difference varies by 2.7 points between seeds). One signer, 80 epochs, so it says nothing about other people. Do not delete clips for this without recording new ones.

### Practice and what an attempt says

- Practice has keyboard shortcuts and a "Keep going" switch that starts the next attempt by itself. A switch in the footer turns the single-letter and number keys off (WCAG 2.1.4).
- What an attempt was read as is kept (`attempts.read_as`: the model's likeliest label, the sign's own and `_idle` included; null before 29 Dec 2026). A miss is said in three kinds: another sign, with how many of the five tries before were read as it too; the right sign, but under the pass score; no sign. Say only that, never why. "See your attempt" draws its frames (`FrameReplay.tsx`), which stay in the page's memory and go with the next attempt, sign or page.
- Two signs count as mixed up only when the model's own mistakes would explain so many equal readings less than one time in twenty (`mixed_up` in `services/insights.py`). The model misread 28 of 97 held-out clips of P by itself: two equal readings within ten tries would come up for 83% of those who make every P well, and pass this rule for 7%; over all letters it is 15% and 4%. Then progress, and a sign's practice page after the miss, offer `/progress/practice/<id>-<id>`: both signs in turn, twice each, as extra practice. For a sign with 15% or more misread (`WEAK`; today P and Q) the misses say so. All this trusts the test in the model file, so a retrained model brings its own numbers.
- Which signs the model mixes up on people it has not seen cannot be told from the repository: neither the held-out clips of the letters nor the installed model's confusion matrix are in it (`ml/runs/<time>/confusion.csv` on the machine that trained it).
- Practice and translate show what the model was trained on, after a caution when that is one signer, few held-out clips or untested signs (`services/model_info.py`). A model file that will not load gives a message instead of a dead socket, and the reason in the log. The last good model is not kept.

### Which signs, and when

- `/review` goes through every due sign in one session. The queue is fixed when it loads, because a missed sign stays due. Coming back to one under way only takes out signs to come that were passed elsewhere since (`withoutReviewed` in `lib/review.ts`); the next few signs of a lesson do the same. From ten signs on, "Stop here" ends it with the summary of what was done; what was not reached stays due.
- "Start"/"Continue" opens `/lessons/<slug>/learn`, about five signs at a time (`lib/guided.ts` chooses; `SignSession.tsx` is shared with the review). "Spell a word" is a `SignSession` too, one attempt per letter; the word is never sent or stored. Nothing is said about how doubled letters are signed (T7).
- With nothing new and nothing due, home leads to extra practice of what was missed most in the last 14 days, if there is any, because that moves no review; a miss in practice, a quiz or "Spell a word" does. Somebody simulated who had tried all 34 signs after 17 days came to a home page with only "Browse lessons" on 3 of the 11 days after that. There it says that nothing is due and when signs come back, with no main button, because practice could then cost a sign its mastery.
- A quiz goes on after a reload, as on a phone that needed the memory (`lib/keptQuiz.ts`): in the same tab, for the same user and an unchanged lesson, for an hour. An answer whose result the reload lost is asked for again and sent with `extra`.
- On the home page the review is the main button once more than `SESSION_SIGNS` are due, else "Continue". Continuing repeats two due signs for each three new ones: somebody simulated who always pressed it had up to 34 of 34 signs due after ten days, and at most 17 with this rule (both at one session a day and 50% to 85% recognised). The end of a review, and of a lesson's last signs, leads to new signs by the same rule (`NextLesson.tsx`); before, that took three taps by way of progress and home, every day.
- Progress is counted out of the signs that can be scored (`practised` in `lib/guided.ts`), so that a lesson can be complete.
- `can_score` in the API says which signs the installed model has learnt. The guided path and the quiz leave the others out, "Next" passes over them, and their practice page says so in place of the camera. One that was practised, as before a retraining on fewer signs, is never `due`; its mastery and review date are kept until a model knows it again.
- A sign that was passed is due again from midnight of its day where the learner is (`review_at`), so whoever comes earlier than the day before finds it due. The page names its time zone in "start". One passed before 30 December 2026, or from a page opened before that update, is due to the minute until it is passed again, and one that comes later today is shown with its time. Times the server sends must name their zone (`in_utc`), because SQLite drops it and a browser then takes them for its own time.
- Extra practice (`/progress/practice`) is one session of the signs recognised least often. Its attempts are sent with `extra`, and `record_attempt` then leaves the schedule of a sign that is not due as it is, pass or miss. In all other practice a miss sets it back, but a pass counts only for a sign that is new or due: five in a row had "mastered" a sign within minutes. An attempt in which no sign was seen changes nothing.
- When the connection drops between an attempt and its result, or the sign is left while it is checked, the attempt may be stored. The next one at that sign is then sent with `extra`, so that the schedule moves once at most; both are kept. An attempt during which the page is hidden, or that would begin while it is, is dropped, since only part of the sign would be scored.
- **Days on the progress page** begin at midnight in the browser's time zone (`server/app/services/insights.py`). Signs are compared from `MIN_ATTEMPTS` attempts on. Demo mode stores no attempts, so nothing shows up there.

### Translating

- Sentences are written in the background (`ws/writer.py`), in order and at most four at a time unwritten, so signing goes on meanwhile. Those still unwritten when the server stops are stored as their glosses. A run of single letters is written as one word; the stored glosses stay single.
- What one person signs is for another to read, so the newest sentence stands beside the camera and is read out (`LastSentence.tsx`). "Show large" fills the screen with it, upside down for somebody across the table, and says that it is often wrong, which signs were read, and when the language model put words around them (`writtenAround` in `lib/translation.ts` compares the two, so nothing is stored for it).
- "Correct", there and in the history, keeps what the user says was meant in `translations.corrected`, beside the sentence and the glosses, which never change. It is free text of the user's own: it must not reach the sentence model, the log or training. Show, speak and copy `shownText`.
- While either is open no frames are sent: the hands in view then hold a phone or type. A sentence begun before goes on after.
- Past translations come 50 at first and then 200 at a time, the most the server gives at once. On coming back the newest are asked for again and the older ones stay as they were. A row is drawn again only when it changes (its functions stay the same ones) and laid out only near the screen (change `contain-intrinsic-size` with a row's height, about 154 px on a phone): with all 3,000 of a year loaded and the processor slowed four times, a deletion took 3.4 s of work and now 0.9, and the last "Load more" 3.4 s and now 0.8.
- `/translate` shows the last 50 sentences (`MOST_SHOWN`). With 1,000 on the page every prediction took over three times as long to draw, time that the tracking needs. Of sentences lost with the connection the last five stay (`MOST_LOST`): they never settle, and are above all others.
- MediaPipe gives x as a share of the picture's width and y of its height, and the model knows the camera's 4:3. So the live camera (`Camera.tsx`, for every page that has one) and `/translate/video` pass points on as they would be in such a picture (`lib/videoShape.ts`), and takes are saved so. A frame of a 4:3 picture is not touched. Without it, measured on 29 Dec 2026 with the 550 recorded clips of signs, nearly all of them trained on, had they been filmed in another shape: top-1 99.5% at 4:3, 98.4% at 16:9, 94.9% at 3:4 and 80.4% at 9:16; the translator then reads another sign in 0.2, 0.9, 3.8 and 9.5% of them. With it every figure is that of 4:3, which only shows that the sums are right: the clips were reshaped by calculation. One photograph through the real tracker in a picture of 4:3, 3:4 and 9:16 gave the same hand shapes to 1% of a palm's length, instead of 17 to 23% off in height. A phone held upright gives 480 by 640 (3:4) when asked for 640 by 480. Nobody has signed to one yet.
- **Takes from upright phones before this** (29 Dec 2026) are stored as if from 4:3, and nothing stored says so. The body may: shoulder width over the height from nose to shoulders (medians of a take) is 1.05 to 1.85 in the 565 clips, all of one signer, and would be 1.87 and more from 3:4. So none of those is one; for other people that border is not known.
- What is beside a running camera costs a weak phone something for every frame. Animate `transform` or `opacity`, never a width (`Meter`'s took 40% of the main thread's work on `/translate`); set state when something has changed, not for every picture; keep an `Intl` formatter (`lib/dates.ts`).
- `/translate/video` asks the video for its length again for every frame: one recorded in a browser says "Infinity" until its end was looked for. Only a `Trouble` there has words to show; anything else came from MediaPipe, which is then closed and started anew. A connection given up on purpose must leave `socket.current` first, or closing it is reported as a lost one. When the video or the tracker breaks halfway, the server is still told the end, and the page waits up to 30 s for what it had yet to read before it says what was wrong (`broke`).
- "Speak sentences aloud" says when the browser has no voice, after 3 s, because some list theirs late. "Speak" in the history says it once it was pressed.
- The sentence model (`services/sentence.py`) is shown examples, because small ones that were only told what to do wrote about the signs ("This is a person's name."). It may not think first (`think`), which takes minutes on a processor. Opening the translator has Ollama load it (`warm_up`), so that the first sentence is not given up after 15 s. Change the examples only with `server/tests/test_real_ollama.py` at hand: one more of them had HI come out as "He", and with spelled words as H-I in them a third of names were lost. A sentence that changes a spelled word is not shown (`keeps_spelling`).

### Pages

- A lesson shows its signs as small cards while none of them has a demonstration or description, and as large ones once any does; what is missing is then said once below them. Until then the way to see a sign is its link to the Sign Bank (`sign_bank_url`; for the letters the page with all of them). After a miss that link is with the result, and not above the camera, which is out of sight by then.
- The home page links to what a learner needs. The pages for training and testing the model are in the header.
- "Find a sign" on the home page looks through the glosses of all lessons (`GET /api/signs`, asked for when the field is first used). Enter goes to the first of them and does not open it. A sign's practice page keeps its sign in the address alone (`?sign=`), so a link always shows that one.
- On a home screen (`app/manifest.ts`) the app opens without the browser's bars, so there may be no back button and no reload: every page needs the header, and the server must not leave the browser on a page of its own. A sign-in that failed goes to `/?sign-in=failed`, or `set-up-wrong` where Google refuses the secret. There is no service worker, on purpose: nothing works offline. The icons were drawn from `app/icon.svg`, the header's mark; change them together.

## Gotchas

Web:

- **Next.js is 16.4.** It differs from older versions; read the docs in `web/node_modules/next/dist/docs/` before changing framework-level code.
- **WebSockets do not go through the Next proxy.** The browser connects straight to the server (`NEXT_PUBLIC_WS_URL`, which is fixed when the web app is built). The cookie still applies because cookies ignore ports. The server checks the `Origin` header against `FRONTEND_URL`.
- **Route types are generated.** `npx tsc --noEmit` fails on `LayoutProps` in a fresh checkout until `npx next typegen` (or a build) has run.
- **Dynamic routes need Suspense.** `cacheComponents` is on, so a page that reads `useParams`/`useSearchParams` must sit inside `<Suspense>` or the build fails.
- **A page that is left has no params.** It is only hidden, and rendered once more with `useParams()` empty. Do not drop state then because it no longer fits the param (`SpellView.tsx`). Nor take a missing param for a match: `undefined === undefined` broke lesson pages left while they loaded (`useLessonAhead`).
- **`/lessons/%E0%A4%A` answers 500.** Next 16.4 does that itself for a malformed address under any dynamic route, also in an empty app.
- **Security headers** are in `web/next.config.ts`: the camera for this site only, no framing. There is no `script-src`, because the prerendered pages have inline scripts that cannot carry a nonce.
- **Trying the practice UI without a model.** Build the web app with `NEXT_PUBLIC_MOCK_PRACTICE=1`: results are made up and nothing is stored.

Server:

- **Close codes need an accepted socket.** `authorise` accepts before closing with 4401 so the browser can see the code.
- **Python.** The server was developed on 3.14. PyTorch and MediaPipe's Python package may not support 3.14; check before starting `ml/` and use 3.12 or 3.13 there if needed.
- **User ids are never reused**, not even on SQLite (`sqlite_autoincrement` on `User`): clip files name a user by id alone, and so do cookies from before there was `user_sessions`. Keep that if the table is ever rebuilt.
- **Limits are per process.** Sockets and sentences of a user, inference threads and database connections are counted by each server process on its own, so two processes allow twice as much; the table at the end of docs/capacity.md lists them. Keep nothing in a process that another request must see: that one may go to another process. `MAX_CLIPS_PER_SIGN` (200) counts files, so it holds for all of them, but for a few more when many are sent at the same moment.
- **One user's rows in the order of `id`.** With `WHERE user_id = … ORDER BY id LIMIT …` Postgres may go through everybody's rows by id for a user who has many. Read translations with `of_user` (`services/translations.py`), and check a new query like it with a user who has 5% of a large table, all of them old.
- **WebSocket message size.** The Dockerfile caps messages at 4096 bytes (`--ws-max-size`); the largest are groups of three frames (3072) and a video's frame with its time (1032). Raise it there if a message ever grows.
- **WebSocket compression stays on.** uvicorn's default. With 64 sockets at 30 fps and recorded frames it takes 40% off the traffic (1147 to 687 bytes a frame on the wire) for 3 to 4% of a core and about 50 KB per socket. `--ws-per-message-deflate=false` turns it off if memory ever matters more.
- **uvicorn keeps idle connections for 30 s** (`--timeout-keep-alive` in the Dockerfile). Next keeps its own for 5 s, which is also uvicorn's default, and a request sent just as uvicorn hung up was answered 500. The same holds for a proxy in front of either: `deploy/training-vm/Caddyfile` has Caddy hang up first, and limits how long a request may take to come in, which uvicorn does not (docs/capacity.md).
- **`/api/health` is `async` on purpose.** With a database that hangs, 80 requests at once took all threads, and a plain function answered after 19 s.
- **A database that vanishes.** `GIVE_UP` in `core/db.py` ends the wait after 5 to 15 s when nothing comes back any more. One that is frozen, but whose machine still answers, holds its connections until it goes on; the log then says that every connection was in use.
- **Restarts.** Both Compose files have `restart: unless-stopped`. Postgres ends itself when the disk is so full that it cannot write its log, and without that it stayed away once there was room again.
- **Stopping the server.** uvicorn closes every socket at once (1012, after which the pages come back by themselves) and gives work under way 5 s (`--timeout-graceful-shutdown` in the Dockerfile), then cancels it. Docker kills after 10 s, so keep it below that. What must not be lost has to be stored when it is cancelled, by the time its task has ended, because threads are not waited for (`services/translations.py`).

Tests:

- **Tests on Postgres.** Set `TEST_DATABASE_URL` to an empty database; every table in it is dropped for each test.
- **Web unit tests.** `npm test` runs Vitest on `src/**/*.test.ts`, in Node with no browser. Keep them to code without React or DOM APIs, or add a DOM environment first.
- **Browser tests.** `npm run e2e` in `web/` runs Playwright and axe in Chromium on a build of its own (`.next-e2e`), against the real server on a throwaway SQLite file (`e2e/server.py`). It needs the server's Python packages (`PYTHON=` names the interpreter) and once `npx playwright install chromium`; `@playwright/test` is pinned to its browser version. Afterwards run `npx next typegen` if `tsc` misses route types.
- **What they do not cover:** tracking, the camera and MediaPipe. `e2e/FakeTracker.tsx` takes their place, and practice is mocked unless a test calls `realPractice(page)`. The files that do this replace the real ones in that build only, and CI checks that the normal build has neither the switch nor the fake camera. `engines.spec.ts` makes up what other engines do.
- **What must not creep up is counted:** the code a lesson and practice ask for (`e2e/weight.spec.ts`), and the queries and connections a score takes (`test_connections.py`). Each says what to do when it fails.
- **They run nine at once** (`WORKERS` in `e2e/ports.ts`), each worker with its own API server, database and Next server, on ports from 8100 and 3100 on, so a test may do as it likes with its server. What must happen within a second of the page's time is timed in the page (`handComesLate` in `e2e/test.ts`), because a test can be held up.
- **Races** hardly show without busy processes beside the tests (`python -c "while True: pass"`, two or more for each core). A page's HTML may come without its lessons then, as intended, so ask with `withLessons` in `html.spec.ts` first. And on a page that is put together for each visit (a lesson's, `/translate`) React may draw it before what came in the HTML is in its place, and for a moment there are two, one of them hidden: look for text in `page.getByRole("main")`.

### Other browsers, run by hand

`npx playwright test -c e2e/engines` in `web/` goes through the most important pages in Firefox and in WebKitGTK (Safari's engine), and says of each part whether it passed, failed or could not be tried. It takes a little over three minutes, needs what `npm run e2e` needs, whose build, server and made-up tracker it uses, and is not in CI. Run it after changes to the camera, video, practice or the layout.

- For Firefox: `firefox` and `geckodriver` on the `PATH` (conda-forge has both). For WebKitGTK, on Linux only: `apt install webkit2gtk-driver`. For both: `xvfb-run`, or else a display.
- `e2e/engines/tour.ts` is the tour, `driver.ts` the few WebDriver calls it needs. It clicks in the middle of the window, because WebKit's bar for downloads comes up at the bottom edge, and starts a browser again that has not begun within 15 s. WebDriver runs no script before the page's own, so `e2eRealPractice` is set on the home page and holds until the next page load.
- Last looked through at length, with screenshots of every page, on 30 Dec 2026 (Firefox 162.0.2, WebKitGTK 2.52.6): what the tour does, and dark mode, quiz, spelling, `/train`, two tabs, offline (Firefox alone), and MediaPipe on the normal build with a photograph for a camera, 4:3 and upright. Drawn by software, it tracked 2 to 3 frames a second there, too few for an attempt.
- WebKitGTK's own lacks: no WebGL on an `OffscreenCanvas`, which MediaPipe takes there, so the tracker starts in it only with `window.OffscreenCanvas` removed (Safari has had it since 17); no speech; and it guesses the length of a video that does not state one (0.4 s for one of 2 s), so `/translate/video` reads that much of it. It forgets what a test puts on `navigator.mediaDevices` unless the test keeps that object.
- What it does not prove about Safari or an iPhone: the camera and its permission, the speed of tracking on their graphics, video decoding (it uses GStreamer), speech, touch, the on-screen keyboard, the home screen, low power mode, and that Safari on a Mac gives a clicked button no focus.

## Open tasks

Each task can be done independently unless it lists a dependency. Claim one on the noticeboard before starting so two people do not build the same thing.

### T1. Sample recorder: done
`/record` page and `/api/clips` (`server/app/routes/clips.py`, `server/app/services/clips.py`). One `.npz` per clip under `server/data/clips/<label>/`: raw frames `(time, 256)`, `label`, an opaque `signer` id, `fps`. A "No sign" class (`_idle`) is recorded the same way. Clips are deleted with the account. Each take is sent with an id made up in the browser (`take`), here and on `/train`, so a take whose answer was lost can be sent again and is kept once. `DEV_LOGIN=true` gives a localhost-only sign-in so clips can be recorded without Google OAuth.
Verified with a live camera by the owner.
`/record` and `/train` are one component (`TakeRecorder.tsx`, `useTakes.ts`; `web/src/lib/takes.ts` decides). The signs the installed model has not learnt come first, then those with the fewest takes. "Keep going" records take after take (about 6 s each), goes on at 25 to the sign that needs takes most, and stops when no hand is seen. By hand it goes on to the next sign as well once one has its takes. The countdown is shared with practice (`COUNTDOWN_SECONDS`). This was run with a fake camera only.

### T2. Training pipeline (`ml/`): done, with a model installed that knows the letters and 8 of the 24 basic words
`ml/train.py` loads clips, augments them (mirror, roll, scale, jitter, frame drop, face dropout; every clip is cut to a one-second window, some straddling two signs), trains, holds out a whole signer when there is more than one, and writes `report.json` (top-1 and top-5 on the middle second of each held-out clip, top-1 on every one-second window, pass-score curve, signs with no held-out clip) and `confusion.csv` under `ml/runs/`. It exports one file, `server/models/signs.onnx`, with labels, pass score and training info in its metadata, moved into place atomically; the server picks it up on the next connection, and sockets that are open keep the model they began with.
The installed model (trained 11 Dec 2026) says of itself, in the metadata of `server/models/signs.onnx`: 39,912 training clips, 458 recorded in the app and 39,454 letters cut from Google's ASL fingerspelling data; 94.4% top-1 on 4,553 held-out clips; pass score 0.5. Of the held-out clips, 4,446 are letters by 9 signers who are in none of the training. P (71%) and Q (78%) are the weakest letters.
Its limits: 16 of the 24 basic words are not learnt. The other 8 (BAD, FRIEND, GOOD, HELP, NAME, NO, PLEASE, YES) come from one signer, with 9 to 21 training clips each, and were tested on 2 to 5 clips each by that same signer. "No sign" has 12 training clips, and 1 of 3 held-out ones was right. So `signers` is 1 and the app keeps its caution (`services/model_info.py`).
**People unlike the one signer** (29 Dec 2026). The 550 recorded clips of signs, changed by calculation, through what `/ws/practice` and `/ws/translate` run (a sample over the sockets themselves gave the same). All but 104 of them were trained on, so only the differences between rows count, and none of this is a real person, camera or tracker. The 104 (found by repeating `train.py`'s split) do worse than the table by 5 points at most, but for the camera 20° below (translator reads 80%). Practice is one second of a clip; "passes as another" is the same second scored for every other sign. In percent, practice as it was before the two changes below / with them:

| Clips changed to be | Passes | Passes as another | Translator reads it | Translator reads another |
|---|---|---|---|---|
| as recorded | 99.8 / 99.8 | 0.2 / 0.2 | 97.8 | 0.9 |
| mirrored, as by somebody left-handed | 99.8 / 99.8 | 0.0 / 0.0 | 97.3 | 0.7 |
| 3 times as far away, jumping by a pixel | 99.6 / 99.6 | 0.2 / 0.2 | 97.6 | 0.9 |
| 1.6 times as near, hands partly out of the picture | 90.2 / 90.4 | 6.5 / 0.4 | 85.1 | 1.5 |
| 0.3 of the picture to the signing hand's side | 40.2 / 40.2 | 43.6 / 0.9 | 35.6 | 1.6 |
| 0.35 of the picture lower | 63.8 / 63.5 | 29.3 / 1.1 | 59.3 | 1.1 |
| body never seen | 52.2 / 52.2 | 35.5 / 35.5 | 52.7 | 37.3 |
| tracked 5, 8, 10, 15, 30 times a second | 99.8 / 99.8 | 0.2 / 0.2 | 99.1, 99.1, 98.2, 96.4, 95.3 | 0.5 to 1.1 |
| half as fast; twice as fast | 98.7; 99.3, both | 0.9; 0.5, both | 99.6; 82.0 | 2.4; 0.7 |
| hand up 0.3 s late; 0.5 s | 97.8; 94.5, both | 1.6; 3.8 / 3.6 | - | - |
| camera tilted by 5, 10 or 15°, or the head by 10 or 15° | 99.3 to 99.8, both | 0.0 to 0.4, both | 97.1 to 97.8 | 0.7 to 1.1 |
| camera 10° below, looking up; 20° | 98.4; 87.5, both | 1.3; 6.5, both | 96.2; 85.5 | 2.2; 7.1 |
| camera 15° to a side; 30° | about 95; 53, both | about 3; 25, both | 93; 49 | 5; 27 |
| signing hand lost in 30% of frames, at random | 95.5 / 98.7 | 3.1 / 0.5 | 92.2 | 3.8 |
| signing hand lost for 40% of the time at once | 88.4 / 88.4 | 5.8 / 5.5 | 87.3 | 2.7 |
| face never seen | 99.6 / 99.6 | 0.2 / 0.2 | 97.8 | 0.9 |
| shoulders or hands 15% wider or narrower | 99.8 / 99.8 | 0.2 / 0.2 | 97.5 to 97.8 | 0.5 to 0.9 |

- How it was calculated: a hand counts as lost with over half of its points out of the picture. Cameras from below and the side turn the points in depth, with the body's depth taken as a fifth of what MediaPipe says; other guesses at it give 72% (a tenth) or 16% (two fifths) for the 20°. So the model stands angles badly, and how badly is not known.
- Which signs: I is read as J as soon as the hand comes late or goes missing for a moment; from below, U as R, M as S, E and X; from the side C, D, L, T, U, YES and NO. Without a body no word is read right but one, and 72% of the letters are. `/translate` says so once it has seen a hand and no shoulders for three seconds (`ShouldersHint.tsx`).
- Changed for it in `score_clip`: an attempt without a hand in any frame is no sign. The model called 3 in 4 of them BAD, so whoever practised BAD passed with no hand in view (which is why a few passes went). And a hand lost for up to a third of the attempt is held where it was (`hold_lost_hands`; 0.03 to 0.09 ms of the 2 to 3 ms that a score takes).
- Tried and dropped, for practice: leaving out the time before the hand is seen (0.5 s late: 96.0% pass, but it loses one clip as recorded), levelling the shoulders (helps from 25° on, makes the side worse), the mean with a second, mirrored pass of the model (a point at most, for twice the CPU). For the translator, holding a lost hand read 168 instead of 172 of 270 letters with 0.2 s between them, so it is left alone there. A body that is missing for part of the time could be put back too (translator: another sign 11.8 instead of 17.1% with it missing for the first half), but that is so in one recorded clip out of 565; think of it with pull request 27, where the hands and the body are tracked apart.
- For the next tuning of the translator: `MIN_WINDOW_FRAMES` also says how many of the newest frames must have a hand. Five are a second at 5 frames a second and a sixth of one at 30, so the words, whose hands go down soonest, are read in 97% and 84%. Half a second at any rate gave 100% at 30, with no more read as another sign; rows of signs were not tried with it.
- Worth recording: somebody left-handed, takes from 10 to 30° beside, above and below the camera, and "No sign" takes with no hand in view. Worth training: turns in depth beside the roll of `augment`, windows with the hand or the body missing for a while or altogether (an empty one is no sign), and I with a hand that comes late. The palm-frame branch goes at the angles in another way.

Still needed: about 25 clips each of the 16 other words, more "No sign" clips, and a second signer for all the words, so that their accuracy is measured on someone the model has not seen: first for the 8 words and "No sign", which the model knows from one person ([how to ask somebody](deploy/training-vm/README.md#5-ask-somebody-to-record)).

### T3. Practice scoring and progress (server): done
The client names the target sign, the server buffers frames, runs the model, answers with score, pass/fail and what a miss was read as, then writes `attempts` and updates `progress` (the review date of a due sign moves out on success and resets on failure; "no sign" is neither).

### T4. Lesson and practice UI (web): done, apart from what needs demo media
The demo slot, the descriptions and the "Name the sign" quiz wait for demo clips and reviewed text (T7).

### T5. Translator mode: built
Segmentation (`server/app/services/segmentation.py`) shows the model the last second of frames every 0.2 s; its constants were chosen before there was a trained model and need tuning against real signing.
Measured on 29 Dec 2026 with the installed model and the recorded clips (one signer, nearly all of them clips it was trained on, so better than anyone else will get) through `/ws/translate`:
- A clip alone is read exactly once in 531 of 550. I is read as I and J in 11 of 17.
- In a row, moving from one sign to the next, it is nearly never read wrongly but left out: 28 of 270 letters held for 1 s, 68 held for 0.7 s, 131 held for 0.5 s. A doubled letter always comes once (COFFEE is COFE).
- Guessing every 0.1 s instead, as pull request 27 does (30 Dec 2026, the clips and 27 rows of ten letters at 30 frames a second, straight through the segmenter): of clips alone 527 instead of 524 are read exactly once and 2 instead of 19 not at all, but 19 instead of 7 have another sign in them. In a row 267, 260 and 229 of 270 letters are read at 1, 0.7 and 0.5 s each, instead of 263, 230 and 164, with 2, 3 and 6 wrong ones instead of 0, 0 and 2. A sign is told 0.3 s sooner.
- A sentence ends 2.8 s after the hands go down. A pause of 2.5 s inside one cut it in two in 1 of 30, one of 3 s in 26 of 30.

### T6. Infrastructure: done
See Docker under "Current state".

### T7. Human-only tasks (owner)
- Create the Google OAuth client and `.env`.
- Open `/check` in a normal browser and confirm tracking, frame rate and hand labelling.
- Email `sgsl_linguistics@sadeaf.org.sg` to ask permission to use Sign Bank material for a portfolio project.
- Choose the ~50-sign vocabulary and get descriptions reviewed by an SgSL signer.
- Record training clips on `/record`: about 25 per sign plus "No sign" takes, and get a second person to record a set.
- Record reference (demo) clips for each sign.
- Say how doubled letters are fingerspelled in SgSL (the translator only repeats a letter after a pause).
- Decide whether a failed attempt resets a sign's mastery to 0 or steps it down one level.

Questions that came up since, each left as it is until answered:

- May MediaPipe go on reporting to Google (see "Camera and tracking"), and should the app say so?
- Are the debug panels on `/translate` to stay open by default?
- Are the clips of `u1` to stay in the public repository? On a new database they belong to nobody.
- Are there to be two training pages, `/record` and `/train`?
- Should the server refuse a short `TRAINING_ACCESS_CODE` instead of warning (T8)?
- Should a take wait until a hand is seen, instead of being set aside?
- Does somebody left-handed mirror every sign in SgSL, J and Z included, and should demonstrations then be shown mirrored too? The app says only that the model reads both.
- After how long a pause does a sentence end (T5)?
- Is somebody who comes nearly every day to be signed out every 14 days, or does the time begin again with use?

### T8. Training page on a VM: built, not yet deployed
`/train` (`web/src/components/train/Trainer.tsx`) and `/api/training` (`server/app/routes/training.py`, `server/app/services/training.py`). Takes go into Postgres (`training_samples`: raw frames as bytea, label, frame count, fps, anonymous contributor hash, time); signs added on the page go into `training_signs`. No Google sign-in: a shared `TRAINING_ACCESS_CODE`, required unless `FRONTEND_URL` is localhost. `ml/pull_samples.py` syncs the takes into clip files that `train.py` reads. `deploy/training-vm/` runs Postgres, server, web and Caddy (HTTPS, needed for the camera) on a Linux VM. Optional Cloudflare tunnel profiles (`tunnel` with the owner's free account and a fixed hostname, `quick-tunnel` with none) let people outside the network reach it without opening router ports.
Guessing the code: a wrong one waits a second and is logged, once a minute with how many more there were. Nobody is counted by address or locked out, because a right code must always work and no address can be trusted to be one person (one room, a tunnel, a made-up header). So a script that does not wait for its answers can still try some hundred a second, and only a code of 16 or more random characters stops it; the server warns at its start about a shorter one.
Training on takes of two people was tried on 29 Dec 2026 with a made-up second one (the first one's, moved and jittered): pull, test on that person, export and load all work. By itself `train.py` holds out only somebody with at least 30 clips, when another has as many, and warns of signs that only that person recorded, since the model then does not learn them. The VM's README still names `--test-signer`: the model to use is trained on everybody.
Tested: server endpoints (pytest, SQLite), the pull script against made-up rows, and the page's code, sign list, add and remove flows in a browser against a stubbed API. The Docker stack was run under Docker Engine in WSL (Ubuntu 22.04): migrations on Postgres 16, takes through Caddy over HTTPS, a pull, and the training container (`ml/Dockerfile`, `deploy/trainer/`) training on the CPU from that database. The tunnel route (Caddy's internal port 8080) was checked inside Docker; no tunnel was connected to Cloudflare. Not yet: a real take recorded through `/train`, a real VM, a live Cloudflare tunnel, or the training container on the GTX 1660 Super (the image has sm_75 kernels, but no NVIDIA GPU was available to run it).

## Running and testing

See [README.md](README.md). Before opening a PR: `pytest` in `server/`, and `npx next typegen`, `npx tsc --noEmit`, `npm run lint`, `npm test` and `npm run e2e` in `web/`.
