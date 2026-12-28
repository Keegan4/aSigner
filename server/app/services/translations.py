"""Storing a finished translation. Used by the REST route and the live socket."""
import asyncio
import threading

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import ColumnElement, and_, tuple_
from sqlalchemy.orm import Session, sessionmaker

from app.models import Translation
from app.services.sentence import make_sentence, plain

# What an id column holds at most.
MAX_ID = 2**31 - 1


def of_user(user_id: int, after: int = 0, before: int = MAX_ID) -> ColumnElement[bool]:
    """The user's translations with ids between the two. Read them in the order of user_id and id.

    With `user_id = ...` in the order of id alone, Postgres may go through everybody's
    translations by id instead, until it has met enough of a user who has many.
    """
    place = tuple_(Translation.user_id, Translation.id)
    return and_(place > (user_id, after), place < (user_id, min(before, MAX_ID)))


async def save_translation(
    sessions: sessionmaker[Session], user_id: int, glosses: list[str]
) -> dict:
    """Write the sentence for `glosses`, store it and return it as the API shows it.

    Takes the session factory, not a session: the sentence model can take many
    seconds, and no connection should be held while it is thinking.

    Cancelled, because the server is stopping, it stores what there is before it
    ends: the process does not wait for a thread that is still storing it.
    """
    sentence, from_model = plain(glosses), False
    row: Translation | None = None
    storing = threading.Lock()

    def store_once() -> None:
        nonlocal row
        with storing:
            row = row or _store(sessions, user_id, glosses, sentence)

    try:
        sentence, from_model = await make_sentence(glosses, user_id)
        await run_in_threadpool(store_once)
    except asyncio.CancelledError:
        store_once()
        raise
    return {
        "id": row.id,
        "glosses": row.glosses,
        "sentence": row.sentence,
        "created_at": row.created_at,
        "from_model": from_model,
    }


def store_unwritten(sessions: sessionmaker[Session], user_id: int, glosses: list[str]) -> None:
    """Store the glosses as the sentence, because the server is stopping and the model was not asked yet.

    Not in a thread, unlike other database work, because the process does not wait for those."""
    _store(sessions, user_id, glosses, plain(glosses))


def _store(
    sessions: sessionmaker[Session], user_id: int, glosses: list[str], sentence: str
) -> Translation:
    with sessions() as db:
        row = Translation(user_id=user_id, glosses=glosses, sentence=sentence)
        db.add(row)
        db.commit()
        return row
