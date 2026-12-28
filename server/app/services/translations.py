"""Storing a finished translation. Used by the REST route and the live socket."""
import asyncio

from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session, sessionmaker

from app.models import Translation
from app.services.sentence import make_sentence, plain


async def save_translation(
    sessions: sessionmaker[Session], user_id: int, glosses: list[str]
) -> dict:
    """Write the sentence for `glosses`, store it and return it as the API shows it.

    Takes the session factory, not a session: the sentence model can take many
    seconds, and no connection should be held while it is thinking.
    """
    try:
        sentence, from_model = await make_sentence(glosses, user_id)
    except asyncio.CancelledError:
        store_unwritten(sessions, user_id, glosses)
        raise
    row = await run_in_threadpool(_store, sessions, user_id, glosses, sentence)
    return {
        "id": row.id,
        "glosses": row.glosses,
        "sentence": row.sentence,
        "created_at": row.created_at,
        "from_model": from_model,
    }


def store_unwritten(sessions: sessionmaker[Session], user_id: int, glosses: list[str]) -> None:
    """Store the glosses as the sentence, because the server is stopping before the model has written one.

    Not in a thread, unlike all other database work: nothing waits for threads any more."""
    _store(sessions, user_id, glosses, plain(glosses))


def _store(
    sessions: sessionmaker[Session], user_id: int, glosses: list[str], sentence: str
) -> Translation:
    with sessions() as db:
        row = Translation(user_id=user_id, glosses=glosses, sentence=sentence)
        db.add(row)
        db.commit()
        return row
