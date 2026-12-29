from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.models import Lesson, LessonSign, Sign
from app.routes.deps import can_score, learnt_signs

router = APIRouter(prefix="/api/signs", tags=["signs"])


@router.get("")
def list_signs(
    db: Session = Depends(get_db), learnt: frozenset[str] | None = Depends(learnt_signs)
):
    """Every sign by lesson, with only what it takes to find one. A sign in several lessons
    comes with the first. `can_score` is as in a lesson."""
    rows = db.execute(
        select(Lesson.slug, Lesson.title, Sign.id, Sign.gloss)
        .join(LessonSign, LessonSign.lesson_id == Lesson.id)
        .join(Sign, Sign.id == LessonSign.sign_id)
        .order_by(Lesson.position, Lesson.id, LessonSign.position)
    ).all()
    lessons: dict[str, dict] = {}
    listed = set()
    for slug, title, sign_id, gloss in rows:
        if sign_id in listed:
            continue
        listed.add(sign_id)
        lesson = lessons.setdefault(slug, {"slug": slug, "title": title, "signs": []})
        lesson["signs"].append({"id": sign_id, "gloss": gloss, "can_score": can_score(learnt, gloss)})
    return list(lessons.values())
