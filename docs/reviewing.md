# Reviewing pull request 38

For the owner, before merging. Pull request 38 stands on 37: 37 is about 11,000 new lines on `main`, 38 about 18,500 on 37, and nearly half of each is tests. Read them apart, with 37 as the base of 38, and by file: later commits often change what earlier ones added.

## In which order

1. [HANDOFF.md](../HANDOFF.md), "How it works, and why" and T7. It says what was meant.
2. The app itself, for half an hour on a phone and a laptop: sign in, practise, record a take, translate, look at `/account`. "Never verified" in HANDOFF.md lists what nobody has yet seen work.
3. The eleven places below.
4. The rest of `server/app` (4,400 lines), then `web/src/hooks` and `web/src/lib`, which hold most of the web app's state, then the pages.

## Where a mistake would cost most

**1. Migrations** (`server/migrations/versions/`). Four are new in 37, three in 38, after `a3bd5d901aad`. They run by themselves when the server starts.
Check: back up before (README, "Update"). None deletes a row or a column on the way up; going back loses `read_as` and `corrected`. `b7c03e5f8a29` builds the `users` table anew, on SQLite only.

**2. Who is signed in** (`services/sessions.py`, `routes/auth.py`).
Check: `signed_in_user` asks for the user, the session's row and its age together; every route that is somebody's takes `current_user` (deleting the account asks `signed_in_user` itself); signing out deletes the row. The callback takes only a verified address from Google and finds the user by `sub`, never by address; `sign_in` there looks again only if the account came or went meanwhile. Only a page of the app can follow: `page_left`, `test_sign_in_back.py`.

**3. One user acting as another** (`session_user_id` in `routes/deps.py`, `ws/session.py`, `core/origin.py`; `actingAs` in `web/src/lib/request.ts`).
Check: whatever the web app stores or deletes for a user names that user, by `actingAs(user)` or in its socket (signing out does not; `/train` has a code and no user). Home asks for progress before it knows who is signed in, and shows it only to its `user_id` (`Home.tsx`). Every query for a single row also asks whose it is (`routes/translations.py`, `_own_clip` in `routes/clips.py`, `delete_sample` in `services/training.py`).

**4. Deleting an account** (`delete_me` in `routes/me.py`, `_store_clip` in `routes/clips.py`).
Check: clips go first, then the user with all rows (`ondelete="CASCADE"` in `models.py`), then the clips once more. A clip being saved meanwhile removes itself. `glob(f"{signer}_*")` must keep its underscore, or `u1` would take `u10` along.

**5. Files named by a request** (`_SAFE`, `_CURSOR` and `TakeId` in `routes/clips.py` and `routes/deps.py`).
Check: nothing from an address becomes part of a path without one of them.

**6. What is said to be stored** (`PRIVACY` in `Trainer.tsx`, the list in `AccountView.tsx`, the text in `Camera.tsx`, against `models.py` and `services/account.py`).
Check: each is true, and the download has every column with something of the user's. MediaPipe reports usage to Google and the app does not say so: yours to decide (T7).

**7. Scoring and the review date** (`score_clip` and `record_attempt` in `services/practice.py`; `unsure` in `PracticeSession.tsx`, `lost` in `web/src/lib/keptQuiz.ts`).
Check: a pass needs the sign to be the likeliest and to reach the pass score; `extra` leaves a sign that is not due alone; an attempt whose result was lost, also by a reload during a quiz, is sent as `extra` when it is made again, so that the date moves once.

**8. What the model is given** (`recognition/features.py`, `web/src/lib/tracking/features.ts`, `web/src/lib/videoShape.ts`).
Check: both layouts are the same 256 numbers. A mistake here raises no error, only worse answers and wrong takes. `inCameraShape` must leave a 4:3 picture as it is.

**9. Takes that are not saved yet** (`web/src/hooks/useTakes.ts`, `services/discarded.py`, `_hold` in `services/training.py`).
Check: a good take that could not be sent goes to `unsaved` and stays on the page (unless there are too many of the sign); the same take sent twice is kept once; one that was discarded is refused when it comes late (within one server process only); a sign added on `/train` cannot be removed while its first take is saved.

**10. Sentences when the server stops** (`services/translations.py`, `ws/writer.py`).
Check: whatever is under way is stored when it is cancelled, once, and as its glosses if the model had not answered.

**11. Pages that are shared by all visitors** (`web/src/lib/lessonsAhead.ts`, `headers` in `web/next.config.ts`).
Check: what goes into the HTML is asked for without a cookie, and holds nothing of a user's.

## What the settings must be

`SESSION_SECRET`, `FRONTEND_URL` (sockets and `core/origin.py` go by it) and, for `/train`, a `TRAINING_ACCESS_CODE` of 16 random characters. The server refuses to start or warns when one is wrong (`core/config.py`). Deploy the server before the web app; Docker Compose does.

## What can be skimmed

- `web/src/components/ui/` and `styleguide/`: how things look: see `/styleguide`.
- `web/e2e/` and `server/tests/`: the names of the tests are the shortest list of what is promised.
- `docs/capacity.md`: measurements, for when many people come at once.

Not covered by any test: a real camera, MediaPipe's tracking, a real Google sign-in and a real sentence model.

Then [merging.md](merging.md) for how to merge it and the other open pull requests.
