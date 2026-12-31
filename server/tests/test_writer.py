"""Sentences are written behind the signing, in order, and never forgotten."""
import asyncio
import itertools
import json
import re
import threading
import time
from pathlib import Path

import httpx
import pytest
import uvicorn
import websockets
from sqlalchemy import select
from starlette.websockets import WebSocket, WebSocketDisconnect

from app.core.config import get_settings
from app.main import app
from app.models import Translation
from app.recognition.recogniser import get_recogniser
from app.services import sentence, translations
from app.services.sessions import sign_in
from app.ws import translate as ws_module
from app.ws.writer import MAX_PENDING, SentenceWriter
from tests.test_translate import FPS, ORIGIN, FakeRecogniser, frame, receive, video_frame


def run(main):
    """Runs `main()` and checks that nothing is still running afterwards."""

    async def checked():
        try:
            return await asyncio.wait_for(main(), 5)
        finally:
            await asyncio.sleep(0)  # a cancelled task ends on its next turn
            assert asyncio.all_tasks() == {asyncio.current_task()}

    return asyncio.run(checked())


class Pen:
    """A `write` that holds every sentence until told to go on."""

    def __init__(self):
        self.go = asyncio.Event()
        self.written, self.kept = [], []
        self.keep = self.kept.append
        self.at_once = self.most_at_once = 0

    async def __call__(self, number, glosses):
        self.at_once += 1
        self.most_at_once = max(self.most_at_once, self.at_once)
        await self.go.wait()
        await asyncio.sleep(0)
        self.at_once -= 1
        self.written.append((number, glosses))


async def add(writer, *glosses):
    for gloss in glosses:
        await writer.add(writer.next_number(), [gloss])


def test_sentences_are_written_one_at_a_time_in_order_and_finished_on_leaving():
    async def main():
        pen = Pen()
        async with SentenceWriter(pen, pen.keep) as writer:
            await add(writer, "A", "B", "C")
            assert pen.written == []  # adding did not wait
            pen.go.set()
        return pen

    pen = run(main)
    assert pen.written == [(1, ["A"]), (2, ["B"]), (3, ["C"])]
    assert pen.most_at_once == 1


def test_only_so_many_may_be_put_off():
    async def main():
        pen = Pen()
        async with SentenceWriter(pen, pen.keep) as writer:
            await add(writer, "A")
            await asyncio.sleep(0)  # in hand
            await add(writer, *"BCDEFGH"[: MAX_PENDING - 1])
            late = asyncio.create_task(add(writer, "Z"))
            await asyncio.sleep(0.02)
            assert not late.done()
            pen.go.set()
            await late
        assert [glosses for _, glosses in pen.written][-1] == ["Z"]

    run(main)


def test_a_failure_to_write_stops_the_socket_instead_of_going_unnoticed():
    async def fail(number, glosses):
        raise OSError("database")

    async def noticed_while_signing():
        async with SentenceWriter(fail, list) as writer:
            await add(writer, "A")
            await asyncio.sleep(0.01)
            writer.check()

    async def noticed_when_full():
        async with SentenceWriter(fail, list) as writer:
            await add(writer, *"ABCDEFGH")

    async def noticed_on_leaving():
        async with SentenceWriter(fail, list) as writer:
            await add(writer, "A")

    for main in (noticed_while_signing, noticed_when_full, noticed_on_leaving):
        with pytest.raises(OSError, match="database"):
            run(main)


def test_sentences_are_written_when_the_client_goes_but_only_kept_when_the_server_stops():
    async def client_goes():
        pen = Pen()
        with pytest.raises(WebSocketDisconnect):
            async with SentenceWriter(pen, pen.keep) as writer:
                await add(writer, "A")
                pen.go.set()
                raise WebSocketDisconnect
        return pen.written

    async def server_stops(at_the_end, behind=()):
        pen = Pen()

        async def handler():
            async with SentenceWriter(pen, pen.keep) as writer:
                await add(writer, "A", *behind)
                if not at_the_end:
                    await asyncio.Event().wait()

        task = asyncio.create_task(handler())
        await asyncio.sleep(0.01)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        await asyncio.sleep(0)
        # The one in hand is left to `write`, which is cancelled.
        assert pen.kept == [[gloss] for gloss in behind]
        return pen.written

    assert run(client_goes) == [(1, ["A"])]
    assert run(lambda: server_stops(False)) == []
    assert run(lambda: server_stops(True)) == []
    assert run(lambda: server_stops(False, "BC")) == []
    assert run(lambda: server_stops(True, "BC")) == []
    assert run(lambda: server_stops(True, "BCDE")) == []  # E did not fit in the queue any more


@pytest.fixture
def slow_sentence(monkeypatch):
    """The sentence model answers only once this is set."""
    ready = threading.Event()

    async def answer(request):
        while not ready.is_set():
            await asyncio.sleep(0.01)
        return httpx.Response(200, json={"response": "Hello."})

    monkeypatch.setattr(get_settings(), "sentence_model", "tiny-model")
    monkeypatch.setattr(sentence, "transport", httpx.MockTransport(answer))
    yield ready
    ready.set()


@pytest.fixture
def sign(monkeypatch):
    """Signs to a socket in made-up time, which only moves on once a frame has arrived."""
    now, stamped, sent = [0.0], [], [0]

    def clock():
        stamped.append(now[0])
        return now[0]

    monkeypatch.setattr(ws_module, "clock", clock)
    app.dependency_overrides[get_recogniser] = lambda: FakeRecogniser()

    def sign(ws, label, seconds):
        for _ in range(int(seconds * FPS)):
            now[0] += 1 / FPS
            sent[0] += 1
            ws.send_bytes(frame(label).tobytes())
            deadline = time.monotonic() + 5
            while len(stamped) < sent[0]:
                assert time.monotonic() < deadline, "frames are not read while the sentence is written"
                time.sleep(0.0005)

    return sign


def test_signs_are_shown_while_earlier_sentences_are_written(signed_in, sign, slow_sentence):
    with signed_in.websocket_connect("/ws/translate", headers=ORIGIN) as ws:
        assert ws.receive_json()["type"] == "ready"
        sign(ws, "A", 2)
        sign(ws, None, 3)  # the pause ends the sentence, and the model starts writing it
        sign(ws, "B", 1.5)
        sign(ws, "C", 1.5)
        assert receive(ws)["glosses"] == ["A"]
        assert receive(ws) == {"type": "writing", "number": 1, "glosses": ["A"]}
        assert [receive(ws)["glosses"] for _ in range(2)] == [["B"], ["B", "C"]]
        ws.send_json({"type": "flush"})
        assert receive(ws) == {"type": "writing", "number": 2, "glosses": ["B", "C"]}
        slow_sentence.set()
        written = [receive(ws) for _ in range(2)]
    assert [(m["type"], m["number"], m["glosses"]) for m in written] == [
        ("sentence", 1, ["A"]),
        ("sentence", 2, ["B", "C"]),
    ]
    assert written[0]["id"] < written[1]["id"]


def test_signs_are_not_lost_when_too_many_sentences_wait(signed_in, sign, slow_sentence):
    """Then the socket does wait, but still knows when each frame arrived."""
    labels = "ABCABC"
    assert len(labels) > MAX_PENDING + 1
    with signed_in.websocket_connect("/ws/translate", headers=ORIGIN) as ws:
        assert ws.receive_json()["type"] == "ready"
        for label in labels:
            sign(ws, label, 1.5)
            ws.send_json({"type": "flush"})
            sign(ws, None, 1.5)
        slow_sentence.set()
        sentences = []
        while len(sentences) < len(labels):
            if (message := receive(ws))["type"] == "sentence":
                sentences.append(message)
    assert [m["glosses"] for m in sentences] == [[label] for label in labels]
    assert [m["number"] for m in sentences] == [1, 2, 3, 4, 5, 6]


def test_what_arrived_before_the_client_went_is_still_read(user, db_factory, monkeypatch):
    """A server that is behind learns of the end while frames, and the end of a sentence, still wait."""
    arrived = [{"type": "websocket.connect"}]
    arrived += [{"type": "websocket.receive", "bytes": frame("A").tobytes()} for _ in range(2 * FPS)]
    arrived += [{"type": "websocket.receive", "text": '{"type": "flush"}'}, {"type": "websocket.disconnect", "code": 1001}]
    waiting = iter(arrived)
    ticks = itertools.count()
    monkeypatch.setattr(ws_module, "clock", lambda: next(ticks) / FPS)

    async def next_message():
        return next(waiting)

    async def send(message):
        if message["type"] == "websocket.send" and '"ready"' not in message["text"]:
            raise OSError  # what uvicorn does once the client has gone

    cookie = {}
    with db_factory() as db:
        sign_in(db, user.id, cookie)

    async def leave():
        ws = WebSocket({"type": "websocket", "headers": [], "session": cookie}, next_message, send)
        await ws.accept()
        await ws_module.translate(ws, db_factory, FakeRecogniser(), user.id)

    asyncio.run(leave())
    with db_factory() as db:
        assert db.scalars(select(Translation.glosses)).all() == [["A"]]


def test_sentences_not_written_when_the_server_stops_are_stored_as_glosses(
    signed_in, db_factory, slow_sentence, monkeypatch
):
    app.dependency_overrides[get_recogniser] = lambda: FakeRecogniser()
    ticks = itertools.count()
    monkeypatch.setattr(ws_module, "clock", lambda: next(ticks) / FPS)
    cookie = f"asigner_session={signed_in.cookies['asigner_session']}"

    async def main():
        config = uvicorn.Config(app, port=0, log_level="critical", timeout_graceful_shutdown=0.2)
        server = uvicorn.Server(config)
        serving = asyncio.create_task(server.serve())
        while not server.started:
            await asyncio.sleep(0.01)
        port = server.servers[0].sockets[0].getsockname()[1]
        async with websockets.connect(
            f"ws://127.0.0.1:{port}/ws/translate",
            origin=ORIGIN["origin"],
            additional_headers={"Cookie": cookie},
            proxy=None,
        ) as ws:
            for label in "AB":
                for _ in range(2 * FPS):
                    await ws.send(frame(label).tobytes())
                await ws.send('{"type": "flush"}')
            ended = 0
            while ended < 2:
                ended += json.loads(await ws.recv())["type"] == "writing"
            server.should_exit = True
            with pytest.raises(websockets.ConnectionClosed):
                while True:
                    await ws.recv()
            code = ws.close_code
        await serving
        return code

    assert asyncio.run(asyncio.wait_for(main(), 20)) == 1012  # the page comes back after that
    with db_factory() as db:
        assert db.execute(select(Translation.glosses, Translation.sentence)).all() == [(["A"], "A"), (["B"], "B")]


def test_a_sentence_being_stored_when_the_server_stops_is_stored_once(user, db_factory, monkeypatch):
    """The process ends without waiting for its threads, so it must be there by the time the task has ended."""
    begun, store = threading.Event(), translations._store

    def slowly(*args):
        begun.set()
        time.sleep(0.1)
        return store(*args)

    async def stopped():
        saving = asyncio.create_task(translations.save_translation(db_factory, user.id, ["A", "B"]))
        while not begun.is_set():
            await asyncio.sleep(0.001)
        saving.cancel()
        with pytest.raises(asyncio.CancelledError):
            await saving
        return stored()

    def stored():
        with db_factory() as db:
            return db.scalars(select(Translation.sentence)).all()

    monkeypatch.setattr(translations, "_store", slowly)
    assert asyncio.run(stopped()) == ["AB"]
    assert stored() == ["AB"]


def test_the_server_stops_before_docker_kills_it():
    dockerfile = (Path(__file__).parent.parent / "Dockerfile").read_text()
    assert int(re.search(r"--timeout-graceful-shutdown (\d+)", dockerfile)[1]) < 10


def test_a_video_is_done_only_after_its_last_sentence(signed_in, slow_sentence):
    app.dependency_overrides[get_recogniser] = lambda: FakeRecogniser()
    with signed_in.websocket_connect("/ws/translate-video", headers=ORIGIN) as ws:
        assert ws.receive_json()["type"] == "ready"
        for i in range(1, 2 * FPS):
            ws.send_bytes(video_frame("A", i / FPS))
        ws.send_json({"type": "end"})
        assert receive(ws)["type"] == "gloss"
        slow_sentence.set()
        assert [receive(ws)["type"] for _ in range(2)] == ["sentence", "done"]
