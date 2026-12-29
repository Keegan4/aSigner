"""What is wrong with the server is one plain line in its log, however many requests it fails."""
import errno
from inspect import iscoroutinefunction

import httpx
import pytest
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout
from starlette.requests import ClientDisconnect
from starlette.websockets import WebSocketDisconnect

from app.core import trouble
from app.core.config import get_settings
from app.core.db import get_session_factory
from app.main import app, health
from app.models import User
from app.services import clips, sentence
from tests.test_clips import clip_bytes
from tests.test_practice import ORIGIN


class DiskFull(Exception):
    sqlstate = "53100"


def refused(orig: Exception) -> OperationalError:
    return OperationalError("INSERT INTO translations VALUES (%s)", {"sentence": "SECRET"}, orig)


@pytest.fixture
def broken(signed_in):
    """Has every use of the database fail with the exception given."""

    def broken(exc: Exception):
        def sessions():
            raise exc

        app.dependency_overrides[get_session_factory] = lambda: sessions

    return broken


@pytest.mark.parametrize(
    ("exc", "line"),
    [
        (PoolTimeout("QueuePool limit"), "Every database connection was in use for 10 s"),
        (refused(DiskFull("could not extend file\nHINT: ...")), "disk of the database is full"),
        (refused(Exception("database or disk is full")), "disk of the database is full"),  # SQLite
        (refused(Exception("Connection refused\n\tIs the server running?")), "cannot be reached: Connection refused"),
    ],
)
def test_a_database_that_fails_everybody_is_one_line(signed_in, broken, caplog, exc, line):
    broken(exc)
    for path in ("/api/ready", "/api/lessons", "/api/me", "/api/ready"):
        assert signed_in.get(path).status_code == 503
    for _ in range(2):
        with pytest.raises(WebSocketDisconnect) as closed, signed_in.websocket_connect("/ws/practice", headers=ORIGIN):
            pass
        assert closed.value.code == 1011  # the page tries again
    assert len(caplog.messages) == 1 and line in caplog.text
    assert "SECRET" not in caplog.text and "INSERT" not in caplog.text


def test_a_full_disk_is_one_line_and_other_errors_keep_their_traceback(signed_in, monkeypatch, caplog):
    def fail(code):
        def savez(*_, **__):
            raise OSError(code, "No space left on device" if code == errno.ENOSPC else "Input/output error")

        monkeypatch.setattr(clips.np, "savez_compressed", savez)

    def save():
        return signed_in.post("/api/clips?label=A&fps=30", content=clip_bytes())

    fail(errno.ENOSPC)
    assert [save().status_code for _ in range(3)] == [503] * 3
    assert len(caplog.messages) == 1 and "The disk is full" in caplog.text
    fail(errno.EIO)
    with pytest.raises(OSError, match="Input/output"):
        save()


@pytest.mark.parametrize(
    ("answer", "line"),
    [
        (httpx.ConnectError("All connection attempts failed"), "ConnectError All connection attempts failed"),
        (httpx.ReadTimeout(""), "ReadTimeout"),
        (httpx.Response(404, json={"error": "model 'm' not found"}), "404 '{\"error\":\"model \\'m\\' not found\"}'"),
        (httpx.Response(200, text="<html>"), "not an answer of Ollama"),
    ],
)
def test_a_sentence_model_that_fails_is_one_line(signed_in, monkeypatch, caplog, answer, line):
    def handle(_):
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(get_settings(), "sentence_model", "m")
    monkeypatch.setattr(sentence, "transport", httpx.MockTransport(handle))
    monkeypatch.setattr(sentence, "_client", None)
    for _ in range(3):
        assert signed_in.post("/api/translations", json={"glosses": ["GOOD", "YES"]}).json()["sentence"] == "GOOD YES"
    mine = [r.getMessage() for r in caplog.records if r.name == trouble.__name__]
    assert len(mine) == 1 and mine[0].startswith("The sentence model 'm' at http") and mine[0].endswith(line)
    assert "GOOD" not in mine[0]


def test_an_error_nobody_expected_has_nothing_of_a_users_in_the_log(db_factory, user):
    with db_factory() as db, pytest.raises(IntegrityError) as refused:
        db.add(User(google_sub=user.google_sub, email="secret@example.com"))
        db.commit()
    assert "INSERT INTO users" in str(refused.value) and "secret@" not in str(refused.value)


def test_a_phone_that_goes_while_sending_a_take_is_no_error(signed_in, monkeypatch, caplog):
    async def gone(_):
        raise ClientDisconnect

    monkeypatch.setattr("app.routes.clips.read_take", gone)
    assert signed_in.post("/api/clips?label=A&fps=30", content=clip_bytes()).status_code == 400
    assert not caplog.messages


def test_health_needs_no_thread():
    """While the database hangs, every thread waits for it, and the answer would have to wait for one."""
    assert iscoroutinefunction(health)


def test_what_stays_wrong_is_said_again_later_with_how_often(monkeypatch, caplog):
    now = [0.0]
    monkeypatch.setattr(trouble, "clock", lambda: now[0])
    for now[0] in (0, 1, 2, trouble.AGAIN_SECONDS - 1):
        trouble.say("a", "A is %s.", "broken")
    trouble.say("b", "So is B.")
    now[0] = trouble.AGAIN_SECONDS
    trouble.say("a", "A is %s.", "broken")
    assert caplog.messages == [
        "A is broken.", "So is B.", "A is broken. (3 more times since this was last logged)",
    ]
