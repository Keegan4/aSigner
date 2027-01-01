import asyncio
import json
import math
import struct
import time
from contextlib import suppress

import numpy as np
from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session, sessionmaker
from starlette.websockets import WebSocketState

from app.core.db import get_session_factory
from app.recognition.features import FRAME_BYTES, decode
from app.recognition.recogniser import Recogniser, UnusableModel, get_recogniser
from app.services.inference import run_inference
from app.services.model_info import describe
from app.services.segmentation import Segmenter, Update
from app.services.sentence import make_sentence, warm_up
from app.services.translations import save_translation, store_unwritten
from app.ws.frames import Unpacker
from app.ws.inbox import Inbox
from app.ws.practice import BAD_MODEL
from app.ws.session import socket_user, still_signed_in
from app.ws.writer import SentenceWriter

router = APIRouter()

# A video frame: the 1024-byte landmark frame, then the time in the video it
# was taken from as a little-endian float64 (seconds).
VIDEO_FRAME_BYTES = FRAME_BYTES + 8


async def has_model(ws: WebSocket, recogniser: Recogniser | None) -> bool:
    """Tell the client and close the socket if there is no usable sign model."""
    if recogniser is not None and not isinstance(recogniser, UnusableModel):
        return True
    missing = recogniser is None
    await ws.send_json(
        {
            "type": "error",
            "code": "no_model" if missing else "bad_model",
            "message": "Translation is not available yet: no sign model is installed."
            if missing
            else BAD_MODEL,
        }
    )
    await ws.close()
    return False


async def push(segmenter: Segmenter, frame: np.ndarray, at: float) -> Update:
    """`segmenter.push`, leaving the event loop only when a prediction is due.

    Sockets wait for this before reading their next message, so a segmenter is
    never used by two threads at once.
    """
    if not segmenter.add(frame, at):
        await asyncio.sleep(0)  # receiving a queued frame does not yield, so a flood would starve others
        return Update()
    return await run_inference(segmenter.predict, at)


# When a frame arrived. A name of its own so tests can replace it.
clock = time.monotonic


@router.websocket("/ws/translate")
async def translate(
    ws: WebSocket,
    sessions: sessionmaker[Session] = Depends(get_session_factory),
    recogniser: Recogniser | None = Depends(get_recogniser),
    user_id: int | None = Depends(socket_user),
):
    """Translate continuous signing.

    The client streams binary messages of one landmark frame, or of a few back to
    back (ws/frames.py). The server answers with
    {"type": "gloss"} as each sign is recognised and {"type": "sentence"} when
    a pause ends the sentence, which is then stored. The client may send
    {"type": "flush"} to end the sentence now or {"type": "clear"} to drop it.

    Writing a sentence can take seconds, and signing goes on meanwhile. So
    {"type": "writing", "number", "glosses"} comes the moment a sentence ends,
    and the "sentence" that follows carries the same number. Signs of the next
    sentence may be reported in between; "glosses" is always the whole of the
    sentence being signed.

    For debugging, every model prediction is also reported as {"type":
    "window", "label", "top": [[gloss, probability], ...]}, as on
    /ws/translate-video but without a time.
    """
    if user_id is None or not await has_model(ws, recogniser):
        return

    segmenter, unpacker = Segmenter(recogniser), Unpacker()

    async def tell(message: dict):
        """Send, unless the client has gone: what it signed before is read and stored all the same."""
        if ws.application_state is WebSocketState.CONNECTED:
            with suppress(WebSocketDisconnect):
                await ws.send_json(message)

    async def write(number: int, glosses: list[str]):
        saved = await save_translation(sessions, user_id, glosses)
        saved["created_at"] = saved["created_at"].isoformat()
        await tell({"type": "sentence", "number": number, **saved})

    def keep(glosses: list[str]):
        store_unwritten(sessions, user_id, glosses)

    async def finish(glosses: list[str]):
        if glosses:
            # Now and not in `write`: what was signed before signing out is still written after it.
            await still_signed_in(ws, sessions)
            number = writer.next_number()
            await tell({"type": "writing", "number": number, "glosses": glosses})
            await writer.add(number, glosses)

    async def read(frame: np.ndarray, at: float):
        update = await push(segmenter, frame, at)
        if update.window is not None:
            await tell({"type": "window", "label": update.seen, "top": update.window})
        if update.gloss:
            glosses = update.sentence if update.sentence is not None else segmenter.glosses
            await tell({"type": "gloss", "gloss": update.gloss, "glosses": glosses})
        if update.sentence is not None:
            await finish(update.sentence)

    warm_up()
    await ws.send_json({"type": "ready", "model": describe(recogniser)})
    try:
        async with SentenceWriter(write, keep) as writer, Inbox(ws, clock) as inbox:
            while True:
                message, at = await inbox.next()
                writer.check()
                if message["type"] == "websocket.disconnect":
                    return
                payload = message.get("bytes")
                if payload is not None:
                    try:
                        frames = unpacker.frames(payload, at)
                    except ValueError:
                        continue
                    for taken, frame in frames:
                        await read(frame, taken)
                    continue
                try:
                    kind = json.loads(message.get("text") or "")["type"]
                except (ValueError, KeyError, TypeError):
                    continue
                if kind == "flush":
                    await finish(segmenter.flush())
                elif kind == "clear":
                    segmenter.flush()
                    await tell({"type": "cleared"})
    except WebSocketDisconnect:
        pass


@router.websocket("/ws/translate-video")
async def translate_video(
    ws: WebSocket,
    save: bool = False,
    sessions: sessionmaker[Session] = Depends(get_session_factory),
    recogniser: Recogniser | None = Depends(get_recogniser),
    user_id: int | None = Depends(socket_user),
):
    """Translate a recorded video, frame by frame. A debugging aid for the model.

    The browser tracks the video itself (it never leaves the browser) and sends
    binary messages of VIDEO_FRAME_BYTES: a landmark frame followed by its time
    in the video. Times drive the segmenter instead of the arrival clock, so
    the result does not depend on how fast the browser can track. Times that
    do not move forward are dropped.

    Besides "gloss" and "sentence" (as /ws/translate, each with the video time
    "t"), every model prediction is reported as {"type": "window", "t", "label",
    "top": [[gloss, probability], ...]}, where label is the sign the window was
    read as (null for no sign) before the segmenter's stability check. The client
    sends {"type": "end"} at the end of the video; the sentence in progress is
    finished and {"type": "done"} follows. Sentences are stored in the user's
    history only with ?save=true.
    """
    if user_id is None or not await has_model(ws, recogniser):
        return

    segmenter = Segmenter(recogniser)
    last_time = -math.inf

    async def finish(glosses: list[str], at: float):
        if not glosses:
            return
        await still_signed_in(ws, sessions)
        if save:
            sentence = await save_translation(sessions, user_id, glosses)
            sentence["created_at"] = sentence["created_at"].isoformat()
        else:
            text, from_model = await make_sentence(glosses, user_id)
            sentence = {"glosses": glosses, "sentence": text, "from_model": from_model}
        await ws.send_json({"type": "sentence", "t": at, **sentence})

    warm_up()
    await ws.send_json({"type": "ready", "model": describe(recogniser)})
    try:
        while True:
            await asyncio.sleep(0)  # as in ws/practice.py
            message = await ws.receive()
            if message["type"] == "websocket.disconnect":
                return
            payload = message.get("bytes")
            if payload is not None:
                if len(payload) != VIDEO_FRAME_BYTES:
                    continue
                (at,) = struct.unpack("<d", payload[-8:])
                try:
                    frame = decode(payload[:-8])
                except ValueError:
                    continue
                if not math.isfinite(at) or at <= last_time:
                    continue
                last_time = at
                update = await push(segmenter, frame, at)
                if update.window is not None:
                    await ws.send_json(
                        {"type": "window", "t": at, "label": update.seen, "top": update.window}
                    )
                if update.gloss:
                    glosses = update.sentence if update.sentence is not None else segmenter.glosses
                    await ws.send_json(
                        {"type": "gloss", "t": at, "gloss": update.gloss, "glosses": glosses}
                    )
                if update.sentence is not None:
                    await finish(update.sentence, at)
                continue
            try:
                kind = json.loads(message.get("text") or "")["type"]
            except (ValueError, KeyError, TypeError):
                continue
            if kind == "end":
                await finish(segmenter.flush(), last_time if math.isfinite(last_time) else 0.0)
                await ws.send_json({"type": "done"})
    except WebSocketDisconnect:
        pass
