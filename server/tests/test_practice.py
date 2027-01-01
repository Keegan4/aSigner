from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
import pytest
from sqlalchemy import select

from app.main import app
from app.models import Attempt, Progress, Sign
from app.recognition.features import (
    FRAME_SIZE,
    HAND_POINTS,
    IDLE_LABEL,
    NORMALISED_SIZE,
    POSE,
    RIGHT_HAND,
)
from app.recognition.recogniser import get_recogniser
from app.routes.deps import learnt_signs
from app.services.practice import MAX_MASTERY, REVIEW_DAYS, hold_lost_hands, record_attempt, review_at, score_clip
from app.ws import practice as ws_module

ORIGIN = {"origin": "http://localhost:3000"}
LABELS = list("ABC")


class FakeRecogniser:
    """Reads the answer from the clip: the right index fingertip's raw x picks the label."""

    labels = LABELS

    def __init__(self):
        self.clips = []

    def predict(self, frames):
        assert frames.ndim == 2 and frames.shape[1] == NORMALISED_SIZE
        self.clips.append(frames)
        # Hand shape is wrist-relative in palm lengths, so this survives normalise.
        marker = frames[:, HAND_POINTS * 3 + 8 * 3].mean()
        out = np.full(len(LABELS), 0.05)
        out[int(round(marker)) % len(LABELS)] = 0.9
        return out


def recorded_frame(label_index: int) -> bytes:
    """A raw frame with shoulders and a right hand whose shape encodes a label."""
    frame = np.zeros(FRAME_SIZE, dtype="<f4")
    pose = frame[POSE : POSE + 75].reshape(25, 3)
    pose[11] = (0.6, 0.5, 0)
    pose[12] = (0.4, 0.5, 0)
    hand = frame[RIGHT_HAND : RIGHT_HAND + 63].reshape(21, 3)
    hand[0] = (0.5, 0.5, 0)  # wrist
    hand[9] = (0.5, 0.4, 0)  # palm length 0.1
    hand[8] = (0.5 + 0.1 * label_index, 0.5, 0)
    return frame.tobytes()


@pytest.fixture
def recogniser(client):
    fake = FakeRecogniser()
    app.dependency_overrides[get_recogniser] = lambda: fake
    return fake


def sign_id(db_factory, gloss: str) -> int:
    with db_factory() as db:
        return db.scalar(select(Sign.id).where(Sign.gloss == gloss))


def attempt(ws, target_id: int, label_index: int, frames: int = 10, **more) -> dict:
    ws.send_json({"type": "start", "sign_id": target_id, **more})
    assert ws.receive_json()["type"] == "ready"
    for _ in range(frames):
        ws.send_bytes(recorded_frame(label_index))
    ws.send_json({"type": "score"})
    return ws.receive_json()


def test_only_the_last_second_of_an_attempt_is_scored(signed_in, user, db_factory, recogniser, monkeypatch):
    """A client that sends more than the model is trained on is scored on its last second."""
    now = [0.0]

    def tick():  # eight frames a second
        now[0] += 0.125
        return now[0]

    monkeypatch.setattr(ws_module, "clock", tick)
    b = sign_id(db_factory, "B")
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "sign_id": b})
        assert ws.receive_json()["type"] == "ready"
        for label in ["A"] * 21 + ["B"] * 9:  # nearly four seconds; B fills only the last one
            ws.send_bytes(recorded_frame(LABELS.index(label)))
        ws.send_json({"type": "score"})
        result = ws.receive_json()
    assert result["type"] == "result" and result["passed"]
    assert len(recogniser.clips[-1]) == 9  # one second at eight frames a second, both ends included


def test_replayed_frames_are_scored_and_stored(signed_in, user, db_factory, recogniser):
    b = sign_id(db_factory, "B")
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        result = attempt(ws, b, LABELS.index("B"))
        assert result["type"] == "result"
        assert result["passed"] is True and result["closest"] is None
        assert result["score"] == pytest.approx(0.9)
        assert (result["mastery"], result["streak"]) == (1, 1)
        assert recogniser.clips[0].shape == (10, NORMALISED_SIZE)

        # The same socket takes another attempt; signing C for B fails and resets.
        result = attempt(ws, b, LABELS.index("C"))
        assert result["passed"] is False and result["closest"] == "C"
        assert (result["mastery"], result["streak"]) == (0, 0)

    with db_factory() as db:
        attempts = db.scalars(select(Attempt).order_by(Attempt.id)).all()
        assert [(a.user_id, a.sign_id, a.passed) for a in attempts] == [
            (user.id, b, True),
            (user.id, b, False),
        ]
        assert attempts[0].score == pytest.approx(0.9)
        progress = db.scalars(select(Progress)).one()
        assert (progress.user_id, progress.sign_id) == (user.id, b)
        assert (progress.mastery, progress.streak) == (0, 0)

    listed = signed_in.get("/api/progress").json()
    assert listed["max_mastery"] == MAX_MASTERY
    assert [(s["gloss"], s["mastery"], s["due"]) for s in listed["signs"]] == [("B", 0, True)]
    # Both name their zone, or a browser would take them for its own time.
    for at in (result["next_review_at"], listed["signs"][0]["next_review_at"]):
        assert datetime.fromisoformat(at).tzinfo is not None


def test_practice_reports_problems_without_closing(signed_in, db_factory, recogniser):
    a, z = sign_id(db_factory, "A"), sign_id(db_factory, "Z")

    def code(ws):
        reply = ws.receive_json()
        assert reply["type"] == "error"
        return reply["code"]

    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        ws.send_text("not json")
        assert code(ws) == "bad_message"
        ws.send_json({"type": "score"})
        assert code(ws) == "not_started"
        ws.send_json({"type": "start", "sign_id": 99999})
        assert code(ws) == "unknown_sign"
        ws.send_json({"type": "start", "sign_id": z})
        assert code(ws) == "unsupported_sign"

        ws.send_json({"type": "start", "sign_id": a})
        assert ws.receive_json()["type"] == "ready"
        ws.send_bytes(b"\x00" * 10)
        assert code(ws) == "bad_frame"
        ws.send_json({"type": "score"})
        assert code(ws) == "too_short"

    with db_factory() as db:
        assert db.scalars(select(Attempt)).all() == []


def test_practice_without_a_model(signed_in, db_factory):
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "sign_id": sign_id(db_factory, "A")})
        assert ws.receive_json()["code"] == "no_model"


def test_score_needs_top_place_and_threshold():
    class Fixed:
        labels = LABELS

        def __init__(self, probabilities):
            self.probabilities = probabilities

        def predict(self, frames):
            return np.array(self.probabilities)

    frames = [np.frombuffer(recorded_frame(0), dtype="<f4")]
    # Likelier than any other sign, so it did not look more like B.
    low = score_clip(Fixed([0.5, 0.3, 0.2]), frames, "A")
    assert (low.passed, low.unsure, low.read_as, low.closest) == (False, True, "A", None)
    beaten = score_clip(Fixed([0.3, 0.1, 0.6]), frames, "A")
    assert (beaten.passed, beaten.unsure, beaten.read_as, beaten.closest) == (False, False, "C", "C")
    good = score_clip(Fixed([0.7, 0.2, 0.1]), frames, "A")
    assert (good.passed, good.unsure, good.read_as, good.closest) == (True, False, "A", None)

    # A model can bring its own threshold.
    strict = Fixed([0.7, 0.2, 0.1])
    strict.pass_score = 0.8
    assert score_clip(strict, frames, "A").passed is False


def test_idle_is_reported_as_no_sign_not_as_a_confusion():
    class Idle:
        labels = ["A", "B", IDLE_LABEL]

        def predict(self, frames):
            return np.array([0.2, 0.1, 0.7])

    frames = [np.frombuffer(recorded_frame(0), dtype="<f4")]
    result = score_clip(Idle(), frames, "A")
    assert (result.passed, result.closest, result.no_sign, result.read_as) == (False, None, True, IDLE_LABEL)
    # Second to the right sign, it is no reason to tell somebody that their hand was not seen.
    Idle.predict = lambda self, frames: np.array([0.45, 0.15, 0.4])
    result = score_clip(Idle(), frames, "A")
    assert (result.passed, result.unsure, result.no_sign, result.read_as) == (False, True, False, "A")


def test_without_a_hand_there_is_no_sign_whatever_the_model_says():
    class Sure:
        labels = ["A", "B", IDLE_LABEL]

        def predict(self, frames):
            return np.array([0.9, 0.05, 0.05])

    frame = np.frombuffer(recorded_frame(0), dtype="<f4").copy()
    assert score_clip(Sure(), [frame], "A").passed
    frame[:POSE] = 0
    result = score_clip(Sure(), [frame] * 10, "A")
    assert (result.passed, result.score, result.no_sign, result.read_as) == (False, 0, True, IDLE_LABEL)


@pytest.mark.parametrize("hand", [0, RIGHT_HAND])
def test_a_hand_lost_for_a_moment_is_held(hand):
    clip = np.zeros((12, FRAME_SIZE), dtype=np.float32)
    clip[:, POSE:] = 5
    points = slice(hand, hand + HAND_POINTS * 3)
    clip[:, points] = np.arange(1, 13)[:, None]
    clip[0, points] = 0  # not seen yet: nothing to hold
    clip[3:7, points] = 0  # a third of the clip
    lost = clip.copy()
    held = hold_lost_hands(clip)
    assert held[:, points.start].tolist() == [0, 2, 3, 3, 3, 8, 8, 8, 9, 10, 11, 12]
    assert (clip == lost).all()
    held[:, points] = clip[:, points]
    assert (held == clip).all()  # nothing else changes
    clip[7, points] = 0  # longer than that, it may have been taken down
    assert (hold_lost_hands(clip) == clip).all()


def own_test(clips: int, top1: float) -> dict:
    """What a model says of its own test of one sign."""
    return {"test_clips": clips, "top1": top1}


def test_a_miss_says_how_often_it_was_read_as_the_same_sign_before(signed_in, db_factory, recogniser):
    recogniser.info = {"signs": {"A": own_test(100, 0.96), "B": own_test(97, 0.711)}}
    a, b, c = (sign_id(db_factory, gloss) for gloss in "ABC")

    def misses(ws, target, *read_as):
        results = [attempt(ws, target, LABELS.index(gloss)) for gloss in read_as]
        return [r["before"] for r in results], results[-1]["weak"]

    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        seen, weak = misses(ws, a, "C", "A", "B", "C", "C", "C", "C")
        assert seen == [
            None,
            None,  # a pass
            None,
            {"times": 1, "of": 3, "sign_id": c},
            {"times": 2, "of": 4, "sign_id": c},
            {"times": 3, "of": 5, "sign_id": c},
            {"times": 3, "of": 5, "sign_id": c},  # the first of all is too long ago
        ]
        assert weak is None
        # The model misreads B by itself, so it takes more to say that it is not that.
        seen, weak = misses(ws, b, "C", "C", "C")
        assert seen == [None, {"times": 1, "of": 1, "sign_id": None}, {"times": 2, "of": 2, "sign_id": c}]
        assert weak == {"misread": 28, "tested": 97}

    with db_factory() as db:
        assert db.scalars(select(Attempt.read_as).order_by(Attempt.id)).all() == list("CABCCCC" + "CCC")


def test_attempts_from_before_readings_were_kept_are_not_counted(signed_in, user, db_factory, recogniser):
    a = sign_id(db_factory, "A")
    with db_factory() as db:
        for _ in range(3):
            record_attempt(db, user.id, a, 0.1, False)
        record_attempt(db, user.id, a, 0.1, False, datetime.now(timezone.utc) - timedelta(days=15), read_as="C")
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        assert attempt(ws, a, LABELS.index("C"))["before"] is None
        assert attempt(ws, a, LABELS.index("C"))["before"] == {"times": 1, "of": 1, "sign_id": None}


def test_review_date_moves_out_on_success_and_resets_on_failure(user, db_factory, client):
    a = sign_id(db_factory, "A")
    at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    with db_factory() as db:
        for expected in range(1, MAX_MASTERY + 2):
            at = at if expected == 1 else progress.next_review_at
            progress = record_attempt(db, user.id, a, 0.9, True, at)
            mastery = min(expected, MAX_MASTERY)
            assert (progress.mastery, progress.streak) == (mastery, expected)
            assert progress.next_review_at == at + timedelta(days=REVIEW_DAYS[mastery])
        progress = record_attempt(db, user.id, a, 0.1, False, at)
        assert (progress.mastery, progress.streak, progress.next_review_at) == (0, 0, at)
        assert len(db.scalars(select(Attempt)).all()) == MAX_MASTERY + 2


@pytest.mark.parametrize("zone, at, days, due", [
    ("Asia/Singapore", "2026-12-28T01:00+08:00", 1, "2026-12-29T00:00+08:00"),
    ("Asia/Singapore", "2026-12-28T23:59+08:00", 3, "2026-12-31T00:00+08:00"),
    ("America/New_York", "2026-10-31T20:00-04:00", 1, "2026-11-01T00:00-04:00"),
    ("America/New_York", "2026-10-31T20:00-04:00", 3, "2026-11-03T00:00-05:00"),  # the clocks have changed
])
def test_a_sign_is_due_as_its_day_begins_where_the_learner_is(zone, at, days, due):
    assert review_at(datetime.fromisoformat(at), days, ZoneInfo(zone)) == datetime.fromisoformat(due)


def test_a_passed_attempt_goes_by_the_time_zone_that_the_page_names(signed_in, db_factory, recogniser):
    a, b, c = (sign_id(db_factory, gloss) for gloss in "ABC")
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        due = {
            zone: datetime.fromisoformat(attempt(ws, target, label, timezone=zone)["next_review_at"])
            for target, label, zone in ((a, 0, "Asia/Singapore"), (b, 1, "Not/AZone"), (c, 2, None))
        }
    assert due["Asia/Singapore"].astimezone(ZoneInfo("Asia/Singapore")).strftime("%H:%M:%S") == "00:00:00"
    assert due["Not/AZone"].strftime("%H:%M:%S") == "00:00:00"
    # A page from before zones were sent goes on as it did.
    assert abs(due[None] - datetime.now(timezone.utc) - timedelta(days=1)) < timedelta(minutes=1)


def test_extra_practice_leaves_a_sign_that_is_not_due_as_it_is(user, db_factory, client):
    a = sign_id(db_factory, "A")
    at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    with db_factory() as db:
        record_attempt(db, user.id, a, 0.9, True, at - timedelta(days=REVIEW_DAYS[1]))
        record_attempt(db, user.id, a, 0.9, True, at)
        before = (2, 2, at + timedelta(days=REVIEW_DAYS[2]))
    # A session of its own each time, so that the date comes from the database.
    for passed in [True] * MAX_MASTERY + [False]:
        with db_factory() as db:
            progress = record_attempt(db, user.id, a, 0.5, passed, at + timedelta(days=1), extra=True)
            review = progress.next_review_at.replace(tzinfo=timezone.utc)
            assert (progress.mastery, progress.streak, review) == before
    with db_factory() as db:
        assert len(db.scalars(select(Attempt)).all()) == 2 + MAX_MASTERY + 1


def test_extra_practice_of_a_due_or_new_sign_counts_once(user, db_factory, client):
    a = sign_id(db_factory, "A")
    at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    with db_factory() as db:
        assert record_attempt(db, user.id, a, 0.1, False, at, extra=True).next_review_at == at  # new, now due
        for _ in range(3):
            progress = record_attempt(db, user.id, a, 0.9, True, at, extra=True)
            assert (progress.mastery, progress.streak) == (1, 1)
            assert progress.next_review_at == at + timedelta(days=REVIEW_DAYS[1])


def test_a_client_asks_for_extra_practice_attempt_by_attempt(signed_in, user, db_factory, recogniser):
    b = sign_id(db_factory, "B")
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        masteries = [
            attempt(ws, b, LABELS.index(label), **more)["mastery"]
            for label, more in [("B", {}), ("B", {"extra": True}), ("C", {"extra": True}), ("B", {}), ("C", {})]
        ]
    assert masteries == [1, 1, 1, 1, 0]


def test_passing_a_sign_again_before_it_is_due_counts_once(user, db_factory, client):
    """Five passes within minutes made a sign "mastered", and put its next review off by a month."""
    a = sign_id(db_factory, "A")
    at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    for minute in range(MAX_MASTERY + 1):
        with db_factory() as db:
            progress = record_attempt(db, user.id, a, 0.9, True, at + timedelta(minutes=minute))
            assert (progress.mastery, progress.streak) == (1, 1)
            assert progress.next_review_at.replace(tzinfo=timezone.utc) == at + timedelta(days=REVIEW_DAYS[1])
    with db_factory() as db:
        assert len(db.scalars(select(Attempt)).all()) == MAX_MASTERY + 1  # each is kept all the same


@pytest.mark.parametrize("days_later", [0, 1])
def test_an_attempt_without_a_sign_takes_no_mastery_away(user, db_factory, client, days_later):
    a = sign_id(db_factory, "A")
    at = datetime(2026, 1, 1, tzinfo=timezone.utc)
    with db_factory() as db:
        record_attempt(db, user.id, a, 0.9, True, at)
        progress = record_attempt(
            db, user.id, a, 0.0, False, at + timedelta(days=days_later), read_as=IDLE_LABEL, no_sign=True
        )
        assert (progress.mastery, progress.streak) == (1, 1)
        review = progress.next_review_at.replace(tzinfo=timezone.utc)
        assert review == at + timedelta(days=REVIEW_DAYS[1])  # so a due one stays due


def test_a_hand_out_of_the_picture_costs_nothing_over_the_socket(signed_in, db_factory, recogniser):
    a, b = (sign_id(db_factory, gloss) for gloss in "AB")
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        assert attempt(ws, a, LABELS.index("A"))["mastery"] == 1
        for target, mastery in ((a, 1), (b, 0)):  # b is new, and due from now on
            ws.send_json({"type": "start", "sign_id": target})
            assert ws.receive_json()["type"] == "ready"
            for _ in range(10):
                ws.send_bytes(np.zeros(FRAME_SIZE, dtype="<f4").tobytes())
            ws.send_json({"type": "score"})
            result = ws.receive_json()
            assert (result["no_sign"], result["mastery"]) == (True, mastery) and result["next_review_at"]


def test_a_sign_the_model_has_not_learnt_is_not_due_until_one_has(signed_in, user, db_factory):
    a, z = sign_id(db_factory, "A"), sign_id(db_factory, "Z")
    with db_factory() as db:
        for sign in (a, z):
            record_attempt(db, user.id, sign, 0.1, False)

    def listed():
        return {s["gloss"]: (s["can_score"], s["due"]) for s in signed_in.get("/api/progress").json()["signs"]}

    assert listed() == {"A": (None, True), "Z": (None, True)}  # no model
    app.dependency_overrides[learnt_signs] = lambda: frozenset("A")
    assert listed() == {"A": (True, True), "Z": (False, False)}
    app.dependency_overrides[learnt_signs] = lambda: frozenset("AZ")
    assert listed() == {"A": (True, True), "Z": (True, True)}


def test_progress_says_whose_it_is(signed_in, user):
    assert signed_in.get("/api/progress").json()["user_id"] == user.id
