import logging
import re
import secrets
from collections.abc import MutableMapping

import httpx
from authlib.integrations.starlette_client import OAuth, OAuthError
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.core.config import get_settings
from app.core.db import get_db
from app.models import User
from app.routes.deps import current_user
from app.services import sessions

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/auth", tags=["auth"])

oauth = OAuth()
oauth.register(
    name="google",
    server_metadata_url="https://accounts.google.com/.well-known/openid-configuration",
    client_id=get_settings().google_client_id,
    client_secret=get_settings().google_client_secret,
    client_kwargs={"scope": "openid email profile"},
)


# Each needs somebody to sign in or to delete the account just then, so the second nearly always does.
MOST_TRIES = 5
# What storing says when the account came or went since it was looked for.
OVERTAKEN = (IntegrityError, StaleDataError)


def sign_in(db: Session, info: dict, cookie: MutableMapping) -> None:
    """Sign in whom Google names. Looked for again when the same person was quicker in another tab: with a first
    sign-in, or with deleting the account. After that this is a new one, as it would be a moment later."""
    for left in reversed(range(MOST_TRIES)):
        try:
            return sessions.sign_in(db, upsert_user(db, info).id, cookie)
        except OVERTAKEN:
            db.rollback()
            if not left:
                raise


def upsert_user(db: Session, info: dict) -> User:
    user = db.scalar(select(User).where(User.google_sub == info["sub"]))
    if user is None:
        user = User(google_sub=info["sub"])
        db.add(user)
    user.email = info.get("email", "")
    # Google sets no limit to either, and Postgres refuses what does not fit its column.
    user.name = info.get("name", "")[:200]
    picture = info.get("picture")
    user.avatar_url = picture if picture and len(picture) <= 500 else None
    db.commit()
    return user


# The address of a page of this app: words between single slashes, and what is asked of the page. All that could lead
# elsewhere has no place in it: a second slash, a backslash, a dot, a colon, a % and whatever is not ASCII.
PAGE = re.compile(r"(/[A-Za-z0-9_-]+)+(\?[A-Za-z0-9_=&,-]*)?")
# Several wait in the cookie, and browsers drop one above 4 KB. The app's own take up to about 50.
MOST_PAGE_CHARS = 100
# Sign-ins under way at once, each in a tab of its own. Authlib keeps as many.
MOST_WAITING = 5


def page_left(request: Request) -> str:
    """The page whose link this is, to come back to once signed in; nothing, which is home, for all but a page of ours.

    The browser names it (Referer), and no address does, so that no link from elsewhere can choose it: what it names
    then has the host of that site, and is refused. So is a page of this app under another address."""
    referer, ours = request.headers.get("referer", ""), get_settings().frontend_url
    page = referer.removeprefix(ours)
    if page == referer or len(page) > MOST_PAGE_CHARS or not PAGE.fullmatch(page):
        return ""
    if re.match(r"/api\b", page, re.IGNORECASE):  # this server's: Next passes it on however it is written
        return ""
    return "" if page == "/account?deleted" else page  # that is over, and there is a new account now


def google_is_set_up() -> bool:
    return bool(get_settings().google_client_id and get_settings().google_client_secret)


def not_signed_in(why: object, how: str = "failed") -> RedirectResponse:
    """Back into the app, which says that it did not work (web/src/components/home/SignInFailed.tsx).

    The browser has left the app by now, and an error page of this server would have no way
    back to it, on a phone's home screen not even a button of the browser's."""
    # Quoted: part of it can come from the address, and a line break there would forge a line of the log.
    logger.warning("Google sign-in failed: %r", why)
    return RedirectResponse(f"{get_settings().frontend_url}/?sign-in={how}")


@router.get("/login")
async def login(request: Request):
    settings = get_settings()
    if not google_is_set_up():  # the app offers it until it has heard of that
        return not_signed_in("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not both set")
    # Built from FRONTEND_URL so it matches the URI registered with Google,
    # whatever proxy sits in front of this server.
    redirect_uri = f"{settings.frontend_url}/api/auth/callback"
    state = secrets.token_urlsafe(32)
    try:
        answer = await oauth.google.authorize_redirect(request, redirect_uri, state=state)
    except (httpx.HTTPError, ValueError) as exc:  # asks Google for its addresses first
        return not_signed_in(f"{type(exc).__name__}: {exc}")
    # In the signed cookie, and by the state that Google sends back, so that each tab comes back to its own page.
    if page := page_left(request):
        waiting = [*request.session.get("pages", {}).items(), (state, page)]
        request.session["pages"] = dict(waiting[-MOST_WAITING:])
    return answer


@router.get("/callback")
async def callback(request: Request, db: Session = Depends(get_db)):
    try:
        token = await oauth.google.authorize_access_token(request)
    except (OAuthError, httpx.HTTPError, ValueError) as exc:  # ValueError: an answer that is not JSON
        # So Google answers a wrong GOOGLE_CLIENT_SECRET. A wrong id or address it tells on a page of its own.
        wrong = isinstance(exc, OAuthError) and exc.error == "invalid_client"
        return not_signed_in(f"{type(exc).__name__}: {exc}", "set-up-wrong" if wrong else "failed")
    info = token.get("userinfo")
    if not info or not info.get("email_verified", False):
        return not_signed_in("no verified account came back")
    page = request.session.get("pages", {}).get(request.query_params.get("state"), "")
    try:
        await run_in_threadpool(sign_in, db, info, request.session)  # empties the cookie first
    except OVERTAKEN as exc:
        return not_signed_in(f"the account came and went, {type(exc).__name__}")
    return RedirectResponse(get_settings().frontend_url + page)


def dev_login_allowed() -> bool:
    settings = get_settings()
    return settings.dev_login and settings.frontend_is_local


@router.get("/dev-login")
def dev_login(request: Request, db: Session = Depends(get_db)):
    """Sign in as a fixed local user without Google. Off unless DEV_LOGIN=true on localhost."""
    if not dev_login_allowed():
        raise HTTPException(404, "Not found")
    sign_in(db, {"sub": "dev-local", "email": "dev@localhost", "name": "Local developer"}, request.session)
    return RedirectResponse(get_settings().frontend_url + page_left(request))


@router.get("/methods")
def methods():
    """Which sign-in options the web app should offer."""
    return {"google": google_is_set_up(), "dev": dev_login_allowed()}


@router.post("/logout", status_code=204)
def logout(request: Request, db: Session = Depends(get_db)):
    """Ends the session itself, so that a copy of the cookie is worth nothing either."""
    sessions.sign_out(db, request.session)


@router.post("/logout-everywhere", status_code=204)
def logout_everywhere(request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Ends every session of the user, this one included."""
    sessions.sign_out_everywhere(db, user.id, request.session)
