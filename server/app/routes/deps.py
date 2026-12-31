import asyncio
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from functools import wraps
from typing import Annotated, TypeVar

from fastapi import Depends, Header, HTTPException, Query, Request
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.trouble import say
from app.models import User
from app.recognition.features import TAKE_MAX_BYTES
from app.recognition.recogniser import Recogniser, UnusableModel, get_recogniser
from app.services.sessions import signed_in_user

# Made up by the browser for each take it records, so that a take can be sent again when
# no answer came: whoever sends one twice is given the first. It means nothing to anyone else.
TakeId = Annotated[str, Query(pattern="^[0-9a-f]{32}$")]


async def session_user_id(
    request: Request, x_user_id: Annotated[int | None, Header()] = None
) -> int:
    """The id in the session cookie, whose session may have ended and whose account may be gone.

    A page left open does not notice that another tab has signed in as somebody else.
    Where that would do harm, it names the user it is showing in X-User-Id, and nothing
    is done for anyone else."""
    user_id = request.session.get("user_id")
    if not user_id:
        raise HTTPException(status_code=401, detail="Not signed in")
    if x_user_id is not None and x_user_id != user_id:
        raise HTTPException(status_code=409, detail="Somebody else has signed in")
    return user_id


def current_user(
    request: Request, _: int = Depends(session_user_id), db: Session = Depends(get_db)
) -> User:
    user = signed_in_user(db, request.session)
    if user is None:
        raise HTTPException(status_code=401, detail="Not signed in")
    # Hands the connection back, so it is not held while the route waits for a
    # thread, an upload or the sentence model. The loaded user stays readable.
    db.commit()
    return user


async def learnt_signs(
    recogniser: Recogniser | UnusableModel | None = Depends(get_recogniser),
) -> frozenset[str] | None:
    """The glosses the installed model can score, or None without a usable model."""
    if recogniser is None or isinstance(recogniser, UnusableModel):
        return None
    return frozenset(recogniser.labels)


def can_score(learnt: frozenset[str] | None, gloss: str) -> bool | None:
    """Whether the model has learnt the sign, None without a usable model."""
    return None if learnt is None else gloss in learnt


# For the routes that read_take is used in, in place of the app's own limit (app/main.py). Above
# what read_take allows, so that it is the one to refuse a take that is a little too long.
TAKE_ROUTE_MAX_BODY = 2 * TAKE_MAX_BYTES


async def read_take(request: Request) -> bytes:
    """The request body, refused with 413 once it is longer than any valid take.

    Takes are read in full before they are checked, so without this cap one
    request could make the server hold an arbitrarily large body in memory.
    """
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > TAKE_MAX_BYTES:
        raise HTTPException(413, "Take is too long.")
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > TAKE_MAX_BYTES:
            raise HTTPException(413, "Take is too long.")
    return bytes(body)


T = TypeVar("T")

# Whatever touches the clips folder runs on these. It may be on another machine, and when that stops
# answering, so does every thread that has asked it something. In the threads that all requests
# share, 40 such uploads stopped the whole server.
CLIP_THREADS = 8
# How long a request waits for one of them. The browser gives most requests 15 seconds.
CLIP_WAIT_SECONDS = 10.0
_clip_threads = ThreadPoolExecutor(CLIP_THREADS, thread_name_prefix="clips")


async def on_clip_thread(fn: Callable[..., T], *args, **kwargs) -> T:
    """Call `fn` on a clip thread, or answer 503 when none has become free in time."""
    work = _clip_threads.submit(fn, *args, **kwargs)
    answer = asyncio.wrap_future(work)
    await asyncio.wait([answer], timeout=CLIP_WAIT_SECONDS)
    if work.cancel():  # only if it has not begun
        say("clips", "The folder with the clips has not answered for %g s, so requests for them are refused.", CLIP_WAIT_SECONDS)
        raise HTTPException(503, "The folder with the clips does not answer.")
    return await answer


def uses_clips(route: Callable[..., T]) -> Callable[..., T]:
    """For a plain `def` route that touches the clips folder: runs it on a clip thread."""

    @wraps(route)
    async def on_its_own_thread(*args, **kwargs):
        return await on_clip_thread(route, *args, **kwargs)

    return on_its_own_thread
