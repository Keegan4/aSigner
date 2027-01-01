"""Uses a running site as a browser would: over HTTPS and wss://, through Caddy, with the real sign model,
the real sentence model and signs that were recorded.

Needs what server/requirements.txt installs. CI sets it up (the job "site" in .github/workflows/ci.yml):
    SITE=https://asigner.internal SITE_CA=root.crt SITE_COOKIE="$(... tests/sign_in.py)" python -m pytest tests
"""
import json
import os
import socket
import ssl
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import httpx
import numpy as np
import pytest
from websockets.exceptions import ConnectionClosed, InvalidStatus
from websockets.sync.client import connect

SITE = os.environ["SITE"]
HOST = urlparse(SITE).hostname
TLS = ssl.create_default_context(cafile=os.environ.get("SITE_CA"))
COOKIE = f"asigner_session={os.environ['SITE_COOKIE']}"
CLIPS = Path(__file__).parents[3] / "server/data/clips"
HANDS = 126  # the first numbers of a frame are both hands: 2 of 21 points of 3


@pytest.fixture(scope="module")
def web():
    with httpx.Client(base_url=SITE, verify=TLS, timeout=30) as client:
        yield client


def open_socket(path: str, cookie: str | None = COOKIE, origin: str = SITE):
    headers = {"Cookie": cookie} if cookie else {}
    return connect(f"wss://{HOST}{path}", ssl=TLS, origin=origin, additional_headers=headers)


def recorded(sign: str) -> tuple[np.ndarray, float]:
    """The frames of the first clip of a sign, and how many there were a second."""
    with np.load(sorted((CLIPS / sign).glob("*.npz"))[0]) as clip:
        return clip["frames"].astype("<f4"), float(clip["fps"])


def hear(ws, *kinds: str, seconds: float = 30) -> dict:
    """The next message of one of these kinds."""
    until = time.monotonic() + seconds
    while True:
        message = json.loads(ws.recv(timeout=max(0, until - time.monotonic())))
        if message["type"] in kinds:
            return message


def test_pages_and_the_api_are_served(web):
    for page in ("/", "/lessons/alphabet", "/translate", "/train"):
        assert web.get(page).status_code == 200, page
    assert web.get("/api/ready").json() == {"status": "ok", "database": True, "model": True}
    assert len(web.get("/api/lessons").json()) >= 2
    # Without the hand tracker no page with a camera works.
    assert len(web.get("/mediapipe/wasm/vision_wasm_internal.wasm").content) > 1_000_000
    assert web.get("/").headers["x-content-type-options"] == "nosniff"


def test_http_leads_to_https():
    answer = httpx.get(f"http://{HOST}/lessons/alphabet")
    assert answer.status_code == 308 and answer.headers["location"] == f"{SITE}/lessons/alphabet"


@pytest.mark.parametrize("port", [3000, 5432, 8000, 11434])
def test_what_is_behind_the_proxy_is_not_open(port):
    with pytest.raises(OSError):
        socket.create_connection((HOST, port), timeout=2).close()


def test_google_is_asked_to_lead_back_to_the_site(web):
    """Up to Google's own page. The rest needs somebody to sign in there."""
    answer = web.get("/api/auth/login")
    to = urlparse(answer.headers["location"])
    assert to.hostname == "accounts.google.com"
    assert parse_qs(to.query)["redirect_uri"] == [f"{SITE}/api/auth/callback"]
    assert "secure" in answer.headers["set-cookie"].lower()


def test_signing_in_without_google_and_recording_without_a_code_are_closed(web):
    assert web.get("/api/auth/dev-login").status_code == 404
    assert web.get("/api/training/signs").status_code == 503


def test_sockets_are_only_for_the_sites_own_pages_and_who_is_signed_in():
    with pytest.raises(InvalidStatus) as refused:
        open_socket("/ws/practice", origin="https://elsewhere.example")
    assert refused.value.response.status_code == 403
    with open_socket("/ws/practice", cookie=None) as ws, pytest.raises(ConnectionClosed) as closed:
        ws.recv(timeout=10)
    assert closed.value.rcvd.code == 4401


@pytest.fixture(scope="module")
def signs(web):
    return {sign["gloss"]: sign["id"] for lesson in web.get("/api/signs").json() for sign in lesson["signs"]}


def practise(signs, gloss: str, frames: np.ndarray) -> dict:
    with open_socket("/ws/practice") as ws:
        ws.send(json.dumps({"type": "start", "sign_id": signs[gloss]}))
        hear(ws, "ready")
        for frame in frames:
            ws.send(frame.tobytes())
        ws.send(json.dumps({"type": "score"}))
        return hear(ws, "result", "error")


@pytest.mark.parametrize("gloss", ["A", "GOOD", "PLEASE"])
def test_a_recorded_sign_passes_practice(signs, gloss):
    result = practise(signs, gloss, recorded(gloss)[0])
    assert result["type"] == "result" and result["passed"], result


def test_practice_without_a_hand_in_view_does_not_pass(signs):
    frames, _ = recorded("BAD")
    frames[:, :HANDS] = 0
    result = practise(signs, "BAD", frames)
    assert result["no_sign"] and not result["passed"], result


def test_signing_becomes_a_sentence_of_the_model(web):
    """Signed at the speed of a camera, because the translator goes by when a frame comes."""
    idle, rate = recorded("_idle")
    idle[:, :HANDS] = 0
    nobody = idle[: round(rate)], rate  # for a second
    with open_socket("/ws/translate") as ws:
        hear(ws, "ready")
        for frames, rate in (recorded("GOOD"), nobody, recorded("FRIEND"), nobody):
            for frame in frames:
                ws.send(frame.tobytes())
                time.sleep(1 / rate)
        ws.send(json.dumps({"type": "flush"}))
        said = hear(ws, "sentence")
    assert said["glosses"] == ["GOOD", "FRIEND"], said
    assert said["from_model"], "the signs themselves were kept, so Ollama did not answer in time"
    assert "good friend" in said["sentence"].lower()
    print("GOOD FRIEND:", said["sentence"])
    kept = web.get("/api/translations", headers={"Cookie": COOKIE}).json()
    assert kept[0]["sentence"] == said["sentence"]
