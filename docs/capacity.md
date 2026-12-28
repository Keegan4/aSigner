# How many people one server holds

Measured on 27 December 2026 with real uvicorn, the installed `signs.onnx`, Postgres 16 and
real recorded frames. The server had 3 cores of a 4-core cloud machine; the clients and
Postgres shared the fourth. No sentence model was set, so Ollama is not part of this.

**One load step "N" is** N people translating at 30 frames a second, N/4 practising back to
back (a scored attempt about every 3 s), and N/4 REST requests a second. It ran for 15 s after a
6 s warm-up, with a new server each time. *Backlog* is how far behind the camera the translator
was at the end of that; a server that keeps up stays under about 20 ms.

| Processes | N | Backlog, median | Score, median / 95% | REST, median / 95% | CPU | Memory |
|---|---|---|---|---|---|---|
| 1 | 96 | 3 ms | 16 / 34 ms | 10 / 37 ms | 1.3 cores | 180 MB |
| 1 | 112 | 4 ms | 21 / 54 ms | 18 / 64 ms | 1.5 cores | 183 MB |
| 1 | 128 | 0.2 s, growing | 201 / 262 ms | 96 / 144 ms | 1.8 cores | 186 MB |
| 1 | 160 | 7 s, growing | 323 / 384 ms | 143 / 247 ms | 1.8 cores | 223 MB |
| 2 | 160 | 4 ms | 17 / 68 ms | 10 / 33 ms | 2.0 cores | 320 MB |
| 2 | 192 | 3 s, growing | 30 / 303 ms | 27 / 132 ms | 2.3 cores | 343 MB |
| 3 | 160 | 5 ms | 13 / 63 ms | 9 / 45 ms | 2.1 cores | 427 MB |
| 3 | 192 | 2 s, growing | 15 / 282 ms | 10 / 76 ms | 2.4 cores | 441 MB |

## What gives out first

Python's interpreter lock, not the cores, the database or memory. One process stops at about 1.8
cores however many there are. Signs are then read late, further and further behind, before
anything fails: at 160 sockets were still open and answered.

Inference threads take part in that. With one per core, as it was, they crowded out everything
else. At N = 112, three runs each:

| Inference threads | Score, median | REST, median | REST, 95% |
|---|---|---|---|
| 4 (one per core) | 76-155 ms | 117-347 ms | 351-488 ms |
| 2 (now the default) | 21-23 ms | 18 ms | 51-70 ms |

## Sizing

- Up to about 100 people signing at once: one process and 2 cores.
- More: `WEB_CONCURRENCY=2` with 3 cores holds about 160. A third process added little on 3 cores;
  expect to need about 1.5 cores for each. More than 3 cores were not tested.
- Leave headroom. New sockets are shared out between processes by the operating system, not evenly,
  and the fullest one falls behind first.
- Guessing twice as often (`STRIDE_SECONDS = 0.1`) costs about 45% more CPU at the same load. One
  process still kept up at N = 96, at 1.9 cores.

## Restarting

Measured on 28 December 2026 on the same machine: 75 people translating and 25 practising, a slow
fake sentence model, `SIGTERM`, then a new server as soon as the old one had gone. One run each.

| Processes | Sentence model takes | Old server gone after | New one ready in | Served again after that, median / last |
|---|---|---|---|---|
| 1 | 5 s | 5.6 s | 2.5 s | 3.5 / 7.6 s |
| 2 | 5 s | 5.7 s | 2.6 s | 1.9 / 4.3 s |
| 1 | 14 s | 5.7 s | 2.5 s | 3.4 / 7.6 s |

With nothing left to write, the old server is gone in under half a second. Every finished sentence
and scored attempt was stored; sentences the model had not got to are stored as their glosses.
An attempt being scored at that moment is stored too, but its result may not be shown.

The pages come back at random moments, at most 29 connections in one second with one process and
59 with two. They try for about a minute, so a restart that takes longer leaves them with "Try again".

## What each process has of its own

| | With W processes |
|---|---|
| Database connections | Up to W x (`DB_POOL_SIZE` + `DB_MAX_OVERFLOW`), 15 each by default. Postgres allows 100, so change one of them from 6 processes on. No run was seen to use more than 7 in all. |
| Sign model and app | About 135 MB more memory for each |
| `INFERENCE_THREADS` | Each has its own, two by default |
| `MAX_SOCKETS_PER_USER` | Counted by each, so one user may get up to W times as many |
| A replaced model file | Each loads it at the next connection it gets |
| Migrations and seed | Run once, before the processes start (`server/Dockerfile`). Start one container at a time: two starting together would both run them. |
