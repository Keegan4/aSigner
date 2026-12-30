"""One person cannot crowd out the others."""
import asyncio
import json
import threading
import time

import pytest
from sqlalchemy import select
from starlette.websockets import WebSocket, WebSocketDisconnect

from app.core.config import get_settings
from app.main import app
from app.models import Attempt, Translation, User
from app.recognition.recogniser import get_recogniser
from app.ws import echo, practice, session, translate
from tests import test_practice, test_translate
from tests.test_practice import ORIGIN, recorded_frame, sign_id

HANDLERS = {
    "/ws/echo": echo.echo,
    "/ws/practice": practice.practice,
    "/ws/translate": translate.translate,
    "/ws/translate-video": translate.translate_video,
}
SOCKETS = list(HANDLERS)

clock = test_translate.clock


@pytest.fixture(autouse=True)
def two_each(monkeypatch):
    monkeypatch.setattr(get_settings(), "max_sockets_per_user", 2)
    yield
    assert not session._open  # every socket gave its place back


def begin(ws, db_factory, path):
    if "practice" in path:
        ws.send_json({"type": "start", "sign_id": sign_id(db_factory, "A")})
    assert ws.receive_json()["type"] == "ready"


def finish(ws, path):
    """An attempt or a sentence, as far as the page has a part in it. Needs `clock`, which spares /ws/translate the time."""
    if "practice" in path:
        for _ in range(10):
            ws.send_bytes(recorded_frame(0))
        ws.send_json({"type": "score"})
    elif "video" in path:
        for i in range(1, 2 * test_translate.FPS):
            ws.send_bytes(test_translate.video_frame("A", i / test_translate.FPS))
        ws.send_json({"type": "end"})
    else:
        for _ in range(2 * test_translate.FPS):
            ws.send_bytes(test_translate.frame("A").tobytes())
        ws.send_json({"type": "flush"})


def ends_as_signed_out(ws):
    with pytest.raises(WebSocketDisconnect) as closed:
        while (message := ws.receive_json())["type"] not in ("result", "sentence", "done"):
            pass
        pytest.fail(f"answered with {message}")
    assert closed.value.code == 4401


def recogniser_for(path):
    fake = test_practice.FakeRecogniser() if "practice" in path else test_translate.FakeRecogniser()
    app.dependency_overrides[get_recogniser] = lambda: fake


def refused(client, path) -> int:
    with client.websocket_connect(path, headers=ORIGIN) as ws:
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    return closed.value.code


@pytest.mark.parametrize("path", SOCKETS)
def test_a_socket_too_many_is_refused_until_another_closes(signed_in, path):
    app.dependency_overrides[get_recogniser] = lambda: test_translate.FakeRecogniser()
    with signed_in.websocket_connect("/ws/echo", headers=ORIGIN):
        with signed_in.websocket_connect("/ws/practice", headers=ORIGIN):
            assert refused(signed_in, path) == session.TOO_MANY_SOCKETS
            assert refused(signed_in, path) == session.TOO_MANY_SOCKETS  # a refusal takes no place
        with signed_in.websocket_connect("/ws/echo", headers=ORIGIN) as ws:
            ws.send_bytes(b"1234")
            assert ws.receive_json() == {"frames": 1, "bytes": 4}


def test_other_users_and_strangers_do_not_count(signed_in, db_factory):
    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.commit()
    with signed_in.websocket_connect("/ws/echo", headers=ORIGIN):
        with signed_in.websocket_connect("/ws/echo", headers=ORIGIN):
            assert signed_in.post(f"/test/login/{other.id}").status_code == 200
            with signed_in.websocket_connect("/ws/echo", headers=ORIGIN) as ws:
                ws.send_bytes(b"1234")
                assert ws.receive_json()["frames"] == 1
            signed_in.post("/api/auth/logout")
            for _ in range(3):
                assert refused(signed_in, "/ws/echo") == 4401


@pytest.mark.parametrize("path", SOCKETS)
def test_a_page_opened_for_somebody_else_is_refused(signed_in, user, path):
    app.dependency_overrides[get_recogniser] = lambda: test_translate.FakeRecogniser()
    # The headers are copied, because the test client adds the subprotocol to them.
    for named in (user.id + 1, 0, "", "me", f"0{user.id}"):
        offered = [f"{session.FOR_USER}{named}"]
        with signed_in.websocket_connect(path, headers={**ORIGIN}, subprotocols=offered) as ws:
            assert ws.accepted_subprotocol == offered[0]  # or the browser would not see the code
            with pytest.raises(WebSocketDisconnect) as closed:
                ws.receive_json()
        assert closed.value.code == session.SOMEBODY_ELSE
    # Its own user's page goes on, and so does a client that names nobody or offers something else.
    for offered, taken in (([f"{session.FOR_USER}{user.id}"], True), ([], False), (["chat"], False)):
        with signed_in.websocket_connect(path, headers={**ORIGIN}, subprotocols=offered) as ws:
            assert ws.accepted_subprotocol == (offered[0] if taken else None)
            assert session._open[user.id] == 1


def test_naming_a_user_does_not_sign_in(client, user):
    offered = [f"{session.FOR_USER}{user.id}"]
    with client.websocket_connect("/ws/practice", headers={**ORIGIN}, subprotocols=offered) as ws:
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
    assert closed.value.code == 4401
    with pytest.raises(WebSocketDisconnect) as closed:
        with client.websocket_connect("/ws/practice", headers={"origin": "https://evil.example"}, subprotocols=offered):
            pass
    assert closed.value.code == 4403


def test_a_place_is_given_back_when_the_handler_fails(signed_in, db_factory):
    class Broken(test_practice.FakeRecogniser):
        def predict(self, frames):
            raise ValueError("model")

    app.dependency_overrides[get_recogniser] = lambda: Broken()
    with pytest.raises(ValueError, match="model"):
        with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
            test_practice.attempt(ws, sign_id(db_factory, "A"), 0)


@pytest.mark.parametrize("path", ["/ws/practice", "/ws/translate", "/ws/translate-video"])
def test_a_socket_has_one_prediction_running_at_most(signed_in, db_factory, path):
    """However fast it asks: here 5 seconds of signing, or 5 attempts, all at once."""
    lock, running, most, total = threading.Lock(), 0, 0, 0

    def slowly(fake):
        class Slow(fake):
            def predict(self, frames):
                nonlocal running, most, total
                with lock:
                    running += 1
                    total += 1
                    most = max(most, running)
                time.sleep(0.02)
                with lock:
                    running -= 1
                return super().predict(frames)

        recogniser = Slow()
        app.dependency_overrides[get_recogniser] = lambda: recogniser

    slowly(test_practice.FakeRecogniser if path == "/ws/practice" else test_translate.FakeRecogniser)
    with signed_in.websocket_connect(path, headers=ORIGIN) as ws:
        if path == "/ws/practice":
            for _ in range(5):
                ws.send_text(json.dumps({"type": "start", "sign_id": sign_id(db_factory, "A")}))
                for _ in range(10):
                    ws.send_bytes(recorded_frame(0))
                ws.send_json({"type": "score"})
            results = 0
            while results < 5:
                results += ws.receive_json()["type"] == "result"
        elif path == "/ws/translate":
            began = time.monotonic()
            while time.monotonic() - began < 1.7:
                ws.send_bytes(test_translate.frame("A").tobytes())
                time.sleep(0.01)
            ws.send_json({"type": "clear"})
            while ws.receive_json()["type"] != "cleared":
                pass
        else:
            for i in range(1, 5 * test_translate.FPS):
                ws.send_bytes(test_translate.video_frame("A", i / test_translate.FPS))
            ws.send_json({"type": "end"})
            while ws.receive_json()["type"] != "done":
                pass
    assert total >= 4
    assert most == 1


@pytest.mark.parametrize("path", SOCKETS[1:])  # all but the echo, which only takes bytes
def test_a_session_without_an_account_is_not_signed_in(client, path):
    app.dependency_overrides[get_recogniser] = lambda: None
    client.post("/test/login/99")
    with client.websocket_connect(path, headers=ORIGIN) as ws:
        ws.send_json({"type": "start"})
        with pytest.raises(WebSocketDisconnect) as closed:
            pytest.fail(f"answered with {ws.receive_json()}")
    assert closed.value.code == 4401


@pytest.mark.parametrize("path", ["/ws/practice", "/ws/translate", "/ws/translate-video?save=true"])
def test_a_socket_whose_account_is_deleted_meanwhile_ends_as_signed_out(
    signed_in, user, db_factory, connections_held, clock, path
):
    recogniser_for(path)
    with signed_in.websocket_connect(path, headers=ORIGIN) as ws:
        begin(ws, db_factory, path)
        with db_factory() as db:  # in another tab, by which time someone else has joined
            db.delete(db.get(User, user.id))
            db.commit()
            db.add(User(google_sub="sub-2", email="later@example.com"))
            db.commit()
        finish(ws, path)
        if path == "/ws/translate":
            for _ in range(10):  # the camera goes on, and the failed write is noticed with its next message
                time.sleep(0.1)
                ws.send_bytes(test_translate.frame("A").tobytes())
        ends_as_signed_out(ws)
    assert connections_held() == 0
    with db_factory() as db:  # nothing went to the newcomer
        assert db.scalars(select(Attempt)).all() == db.scalars(select(Translation)).all() == []


def test_so_does_one_whose_account_goes_while_the_sentence_is_written(signed_in, db_factory, monkeypatch):
    save = translate.save_translation

    async def after_all_is_gone(sessions, user_id, glosses):
        with sessions() as db:
            db.delete(db.get(User, user_id))
            db.commit()
        return await save(sessions, user_id, glosses)

    monkeypatch.setattr(translate, "save_translation", after_all_is_gone)
    path = "/ws/translate-video?save=true"
    recogniser_for(path)
    with signed_in.websocket_connect(path, headers=ORIGIN) as ws:
        begin(ws, db_factory, path)
        finish(ws, path)
        ends_as_signed_out(ws)
    with db_factory() as db:
        assert db.scalars(select(Translation)).all() == []


@pytest.mark.parametrize("path", SOCKETS)
def test_a_flood_of_useless_messages_lets_others_have_their_turn(user, db_factory, path):
    """uvicorn hands over a message that has already come without going back to the event loop."""
    flood = 500
    arriving = iter(
        [{"type": "websocket.connect"}]
        + [{"type": "websocket.receive", "bytes": b"x"}] * flood
        + [{"type": "websocket.disconnect", "code": 1001}]
    )

    async def next_message():
        return next(arriving)

    async def send(message):
        pass

    async def turns_of_others():
        ws = WebSocket({"type": "websocket", "headers": []}, next_message, send)
        await ws.accept()
        args = {} if path == "/ws/echo" else {"sessions": db_factory, "recogniser": test_translate.FakeRecogniser()}
        flooding = asyncio.create_task(HANDLERS[path](ws, user_id=user.id, **args))
        turns = 0
        while not flooding.done():
            await asyncio.sleep(0)
            turns += 1
        await flooding
        return turns

    assert asyncio.run(turns_of_others()) >= flood
