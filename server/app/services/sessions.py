"""Who is signed in: a row for each browser, named by its cookie.

The cookie is signed, but a copy of it is as good as the one in the browser. So it counts only
while its row is there, and signing out deletes that. Cookies from before there were rows name
only the user. The migration left one row for each user, which all of their old cookies share.
"""
import secrets
from collections.abc import Mapping, MutableMapping
from datetime import datetime, timedelta

from sqlalchemy import bindparam, delete, select
from sqlalchemy.orm import Session

from app.models import User, UserSession, now

LIFETIME = timedelta(days=14)


def _id(cookie: Mapping) -> str:
    return cookie.get("session") or f"user:{cookie.get('user_id')}"


def _oldest() -> datetime:
    return now() - LIFETIME


def sign_in(db: Session, user_id: int, cookie: MutableMapping) -> None:
    """Begin a session and put it into the cookie. One that was in it goes on, for pages still open for its user."""
    db.execute(delete(UserSession).where(UserSession.created_at <= _oldest()))  # everybody's, so that they do not pile up
    db.commit()  # or it could wait for an account being deleted that waits for one of these
    session = UserSession(id=secrets.token_hex(16), user_id=user_id)
    db.add(session)
    db.commit()
    cookie.clear()
    cookie.update(user_id=user_id, session=session.id)


# Put together once, because nearly every request asks it.
_SIGNED_IN = (
    select(User)
    .join(UserSession, UserSession.user_id == User.id)
    .where(
        User.id == bindparam("user_id"),
        UserSession.id == bindparam("session"),
        UserSession.created_at > bindparam("oldest"),
    )
)


def signed_in_user(db: Session, cookie: Mapping) -> User | None:
    """The user of the cookie, if its session has not ended. One query, as for the user alone."""
    if not cookie.get("user_id"):
        return None
    return db.scalar(_SIGNED_IN, {"user_id": cookie["user_id"], "session": _id(cookie), "oldest": _oldest()})


def sign_out(db: Session, cookie: MutableMapping) -> None:
    db.execute(delete(UserSession).where(UserSession.id == _id(cookie)))
    db.commit()
    cookie.clear()


def sign_out_everywhere(db: Session, user_id: int, cookie: MutableMapping) -> None:
    db.execute(delete(UserSession).where(UserSession.user_id == user_id))
    db.commit()
    cookie.clear()
