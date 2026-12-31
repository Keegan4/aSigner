"""Whether all is well, for the owner to look at now and then. Reads only, and names nobody.

Run with: python -m app.status
"""
import shutil
from collections.abc import Iterator
from datetime import datetime, timedelta
from pathlib import Path

import httpx
from sqlalchemy import func, select, text, union
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.models import Attempt, Translation, User, now
from app.recognition.recogniser import Recogniser, UnusableModel, get_recogniser

GB = 1024**3
# Below either, a disk wants a look. An update alone needs some GB to build.
LITTLE_ROOM = 5 * GB
LITTLE_SHARE = 0.1
# A daily backup that is missing once may only have come late.
OLD_BACKUP = timedelta(days=2)

# What was found, and whether it wants a look.
Found = tuple[str, bool]


def _active(db: Session, lately: timedelta) -> int:
    """How many people practised or translated."""
    since = [select(did.user_id).where(did.created_at > now() - lately) for did in (Attempt, Translation)]
    return db.scalar(select(func.count()).select_from(union(*since).subquery()))


def of_database(sessions: sessionmaker[Session]) -> Iterator[Found]:
    try:
        with sessions() as db:
            accounts = db.scalar(select(func.count()).select_from(User))
            day, week = (_active(db, timedelta(days=days)) for days in (1, 7))
            size = note = None
            postgres = db.get_bind().dialect.name == "postgresql"
            if postgres:
                size = db.scalar(text("SELECT pg_database_size(current_database())"))
                note = db.scalar(  # left there by deploy/backup.sh
                    text("SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = current_database()")
                )
    except SQLAlchemyError as exc:
        # Its first line only, and not the statement.
        yield f"Database: does not work. {str(getattr(exc, 'orig', None) or exc).partition(chr(10))[0]}", True
        return
    yield "Database: works" + (f", {size / GB:.2f} GB" if size else ""), False
    yield f"Learners: {accounts} {'account' if accounts == 1 else 'accounts'}; practised or translated: {day} in the last day, {week} in the last week", False
    if not postgres:
        yield "Last backup: not known, look for yourself", False
        return
    try:
        backup = datetime.fromisoformat((note or "").removeprefix("Last backup: "))
    except ValueError:
        yield "Last backup: none by deploy/backup.sh", True
    else:
        yield f"Last backup: {backup:%d %b %Y, %H:%M} UTC", now() - backup > OLD_BACKUP


def of_model(recogniser: Recogniser | UnusableModel | None) -> Found:
    path = Path(get_settings().model_path).resolve()
    if recogniser is None:
        return f"Sign model: there is none at {path}", True
    if isinstance(recogniser, UnusableModel):
        return f"Sign model: {path} cannot be used; the warning above says why", True
    trained = (getattr(recogniser, "info", None) or {}).get("trained_at")
    return f"Sign model: works, {len(recogniser.labels)} labels" + (f", trained {trained[:10]}" if trained else ""), False


def of_sentence_model() -> Found:
    """Whether Ollama answers and has the model. Not whether it is quick enough: that would take a sentence."""
    settings = get_settings()
    name = settings.sentence_model
    if not name:
        return "Sentence model: none is set, so translations are the signs themselves", False
    try:
        answer = httpx.post(f"{settings.ollama_url}/api/show", json={"model": name}, timeout=5)
        answer.raise_for_status()
    except httpx.HTTPStatusError:
        return f"Sentence model: Ollama does not have {name!r}", True
    except httpx.HTTPError as exc:
        return f"Sentence model: Ollama does not answer ({type(exc).__name__})", True
    return f"Sentence model: Ollama has {name!r}", False


def of_disk(what: str, folder: Path) -> Found:
    while not folder.exists():  # the clips have no folder before the first one
        folder = folder.parent
    total, _, free = shutil.disk_usage(folder)
    return f"{what}: {free / GB:.1f} of {total / GB:.0f} GB free", free < LITTLE_ROOM or free < LITTLE_SHARE * total


def report(sessions: sessionmaker[Session], recogniser: Recogniser | UnusableModel | None) -> str:
    found = [
        *of_database(sessions),
        of_model(recogniser),
        of_sentence_model(),
        # In Docker the first is where its images and volumes are, the database included.
        of_disk("Disk of the server", Path.cwd()),
        of_disk("Disk of the clips", Path(get_settings().clips_dir).resolve()),
    ]
    wrong = sum(bad for _, bad in found)
    lines = [("LOOK  " if bad else "ok    ") + line for line, bad in found]
    return "\n".join([*lines, "", f"To look at: {wrong}." if wrong else "All is well."])


if __name__ == "__main__":
    from app.core.db import SessionLocal

    print(report(SessionLocal, get_recogniser()))
