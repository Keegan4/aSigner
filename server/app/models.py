import secrets
from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base

Json = JSON().with_variant(JSONB(), "postgresql")


def now() -> datetime:
    return datetime.now(timezone.utc)


def new_signer() -> str:
    return "s" + secrets.token_hex(8)


class User(Base):
    __tablename__ = "users"
    # Session cookies and older clip files name a user by id, so the id of a deleted account
    # must not come back. Postgres never repeats one; SQLite has to be told.
    __table_args__ = {"sqlite_autoincrement": True}

    id: Mapped[int] = mapped_column(primary_key=True)
    google_sub: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(320))
    name: Mapped[str] = mapped_column(String(200), default="")
    avatar_url: Mapped[str | None] = mapped_column(String(500))
    # Names their clips (services/clips.py) in place of a name or an email address. Random, because clips of
    # several installations are trained on together, and in each of them the first account is number 1.
    # Never null, but the database does not know: for that SQLite would need a new table, and forget its last id.
    signer: Mapped[str] = mapped_column(String(32), nullable=True, unique=True, index=True, default=new_signer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)

    # Deleting a user leaves these to the database's ON DELETE CASCADE, instead of
    # loading every row to delete it.
    attempts: Mapped[list["Attempt"]] = relationship(cascade="all, delete-orphan", passive_deletes=True)
    progress: Mapped[list["Progress"]] = relationship(cascade="all, delete-orphan", passive_deletes=True)
    translations: Mapped[list["Translation"]] = relationship(cascade="all, delete-orphan", passive_deletes=True)


class UserSession(Base):
    """A browser that is signed in, until it signs out (app/services/sessions.py)."""

    __tablename__ = "user_sessions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)  # random; the cookie holds it
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Sign(Base):
    __tablename__ = "signs"

    id: Mapped[int] = mapped_column(primary_key=True)
    gloss: Mapped[str] = mapped_column(String(80), unique=True, index=True)
    category: Mapped[str] = mapped_column(String(40), index=True)
    description: Mapped[str | None] = mapped_column(Text)
    demo_path: Mapped[str | None] = mapped_column(String(300))
    sign_bank_url: Mapped[str | None] = mapped_column(String(500))


class Lesson(Base):
    __tablename__ = "lessons"

    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(60), unique=True, index=True)
    title: Mapped[str] = mapped_column(String(120))
    summary: Mapped[str] = mapped_column(Text, default="")
    position: Mapped[int] = mapped_column(Integer, default=0)

    items: Mapped[list["LessonSign"]] = relationship(
        order_by="LessonSign.position", cascade="all, delete-orphan"
    )


class LessonSign(Base):
    __tablename__ = "lesson_signs"

    lesson_id: Mapped[int] = mapped_column(
        ForeignKey("lessons.id", ondelete="CASCADE"), primary_key=True
    )
    sign_id: Mapped[int] = mapped_column(
        ForeignKey("signs.id", ondelete="CASCADE"), primary_key=True
    )
    position: Mapped[int] = mapped_column(Integer, default=0)

    sign: Mapped[Sign] = relationship()


class Attempt(Base):
    __tablename__ = "attempts"
    # Recent practice is read by time; the user alone would mean all they ever did.
    __table_args__ = (Index("ix_attempts_user_id_created_at", "user_id", "created_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    sign_id: Mapped[int] = mapped_column(ForeignKey("signs.id", ondelete="CASCADE"))
    score: Mapped[float] = mapped_column(Float)
    passed: Mapped[bool]
    # The label the model found likeliest: a gloss, this sign's own included, or IDLE_LABEL for no sign.
    # Null for attempts from before it was kept.
    read_as: Mapped[str | None] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Progress(Base):
    __tablename__ = "progress"
    # The constraint's index also serves looking up a user's progress.
    __table_args__ = (UniqueConstraint("user_id", "sign_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    sign_id: Mapped[int] = mapped_column(ForeignKey("signs.id", ondelete="CASCADE"))
    mastery: Mapped[int] = mapped_column(Integer, default=0)
    streak: Mapped[int] = mapped_column(Integer, default=0)
    next_review_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Translation(Base):
    __tablename__ = "translations"
    # One user's history, newest first, a page at a time.
    __table_args__ = (Index("ix_translations_user_id_id", "user_id", "id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    glosses: Mapped[list] = mapped_column(Json, default=list)
    sentence: Mapped[str] = mapped_column(Text)
    # What the user says was meant instead. Beside the sentence, so that it stays clear what was read.
    corrected: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class TrainingSign(Base):
    """A sign added on the training page that is not in any lesson.

    Lesson glosses and the "No sign" label are collectable without a row here."""

    __tablename__ = "training_signs"

    id: Mapped[int] = mapped_column(primary_key=True)
    label: Mapped[str] = mapped_column(String(40), unique=True, index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class TrainingSample(Base):
    """One labelled take from the training page: landmarks only, never video.

    `frames` is frame_count x 256 little-endian float32 values back to back, the
    browser's frame layout (app/recognition/features.py). `contributor` is a
    one-way hash of a random token the browser made up, so takes from one
    person can be grouped (and undone) without knowing who they are."""

    __tablename__ = "training_samples"
    # A take sent again is found by its id. Takes without one do not clash: nulls all differ.
    __table_args__ = (Index("ix_training_samples_contributor_take", "contributor", "take", unique=True),)

    id: Mapped[int] = mapped_column(primary_key=True)
    label: Mapped[str] = mapped_column(String(40), index=True)
    frames: Mapped[bytes] = mapped_column(LargeBinary)
    frame_count: Mapped[int] = mapped_column(Integer)
    fps: Mapped[float] = mapped_column(Float)
    contributor: Mapped[str] = mapped_column(String(32), index=True)
    # The browser's own id for it (TakeId in app/routes/deps.py); null for takes from before there were any.
    take: Mapped[str | None] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, index=True)
