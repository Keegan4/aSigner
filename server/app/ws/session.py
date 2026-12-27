"""Who is on the other end of a WebSocket."""
from collections import Counter
from collections.abc import AsyncIterator

from fastapi import WebSocket

from app.core.config import get_settings

TOO_MANY_SOCKETS = 4429

# How many sockets each signed-in user has open here. Only touched on the event
# loop, so it needs no lock. Each server process counts its own.
_open: Counter[int] = Counter()


async def socket_user(ws: WebSocket) -> AsyncIterator[int | None]:
    """Dependency of every socket: the signed-in user's id, or None if it has been closed.

    One user may hold MAX_SOCKETS_PER_USER of them, so that no one can take the
    inference threads from everyone else by opening more. Closed with a code
    of its own, because trying again does not help until another one is closed.
    """
    user_id = await authorise(ws)
    if user_id is None:
        yield None
    elif _open[user_id] >= get_settings().max_sockets_per_user:
        await ws.close(code=TOO_MANY_SOCKETS, reason="Too many connections")
        yield None
    else:
        _open[user_id] += 1
        try:
            yield user_id
        finally:
            _open[user_id] -= 1
            if not _open[user_id]:
                del _open[user_id]


async def authorise(ws: WebSocket) -> int | None:
    """Accept the socket and return the signed-in user id, or close it and return None.

    Browsers attach cookies to WebSocket handshakes from any page, so the
    Origin header is checked to stop other sites riding the user's session.
    A foreign origin is refused before the handshake. A missing session is
    accepted and then closed, because a browser only sees the close code
    (4401, which the client turns into a sign-in prompt) after accepting.
    """
    if ws.headers.get("origin") != get_settings().frontend_url:
        await ws.close(code=4403, reason="Origin not allowed")
        return None
    await ws.accept()
    user_id = ws.session.get("user_id")
    if not user_id:
        await ws.close(code=4401, reason="Not signed in")
        return None
    return user_id
