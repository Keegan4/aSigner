from collections.abc import Iterator

from fastapi import Depends
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import get_settings


class Base(DeclarativeBase):
    pass


def make_engine(url: str, **kwargs):
    if url.startswith("sqlite"):
        kwargs.setdefault("connect_args", {"check_same_thread": False})
    else:
        settings = get_settings()
        kwargs.setdefault("pool_size", settings.db_pool_size)
        kwargs.setdefault("max_overflow", settings.db_max_overflow)
        kwargs.setdefault("pool_timeout", settings.db_pool_timeout)
    engine = create_engine(url, pool_pre_ping=True, **kwargs)
    if engine.dialect.name == "sqlite":
        # Off by default, for each connection: ON DELETE CASCADE would do nothing.
        event.listen(engine, "connect", lambda conn, _: conn.execute("PRAGMA foreign_keys=ON").close())
    return engine


engine = make_engine(get_settings().database_url)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


def get_session_factory() -> sessionmaker[Session]:
    """For code that outlives a request, such as a socket: it opens a session for
    each piece of work, in a thread, so no connection is held in between.

    Tests override this one dependency to point everything at their database."""
    return SessionLocal


def get_db(sessions: sessionmaker[Session] = Depends(get_session_factory)) -> Iterator[Session]:
    with sessions() as session:
        yield session
