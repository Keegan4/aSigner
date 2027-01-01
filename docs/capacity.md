# How many people one server holds

Measured on 30 December 2026 with real uvicorn, the installed `signs.onnx`, Postgres 16 and
real recorded frames. The server had 3 cores of a 4-core cloud machine; the clients and
Postgres shared the fourth. No sentence model was set, so Ollama is not part of this.

**One load step "N" is** N people translating at 30 frames a second, N/4 practising back to
back (a scored attempt about every 3 s), and N/4 REST requests a second. It ran for 12 s after a
6 s warm-up, with a new server each time. *Backlog* is how far behind the camera the translator
was at the end of that; a server that keeps up stays under about 20 ms.

Medians of five runs, with the range. *Before* and *now* took turns, so the machine's good and bad hours hit both.

| Processes | N | Backlog before | now | Score before | now | REST before | now | CPU now | Memory now |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 64 | 3 (2-9) ms | 4 (3-8) ms | 33 ms | 28 ms | 23 ms | 12 ms | 1.1 cores | 158 MB |
| 1 | 80 | 4 (3-31) ms | 8 (5-12) ms | 57 ms | 31 ms | 63 ms | 21 ms | 1.3 cores | 161 MB |
| 1 | 96 | 3.0 (0.6-4.4) s | 8 (5-17) ms | 353 ms | 33 ms | 740 ms | 27 ms | 1.5 cores | 164 MB |
| 1 | 112 | 6.2 (5.7-8.0) s | 155 ms (6 ms-3.7 s) | 472 ms | 248 ms | 782 ms | 145 ms | 1.9 cores | 170 MB |
| 2 | 128 | 110 (8-531) ms | 11 (5-18) ms | 36 ms | 30 ms | 30 ms | 21 ms | 1.9 cores | 300 MB |
| 2 | 160 | 4.8 (4.2-12.6) s | 62 (28-704) ms | 103 ms | 39 ms | 121 ms | 37 ms | 2.3 cores | 305 MB |
| 2 | 192 | 17 (17-18) s | 6.2 (2.3-7.2) s | 348 ms | 92 ms | 728 ms | 49 ms | 2.5 cores | 331 MB |

An hour later one process kept up at 112 in four runs of five; at 128 it never did. The machine's speed differs
that much from hour to hour, so compare two versions only in turns.

## What gives out first

Python's interpreter lock, not the cores, the database or memory: one process stops at about 1.9 cores however
many there are. Signs are then read late, further and further behind, before anything fails. The share of the
time that the lock was held, at N = 80 (py-spy; the load client used a quarter of a core and was not the limit):

| | Before | Now |
|---|---|---|
| Normalising frames | 42% | 21% |
| REST requests and the database | 14% | 23% |
| Handing windows to the inference threads and back | 10% | 15% |
| Sending answers | 6% | 8% |
| Receiving messages | 6% | 7% |
| Checking frames | 4% | 2% |
| In all, of the time | 56% | 44% |

Receiving looks small there, but around each message are calls to the system and the event loop that py-spy counts elsewhere.

The 23% at N = 80, which is 20 requests a second and 7 attempts, are made up of: storing an attempt 8%, FastAPI and uvicorn 5%,
the routes themselves 5%, handing work to threads 4%, the session check 2%, the cookie's signature 0.5%.
Milliseconds of processor time for one request, medians of seven parts with the range, both servers side by side:

| | Before | Now |
|---|---|---|
| `/api/me` | 2.4 (2.3-2.6) | 2.1 (2.0-2.5) |
| `/api/progress` | 3.6 (3.5-3.8) | 3.3 (3.1-3.5) |
| `/api/progress/recent` | 5.4 (5.0-5.8) | 4.7 (4.2-5.0) |
| `/api/lessons` | 3.2 (3.1-3.4) | 3.0 (2.7-3.1) |
| `/api/lessons/alphabet` | 4.1 (3.9-4.9) | 3.0 (2.8-3.1) |
| `/api/translations?limit=50` | 4.4 (4.2-4.6) | 3.6 (3.4-4.1) |

With people signing beside it (seven runs each at N = 80) none of that shows: 115% and 117% of a core, and the same backlog,
scores and pages. It does not change how many people a server holds. What is left is spread thinly over FastAPI and SQLAlchemy.

What was tried:

- **Kept:** what only looks something up for a route is `async`, so that it is not handed to a thread; lessons and translations are read
  as columns and answered as they are, without FastAPI going through each value; the ids of all signs are not read for `recent`.
- **Kept:** a frame is normalised with fewer calls to numpy (25 instead of 68 µs, the same numbers to the last bit).
  Alone, one process kept up at 96 in three runs of five instead of none.
- **Kept:** the browser sends three frames in a message, which took 10% to 17% off the CPU and made it five of five.
  A sign is reported about 30 to 65 ms later, of about 1.1 s. Pages that still send single frames are read as before.
- Two in a message: three runs of five at 112, where three in a message had four.
- One model run for several people: the exported model takes one window at a time.
- Handing the lock over ten times as often (`sys.setswitchinterval`): no clear difference.
- Inference threads: two are the default. With one, the model fell behind at 112 in each of five runs; with four
  (27 December), a score took 76-155 instead of 21-23 ms.

## Sizing

- Up to about 90 people signing at once: one process and 2 cores.
- More: `WEB_CONCURRENCY=2` with 3 cores for up to about 120. It kept up at 128 in all five runs; at 160 it was only a little behind, and used 2.3 of the 3 cores.
- A third process added little on 3 cores (27 December); expect to need about 1.5 cores for each. More than 3 cores were not tested.
- Leave headroom. New sockets are shared out between processes by the operating system, not evenly,
  and the fullest one falls behind first.
- With pull request 27, which guesses twice as often (`STRIDE_SECONDS = 0.1`), one process holds about 65 people instead of 100. In five runs each,
  in turns (30 December), at 64, 80, 96 and 112 people the frames waited 20 ms or less in 4, 2, 0 and 0, without it in 5, 5, 5 and 3.
  At 64 it took 1.45 cores instead of 1, at 80 2.0 instead of 1.25.

## A class on one Wi-Fi

Measured on 31 December 2026: 30 people who open the app within one minute, sign in, practise, take the quiz (its last answer in the same
second) and ten of them translate, over one line of 20 Mbit/s and 40 ms there and back. Six were browsers with a stand-in for the
tracker that downloads the same files, the others scripts. One process with real `signs.onnx`, behind Caddy.

- **The line gives out first, not the server.** Each phone downloads 17 MB on its first visit, 530 MB in all. From the camera page to Record
  took nearly three minutes for everybody (median 165 s; alone on the line 8 s). Afterwards almost nothing is loaded.
- About how long until thirty first visits are loaded: 14 minutes at 5 Mbit/s, 3.5 at 20, 1.5 at 50, under one at 100. Worked out, not measured, but for 20.
- A score took 55 ms (95%: about 100), thirty at once 184 (207). Pages took under half a second, the server 22% of a core in its busiest second and 178 MB.
- Nothing is limited by internet address. An account shared by a class is: it may have 10 connections (`MAX_SOCKETS_PER_USER`).

For a class: have everybody open the camera check (`/check`) at home or in the days before, signed in, in the browser they will use and not in a private window.
Otherwise let one row begin after another: the last is ready no later, and the others sooner.

## Restarting

Measured on 28 December 2026 on the same machine: 75 people translating and 25 practising, a slow
fake sentence model, `SIGTERM`, then a new server as soon as the old one had gone.

| Processes | Sentence model takes | Runs | Old server gone after | New one ready in | Served again after that, median / last |
|---|---|---|---|---|---|
| 1 | 5 s | 4 | 5.6 s | 2.4-2.5 s | 3.5-4.0 / 7.6-8.9 s |
| 2 | 5 s | 6 | 5.5-5.7 s | 2.5-2.6 s | 1.9-2.4 / 4.3-5.1 s |
| 1 | 14 s | 2 | 5.7 s | 2.4-2.5 s | 3.4 / 7.6 s |

With nothing left to write, the old server is gone in under half a second. Every finished sentence
and scored attempt was stored; sentences the model had not got to are stored as their glosses.
An attempt being scored at that moment is stored too, but its result may not be shown.

The pages come back at random moments, at most about 60 connections in one second. They try for about a minute, so a restart that takes longer leaves them with "Try again".

## One user against the others

Measured on 28 December 2026: one process on 2 cores, 20 people practising, 10 page loads a second,
and one user who repeats something 20 times in parallel (10 sockets, which is all one user may
have). Alone, a score takes 10 ms and a page 7 ms (median; 95%: 14 and 11 ms). Runs of about 9 s,
one each unless a range is given.

| One user repeats | Score, median / 95% | Page, median / 95% |
|---|---|---|
| Any one of the usual pages | 14-89 / 19-126 ms | 8-116 / 14-171 ms |
| The history of 3,000 translations | 189 / 299 ms | 277 / 398 ms |
| The download of 20,000 attempts | 148 / 215 ms | 205 / 339 ms |
| Lists and counts of clips (5,200 stored) | 17-60 / 23-87 ms | 11-66 / 19-107 ms |
| Uploads of takes | 63-74 / 92-109 ms | 79-100 / 118-141 ms |
| Attempts or video frames as fast as they go, 10 sockets | 39-47 / 52-64 ms | 35-59 / 66-79 ms |
| Messages of one byte, 10 sockets | 63-84 / 158-250 ms (was over 5 s) | 59-91 / 165-219 ms (was none in time) |
| Requests of 24 MB, signed in or not | 24-180 / 49-234 ms (was over 3 s, and 1.7 GB of memory) | 17-575 / 412-641 ms |

None of these needs a limit of its own: nobody notices a quarter of a second. What does have one:

- Sockets: `MAX_SOCKETS_PER_USER`. A request's body: 16 KB, or 300 frames for a take.
- Sentences: the model writes one at a time for each user. With a model that takes 1 s and writes one at
  a time, 20 requests of one user made everybody else wait for the full 15 s, and they got the glosses;
  now they wait 1.4 s.
- Clips of one sign on `/record` from one user, and on `/train` from one browser: `MAX_CLIPS_PER_SIGN`, 200. One user could otherwise store about 30 MB a second.
  Opening a sign on `/record/clips` also unpacks up to that many, to find those with no hand for most of the time:
  12 ms for 25 clips, 75-105 ms for 200 (29 December 2026, the function alone). Other lists wait meanwhile.

Without a limit: the attempts and the history, whose rows are small, and takes on `/train`, which
anyone with the access code can send under any number of names.

## A large database

Measured on 28 December 2026: Postgres 16 with its default settings on the same machine, all in memory; 2,000 users,
5 million attempts, 100,000 progress rows, 1 million translations and 200,000 takes from `/train` (with 4 KB of frames
each, not 30). An ordinary user has about 1,700 attempts and 340 translations, the heaviest 308,000 and 62,000. Times are
those of the queries alone, unless the request is named.

| | Ordinary | Heaviest |
|---|---|---|
| Progress | 0.1 ms | 0.2 ms |
| Last 14 days | 0.3 ms | 7 ms |
| Storing an attempt or a translation, each statement | under 0.4 ms | under 0.4 ms |
| A page of translations, whole request | 9 ms | 9 ms (was 148 ms, going through everybody's) |
| Counts on the account page | under 2 ms | 32 ms, of which attempts 23 ms |
| A page of 500 rows of the download | 0.5 ms | 0.5 ms (was up to 120 ms) |
| Deleting the account, whole request | 50 ms | 0.6 s |

- What the pages of a learner ask for does not grow with their history, but for the counts on the account page (29 December 2026, 5,000 people
  with a month of practice each, whole requests, medians of 60): with a month and then three years at 100 attempts a day, progress took 6.5 and 6.7 ms,
  the last 14 days 8.3 and 10.5 ms, the counts 6.8 and 34 ms.
- Nothing sorts on disk. Only the small tables of lessons and signs are read whole.
- One count grows with everybody's data: the takes of each sign on `/train`, 19-31 ms for 200,000. That is far
  more than are asked for (25 a sign), so it was left.
- Nothing deletes a row of `signs`. Whoever does by hand waits for a scan of all attempts and progress, which have no index on it.
- Migrations: all after the training tables took 3 s here, most of it one index on attempts. They run in one transaction:
  attempts, translations and progress can not be written meanwhile, and part of the time not read either. The container migrates
  before it serves, so only a second server on the same database would notice.

## What each process has of its own

| | With W processes |
|---|---|
| Database connections | Up to W x (`DB_POOL_SIZE` + `DB_MAX_OVERFLOW`), 15 each by default. Postgres allows 100, so change one of them from 6 processes on. No run was seen to use more than 7 in all. |
| Sign model and app | About 135 MB more memory for each; with the pages in memory shared out, 95 MB fresh and 128 MB at most in the runs below |
| `INFERENCE_THREADS` | Each has its own, two by default |
| Threads for the clips folder | Each has its own eight (`CLIP_THREADS` in `server/app/routes/deps.py`) |
| `MAX_SOCKETS_PER_USER`, sentences | Counted by each, so one user may get up to W times as many (seen: 12-20 sockets with two processes, 27-33 with four) |
| Clips of a sign, `MAX_CLIPS_PER_SIGN` | Files are counted, so once for all. Takes sent at the same moment may each find room for the last one: 16 at once went up to 4 over the 200. |
| A replaced model file | Each loads it once, at the next request or connection it gets that needs it |
| Migrations and seed | Run once, before the processes start (`server/Dockerfile`). Start one container at a time: two starting together would both run them. |

### Half an hour of mixed use

Run on 28 December 2026 with 2 and with 4 processes, 34 minutes each: 12 people who practise, translate, record, train and
delete, each request on a connection of its own, and each answer compared with what that person had done before. 22 times in
each run a worker was stopped (`SIGTERM`), killed, or all were replaced one by one (`SIGHUP` to the main process), and
15 times the model file was replaced. Of 73,000 and 76,000 requests none was answered with something out of date or
wrong, also when one take was sent three times at once. After a new model file, 32 requests at once all went by the new one.

- A worker that is gone is replaced in 0.1-6 s; `SIGHUP` replaces all in 3-6 s. Their sockets close and the pages come back.
- What is lost with a worker that is killed, or runs out of memory, is what it was doing: an attempt not scored yet and the
  sentences still being written (2 of 734 in another seven minutes with 8 kills). With `SIGTERM` and `SIGHUP` none was.
- Memory levelled off at 120-128 MB a process, and no process kept more files or connections open than it began with.

## Over a long time

Measured on 30 December 2026: one process on Postgres for 18 minutes with 42,000 operations, 60 at once: sockets opened,
used, cut off and refused, sign-ins, takes, exports and pages, with a sentence model that timed out or failed.

- Memory rose from 172 to 188 MB and stayed there for the last ten minutes. Python's objects (163,000), threads (about 40),
  open files (about 30) and database connections (6) did not grow. What grows for the first 15 minutes is the list of takes
  thrown away (`services/discarded.py`), which keeps each for so long.
- Next's server stayed between 314 and 322 MB over 15,000 visits, also to made-up addresses and with downloads cut off.
- A connection that says nothing, or stops halfway through a request, is kept for as long as the other side keeps it: of
  300 such, 200 were still open after 95 s. uvicorn has no limit for that. A sign-in or a page passes through Next, but the
  sockets come straight from the browser, so a phone that vanishes at that very moment leaves an open file behind until the
  next restart. A proxy in front ends them, if it has a limit: Caddy gives a header one minute by itself, but a body that stops halfway
  only from 2.11.6 on, so `deploy/training-vm/Caddyfile` gives a whole request two. Tried with Caddy 2.10.2 and 2.11.9: an
  idle WebSocket, a download of six minutes and 300 KB sent within one minute were not cut off.
- Whichever end keeps idle connections for less must be the proxy's. With Caddy's own two minutes, 12 of 1,920 POSTs to a web app and
  3 of 512 to the server, sent just as those hung up and with both kept busy, were answered 502. With `keepalive` as it is in that file none was.
