import asyncio
import json
import time
from collections.abc import Mapping
from datetime import tzinfo

import numpy as np
from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.db import get_session_factory
from app.models import Progress, Sign
from app.recognition.recogniser import Recogniser, UnusableModel, get_recogniser
from app.services import translations
from app.services.inference import run_inference
from app.services.insights import mixed_up, tries_before, zone_for
from app.services.model_info import describe, misread_share, weak_at
from app.services.practice import MAX_FRAMES, MIN_FRAMES, Score, in_utc, last_window, score_clip, store_attempt
from app.services.sessions import signed_in_user
from app.ws.frames import Unpacker
from app.ws.session import SignedOut, socket_user

router = APIRouter()

BAD_MODEL = "The installed sign model cannot be used. The server's log says why."

# When a frame arrived. A name of its own so tests can replace it.
clock = time.monotonic


def find_sign(sessions: sessionmaker[Session], sign_id: int) -> Sign | None:
    if not 0 < sign_id <= translations.MAX_ID:  # Postgres would refuse the question
        return None
    with sessions() as db:
        return db.get(Sign, sign_id)


def seen_before(db: Session, recogniser: Recogniser, user_id: int, sign: Sign, closest: str) -> dict | None:
    """How often the tries before a miss were read as the same other sign, None if none was.

    `sign_id` is that other sign, if the two are worth practising together (`mixed_up`).
    """
    times, of = tries_before(db, user_id, sign.id, closest)
    if times == 0:
        return None
    other = None
    if mixed_up(times + 1, of + 1, misread_share(recogniser, sign.gloss)):
        other = db.scalar(select(Sign.id).where(Sign.gloss == closest))
    return {"times": times, "of": of, "sign_id": other}


def keep(
    sessions: sessionmaker[Session],
    cookie: Mapping,
    recogniser: Recogniser,
    user_id: int,
    sign: Sign,
    result: Score,
    extra: bool,
    zone: tzinfo | None,
) -> tuple[Progress, dict | None]:
    """Store the attempt, unless the user has signed out since, and look at the tries before it.

    In one go: with a thread and a session for each step, a score took a third longer while 64 were signing.
    """
    with sessions() as db:
        if signed_in_user(db, cookie) is None:
            raise SignedOut
        progress = store_attempt(
            db, user_id, sign.id, result.score, result.passed, extra, result.read_as, zone, result.no_sign
        )
        return progress, seen_before(db, recogniser, user_id, sign, result.closest) if result.closest else None


@router.websocket("/ws/practice")
async def practice(
    ws: WebSocket,
    sessions: sessionmaker[Session] = Depends(get_session_factory),
    recogniser: Recogniser | None = Depends(get_recogniser),
    user_id: int | None = Depends(socket_user),
):
    """Score attempts at a named sign.

    Text messages are JSON. The client sends {"type": "start", "sign_id": n},
    then binary landmark frames, one or a few in a message, then {"type": "score"}.
    With "extra": true in the start, a miss leaves the schedule of a sign that is not due
    as it is (`record_attempt`). "timezone" there, an IANA name, says when the learner's days
    begin (`review_at`).
    The server answers with "ready" (which says what the model was trained on),
    "result" or "error". A result stores the attempt and updates progress; the
    client may then start again on the same socket. A miss says what the model read:
    "closest", another sign, with "before" (`seen_before`); "no_sign"; or "unsure", the
    right one but not clearly. "weak" is the model's own test of a sign it often misreads.

    An attempt is the last WINDOW_SECONDS of frames before "score": the length
    the model is trained on. The practice screen sends exactly that much.
    """
    if user_id is None:
        return

    async def error(code: str, message: str):
        await ws.send_json({"type": "error", "code": code, "message": message})

    sign: Sign | None = None
    extra = False
    zone: tzinfo | None = None
    frames: list[tuple[float, np.ndarray]] = []  # (when it was taken, raw frame)
    unpacker = Unpacker()
    try:
        while True:
            await asyncio.sleep(0)  # receiving a queued message does not yield, so a flood would starve others
            message = await ws.receive()
            if message["type"] == "websocket.disconnect":
                return
            payload = message.get("bytes")
            if payload is not None:
                if sign is None:
                    continue  # frames outside an attempt are ignored
                try:
                    frames += unpacker.frames(payload, clock())
                except ValueError as exc:
                    await error("bad_frame", str(exc))
                    continue
                del frames[:-MAX_FRAMES]
                continue

            try:
                command = json.loads(message.get("text") or "")
                kind = command["type"]
            except (ValueError, KeyError, TypeError):
                await error("bad_message", "Expected a JSON object with a type.")
                continue

            if kind == "start":
                sign_id = command.get("sign_id")
                target = None
                if isinstance(sign_id, int):
                    target = await run_in_threadpool(find_sign, sessions, sign_id)
                if target is None:
                    await error("unknown_sign", "That sign does not exist.")
                elif isinstance(recogniser, UnusableModel):
                    await error("bad_model", BAD_MODEL)
                elif recogniser is None:
                    await error("no_model", "Scoring is not available yet: no sign model is installed.")
                elif target.gloss not in recogniser.labels:
                    await error("unsupported_sign", "The sign model has not learnt this sign yet.")
                else:
                    sign, frames = target, []
                    extra = command.get("extra") is True
                    name = command.get("timezone")
                    zone = zone_for(name) if isinstance(name, str) else None
                    await ws.send_json(
                        {
                            "type": "ready",
                            "sign_id": sign.id,
                            "gloss": sign.gloss,
                            "model": describe(recogniser),
                        }
                    )
            elif kind == "score":
                if sign is None or recogniser is None or isinstance(recogniser, UnusableModel):
                    await error("not_started", "Send start before score.")
                elif len(attempt := last_window(frames)) < MIN_FRAMES:
                    await error("too_short", "Not enough frames were received to score.")
                else:
                    result = await run_inference(score_clip, recogniser, attempt, sign.gloss)
                    progress, before = await run_in_threadpool(
                        keep, sessions, ws.session, recogniser, user_id, sign, result, extra, zone
                    )
                    await ws.send_json(
                        {
                            "type": "result",
                            "sign_id": sign.id,
                            "score": result.score,
                            "passed": result.passed,
                            "closest": result.closest,
                            "before": before,
                            "no_sign": result.no_sign,
                            "unsure": result.unsure,
                            "weak": weak_at(recogniser, sign.gloss),
                            "mastery": progress.mastery,
                            "streak": progress.streak,
                            "next_review_at": in_utc(progress.next_review_at).isoformat(),
                        }
                    )
                    sign, frames = None, []
            else:
                await error("bad_message", "Unknown message type.")
    except WebSocketDisconnect:
        pass
