"""Training-data collection for the training page (/train), stored in the database.

Anyone with the access code can record takes and add signs of their own. A take
is stored as its raw landmark frames and its label, plus an anonymous
contributor id; no account, name or video is involved. ml/pull_samples.py reads
the takes back out as clip files for ml/train.py.

The HTTP side is in app/routes/training.py.
"""
import hashlib
import hmac
import re
from dataclasses import dataclass

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.models import Sign, TrainingSample, TrainingSign
from app.recognition.features import IDLE_LABEL, decode_take
from app.services import discarded

MAX_LABEL = 40
MAX_DESCRIPTION = 300
# A ceiling on signs added from the page, so a stuck script cannot fill the list.
MAX_CUSTOM_SIGNS = 500

# Labels become folder names in ml/, so they are kept to one safe word.
_LABEL = re.compile(r"[A-Z0-9][A-Z0-9-]*")
_TOKEN = re.compile(r"[A-Za-z0-9_-]{16,64}")


class TrainingError(Exception):
    """A request the training page should refuse; `status` is the HTTP code."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


# --- Access -----------------------------------------------------------------


def access_state(settings: Settings, code: str | None) -> str:
    """"open", "closed" (no code configured off localhost), "missing" (none was given) or "denied"."""
    expected = settings.training_access_code
    if not expected:
        return "open" if settings.frontend_is_local else "closed"
    if not code:
        return "missing"
    return "open" if hmac.compare_digest(code.encode(), expected.encode()) else "denied"


def contributor_id(token: str | None) -> str:
    """The stored id for a browser's random token. The token itself is never stored,
    so someone reading the database cannot delete takes as that browser."""
    if not token or not _TOKEN.fullmatch(token):
        raise TrainingError(400, "Missing or malformed contributor token.")
    return "t" + hashlib.sha256(token.encode()).hexdigest()[:16]


# --- Signs ------------------------------------------------------------------


def normalise_label(raw: str) -> str:
    """'thank you' -> 'THANK-YOU'. Raises if nothing usable is left."""
    if raw.strip().startswith("_"):  # reserved, like the "No sign" label _idle
        raise TrainingError(400, "Names starting with _ are reserved.")
    label = re.sub(r"[\s_]+", "-", raw.strip().upper())
    label = re.sub(r"-{2,}", "-", label).strip("-")
    if not label or len(label) > MAX_LABEL or not _LABEL.fullmatch(label):
        raise TrainingError(
            400, f"Use letters, digits, spaces or hyphens, up to {MAX_LABEL} characters."
        )
    return label


@dataclass
class SignCount:
    label: str
    description: str
    sign_bank_url: str | None
    source: str  # "lesson", "custom" or "idle"
    total: int
    mine: int
    can_score: bool | None  # whether the model has learnt it; None without a model


def list_signs(
    db: Session, contributor: str | None, learnt: frozenset[str] | None = None
) -> list[SignCount]:
    """Every collectable sign: lesson signs, then signs added here, then "No sign"."""
    totals = dict(
        db.execute(select(TrainingSample.label, func.count()).group_by(TrainingSample.label)).all()
    )
    mine: dict[str, int] = {}
    if contributor:
        mine = dict(
            db.execute(
                select(TrainingSample.label, func.count())
                .where(TrainingSample.contributor == contributor)
                .group_by(TrainingSample.label)
            ).all()
        )

    def row(label: str, description: str, source: str, url: str | None = None) -> SignCount:
        can_score = None if learnt is None else label in learnt
        return SignCount(
            label, description, url, source, totals.get(label, 0), mine.get(label, 0), can_score
        )

    lesson = db.scalars(select(Sign).order_by(Sign.id)).all()
    custom = db.scalars(select(TrainingSign).order_by(TrainingSign.label)).all()
    return [
        *(row(s.gloss, s.description or "", "lesson", s.sign_bank_url) for s in lesson),
        *(row(s.label, s.description, "custom") for s in custom),
        row(IDLE_LABEL, "", "idle"),
    ]


def _always_there(db: Session, label: str) -> bool:
    return label == IDLE_LABEL or db.scalar(select(Sign.id).where(Sign.gloss == label)) is not None


def is_collectable(db: Session, label: str) -> bool:
    if _always_there(db, label):
        return True
    return db.scalar(select(TrainingSign.id).where(TrainingSign.label == label)) is not None


def _hold(db: Session, label: str) -> bool:
    """False if no such sign was added here. Else nobody else can remove it, or save a take of it, before the
    commit: a sign may be removed at the moment its first take is saved. An update that changes nothing, because
    SQLite has no SELECT ... FOR UPDATE."""
    same = update(TrainingSign).where(TrainingSign.label == label).values(description=TrainingSign.description)
    return db.execute(same, execution_options={"synchronize_session": False}).rowcount > 0


def add_sign(db: Session, raw_label: str, description: str) -> TrainingSign:
    label = normalise_label(raw_label)
    description = description.strip()
    if len(description) > MAX_DESCRIPTION:
        raise TrainingError(400, f"Keep the description under {MAX_DESCRIPTION} characters.")
    taken = TrainingError(409, f"{label} is already in the list.")
    if is_collectable(db, label):
        raise taken
    if db.scalar(select(func.count()).select_from(TrainingSign)) >= MAX_CUSTOM_SIGNS:
        raise TrainingError(409, "The sign list is full. Ask the owner to tidy it up.")
    sign = TrainingSign(label=label, description=description)
    db.add(sign)
    try:
        db.commit()
    except IntegrityError as exc:  # somebody else was adding it at the same moment
        raise taken from exc
    return sign


def remove_sign(db: Session, label: str) -> None:
    """Only a sign added here, and only while nobody has recorded it, so a typo can
    be fixed without anyone being able to wipe out others' takes."""
    if not _hold(db, label):
        raise TrainingError(404, "Only signs added on this page can be removed.")
    taken = db.scalar(select(func.count()).where(TrainingSample.label == label))
    if taken:
        raise TrainingError(409, f"{label} already has {taken} takes, so it stays.")
    db.execute(delete(TrainingSign).where(TrainingSign.label == label))
    db.commit()


# --- Samples ----------------------------------------------------------------


def save_sample(
    db: Session, label: str, fps: float, body: bytes, contributor: str, take: str | None = None
) -> TrainingSample:
    """Store a take, or return the one this contributor has already sent with the same `take` id.
    One that was discarded is refused with 410, also when that happened while it was being stored."""
    if discarded.was_discarded(contributor, take):
        raise TrainingError(410, "This take was discarded.")
    if take and (sent := _find_take(db, contributor, take)):
        return sent
    try:
        frames = decode_take(body)
    except ValueError as e:
        raise TrainingError(400, str(e)) from e
    if not (_always_there(db, label) or _hold(db, label)):
        raise TrainingError(404, "Unknown sign. Add it to the list first.")
    # As on /record. A script may make up contributors, which the access code has to stop.
    theirs = (TrainingSample.contributor == contributor, TrainingSample.label == label)
    if db.scalar(select(func.count()).select_from(TrainingSample).where(*theirs)) >= get_settings().max_clips_per_sign:
        db.rollback()
        raise TrainingError(429, "There are too many takes of this sign from you already.")
    sample = TrainingSample(
        label=label,
        frames=frames.astype("<f4").tobytes(),
        frame_count=len(frames),
        fps=fps,
        contributor=contributor,
        take=take,
    )
    db.add(sample)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        # The same take arrived twice at once, and the other one was first.
        if take and (sent := _find_take(db, contributor, take)):
            return sent
        if discarded.was_discarded(contributor, take):  # and that one is gone again already
            raise TrainingError(410, "This take was discarded.") from None
        raise
    if discarded.was_discarded(contributor, take):
        discard_take(db, contributor, take)
        raise TrainingError(410, "This take was discarded.")
    return sample


def _find_take(db: Session, contributor: str, take: str) -> TrainingSample | None:
    return db.scalar(
        select(TrainingSample).where(TrainingSample.contributor == contributor, TrainingSample.take == take)
    )


def discard_take(db: Session, contributor: str, take: str) -> None:
    """Also one that has yet to arrive, or is being stored at this moment."""
    discarded.note(contributor, take)
    db.execute(
        delete(TrainingSample).where(TrainingSample.contributor == contributor, TrainingSample.take == take)
    )
    db.commit()


def delete_all(db: Session, contributor: str) -> None:
    db.execute(delete(TrainingSample).where(TrainingSample.contributor == contributor))
    db.commit()


def takes_by_contributor(db: Session) -> dict[str, dict[str, int]]:
    """How many takes of each sign every contributor has sent, whoever sent most first."""
    sample = TrainingSample
    rows = db.execute(
        select(sample.contributor, sample.label, func.count()).group_by(sample.contributor, sample.label)
    )
    found: dict[str, dict[str, int]] = {}
    for contributor, label, n in rows:
        found.setdefault(contributor, {})[label] = n
    return dict(sorted(found.items(), key=lambda item: (-sum(item[1].values()), item[0])))


def delete_sample(db: Session, sample_id: int, contributor: str) -> None:
    sample = db.get(TrainingSample, sample_id)
    if sample is None or sample.contributor != contributor:
        raise TrainingError(404, "Take not found.")
    db.delete(sample)
    db.commit()
