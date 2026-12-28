"""What the stored attempts say about a learner's recent practice."""
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import Select, bindparam, case, func, select
from sqlalchemy.orm import Session

from app.models import Attempt, Sign

DAYS = 14
# A pass rate from fewer attempts than this says more about luck than the sign.
MIN_ATTEMPTS = 5
SHOWN = 5


def zone_for(name: str) -> ZoneInfo:
    """The named time zone, or UTC for one this machine does not know.

    Browsers have names of their own, and practice is worth showing even with
    days that begin at the wrong hour. The answer says which zone was used.
    """
    try:
        return ZoneInfo(name)
    except (OSError, ValueError, KeyError):  # no such zone, or not the name of one at all
        return ZoneInfo("UTC")


def _counts() -> Select:
    """Attempts and passes by sign and day (0 to DAYS - 1, each from its `begin`), with the sign."""
    day = case(
        *((Attempt.created_at >= bindparam(f"begin{i}"), i) for i in reversed(range(DAYS))),
    ).label("day")
    # Grouped in here by the column's name: the CASE holds parameters, and
    # Postgres does not see that two with equal ones are the same.
    attempts = (
        select(Attempt.sign_id, Attempt.passed, day)
        .where(Attempt.user_id == bindparam("user_id"), Attempt.created_at >= bindparam("begin0"))
        .subquery()
    )
    counts = (
        select(
            attempts.c.sign_id,
            attempts.c.day,
            func.count().label("attempts"),
            func.sum(case((attempts.c.passed, 1), else_=0)).label("passed"),
        )
        .group_by(attempts.c.sign_id, attempts.c.day)
        .subquery()
    )
    return select(Sign.id, Sign.gloss, Sign.category, counts.c.day, counts.c.attempts, counts.c.passed).join(
        counts, counts.c.sign_id == Sign.id
    )


# Put together once: doing so for each request took a quarter of its time.
_COUNTS = _counts()


def recent_practice(db: Session, user_id: int, zone: ZoneInfo, at: datetime) -> dict:
    """Attempts and passes per day and the signs that passed least, over the DAYS days up to `at`.

    Days are the learner's own. Where each begins is worked out here and not by
    the database, because SQLite knows no time zones, and because a day is not
    24 hours long when the clocks change.
    """
    today = at.astimezone(zone).date()
    dates = [today - timedelta(days=DAYS - 1 - i) for i in range(DAYS)]
    begins = [datetime.combine(date, time(), zone).astimezone(timezone.utc) for date in dates]
    rows = db.execute(_COUNTS, {"user_id": user_id, **{f"begin{i}": begin for i, begin in enumerate(begins)}}).all()

    days = [{"date": date, "attempts": 0, "passed": 0} for date in dates]
    signs: dict[int, dict] = {}
    for sign_id, gloss, category, i, count, passed in rows:
        sign = signs.setdefault(
            sign_id, {"sign_id": sign_id, "gloss": gloss, "category": category, "attempts": 0, "passed": 0}
        )
        for total in (days[i], sign):
            total["attempts"] += count
            total["passed"] += passed

    compared = [s for s in signs.values() if s["attempts"] >= MIN_ATTEMPTS]
    missed = [s for s in compared if s["passed"] < s["attempts"]]
    missed.sort(key=lambda s: (s["passed"] / s["attempts"], -s["attempts"], s["gloss"]))
    return {
        "timezone": zone.key,
        "attempts": sum(d["attempts"] for d in days),
        "passed": sum(d["passed"] for d in days),
        "days": days,
        "min_attempts": MIN_ATTEMPTS,
        # How many signs had enough attempts, so that an empty list below can be told from too little practice.
        "compared": len(compared),
        "lowest": missed[:SHOWN],
    }
