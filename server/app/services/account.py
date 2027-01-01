"""What is stored for one account: how much there is, and all of it as one JSON file."""
import json
from collections.abc import Callable, Iterator, Sequence
from datetime import datetime, timezone

from sqlalchemy import Row, func, or_, select
from sqlalchemy.orm import Session, sessionmaker

from app.models import Attempt, Progress, Sign, Translation, User, UserSession, now
from app.services.translations import of_user

# Rows read, and then sent, at a time.
PAGE = 500


def count_rows(db: Session, user_id: int) -> dict[str, int]:
    return {
        table.__tablename__: db.scalar(
            select(func.count()).select_from(table).where(table.user_id == user_id)
        )
        for table in (Attempt, Progress, Translation)
    }


def export(sessions: sessionmaker[Session], user: User, clips: dict[str, int]) -> Iterator[str]:
    """The user's data as the text of one JSON object, a page of rows at a time.

    Each page has a session of its own, closed before the page is handed over, so
    that a slow download holds no connection, and memory does not grow with the
    account. Rows stored meanwhile may be in it or not.
    """
    with sessions() as db:
        signed_in = db.scalars(
            select(UserSession.created_at).where(UserSession.user_id == user.id).order_by(UserSession.created_at)
        ).all()
    about = {
        "exported_at": _utc(now()),
        "profile": {
            "name": user.name,
            "email": user.email,
            "picture": user.avatar_url,
            "google_account_id": user.google_sub,
            "name_in_clips": user.signer,
            "joined_at": _utc(user.created_at),
        },
        "signed_in_since": [_utc(at) for at in signed_in],
        "recorded_clips": {"count": sum(clips.values()), "by_sign": clips},
        "left_out": [
            "The landmark coordinates of clips recorded on /record: only their number is given.",
            "Takes recorded on /train: they are anonymous, so nobody can tell whose they are.",
        ],
    }
    yield _text(about)[:-1]  # left open for the lists
    for name, read in (("progress", _progress), ("attempts", _attempts), ("translations", _translations)):
        yield f',"{name}":['
        separator = ""
        for rows in _pages(sessions, user.id, read):
            yield separator + ",".join(_text(_shown(row)) for row in rows)
            separator = ","
        yield "]"
    yield "}\n"


# Reads the rows of a user that follow the given one.
Read = Callable[[Session, int, Row | None], Sequence[Row]]


def _pages(sessions: sessionmaker[Session], user_id: int, read: Read) -> Iterator[Sequence[Row]]:
    last = None
    while True:
        with sessions() as db:
            rows = read(db, user_id, last)
        if rows:
            yield rows
        if len(rows) < PAGE:
            return
        last = rows[-1]


# Each goes along an index of its table, so that a later page costs no more than the first.


def _progress(db: Session, user_id: int, last: Row | None) -> Sequence[Row]:
    query = (
        select(Progress.sign_id, Sign.gloss.label("sign"), Progress.mastery, Progress.streak, Progress.next_review_at)
        .join(Sign, Sign.id == Progress.sign_id)
        .where(Progress.user_id == user_id)
        .order_by(Progress.sign_id)
    )
    if last:
        query = query.where(Progress.sign_id > last.sign_id)
    return db.execute(query.limit(PAGE)).all()


def _attempts(db: Session, user_id: int, last: Row | None) -> Sequence[Row]:
    query = (
        select(Attempt.id, Sign.gloss.label("sign"), Attempt.score, Attempt.passed, Attempt.read_as, Attempt.created_at)
        .join(Sign, Sign.id == Attempt.sign_id)
        .where(Attempt.user_id == user_id)
        .order_by(Attempt.created_at, Attempt.id)
    )
    if last:
        query = query.where(
            Attempt.created_at >= last.created_at,
            or_(Attempt.created_at > last.created_at, Attempt.id > last.id),
        )
    return db.execute(query.limit(PAGE)).all()


def _translations(db: Session, user_id: int, last: Row | None) -> Sequence[Row]:
    query = (
        select(
            Translation.id, Translation.glosses, Translation.sentence, Translation.corrected, Translation.created_at
        )
        .where(of_user(user_id, after=last.id if last else 0))
        .order_by(Translation.user_id, Translation.id)
    )
    return db.execute(query.limit(PAGE)).all()


def _shown(row: Row) -> dict:
    """The row without the ids, which say nothing outside this database."""
    return {
        name: _utc(value) if isinstance(value, datetime) else value
        for name, value in row._mapping.items()
        if name not in ("id", "sign_id")
    }


def _utc(at: datetime) -> str:
    if at.tzinfo is None:  # SQLite drops the timezone
        at = at.replace(tzinfo=timezone.utc)
    return at.astimezone(timezone.utc).isoformat()


def _text(value: dict) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
