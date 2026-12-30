from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import Row, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.core.db import get_db, get_session_factory
from app.models import Sign, Translation, User
from app.routes.deps import current_user
from app.services.sentence import MAX_SENTENCE_CHARS
from app.services.translations import MAX_ID, of_user, save_translation

router = APIRouter(prefix="/api/translations", tags=["translations"])


MAX_PAGE = 200


@router.get("")
def list_translations(
    limit: int = Query(default=MAX_PAGE, ge=1, le=MAX_PAGE),
    before: int | None = Query(default=None, ge=1),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """The user's translations, newest first.

    For the next page, pass the last id received as `before`; a page shorter
    than `limit` is the last. Ids only ever grow, so they are the order: they
    never tie, and paging still works if that last row has been deleted since.
    """
    query = (
        select(
            Translation.id, Translation.glosses, Translation.sentence, Translation.corrected, Translation.created_at
        )
        .where(of_user(user.id, before=before or MAX_ID))
        .order_by(Translation.user_id.desc(), Translation.id.desc())
    )
    rows = db.execute(query.limit(limit)).all()
    # Columns and a finished response, as in routes/progress.py.
    return JSONResponse([{**_shown(row), "created_at": row.created_at.isoformat()} for row in rows])


def _shown(t: Translation | Row) -> dict:
    return {
        "id": t.id,
        "glosses": t.glosses,
        "sentence": t.sentence,
        "corrected": t.corrected,
        "created_at": t.created_at,
    }


class NewTranslation(BaseModel):
    glosses: list[str] = Field(min_length=1, max_length=50)


@router.post("", status_code=201)
async def create_translation(
    body: NewTranslation,
    user: User = Depends(current_user),
    sessions: sessionmaker[Session] = Depends(get_session_factory),
):
    """Store a run of recognised glosses with its English sentence.

    Only glosses of known signs are accepted, so free text never reaches the
    sentence model.
    """
    if not await run_in_threadpool(_all_known, sessions, body.glosses):
        raise HTTPException(422, "Every gloss must be a known sign.")
    try:
        return await save_translation(sessions, user.id, body.glosses)
    except IntegrityError as e:  # the account was deleted meanwhile
        raise HTTPException(401, "Not signed in") from e


def _all_known(sessions: sessionmaker[Session], glosses: list[str]) -> bool:
    with sessions() as db:
        known = db.scalars(select(Sign.gloss).where(Sign.gloss.in_(glosses))).all()
    return set(known).issuperset(glosses)


class Correction(BaseModel):
    corrected: str | None = Field(max_length=MAX_SENTENCE_CHARS)


@router.patch("/{translation_id}")
def correct_translation(
    translation_id: int,
    body: Correction,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Keep what the user says was meant, beside what was read; null takes that back.

    The words are the user's own, so they go neither to the sentence model nor
    to training. The sentence as it was written is no correction.
    """
    words = " ".join((body.corrected or "").split())
    row = db.scalar(
        update(Translation)
        .where(Translation.id == translation_id, Translation.user_id == user.id)
        .values(corrected=func.nullif(words, Translation.sentence) if words else None)
        .returning(Translation)
    )
    if row is None:
        raise HTTPException(404, "Translation not found")
    shown = _shown(row)
    db.commit()
    return shown


@router.delete("/{translation_id}", status_code=204)
def delete_translation(
    translation_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    row = db.get(Translation, translation_id)
    if row is None or row.user_id != user.id:
        raise HTTPException(404, "Translation not found")
    db.delete(row)
    db.commit()
