"""Who is on the other end of a WebSocket."""
from collections import Counter
from collections.abc import AsyncIterator, Mapping
from contextlib import suppress

from fastapi import Depends, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from starlette.websockets import WebSocketState

from app.core.config import get_settings
from app.core.db import get_session_factory
from app.services.sessions import signed_in_user

TOO_MANY_SOCKETS = 4429
SOMEBODY_ELSE = 4409

# A page names the user it was opened for by offering this subprotocol with the id after
# it: browsers let a page set no other header, and an address would end up in logs.
FOR_USER = "asigner.user."


class SignedOut(Exception):
    """The session of a socket has ended since it was opened."""


# How many sockets each signed-in user has open here. Only touched on the event
# loop, so it needs no lock. Each server process counts its own.
_open: Counter[int] = Counter()


async def socket_user(
    ws: WebSocket, sessions: sessionmaker[Session] = Depends(get_session_factory)
) -> AsyncIterator[int | None]:
    """Dependency of every socket: the signed-in user's id, or None if it has been closed.

    One user may hold MAX_SOCKETS_PER_USER of them, so that no one can take the
    inference threads from everyone else by opening more. Closed with a code
    of its own, because trying again does not help until another one is closed.

    If the session ends while the socket is open, by signing out or because the account
    is deleted, the socket ends as one that is not signed in as soon as there is something
    to store or to answer (`still_signed_in`). An account deleted in between is noticed by
    the database, which refuses what is stored for it.
    """
    user_id = await authorise(ws, sessions)
    if user_id is None:
        yield None
    elif _open[user_id] >= get_settings().max_sockets_per_user:
        await ws.close(code=TOO_MANY_SOCKETS, reason="Too many connections")
        yield None
    else:
        _open[user_id] += 1
        try:
            yield user_id
        except (SignedOut, IntegrityError) as exc:
            if isinstance(exc, IntegrityError) and await run_in_threadpool(_signed_in, sessions, ws.session):
                raise
            if ws.application_state is WebSocketState.CONNECTED:
                with suppress(WebSocketDisconnect):  # the client may have gone as well
                    await ws.close(code=4401, reason="Signed out")
        finally:
            _open[user_id] -= 1
            if not _open[user_id]:
                del _open[user_id]


def _signed_in(sessions: sessionmaker[Session], cookie: Mapping) -> bool:
    with sessions() as db:
        return signed_in_user(db, cookie) is not None


async def still_signed_in(ws: WebSocket, sessions: sessionmaker[Session]) -> None:
    """To be awaited before something is stored for the user; ends the handler if they have signed out."""
    if not await run_in_threadpool(_signed_in, sessions, ws.session):
        raise SignedOut


async def authorise(ws: WebSocket, sessions: sessionmaker[Session]) -> int | None:
    """Accept the socket and return the signed-in user id, or close it and return None.

    Browsers attach cookies to WebSocket handshakes from any page, so the
    Origin header is checked to stop other sites riding the user's session.
    A foreign origin is refused before the handshake.

    The session cookie alone says who it is. A page may also name the user it was
    opened for (FOR_USER), and is refused if that is not them: another tab may have
    signed in as somebody else since. That is the X-User-Id of routes/deps.py.

    A missing session, or one that has ended, is accepted and
    then closed, because a browser only sees the close code (4401, which the
    client turns into a sign-in prompt) after accepting.
    """
    if ws.headers.get("origin") != get_settings().frontend_url:
        await ws.close(code=4403, reason="Origin not allowed")
        return None
    user_id = ws.session.get("user_id")
    # Looked up before accepting: from then on the client counts this socket as open, and so must we.
    known = await run_in_threadpool(_signed_in, sessions, ws.session)
    # Whoever offers a subprotocol hangs up unless it is taken up, so it is even when refused.
    named = next((p for p in ws.scope.get("subprotocols", ()) if p.startswith(FOR_USER)), None)
    await ws.accept(subprotocol=named)
    if not known:
        await ws.close(code=4401, reason="Not signed in")
        return None
    if named is not None and named != f"{FOR_USER}{user_id}":
        await ws.close(code=SOMEBODY_ELSE, reason="Somebody else has signed in")
        return None
    return user_id
