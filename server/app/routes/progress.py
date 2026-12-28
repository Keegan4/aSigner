from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.models import Progress, Sign, User, now
from app.routes.deps import current_user, learnt_signs
from app.services.insights import recent_practice, zone_for
from app.services.practice import MAX_MASTERY, in_utc, is_due

router = APIRouter(prefix="/api/progress", tags=["progress"])


@router.get("")
def list_progress(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    learnt: frozenset[str] | None = Depends(learnt_signs),
):
    """Every sign the user has attempted, with whether it is due for review.

    `can_score` says whether the model has learnt the sign, null without a model. One that it
    has not learnt, as after a retraining on fewer signs, is never due: no attempt could clear
    it. Its review date is kept for a model that knows it again.
    """
    rows = db.execute(
        select(Sign.id, Sign.gloss, Sign.category, Progress.mastery, Progress.streak, Progress.next_review_at)
        .join(Sign, Sign.id == Progress.sign_id)
        .where(Progress.user_id == user.id)
        .order_by(Sign.category, Sign.gloss)
    ).all()
    at = now()

    # Asked for by nearly every page. Columns instead of whole rows, and a response that FastAPI
    # does not go through value by value first, are a third more of these a second.
    return JSONResponse(
        {
            "max_mastery": MAX_MASTERY,
            "signs": [
                {
                    "sign_id": row.id,
                    "gloss": row.gloss,
                    "category": row.category,
                    "mastery": row.mastery,
                    "streak": row.streak,
                    "next_review_at": row.next_review_at and in_utc(row.next_review_at).isoformat(),
                    "can_score": None if learnt is None else row.gloss in learnt,
                    "due": (learnt is None or row.gloss in learnt) and is_due(row.next_review_at, at),
                }
                for row in rows
            ],
        }
    )


@router.get("/recent")
def list_recent(
    timezone: str = Query("UTC", max_length=64),
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    learnt: frozenset[str] | None = Depends(learnt_signs),
):
    """The user's practice of the last two weeks, in days of the given IANA time zone.

    `can_score` says of each sign listed whether the model has learnt it, null without a model.
    """
    recent = recent_practice(db, user.id, zone_for(timezone), now())
    for sign in recent["lowest"]:
        sign["can_score"] = None if learnt is None else sign["gloss"] in learnt
    return recent
