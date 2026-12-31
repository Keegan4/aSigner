"""Keeps pages of other sites and apps from acting for whoever is signed in."""
from starlette.datastructures import Headers
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.core.config import get_settings

READING = frozenset({"GET", "HEAD", "OPTIONS"})


class OwnPagesOnly:
    """Refuses every HTTP request that may change something and comes from a page other than ours.

    SameSite=Lax keeps the cookie from other sites, but another port of this host or another
    subdomain is the same site to a browser. Sockets check for themselves (app/ws/session.py).
    """

    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["method"] not in READING and not _from_our_page(Headers(scope=scope)):
            refusal = JSONResponse({"detail": "This was sent by a page of another site."}, status_code=403)
            await refusal(scope, receive, send)
            return
        await self.app(scope, receive, send)


def _from_our_page(headers: Headers) -> bool:
    """Pages cannot set either header themselves.

    The browser's own word comes first after FRONTEND_URL, because the app may be open under
    another address, such as that of a quick tunnel (deploy/training-vm). Without either header
    it is no browser that could run this app: those have sent Origin with all but GET and HEAD
    for years. It is curl or a script, which has no one else's cookie to misuse."""
    origin = headers.get("origin")
    if origin == get_settings().frontend_url:
        return True
    site = headers.get("sec-fetch-site")  # not sent by Safari before 16.4, nor over http but to localhost
    if site is not None:
        return site in ("same-origin", "none")  # none: the user's own doing, such as reloading a form
    return origin is None
