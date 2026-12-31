"""Frames that come a few in a message are read as if each had come by itself."""
import re
from pathlib import Path

import numpy as np
import pytest

import test_practice
import test_translate
from app.main import app
from app.recognition.features import FRAME_BYTES, FRAME_SIZE, GROUP_MAX_FRAMES
from app.recognition.recogniser import get_recogniser
from app.ws import practice, translate
from app.ws.frames import Unpacker
from test_translate import FPS, ORIGIN, clock, frame, receive  # noqa: F401 (a fixture)


def numbered(*numbers: int) -> bytes:
    return b"".join(np.full(FRAME_SIZE, n, dtype="<f4").tobytes() for n in numbers)


def read(unpacker, payload, at):
    return [(round(taken, 6), int(raw[0])) for taken, raw in unpacker.frames(payload, at)]


def test_the_frames_of_a_group_are_spread_over_the_time_since_the_message_before():
    unpacker = Unpacker()
    assert read(unpacker, numbered(1), 5.0) == [(5.0, 1)]
    assert read(unpacker, numbered(2, 3, 4), 5.15) == [(5.05, 2), (5.1, 3), (5.15, 4)]
    assert read(unpacker, numbered(5, 6), 5.15) == [(5.15, 5), (5.15, 6)]  # both late, and here at once
    assert read(unpacker, numbered(7), 5.2) == [(5.2, 7)]


def test_after_a_break_they_are_as_far_apart_as_those_of_most_cameras():
    unpacker = Unpacker()
    for at in (10.0, 60.0):
        assert read(unpacker, numbered(1, 2, 3), at) == [(round(at - 2 / 30, 6), 1), (round(at - 1 / 30, 6), 2), (at, 3)]


@pytest.mark.parametrize(
    "payload",
    [b"", b"\0" * (FRAME_BYTES * 2 - 4), b"\0" * (FRAME_BYTES + 1), numbered(*range(GROUP_MAX_FRAMES + 1)), numbered(1, 2000)],
)
def test_a_malformed_or_too_large_group_is_refused_as_a_whole(payload):
    with pytest.raises(ValueError):
        Unpacker().frames(payload, 1.0)


def test_the_browser_sends_no_more_in_a_message_than_is_taken():
    root = Path(__file__).parents[2]
    group = int(re.search(r"const GROUP = (\d+)", (root / "web/src/lib/reconnect.ts").read_text())[1])
    limit = int(re.search(r"--ws-max-size (\d+)", (root / "server/Dockerfile").read_text())[1])
    assert group <= GROUP_MAX_FRAMES
    assert GROUP_MAX_FRAMES * FRAME_BYTES <= limit


def groups(frames: list[bytes], size: int) -> list[bytes]:
    return [b"".join(frames[i : i + size]) for i in range(0, len(frames), size)]


def test_the_translator_answers_groups_as_it_does_single_frames(signed_in, monkeypatch):
    app.dependency_overrides[get_recogniser] = lambda: test_translate.FakeRecogniser()
    signing = [frame(label).tobytes() for label in ("A", "B") for _ in range(2 * FPS)]

    def answers(size):
        arrivals = iter([(min(i + size, len(signing))) / FPS for i in range(0, len(signing), size)])
        monkeypatch.setattr(translate, "clock", lambda: next(arrivals, len(signing) / FPS))
        with signed_in.websocket_connect("/ws/translate", headers=ORIGIN) as ws:
            assert ws.receive_json()["type"] == "ready"
            for message in groups(signing, size):
                ws.send_bytes(message)
            ws.send_json({"type": "clear"})
            said = []
            while (message := ws.receive_json())["type"] != "cleared":
                said.append(message)
        return said

    alone = answers(1)
    assert [m["gloss"] for m in alone if m["type"] == "gloss"] == ["A", "B"]
    assert [m["gloss"] for m in answers(3) if m["type"] == "gloss"] == ["A", "B"]
    assert abs(len(answers(3)) - len(alone)) <= 1


def test_what_was_sent_before_the_end_of_a_sentence_belongs_to_it(signed_in, clock):  # noqa: F811
    app.dependency_overrides[get_recogniser] = lambda: test_translate.FakeRecogniser()
    with signed_in.websocket_connect("/ws/translate", headers=ORIGIN) as ws:
        assert ws.receive_json()["type"] == "ready"
        for message in groups([frame("A").tobytes()] * 6 * FPS, 3):
            ws.send_bytes(message)
        ws.send_json({"type": "flush"})
        assert receive(ws)["type"] == "gloss"
        assert receive(ws) == {"type": "writing", "number": 1, "glosses": ["A"]}


def test_an_attempt_in_groups_is_scored_on_its_last_second(signed_in, db_factory, monkeypatch):
    fake = test_practice.FakeRecogniser()
    app.dependency_overrides[get_recogniser] = lambda: fake
    now = [0.0]

    def tick():  # ten messages a second, of three frames each
        now[0] += 0.1
        return now[0]

    monkeypatch.setattr(practice, "clock", tick)
    b = test_practice.sign_id(db_factory, "B")
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "sign_id": b})
        assert ws.receive_json()["type"] == "ready"
        for message in groups([test_practice.recorded_frame(0)] * 60 + [test_practice.recorded_frame(1)] * 31, 3):
            ws.send_bytes(message)
        ws.send_bytes(numbered(*range(GROUP_MAX_FRAMES + 1)))
        assert ws.receive_json()["code"] == "bad_frame"
        ws.send_json({"type": "score"})
        result = ws.receive_json()
    assert result["type"] == "result" and result["passed"]
    assert 28 <= len(fake.clips[-1]) <= 31
