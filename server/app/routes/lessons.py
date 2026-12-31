from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy import case, func, null, select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.models import Lesson, LessonSign, Sign
from app.routes.deps import can_score, learnt_signs

router = APIRouter(prefix="/api/lessons", tags=["lessons"])


@router.get("")
def list_lessons(
    db: Session = Depends(get_db), learnt: frozenset[str] | None = Depends(learnt_signs)
):
    """`can_score_count` is how many of the signs the model can score, null without a model."""
    scorable = null() if learnt is None else func.count(case((Sign.gloss.in_(learnt), 1)))
    rows = db.execute(
        select(Lesson, func.count(LessonSign.sign_id), scorable)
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
    lesson = db.execute(select(Lesson.id, Lesson.slug, Lesson.title, Lesson.summary).where(Lesson.slug == slug)).first()
    if lesson is None:
        raise HTTPException(404, "Lesson not found")
    signs = db.execute(
        select(Sign.id, Sign.gloss, Sign.description, Sign.demo_path, Sign.sign_bank_url)
        .join(LessonSign, LessonSign.sign_id == Sign.id)
        .where(LessonSign.lesson_id == lesson.id)
        .order_by(LessonSign.position)
    )
    return JSONResponse(  # columns and a finished response, as in routes/progress.py
        {
            "slug": lesson.slug,
            "title": lesson.title,
            "summary": lesson.summary,
            "signs": [{**sign._mapping, "can_score": can_score(learnt, sign.gloss)} for sign in signs],
        }
    )
