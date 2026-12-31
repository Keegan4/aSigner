import os

import pytest
from fastapi import Depends, Request
from fastapi.testclient import TestClient
from sqlalchemy import event, text
from sqlalchemy.orm import Session, sessionmaker

from app.core import trouble
from app.core.db import Base, get_db, get_session_factory, make_engine
from app.main import app
from app.models import Lesson, LessonSign, Sign, User
from app.seed import load_seed
from app.services import discarded
from app.services.sessions import sign_in


@pytest.fixture
def db_factory(tmp_path_factory):
    """An empty database per test: a SQLite file, or TEST_DATABASE_URL if set.

    A file rather than in-memory, so that it has a real connection pool.

    Every table in TEST_DATABASE_URL is dropped, so never point it at real data.
    """
    url = os.environ.get("TEST_DATABASE_URL")
    if url:
        engine = make_engine(url)
        Base.metadata.drop_all(engine)
    else:
        engine = make_engine(f"sqlite:///{tmp_path_factory.mktemp('db') / 'test.db'}")
        event.listen(engine, "connect", lambda conn, _: conn.execute("PRAGMA synchronous=OFF"))
    Base.metadata.create_all(engine)
    yield sessionmaker(bind=engine, expire_on_commit=False)
    engine.dispose()


@pytest.fixture(scope="session")
def seeded(tmp_path_factory):
    """A database file with the lessons in it. Looking each sign up in lessons.yaml again took half of every test."""
    path = tmp_path_factory.mktemp("seeded") / "seeded.db"
    engine = make_engine(f"sqlite:///{path}")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        load_seed(session)
    engine.dispose()
    return path


@pytest.fixture
def client(db_factory, seeded):
    # Test-only route that signs in, standing in for the Google round trip. For a user who
    # does not exist it plants what is left of the cookie of a deleted account.
    if not any(getattr(r, "path", "") == "/test/login/{user_id}" for r in app.routes):

        @app.post("/test/login/{user_id}")
        def _login(user_id: int, request: Request, db: Session = Depends(get_db)):
            if db.get(User, user_id):
                sign_in(db, user_id, request.session)
            else:
                request.session["user_id"] = user_id
            return {"ok": True}

    app.dependency_overrides[get_session_factory] = lambda: db_factory
    discarded._at.clear()  # another test's user has the same id
    with db_factory() as session:
        if session.bind.dialect.name == "sqlite":
            session.execute(text("ATTACH :path AS seeded"), {"path": str(seeded)})
            for table in (Sign.__table__, Lesson.__table__, LessonSign.__table__):
                session.execute(text(f"INSERT INTO {table} SELECT * FROM seeded.{table}"))
            session.commit()
            session.execute(text("DETACH seeded"))
        else:
            load_seed(session)
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def connections_held(db_factory):
    """Call it for the number of database connections checked out of the pool right now."""
    return db_factory.kw["bind"].pool.checkedout


@pytest.fixture
def queries(db_factory):
    """The SQL sent to the database so far. Clear it before the request being counted."""
    sent = []
    event.listen(
        db_factory.kw["bind"], "before_cursor_execute", lambda *args: sent.append(args[2])
    )
    return sent


@pytest.fixture
def user(db_factory):
    with db_factory() as session:
        u = User(google_sub="sub-1", email="learner@example.com", name="Learner")
        session.add(u)
        session.commit()
        return u


@pytest.fixture
def signed_in(client, user):
    assert client.post(f"/test/login/{user.id}").status_code == 200
    return client


@pytest.fixture(autouse=True)
def nothing_said_yet():
    """What one test had logged must not keep another from logging it."""
    trouble._said.clear()
    trouble._since.clear()


@pytest.fixture(autouse=True)
def default_settings(monkeypatch, tmp_path):
    """Tests must not depend on the developer's own .env."""
    from app.core.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "dev_login", False)
    monkeypatch.setattr(settings, "google_client_id", "")
    monkeypatch.setattr(settings, "google_client_secret", "")
    monkeypatch.setattr(settings, "frontend_url", "http://localhost:3000")
    monkeypatch.setattr(settings, "model_path", str(tmp_path / "no-model" / "signs.onnx"))
    monkeypatch.setattr(settings, "clips_dir", str(tmp_path / "clips"))
    monkeypatch.setattr(settings, "training_access_code", "")
