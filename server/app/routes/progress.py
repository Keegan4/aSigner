from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.models import Progress, Sign, User, now
from app.routes.deps import current_user, learnt_signs
from app.services.insights import recent_practice, zone_for
from app.services.practice import MAX_MASTERY, is_due

router = APIRouter(prefix="/api/progress", tags=["progress"])


@router.get("")
def list_progress(user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Every sign the user has attempted, with whether it is due for review."""
    rows = db.execute(
        select(Progress, Sign)
        .join(Sign, Sign.id == Progress.sign_id)
        .where(Progress.user_id == user.id)
        .order_by(Sign.category, Sign.gloss)
    ).all()
    at = now()

    return {
        "max_mastery": MAX_MASTERY,
        "signs": [
            {
                "sign_id": sign.id,
                "gloss": sign.gloss,
                "category": sign.category,
                "mastery": progress.mastery,
                "streak": progress.streak,
                "next_review_at": progress.next_review_at,
                "due": is_due(progress, at),
            }
            for progress, sign in rows
        ],
    }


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
