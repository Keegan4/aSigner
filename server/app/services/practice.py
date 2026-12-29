"""Scoring one practice attempt and scheduling the next review."""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import numpy as np
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.models import Attempt, Progress, now
from app.recognition.features import IDLE_LABEL, LEFT_HAND, POSE, RIGHT_HAND, WINDOW_SECONDS, normalise
from app.recognition.recogniser import Recogniser

# Used unless the recogniser carries its own `pass_score` (chosen from the
# false-accept / false-reject curve when the model is trained).
PASS_SCORE = 0.6
MIN_FRAMES = 5
MAX_FRAMES = 300  # about ten seconds; older frames are dropped
# A hand lost for up to this share of an attempt and then seen again is held where it was.
HOLD_SHARE = 1 / 3

# Days until the next review, indexed by mastery after a successful attempt.
REVIEW_DAYS = (0, 1, 3, 7, 14, 30)
MAX_MASTERY = len(REVIEW_DAYS) - 1


@dataclass
class Score:
    score: float
    passed: bool
    read_as: str
    """The model's likeliest label, whether that is the target, another sign or IDLE_LABEL."""
    closest: str | None = None
    """The sign the model thought more likely than the target, if any."""
    no_sign: bool = False
    """The model saw no sign at all, rather than a different one."""
    unsure: bool = False
    """The model thought the target likeliest, but not by enough to pass."""


def pass_score(recogniser: Recogniser) -> float:
    return getattr(recogniser, "pass_score", None) or PASS_SCORE


def last_window(frames: list[tuple[float, np.ndarray]]) -> list[np.ndarray]:
    """The frames of an attempt that arrived in its last WINDOW_SECONDS, given (arrival time, frame) pairs.

    The practice screen records exactly that much, so this normally keeps
    every frame. It is here so the model is never scored on more signing than
    it was trained on, whatever a client sends.
    """
    if not frames:
        return []
    newest = frames[-1][0]
    return [frame for at, frame in frames if newest - at <= WINDOW_SECONDS]


def hold_lost_hands(clip: np.ndarray) -> np.ndarray:
    """Raw frames with a hand that tracking lost for a moment put back, as in the nearest frame that has it.

    To the model a hand that comes and goes is one that moves, and it reads I as J.
    """
    held = clip.copy()
    for hand in (slice(LEFT_HAND, RIGHT_HAND), slice(RIGHT_HAND, POSE)):
        seen = np.flatnonzero(clip[:, hand].any(axis=1))
        for before, after in zip(seen, seen[1:]):
            if after - before - 1 <= HOLD_SHARE * len(clip):
                middle = (before + after) // 2 + 1
                held[before + 1 : middle, hand] = clip[before, hand]
                held[middle:after, hand] = clip[after, hand]
    return held


def score_clip(recogniser: Recogniser, frames: list[np.ndarray], target: str) -> Score:
    """Score raw frames against the target gloss, which must be one of the model's labels."""
    raw = np.stack(frames)
    if not raw[:, :POSE].any():
        # The model has not learnt what this looks like and calls it BAD, which would pass for whoever practises that.
        return Score(score=0.0, passed=False, read_as=IDLE_LABEL, no_sign=True)
    clip = np.stack([normalise(frame) for frame in hold_lost_hands(raw)])
    probabilities = np.asarray(recogniser.predict(clip), dtype=np.float64)
    index = recogniser.labels.index(target)
    score = float(probabilities[index])
    best = int(probabilities.argmax())
    if best == index:
        passed = score >= pass_score(recogniser)
        return Score(score=score, passed=passed, read_as=target, unsure=not passed)
    read_as = recogniser.labels[best]
    if read_as == IDLE_LABEL:
        return Score(score=score, passed=False, read_as=read_as, no_sign=True)
    return Score(score=score, passed=False, read_as=read_as, closest=read_as)


def in_utc(at: datetime) -> datetime:
    """The same moment with its zone, which SQLite drops. A browser takes a time without one for its own."""
    return at.replace(tzinfo=timezone.utc) if at.tzinfo is None else at


def is_due(next_review_at: datetime | None, at: datetime) -> bool:
    return next_review_at is None or in_utc(next_review_at) <= at


def record_attempt(
    db: Session,
    user_id: int,
    sign_id: int,
    score: float,
    passed: bool,
    at: datetime | None = None,
    extra: bool = False,
    read_as: str | None = None,
) -> Progress:
    """Store the attempt and move the sign's review date: out on success, back to now on failure.

    `extra` is practice besides the reviews. It stores the attempt, but leaves a
    sign that is not due as it is: a few passes in a row would otherwise put off
    its review by weeks, and one miss would undo the reviews it has passed.
    """
    at = at or now()
    db.add(Attempt(user_id=user_id, sign_id=sign_id, score=score, passed=passed, read_as=read_as, created_at=at))
    progress = db.scalar(
        select(Progress)
        .where(Progress.user_id == user_id, Progress.sign_id == sign_id)
        .with_for_update()  # two tabs may finish the same sign at once (no-op on SQLite)
    )
    if progress is None:
        progress = Progress(user_id=user_id, sign_id=sign_id, mastery=0, streak=0)
        db.add(progress)
    if extra and not is_due(progress.next_review_at, at):
        db.commit()
        return progress
    if passed:
        progress.streak += 1
        progress.mastery = min(progress.mastery + 1, MAX_MASTERY)
        progress.next_review_at = at + timedelta(days=REVIEW_DAYS[progress.mastery])
    else:
        progress.streak = 0
        progress.mastery = 0
        progress.next_review_at = at
    db.commit()
    return progress


def store_attempt(
    sessions: sessionmaker[Session],
    user_id: int,
    sign_id: int,
    score: float,
    passed: bool,
    extra: bool = False,
    read_as: str | None = None,
) -> Progress:
    """`record_attempt` in a session of its own, for sockets to run in a thread."""
    try:
        with sessions() as db:
            return record_attempt(db, user_id, sign_id, score, passed, extra=extra, read_as=read_as)
    except IntegrityError:
        # Another socket stored this user's first attempt at the sign in the
        # meantime, so there is a progress row to update now.
        with sessions() as db:
            return record_attempt(db, user_id, sign_id, score, passed, extra=extra, read_as=read_as)
