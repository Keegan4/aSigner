"""Only our own pages may change something, wherever the browser would send the cookie along."""
import re

import pytest

from app.core.config import get_settings
from app.main import app
from tests.test_clips import clip_bytes, post

OURS = "http://localhost:3000"
FOREIGN = [
    {"Origin": "http://localhost:5000", "Sec-Fetch-Site": "same-site"},  # another app on this host
    {"Origin": "https://evil.example", "Sec-Fetch-Site": "cross-site"},
    {"Origin": "http://localhost:5000"},  # an older Safari
    {"Origin": "null", "Sec-Fetch-Site": "cross-site"},  # a sandboxed frame
    {"Origin": "null"},
    {"Sec-Fetch-Site": "same-site"},
    {"Origin": f"{OURS}.evil.example"},
    {"Origin": ""},
]
OWN = [
    {"Origin": OURS, "Sec-Fetch-Site": "same-origin"},
    {"Origin": OURS},
    {"Origin": "https://some-words.trycloudflare.com", "Sec-Fetch-Site": "same-origin"},  # the quick tunnel
    {"Origin": "http://127.0.0.1:3000", "Sec-Fetch-Site": "same-origin"},
    {},  # curl
]


def changing() -> list[tuple[str, str]]:
    """Every route that is there, so that a new one is looked at as well."""
    found = [
        (method.upper(), re.sub(r"\{\w+\}", "1", path))
        for path, methods in app.openapi()["paths"].items()
        for method in methods
        if method not in ("get", "head", "options") and path.startswith("/api/")
    ]
    assert len(found) >= 12
    return found


@pytest.mark.parametrize("headers", FOREIGN)
def test_no_route_changes_anything_for_another_page(signed_in, headers):
    for method, path in changing():
        answer = signed_in.request(method, path, headers=headers)
        assert (answer.status_code, "set-cookie" in answer.headers) == (403, False), (method, path)
    assert signed_in.get("/api/me").status_code == 200


@pytest.mark.parametrize("headers", OWN)
def test_our_own_pages_and_scripts_are_let_through(signed_in, headers):
    assert signed_in.post("/api/training/signs", json={"label": "WAVE"}, headers=headers).status_code == 201
    signed_in.headers.update(headers)
    assert post(signed_in, clip_bytes()).status_code == 201
    assert signed_in.delete("/api/clips", params={"label": "A"}).status_code == 204
    assert signed_in.post("/api/auth/logout").status_code == 204
    assert signed_in.get("/api/me").status_code == 401


@pytest.mark.parametrize("headers", FOREIGN)
def test_reading_is_not_affected(signed_in, headers):
    """Coming back from Google is one such request, and so is any link to the app."""
    assert signed_in.get("/api/me", headers=headers).status_code == 200
    assert signed_in.get("/api/auth/callback", headers=headers, follow_redirects=False).status_code == 307


def test_the_address_is_that_of_the_settings(signed_in, monkeypatch):
    monkeypatch.setattr(get_settings(), "frontend_url", "https://train.example.org")
    assert signed_in.post("/api/auth/logout", headers={"Origin": OURS}).status_code == 403
    assert signed_in.post("/api/auth/logout", headers={"Origin": "https://train.example.org"}).status_code == 204
