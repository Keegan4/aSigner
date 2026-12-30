"""Input that no page sends is refused like any other mistake, on SQLite and on Postgres."""
import json

import numpy as np
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.main import app
from app.models import Attempt, TrainingSample
from app.recognition.features import FRAME_SIZE, MAX_VALUE, decode, decode_take
from app.recognition.recogniser import get_recogniser
from tests import test_practice
from tests.test_practice import ORIGIN, recorded_frame, sign_id
from tests.test_training import ME, post, take

TOO_LARGE = [2**31, -(2**31) - 1, 2**63, 10**400]
JSON = {"Content-Type": "application/json"}


@pytest.fixture
def lenient(signed_in):
    """Answers 500 where the client of the other tests raises."""
    return TestClient(app, raise_server_exceptions=False, cookies=signed_in.cookies, headers=ME)


@pytest.mark.parametrize("number", TOO_LARGE)
@pytest.mark.parametrize("path", ["/api/translations/{}", "/api/training/samples/{}"])
def test_a_number_beyond_any_id(lenient, path, number):
    assert 400 <= lenient.delete(path.format(number)).status_code < 500


@pytest.mark.parametrize("method, path, body", [
    ("GET", "/api/lessons/a%00", None),
    ("DELETE", "/api/training/signs/a%00", None),
    ("POST", "/api/training/samples?fps=30&label=A%00", take()),
    ("POST", "/api/clips?fps=30&label=A%00", take()),
    ("POST", "/api/translations", b'{"glosses": ["A\\u0000"]}'),
    ("POST", "/api/translations", b'{"glosses": ["\\ud800"]}'),
    ("POST", "/api/training/signs", b'{"label": "WAVE", "description": "\\u0000"}'),
    ("POST", "/api/training/signs", b'{"label": "HOP", "description": "\\ud800"}'),
    ("POST", "/api/training/signs", b"\xff"),
    ("POST", "/api/training/signs", b'{"label": "\\ud800"}'),
])
def test_text_that_is_none(lenient, db_factory, method, path, body):
    answer = lenient.request(method, path, content=body, headers={} if body is None or len(body) > 99 else JSON)
    if db_factory.kw["bind"].dialect.name == "sqlite" and b"WAVE" in (body or b""):
        assert answer.status_code == 201  # SQLite keeps it, and nothing trips over it
    else:
        assert 400 <= answer.status_code < 500, answer.text
    if body == b"\xff":
        no_type = lenient.post(path, content=body)
        assert no_type.status_code == 422 and "\xff" not in no_type.text


@pytest.mark.parametrize("number", TOO_LARGE)
def test_practice_goes_on_after_a_sign_that_cannot_be(signed_in, db_factory, number):
    app.dependency_overrides[get_recogniser] = lambda: test_practice.FakeRecogniser()
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        ws.send_text(json.dumps({"type": "start", "sign_id": number}))
        assert ws.receive_json()["code"] == "unknown_sign"
        assert test_practice.attempt(ws, sign_id(db_factory, "A"), 0)["type"] == "result"


@pytest.mark.parametrize("value", [np.nan, np.inf, -np.inf, 3e38, -1e31, MAX_VALUE * 1.01])
def test_values_that_no_landmark_has(client, signed_in, db_factory, value):
    frames = np.full((5, FRAME_SIZE), 0.5, dtype="<f4")
    decode(frames[0].tobytes()), decode_take(frames.tobytes())
    frames[2, 7] = value
    with pytest.raises(ValueError):
        decode(frames[2].tobytes())
    assert post(client, frames.tobytes()).status_code == 400
    assert client.post("/api/clips", params={"label": "A", "fps": 30}, content=frames.tobytes()).status_code == 400
    app.dependency_overrides[get_recogniser] = lambda: test_practice.FakeRecogniser()
    with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
        ws.send_json({"type": "start", "sign_id": sign_id(db_factory, "A")})
        assert ws.receive_json()["type"] == "ready"
        ws.send_bytes(frames[2].tobytes())
        assert ws.receive_json()["code"] == "bad_frame"
        for _ in range(10):  # the attempt goes on without it
            ws.send_bytes(recorded_frame(0))
        ws.send_json({"type": "score"})
        assert ws.receive_json()["type"] == "result"
    with db_factory() as db:
        assert db.scalars(select(TrainingSample)).all() == []
        assert np.isfinite(db.scalars(select(Attempt.score)).all()).all()
