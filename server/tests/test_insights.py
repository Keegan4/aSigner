from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.main import app
from app.models import Attempt, Sign, User, now
from app.recognition.recogniser import get_recogniser
from app.routes.deps import learnt_signs
from app.services.insights import DAYS, MIN_ATTEMPTS, mixed_up, recent_practice, zone_for

# 01:30 on 27 December in Singapore, but still the 26th in UTC.
AT = datetime(2026, 12, 26, 17, 30, tzinfo=timezone.utc)
SINGAPORE = zone_for("Asia/Singapore")


@pytest.fixture
def practise(client, db_factory, user):
    """Store attempts at a sign: practise("A", at, passed, passed, ...)."""

    def practise(gloss, at, *passed, user_id=user.id, read_as=None):
        with db_factory() as db:
            sign_id = db.scalar(select(Sign.id).where(Sign.gloss == gloss))
            db.add_all(
                Attempt(user_id=user_id, sign_id=sign_id, score=0.5, passed=ok, read_as=read_as, created_at=at)
                for ok in passed
            )
            db.commit()

    return practise


@pytest.fixture
def recent(db_factory, user):
    def recent(at=AT, zone=SINGAPORE):
        with db_factory() as db:
            return recent_practice(db, user.id, zone, at)

    return recent


def by_date(result):
    return {str(d["date"]): (d["passed"], d["attempts"]) for d in result["days"] if d["attempts"]}


def test_days_are_the_learners_own(practise, recent):
    midnight = datetime(2026, 12, 26, 16, tzinfo=timezone.utc)  # in Singapore
    practise("A", midnight - timedelta(seconds=1), False)
    practise("A", midnight, True, True)
    result = recent()
    assert by_date(result) == {"2026-12-26": (0, 1), "2026-12-27": (2, 2)}
    assert (result["passed"], result["attempts"]) == (2, 3)
    assert by_date(recent(zone=zone_for("UTC"))) == {"2026-12-26": (2, 3)}


def test_the_first_day_counts_whole_and_the_one_before_not_at_all(practise, recent):
    first = datetime(2026, 12, 13, 16, tzinfo=timezone.utc)  # 14 December in Singapore
    practise("A", first - timedelta(seconds=1), True)
    practise("A", first, False)
    result = recent()
    assert len(result["days"]) == DAYS
    assert [str(result["days"][i]["date"]) for i in (0, -1)] == ["2026-12-14", "2026-12-27"]
    assert by_date(result) == {"2026-12-14": (0, 1)}


def test_a_day_on_which_the_clocks_change_keeps_its_length(practise, recent):
    """1 November 2026 has 25 hours in New York: from 04:00 to 05:00 UTC the day after."""
    begins, ends = (datetime(2026, 11, day, hour, tzinfo=timezone.utc) for day, hour in ((1, 4), (2, 5)))
    practise("A", begins - timedelta(seconds=1), True)
    practise("A", begins, True)
    practise("A", ends - timedelta(seconds=1), True)
    practise("A", ends, True)
    result = recent(at=ends + timedelta(hours=3), zone=zone_for("America/New_York"))
    assert by_date(result) == {"2026-10-31": (1, 1), "2026-11-01": (2, 2), "2026-11-02": (1, 1)}


def test_signs_are_ranked_only_with_enough_attempts(practise, recent):
    practise("A", AT - timedelta(days=3), True, True, True, False)
    practise("A", AT, False, False)  # 3 of 6, over two days
    practise("B", AT, True, *[False] * (MIN_ATTEMPTS - 1))  # 1 of 5
    practise("C", AT, *[False] * (MIN_ATTEMPTS - 1))  # never recognised, but too few
    practise("D", AT, *[True] * MIN_ATTEMPTS)  # never missed
    practise("E", AT - timedelta(days=DAYS + 1), *[False] * 9)  # long ago
    result = recent()
    assert [(s["gloss"], s["passed"], s["attempts"]) for s in result["lowest"]] == [("B", 1, 5), ("A", 3, 6)]
    assert result["compared"] == 3
    assert result["min_attempts"] == MIN_ATTEMPTS


def test_only_the_lowest_few_are_listed_and_equals_by_how_often_they_were_tried(practise, recent):
    for i, gloss in enumerate("ABCDEFG"):
        practise(gloss, AT, *[False] * (MIN_ATTEMPTS + (gloss == "G")))
    result = recent()
    assert [s["gloss"] for s in result["lowest"]] == ["G", "A", "B", "C", "D"]
    assert result["compared"] == 7


def test_endpoint(signed_in, practise, db_factory, queries):
    with db_factory() as db:
        other = User(google_sub="other", email="", name="")
        db.add(other)
        db.commit()
        other_id = other.id
    practise("A", now(), True)
    practise("A", now(), False, user_id=other_id)
    queries.clear()
    result = signed_in.get("/api/progress/recent", params={"timezone": "Asia/Singapore"}).json()
    assert sum("attempts" in q for q in queries) == 1
    assert (result["timezone"], result["attempts"], result["passed"]) == ("Asia/Singapore", 1, 1)
    assert (result["compared"], result["lowest"]) == (0, [])


def test_the_signs_listed_say_whether_the_model_can_score_them(signed_in, practise):
    for gloss in "AB":
        practise(gloss, now(), *[False] * MIN_ATTEMPTS)

    def can_score():
        lowest = signed_in.get("/api/progress/recent").json()["lowest"]
        return {s["gloss"]: s["can_score"] for s in lowest}

    assert can_score() == {"A": None, "B": None}
    app.dependency_overrides[learnt_signs] = lambda: frozenset("A")
    assert can_score() == {"A": True, "B": False}


@pytest.mark.parametrize(
    ("tries", "misread", "needed"),
    [(5, 0.04, 2), (10, 0.04, 3), (5, 29 / 99, 4), (10, 29 / 99, 6), (2, 0.04, 2), (1, 0.0, None), (4, 1 / 2, None)],
)
def test_how_many_equal_readings_the_model_does_not_explain(tries, misread, needed):
    assert next((n for n in range(tries + 1) if mixed_up(n, tries, misread)), None) == needed


def test_the_signs_listed_say_what_they_were_often_read_as(signed_in, practise):
    class Model:
        labels = ["A", "B", "P", "Q", "HELLO", "_idle"]
        info = {"signs": {"A": {"test_clips": 100, "top1": 0.96}, "P": {"test_clips": 100, "top1": 0.71},
                          "Q": {"test_clips": 100, "top1": 0.96}}}

    app.dependency_overrides[get_recogniser] = lambda: Model()
    for gloss, *readings in [
        ("A", ("A", 2), ("B", 3), ("P", 1), (None, 4)),
        ("P", ("Q", 3), ("P", 3)),  # no more than the model does by itself
        ("Q", ("_idle", 5), ("HELLO", 4)),  # no sign is not another one, and no lesson has HELLO
        ("B", (None, 5)),
        ("C", ("A", 5)),  # the model cannot score it any more
    ]:
        for read_as, times in readings:
            practise(gloss, now(), *[read_as == gloss] * times, read_as=read_as)
    listed = {s["gloss"]: s for s in signed_in.get("/api/progress/recent").json()["lowest"]}
    b = listed["B"]["sign_id"]
    assert {gloss: s["mixed_with"] for gloss, s in listed.items()} == {
        "A": {"sign_id": b, "gloss": "B", "times": 3}, "P": None, "Q": None, "B": None, "C": None,
    }
    assert {gloss: s["weak"] for gloss, s in listed.items() if s["weak"]} == {"P": {"misread": 29, "tested": 100}}
    assert (listed["A"]["passed"], listed["A"]["attempts"]) == (2, 10)
    assert "readings" not in listed["A"]


def test_nothing_practised(signed_in):
    result = signed_in.get("/api/progress/recent").json()
    assert (result["attempts"], result["passed"], result["lowest"], len(result["days"])) == (0, 0, [], DAYS)


@pytest.mark.parametrize("name", ["Etc/Unknown", "Nowhere", "../../etc/passwd", "/etc/localtime", "America", "", "\0"])
def test_unknown_zones_fall_back_to_utc(signed_in, name):
    response = signed_in.get("/api/progress/recent", params={"timezone": name})
    assert response.status_code == 200
    assert response.json()["timezone"] == "UTC"


def test_browsers_may_still_use_older_names():
    assert zone_for("Asia/Calcutta").key == "Asia/Calcutta"


def test_signed_out(client):
    assert client.get("/api/progress/recent").status_code == 401
