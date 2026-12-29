"""Nobody holds a database connection while waiting for a person, an upload or the sentence model.

The pool is small, so a connection held through any of those lets a few slow
clients stop everyone else.
"""
import contextlib
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import httpx
import pytest
from sqlalchemy import event, func, select, text

from app.core.config import get_settings
from app.main import app
from app.models import Attempt, Progress
from app.recognition.recogniser import get_recogniser
from app.routes import clips, training
from app.services import sentence
from app.services.clips import get_clips_dir
from app.services.practice import store_attempt
from tests import test_practice, test_translate
from tests.test_practice import ORIGIN, recorded_frame, sign_id


@pytest.fixture
def held_while_thinking(connections_held, monkeypatch):
    """A fake Ollama that notes how many connections are held each time it is asked."""
    held = []

    def answer(request):
        held.append(connections_held())
        return httpx.Response(200, json={"response": "Hello."})

    monkeypatch.setattr(get_settings(), "sentence_model", "tiny-model")
    monkeypatch.setattr(sentence, "transport", httpx.MockTransport(answer))
    return held


def test_practice_holds_no_connection_between_messages(signed_in, db_factory, connections_held):
    held = []

    class Recogniser(test_practice.FakeRecogniser):
        def predict(self, frames):
            held.append(connections_held())
            return super().predict(frames)

    fake = Recogniser()
    app.dependency_overrides[get_recogniser] = lambda: fake
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        for _ in range(2):
            ws.send_json({"type": "start", "sign_id": sign_id(db_factory, "A")})
            assert ws.receive_json()["type"] == "ready"
            assert connections_held() == 0  # the learner is signing
            for _ in range(10):
                ws.send_bytes(recorded_frame(0))
            ws.send_json({"type": "score"})
            assert ws.receive_json()["type"] == "result"
            assert connections_held() == 0  # and reading the result
        ws.send_json({"type": "start", "sign_id": 99999})
        assert ws.receive_json()["code"] == "unknown_sign"
        assert connections_held() == 0
    assert held == [0, 0]


def test_translate_holds_no_connection_while_the_sentence_is_made(
    signed_in, connections_held, held_while_thinking
):
    app.dependency_overrides[get_recogniser] = lambda: test_translate.FakeRecogniser()
    with signed_in.websocket_connect("/ws/translate-video?save=true", headers=ORIGIN) as ws:
        assert ws.receive_json()["type"] == "ready"
        for i in range(1, 2 * test_translate.FPS):
            ws.send_bytes(test_translate.video_frame("C", i / test_translate.FPS))
        ws.send_json({"type": "end"})
        assert test_translate.receive(ws)["type"] == "gloss"
        saved = test_translate.receive(ws)
        assert (saved["type"], saved["sentence"]) == ("sentence", "Hello.") and saved["id"]
        assert connections_held() == 0
    assert held_while_thinking == [0]


def test_posting_a_translation_holds_no_connection_while_the_sentence_is_made(
    signed_in, held_while_thinking
):
    assert signed_in.post("/api/translations", json={"glosses": ["A"]}).status_code == 201
    assert held_while_thinking == [0]


@pytest.mark.parametrize(
    "module, path", [(clips, "/api/clips"), (training, "/api/training/samples")]
)
def test_uploads_hold_no_connection_while_the_body_arrives(
    signed_in, connections_held, monkeypatch, module, path
):
    held = []
    read_take = module.read_take

    async def reading(request):
        held.append(connections_held())
        return await read_take(request)

    monkeypatch.setattr(module, "read_take", reading)
    response = signed_in.post(
        path,
        params={"label": "A", "fps": 30},
        content=recorded_frame(0) * 30,
        headers={"X-Contributor": "a" * 32},
    )
    assert response.status_code == 201
    assert held == [0]


def test_a_clip_holds_no_connection_while_its_folder_is_read(signed_in, connections_held, monkeypatch, tmp_path):
    app.dependency_overrides[get_clips_dir] = lambda: tmp_path
    held = []

    def counting(*_):
        held.append(connections_held())
        return 0

    monkeypatch.setattr(clips, "count_clips_of", counting)
    response = signed_in.post("/api/clips", params={"label": "A", "fps": 30}, content=recorded_frame(0) * 30)
    assert response.status_code == 201
    assert held == [0]


def test_a_socket_waiting_for_the_database_does_not_stop_the_server(signed_in, db_factory):
    app.dependency_overrides[get_recogniser] = lambda: test_practice.FakeRecogniser()
    a = sign_id(db_factory, "A")
    pool = db_factory.kw["bind"].pool
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        taken = [pool.connect() for _ in range(pool.size() + pool._max_overflow)]
        try:
            ws.send_json({"type": "start", "sign_id": a})
            began = time.monotonic()
            assert signed_in.get("/api/health").status_code == 200
            assert time.monotonic() - began < 2  # a blocked event loop waits for the pool timeout
        finally:
            for connection in taken:
                connection.close()
        assert ws.receive_json()["type"] == "ready"


def test_attempts_finished_at_once_all_count(client, user, db_factory):
    """Two tabs may score the same sign together, before it has a progress row."""
    a = sign_id(db_factory, "A")
    both = threading.Barrier(2)

    def meet(*_):
        # Neither has seen the other's row yet. SQLite lets only one get this far.
        with contextlib.suppress(threading.BrokenBarrierError):
            both.wait(timeout=0.5)

    def store():
        with db_factory() as db:
            store_attempt(db, user.id, a, 0.9, True)

    event.listen(Progress, "before_insert", meet)
    try:
        with ThreadPoolExecutor(2) as pool:
            for done in [pool.submit(store) for _ in range(2)]:
                done.result()
    finally:
        event.remove(Progress, "before_insert", meet)
    with db_factory() as db:
        assert db.scalar(select(func.count()).select_from(Attempt)) == 2
        assert db.scalars(select(Progress)).one().streak == 2


def test_a_failed_save_gives_its_connection_back(client, user, db_factory, connections_held):
    with db_factory() as db:
        db.execute(text("DROP TABLE attempts"))
        db.commit()
    with pytest.raises(Exception, match="attempts"), db_factory() as db:
        store_attempt(db, user.id, 1, 0.9, True)
    assert connections_held() == 0


def test_a_score_takes_few_connections_and_queries(signed_in, db_factory, queries):
    """Everybody who signs waits for this. When it fails, see whether what is new can be part of a query that is there
    already, or of a session that is open already (`keep` in ws/practice.py), and only then raise the figure."""
    app.dependency_overrides[get_recogniser] = lambda: test_practice.FakeRecogniser()
    taken = []
    event.listen(db_factory.kw["bind"], "checkout", lambda *_: taken.append(1))
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        for _ in range(3):
            ws.send_json({"type": "start", "sign_id": sign_id(db_factory, "A")})
            assert ws.receive_json()["type"] == "ready"
            for _ in range(10):
                ws.send_bytes(recorded_frame(1))
            queries.clear()
            taken.clear()
            ws.send_json({"type": "score"})
            assert ws.receive_json()["closest"] == "B"
    assert len(taken) <= 2  # storing the attempt gives the first one back
    # Who it is; the attempt; the sign's progress, read and changed; the tries before; the sign it was read as.
    assert 0 < len(queries) <= 6
