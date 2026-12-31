from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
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
    """Every sign by lesson, as in a lesson: to find one by its name, and to practise signs of several
    lessons without asking for each. A sign in several lessons comes with the first."""
    rows = db.execute(
        select(Lesson.slug, Lesson.title, Sign.id, Sign.gloss, Sign.description, Sign.demo_path, Sign.sign_bank_url)
        .join(LessonSign, LessonSign.lesson_id == Lesson.id)
        .join(Sign, Sign.id == LessonSign.sign_id)
        .order_by(Lesson.position, Lesson.id, LessonSign.position)
    ).all()
    lessons: dict[str, dict] = {}
    listed = set()
    for slug, title, *of_sign in rows:
        sign = dict(zip(("id", "gloss", "description", "demo_path", "sign_bank_url"), of_sign))
        if sign["id"] in listed:
            continue
        listed.add(sign["id"])
        lesson = lessons.setdefault(slug, {"slug": slug, "title": title, "signs": []})
        lesson["signs"].append({**sign, "can_score": can_score(learnt, sign["gloss"])})
    return JSONResponse(list(lessons.values()))  # as in routes/progress.py
