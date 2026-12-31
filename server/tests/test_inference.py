import asyncio
import threading
import time

import pytest

from app.core.config import get_settings
from app.main import app
from app.recognition.recogniser import get_recogniser
from app.services import inference
from app.services.segmentation import STRIDE_SECONDS, Segmenter
from app.ws import translate as ws_module
from tests import test_practice, test_translate
from tests.test_practice import ORIGIN, sign_id


@pytest.fixture
def two_threads(monkeypatch):
    monkeypatch.setattr(get_settings(), "inference_threads", 2)
    inference._executor.cache_clear()
    yield
    inference._executor().shutdown()
    inference._executor.cache_clear()


def test_no_more_predictions_run_at_once_than_configured(two_threads):
    lock, running, most = threading.Lock(), 0, 0

    def predict(n):
        nonlocal running, most
        with lock:
            running += 1
            most = max(most, running)
        time.sleep(0.02)
        with lock:
            running -= 1
        return n

    async def burst():
        return await asyncio.gather(*(inference.run_inference(predict, n) for n in range(10)))

    assert asyncio.run(burst()) == list(range(10))
    assert most == 2


def test_both_sockets_predict_on_the_inference_threads(signed_in, db_factory):
    names = []

    def on_thread(fake):
        class Recogniser(fake):
            def predict(self, frames):
                names.append(threading.current_thread().name)
                return super().predict(frames)

        recogniser = Recogniser()
        app.dependency_overrides[get_recogniser] = lambda: recogniser

    on_thread(test_practice.FakeRecogniser)
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        assert test_practice.attempt(ws, sign_id(db_factory, "A"), 0)["type"] == "result"
    assert len(names) == 1

    on_thread(test_translate.FakeRecogniser)
    with signed_in.websocket_connect("/ws/translate-video", headers=ORIGIN) as ws:
        ws.receive_json()
        for i in range(1, 2 * test_translate.FPS):
            ws.send_bytes(test_translate.video_frame("A", i / test_translate.FPS))
        assert test_translate.receive(ws)["type"] == "gloss"
    assert len(names) > 1
    assert all(name.startswith("inference") for name in names)


def test_translate_only_leaves_the_event_loop_when_a_prediction_is_due(signed_in, monkeypatch):
    calls = []

    async def counted(fn, *args):
        calls.append(fn)
        return await inference.run_inference(fn, *args)

    monkeypatch.setattr(ws_module, "run_inference", counted)
    app.dependency_overrides[get_recogniser] = lambda: test_translate.FakeRecogniser()
    frames = 3 * test_translate.FPS
    with signed_in.websocket_connect("/ws/translate-video", headers=ORIGIN) as ws:
        ws.receive_json()
        for i in range(1, frames + 1):
            ws.send_bytes(test_translate.video_frame(None, i / test_translate.FPS))
        ws.send_json({"type": "end"})
        windows = 0
        while ws.receive_json()["type"] != "done":
            windows += 1
    assert len(calls) == windows  # one hop for each window reported
    # 3 seconds, a prediction at the first frame a stride after the last, not one per frame
    due = 3 / STRIDE_SECONDS
    assert 0.65 * due <= windows <= min(due + 1, 0.9 * frames)


def test_a_flood_of_frames_lets_other_clients_in():
    async def flood():
        turns = 0

        async def someone_else():
            nonlocal turns
            while True:
                turns += 1
                await asyncio.sleep(0)

        other = asyncio.create_task(someone_else())
        segmenter = Segmenter(test_translate.FakeRecogniser())
        for _ in range(100):  # all at once, so only the first makes a prediction due
            await ws_module.push(segmenter, test_translate.frame("A"), 0.0)
        other.cancel()
        return turns

    assert asyncio.run(flood()) >= 99


def test_a_process_uses_no_more_than_two_threads_unless_told(monkeypatch):
    for cores, threads in [(1, 1), (2, 2), (16, 2)]:
        monkeypatch.setattr(inference.os, "cpu_count", lambda: cores)
        inference._executor.cache_clear()
        assert inference._executor()._max_workers == threads
    inference._executor.cache_clear()
