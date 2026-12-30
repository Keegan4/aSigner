"""Signing out ends the session on the server, for every copy of its cookie."""
import json
import os
import subprocess
import sys
import time
from base64 import b64encode
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from datetime import timedelta
from pathlib import Path

import pytest
from itsdangerous import TimestampSigner
from sqlalchemy import delete, event, func, select, text
from starlette.websockets import WebSocketDisconnect

from app.core.config import get_settings
from app.core.db import Base
from app.main import app
from app.models import Attempt, Translation, User, UserSession, now
from app.recognition.recogniser import get_recogniser
from app.routes import auth
from app.routes.auth import upsert_user
from app.services import sessions
from tests import test_practice, test_translate
from tests.test_practice import ORIGIN, recorded_frame, sign_id

NAME = "asigner_session"


def status(client, cookie: str, method="GET", path="/api/me") -> int:
    """What a client gets that holds this cookie and nothing else."""
    return client.request(method, path, headers={"Cookie": f"{NAME}={cookie}"}).status_code


@pytest.fixture
def browser(client):
    """Signs a user in and hands out the cookie, so that a test can have several browsers."""

    def sign_in(user: User) -> str:
        client.cookies.clear()
        client.post(f"/test/login/{user.id}")
        cookie = client.cookies[NAME]
        client.cookies.clear()
        return cookie

    return sign_in


@pytest.fixture
def other(db_factory):
    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.commit()
        return other


def cookie_from_before(user_id: int) -> str:
    """As the versions without a table of sessions made them."""
    data = b64encode(json.dumps({"user_id": user_id}).encode())
    return TimestampSigner(get_settings().session_secret).sign(data).decode()


def test_a_copied_cookie_ends_with_signing_out_and_other_browsers_do_not(client, browser, user, other):
    here, there, theirs = browser(user), browser(user), browser(other)
    assert [status(client, c) for c in (here, there, theirs)] == [200] * 3
    assert status(client, here, "POST", "/api/auth/logout") == 204
    assert [status(client, c) for c in (here, there, theirs)] == [401, 200, 200]
    for method, path in [("DELETE", "/api/me"), ("GET", "/api/me/export"), ("GET", "/api/translations")]:
        assert status(client, here, method, path) == 401
    assert status(client, there) == 200  # the account is still there
    assert status(client, here, "POST", "/api/auth/logout") == 204  # again, as after a lost answer


def test_signing_out_everywhere_ends_all_of_the_user_and_nobody_elses(client, browser, user, other):
    here, there, theirs, old = browser(user), browser(user), browser(other), cookie_from_before(user.id)
    asked = client.post("/api/auth/logout-everywhere", headers={
        "Cookie": f"{NAME}={here}", "X-User-Id": str(other.id)})
    assert asked.status_code == 409  # a page of somebody who was signed in here before
    assert status(client, there) == 200
    assert status(client, here, "POST", "/api/auth/logout-everywhere") == 204
    assert [status(client, c) for c in (here, there, old, theirs)] == [401, 401, 401, 200]
    assert status(client, here, "POST", "/api/auth/logout-everywhere") == 401
    assert status(client, browser(user)) == 200


def test_who_is_signed_in_is_one_query(signed_in, queries):
    queries.clear()
    assert signed_in.get("/api/me").status_code == 200
    assert len(queries) == 1


def test_a_session_ends_by_itself_and_its_row_goes(client, browser, user, db_factory):
    cookie = browser(user)
    with db_factory() as db:
        db.scalars(select(UserSession)).one().created_at = now() - sessions.LIFETIME - timedelta(seconds=1)
        db.commit()
    assert status(client, cookie) == 401
    browser(user)
    with db_factory() as db:
        assert db.scalar(select(func.count()).select_from(UserSession)) == 1


def test_a_cookie_without_a_row_is_nobodys(client, browser, user):
    """As after going back to a backup, when the number of an account has been given to somebody else."""
    assert status(client, cookie_from_before(user.id)) == 401


def test_the_download_says_since_when_one_is_signed_in(client, browser, user, other):
    browser(other), browser(user)
    cookie = browser(user)
    data = client.get("/api/me/export", headers={"Cookie": f"{NAME}={cookie}"}).json()
    assert len(data["signed_in_since"]) == 2


@pytest.mark.parametrize("path", ["/ws/practice", "/ws/translate", "/ws/translate-video", "/ws/translate-video?save=true"])
@pytest.mark.parametrize("how", ["/api/auth/logout", "/api/auth/logout-everywhere"])
def test_an_open_socket_of_an_ended_session_ends_as_signed_out(client, browser, user, db_factory, path, how):
    fake = test_practice.FakeRecogniser() if "practice" in path else test_translate.FakeRecogniser()
    app.dependency_overrides[get_recogniser] = lambda: fake
    cookie = browser(user)
    browser(user)  # another one, which the first ends or not
    with client.websocket_connect(path, headers={**ORIGIN, "Cookie": f"{NAME}={cookie}"}) as ws:
        if "practice" in path:
            ws.send_json({"type": "start", "sign_id": sign_id(db_factory, "A")})
        assert ws.receive_json()["type"] == "ready"
        assert status(client, cookie, "POST", how) == 204  # in another tab
        if "practice" in path:
            for _ in range(10):
                ws.send_bytes(recorded_frame(0))
            ws.send_json({"type": "score"})
        elif "video" in path:
            for i in range(1, 2 * test_translate.FPS):
                ws.send_bytes(test_translate.video_frame("A", i / test_translate.FPS))
            ws.send_json({"type": "end"})
        else:
            began = time.monotonic()
            while time.monotonic() - began < 1.7:
                ws.send_bytes(test_translate.frame("A").tobytes())
                time.sleep(0.01)
            ws.send_json({"type": "flush"})
        with pytest.raises(WebSocketDisconnect) as closed:
            while (message := ws.receive_json())["type"] not in ("result", "sentence", "done"):
                pass
            pytest.fail(f"answered with {message}")
        assert closed.value.code == 4401
    with db_factory() as db:
        assert db.scalars(select(Attempt)).all() == db.scalars(select(Translation)).all() == []


BEFORE = "b7c03e5f8a29"


def test_the_migration_keeps_people_signed_in_and_can_be_undone(client, db_factory):
    """Also in Postgres, with TEST_DATABASE_URL."""
    engine = db_factory.kw["bind"]

    def alembic(*args) -> str:
        env = {**os.environ, "DATABASE_URL": engine.url.render_as_string(hide_password=False)}
        done = subprocess.run([sys.executable, "-m", "alembic", *args], cwd=Path(__file__).parents[1], env=env,
                              capture_output=True, text=True)
        assert done.returncode == 0, done.stderr
        return done.stdout

    def add(sub: str) -> int:
        with db_factory() as db:
            user = User(google_sub=sub, email="old@example.com")
            db.add(user)
            db.commit()
            return user.id

    Base.metadata.drop_all(engine)
    try:
        assert len(alembic("heads").splitlines()) == 1
        alembic("upgrade", BEFORE)
        first, second = add("a"), add("b")
        alembic("upgrade", "head")
        alembic("check")
        cookies = {id_: cookie_from_before(id_) for id_ in (first, second)}
        assert [status(client, c) for c in cookies.values()] == [200, 200]
        assert status(client, cookies[first], "POST", "/api/auth/logout") == 204
        assert [status(client, c) for c in cookies.values()] == [401, 200]
        # Whoever joins since has no such cookie, so one with their number is somebody else's.
        assert status(client, cookie_from_before(add("c"))) == 401

        alembic("downgrade", BEFORE)
        with db_factory() as db:
            assert db.scalar(select(func.count()).select_from(User)) == 3
        alembic("upgrade", "head")
        assert [status(client, c) for c in cookies.values()] == [200, 200]
    finally:
        Base.metadata.drop_all(engine)
        with engine.begin() as connection:
            connection.execute(text("DROP TABLE IF EXISTS alembic_version"))


def test_somebody_new_who_signs_in_twice_at_once_gets_one_account(db_factory):
    """As after a second tap on Google's button. The other sign-in stores its row between this one's look and its own."""
    info = {"sub": "new", "email": "new@example.org", "name": "New"}
    with db_factory() as db:

        def other_is_first(*_):
            with db_factory() as other:
                upsert_user(other, info)

        event.listen(db, "before_flush", other_is_first, once=True)
        cookie = {}
        auth.sign_in(db, info, cookie)
        assert db.scalars(select(User.id).where(User.google_sub == "new")).all() == [cookie["user_id"]]


@pytest.mark.parametrize("name", ["Local developer", "As it was before"])  # as Google has it now, or to be changed
def test_signing_in_while_the_account_is_being_deleted_gives_a_new_one(client, db_factory, monkeypatch, name):
    """The deletion has begun, so its row is still seen, and is done once the sign-in has read it."""
    monkeypatch.setattr(get_settings(), "dev_login", True)
    with db_factory() as db:
        old = upsert_user(db, {"sub": "dev-local", "email": "dev@localhost", "name": name})
        db.commit()
    with db_factory() as deleting, ThreadPoolExecutor() as threads:
        deleting.execute(delete(User).where(User.id == old.id))
        signing_in = threads.submit(client.get, "/api/auth/dev-login", follow_redirects=False)
        with suppress(TimeoutError):
            signing_in.result(0.5)
        deleting.commit()
        assert signing_in.result().status_code == 307
    me = client.get("/api/me").json()
    with db_factory() as db:
        assert db.scalars(select(User.id)).all() == [me["id"]] != [old.id]


def test_a_sign_in_does_not_hold_up_a_deletion_that_it_has_to_wait_for(db_factory):
    """It clears away old sessions, those of the account among them. Postgres ended one of the two as a deadlock."""
    info = {"sub": "back", "email": "back@example.org"}
    with db_factory() as db:
        old = upsert_user(db, info).id
        db.add(UserSession(id="old", user_id=old, created_at=now() - sessions.LIFETIME))
        db.commit()

        def deleted_just_then(*_):
            with db_factory() as deleting:
                if deleting.bind.dialect.name == "postgresql":
                    deleting.execute(text("SET lock_timeout = '3s'"))  # it would wait for this very function
                deleting.execute(delete(User).where(User.id == old))
                deleting.commit()

        # When its own session is about to be stored, and the old ones have been cleared away.
        event.listen(UserSession, "before_insert", deleted_just_then, once=True)
        cookie = {}
        auth.sign_in(db, info, cookie)
        assert sessions.signed_in_user(db, cookie).id != old
        assert db.scalars(select(UserSession.id)).all() == [cookie["session"]]
