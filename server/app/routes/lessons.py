from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import case, func, null, select
from sqlalchemy.orm import Session, selectinload

from app.core.db import get_db
from app.models import Lesson, LessonSign, Sign
from app.recognition.recogniser import Recogniser, UnusableModel, get_recogniser

router = APIRouter(prefix="/api/lessons", tags=["lessons"])


def learnt_signs(
    recogniser: Recogniser | UnusableModel | None = Depends(get_recogniser),
) -> frozenset[str] | None:
    """The glosses the installed model can score, or None without a usable model."""
    if recogniser is None or isinstance(recogniser, UnusableModel):
        return None
    return frozenset(recogniser.labels)


@router.get("")
def list_lessons(
    db: Session = Depends(get_db), learnt: frozenset[str] | None = Depends(learnt_signs)
):
    """`can_score_count` is how many of the signs the model can score, null without a model."""
    can_score = null() if learnt is None else func.count(case((Sign.gloss.in_(learnt), 1)))
    rows = db.execute(
        select(Lesson, func.count(LessonSign.sign_id), can_score)
        .outerjoin(LessonSign, LessonSign.lesson_id == Lesson.id)
        .outerjoin(Sign, Sign.id == LessonSign.sign_id)
        .group_by(Lesson.id)
        .order_by(Lesson.position)
    ).all()
    return [
        {
            "slug": lesson.slug,
            "title": lesson.title,
            "summary": lesson.summary,
            "sign_count": sign_count,
            "can_score_count": can_score_count,
        }
        for lesson, sign_count, can_score_count in rows
    ]


@router.get("/{slug}")
def read_lesson(
    slug: str,
    db: Session = Depends(get_db),
    learnt: frozenset[str] | None = Depends(learnt_signs),
):
    """`can_score` says whether the model has learnt the sign, null without a model."""
    lesson = db.scalar(
        select(Lesson)
        .where(Lesson.slug == slug)
        .options(selectinload(Lesson.items).joinedload(LessonSign.sign, innerjoin=True))
    )
    if lesson is None:
        raise HTTPException(404, "Lesson not found")
    return {
        "slug": lesson.slug,
        "title": lesson.title,
        "summary": lesson.summary,
        "signs": [
            {
                "id": item.sign.id,
                "gloss": item.sign.gloss,
                "description": item.sign.description,
                "demo_path": item.sign.demo_path,
                "sign_bank_url": item.sign.sign_bank_url,
                "can_score": None if learnt is None else item.sign.gloss in learnt,
            }
            for item in lesson.items
        ],
    }
