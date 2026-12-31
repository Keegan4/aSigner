"""Signing in leads back to the page it was begun on, and to nowhere outside the app."""
from base64 import b64decode
import json
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from sqlalchemy.orm.exc import StaleDataError

from app.core.config import get_settings
from app.routes import auth

HOME = "http://localhost:3000"
COOKIE = "asigner_session"


@pytest.fixture
def google(monkeypatch):
    """Google without the network: whoever comes with the state of a sign-in has signed in there."""
    monkeypatch.setattr(get_settings(), "google_client_id", "id")
    monkeypatch.setattr(get_settings(), "google_client_secret", "secret")
    monkeypatch.setattr(auth.oauth.google, "client_id", "id")

    async def metadata():
        return {"authorization_endpoint": "https://accounts.google.com/auth", "token_endpoint": "https://google.invalid"}

    async def token(**_):
        return {"access_token": "t", "userinfo": {"sub": "g-1", "email": "g@example.com", "email_verified": True}}

    monkeypatch.setattr(auth.oauth.google, "load_server_metadata", metadata)
    monkeypatch.setattr(auth.oauth.google, "fetch_access_token", token)


def leave(client, referer: str | bytes | None, params=None) -> str:
    """Goes to Google from a page and returns the state."""
    headers = {} if referer is None else {"Referer": referer}
    away = client.get("/api/auth/login", headers=headers, params=params, follow_redirects=False)
    assert away.headers["location"].startswith("https://accounts.google.com/auth?")
    return parse_qs(urlparse(away.headers["location"]).query)["state"][0]


def come_back(client, state: str, **more) -> str:
    answer = client.get("/api/auth/callback", params={"code": "c", "state": state, **more}, follow_redirects=False)
    return answer.headers["location"]


def by_google(client, referer) -> str:
    return come_back(client, leave(client, referer))


def by_dev_login(client, referer) -> str:
    headers = {} if referer is None else {"Referer": referer}
    return client.get("/api/auth/dev-login", headers=headers, follow_redirects=False).headers["location"]


@pytest.fixture(params=[by_google, by_dev_login])
def sign_in(request, client, google, monkeypatch):
    monkeypatch.setattr(get_settings(), "dev_login", True)

    def sign_in(referer) -> str:
        where = request.param(client, referer)
        assert client.get("/api/me").status_code == 200  # wherever it leads
        return where

    return sign_in


@pytest.mark.parametrize("page", [
    "/review", "/progress", "/translate", "/lessons/basic-words", "/lessons/alphabet/practice?sign=12",
    "/progress/practice/3-14", "/train?signs=HELP,YES&takes=5", "/lessons/alphabet?start",
])
def test_it_leads_back_to_the_page_it_was_begun_on(sign_in, page):
    assert sign_in(HOME + page) == HOME + page


@pytest.mark.parametrize("referer", [
    # Nothing, or a page that is over.
    None, "", HOME, f"{HOME}/", f"{HOME}/?sign-in=failed", f"{HOME}/account?deleted",
    # Another address, whole or as far as browsers name it, and ones that only begin like ours.
    "https://evil.example/", "https://evil.example/review", "http://localhost:3000.evil.example/review",
    "http://localhost:3000@evil.example/review", "http://localhost:30001/review", "https://localhost:3000/review",
    "http://localhost/review", "HTTP://LOCALHOST:3000/review", f" {HOME}/review",
    # No address of a page at all.
    "/review", "//evil.example/review", "javascript:alert(1)", "data:text/html,x", "null",
    # Another host, after ours.
    f"{HOME}//evil.example", f"{HOME}///evil.example", f"{HOME}//evil.example/review", f"{HOME}/review//evil.example",
    f"{HOME}/\\evil.example", f"{HOME}\\evil.example", f"{HOME}/\\/evil.example", f"{HOME}/review\\evil",
    f"{HOME}/https://evil.example", f"{HOME}/@evil.example", f"{HOME}/review?next=https://evil.example",
    f"{HOME}/review?next=//evil.example", f"{HOME}/review#//evil.example", f"{HOME}/review;evil",
    # The same, encoded once or twice.
    f"{HOME}/%2F%2Fevil.example", f"{HOME}/%2f/evil", f"{HOME}/%5Cevil", f"{HOME}/%255Cevil", f"{HOME}/%252F%252Fevil",
    f"{HOME}/review%0D%0ALocation:%20x", f"{HOME}/review%00", f"{HOME}/%2e%2e/api/me", f"{HOME}/review?sign=%31",
    # Up and out of a page.
    f"{HOME}/../api/me", f"{HOME}/review/../../api/me", f"{HOME}/./review", f"{HOME}/.//evil",
    # Control characters, spaces and what only looks like a slash.
    f"{HOME}/\tevil", f"{HOME}/review\t", f"{HOME}/re view", f"{HOME}/\x00", f"{HOME}/review\x0b", f"{HOME}/review\x7f",
    f"{HOME}/review\n", f"{HOME}/review\r\nSet-Cookie: a=b", f"{HOME}/\u2215evil".encode(), f"{HOME}/r\u00e9view".encode(),
    # This server's own, however they are written.
    f"{HOME}/api", f"{HOME}/api/me", f"{HOME}/api/auth/login", f"{HOME}/API/auth/callback", f"{HOME}/api?x=1",
    # Too long for the cookie.
    f"{HOME}/{'a' * 100}", f"{HOME}/review?sign={'1' * 100_000}",
    # Not quite a page.
    f"{HOME}/review/", f"{HOME}/review??", f"{HOME}/review?a?b", f"{HOME}?review",
])
def test_whatever_else_leads_home(sign_in, referer):
    assert sign_in(referer) == HOME


def test_no_address_can_choose_where_it_leads(client, google, monkeypatch):
    chosen = {name: "/review" for name in ("next", "back", "page", "pages", "referer", "return_to", "redirect_uri")}
    state = leave(client, "https://evil.example/", chosen)
    assert come_back(client, state, **chosen) == HOME
    monkeypatch.setattr(get_settings(), "dev_login", True)
    answer = client.get("/api/auth/dev-login", params=chosen, follow_redirects=False)
    assert answer.headers["location"] == HOME


def test_the_page_is_neither_told_to_google_nor_taken_from_the_way_back(client, google):
    away = client.get("/api/auth/login", headers={"Referer": f"{HOME}/review"}, follow_redirects=False)
    assert "review" not in away.headers["location"]
    state = parse_qs(urlparse(away.headers["location"]).query)["state"][0]
    answer = client.get("/api/auth/callback", params={"code": "c", "state": state},
                        headers={"Referer": f"{HOME}/progress"}, follow_redirects=False)
    assert answer.headers["location"] == f"{HOME}/review"


def test_sign_ins_in_two_tabs_do_not_mix(client, google):
    def two():
        client.cookies.clear()
        return leave(client, f"{HOME}/review"), leave(client, f"{HOME}/progress"), leave(client, None)

    for i, page in enumerate(["/review", "/progress", ""]):
        states = two()
        assert come_back(client, states[i]) == HOME + page
        assert "pages" not in cookie(client)  # nothing is left of any
        for other in states:  # as before, and never to a page
            assert come_back(client, other) == f"{HOME}/?sign-in=failed"


def test_a_sign_in_that_did_not_work_leads_home_and_says_so_from_any_page(client, google):
    state = leave(client, f"{HOME}/review")
    assert come_back(client, state, error="access_denied") == f"{HOME}/?sign-in=failed"
    assert come_back(client, "made-up") == f"{HOME}/?sign-in=failed"
    assert client.get("/api/me").status_code == 401
    assert come_back(client, leave(client, f"{HOME}/?sign-in=failed")) == HOME


@pytest.mark.parametrize("error, how", [("invalid_client", "set-up-wrong"), ("invalid_grant", "failed")])
def test_a_wrong_secret_is_told_from_what_can_be_tried_again(client, google, monkeypatch, error, how):
    def answer(_):  # Google's own words for them
        return httpx.Response(401 if error == "invalid_client" else 400, json={"error": error})

    google_client = auth.oauth.google
    monkeypatch.delattr(google_client, "fetch_access_token")  # the real one, over a made-up network
    monkeypatch.setattr(google_client, "client_kwargs", {**google_client.client_kwargs, "transport": httpx.MockTransport(answer)})
    assert by_google(client, f"{HOME}/review") == f"{HOME}/?sign-in={how}"


def test_an_account_that_comes_and_goes_all_the_time_can_be_tried_again(client, google, monkeypatch):
    def gone(*_):
        raise StaleDataError

    monkeypatch.setattr(auth, "upsert_user", gone)
    assert by_google(client, f"{HOME}/review") == f"{HOME}/?sign-in=failed"
    assert client.get("/api/me").status_code == 401


def cookie(client) -> dict:
    data = client.cookies[COOKIE].split(".")[0]
    return json.loads(b64decode(data))


def test_the_cookie_stays_small_and_lasts_as_long_as_it_did(client, google, monkeypatch):
    longest = f"{HOME}/lessons/{'a' * 91}"
    monkeypatch.setattr(get_settings(), "frontend_url", HOME)
    client.post("/test/login/1")
    for _ in range(12):
        state = leave(client, longest)
    assert len(cookie(client)["pages"]) == 5
    assert len(COOKIE) + 1 + len(client.cookies[COOKIE]) < 4000  # browsers drop one above 4,096 bytes
    answer = client.get("/api/auth/callback", params={"code": "c", "state": state}, follow_redirects=False)
    assert answer.headers["location"] == longest
    assert "Max-Age=1209600" in answer.headers["set-cookie"]
    assert set(cookie(client)) == {"user_id", "session"}
