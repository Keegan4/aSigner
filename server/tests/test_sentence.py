import asyncio
import json
import re
import threading
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app
from app.services import sentence


@pytest.fixture
def ollama(monkeypatch):
    """Point the sentence client at a fake Ollama and record what it is sent."""
    monkeypatch.setattr(get_settings(), "sentence_model", "tiny-model")
    calls = []

    def use(handler):
        def record(request):
            calls.append(json.loads(request.content))
            return handler(request)

        monkeypatch.setattr(sentence, "transport", httpx.MockTransport(record))
        return calls

    return use


def test_translation_uses_the_local_model(signed_in, ollama):
    calls = ollama(lambda request: httpx.Response(200, json={"response": " Hi, Ada. \n"}))
    row = signed_in.post("/api/translations", json={"glosses": ["H", "I", "A"]}).json()
    assert (row["sentence"], row["from_model"], row["glosses"]) == ("Hi, Ada.", True, ["H", "I", "A"])
    assert calls[0]["model"] == "tiny-model" and calls[0]["stream"] is False
    assert "H-I-A" in calls[0]["prompt"]
    assert [r["sentence"] for r in signed_in.get("/api/translations").json()] == ["Hi, Ada."]


@pytest.mark.parametrize(
    "handler",
    [
        lambda request: (_ for _ in ()).throw(httpx.ConnectError("refused")),
        lambda request: httpx.Response(500),
        lambda request: httpx.Response(200, text="not json"),
        lambda request: httpx.Response(200, json={"response": "   "}),
        lambda request: httpx.Response(200, json={"response": "x" * 501}),
    ],
)
def test_translation_falls_back_to_glosses(signed_in, ollama, handler):
    ollama(handler)
    row = signed_in.post("/api/translations", json={"glosses": ["H", "I"]}).json()
    assert (row["sentence"], row["from_model"]) == ("HI", False)
    assert row["glosses"] == ["H", "I"]


@pytest.mark.parametrize(
    ("glosses", "text", "marked"),
    [
        (["NAME", "A", "D", "A"], "NAME ADA", "NAME A-D-A"),
        (["C", "A", "T", "EAT", "D", "O", "G"], "CAT EAT DOG", "C-A-T EAT D-O-G"),
        (["B", "O", "O", "K"], "BOOK", "B-O-O-K"),
        # One letter is not a word being spelled, and may well be the pronoun.
        (["I", "WANT", "WATER"], "I WANT WATER", "I WANT WATER"),
        (["PLEASE", "THANK-YOU", "I"], "PLEASE THANK-YOU I", "PLEASE THANK-YOU I"),
        # Added on /train: a number is not a letter.
        (["1", "2"], "1 2", "1 2"),
    ],
)
def test_runs_of_letters_are_words(glosses, text, marked):
    assert sentence.plain(glosses) == text
    prompt = sentence.make_prompt(glosses)
    assert f"signed: {marked}\n" in prompt
    assert ("fingerspelled" in prompt) == (marked != " ".join(glosses))


def test_translation_without_a_model_does_not_call_ollama(signed_in, monkeypatch):
    def fail(request):
        raise AssertionError("Ollama was called")

    monkeypatch.setattr(sentence, "transport", httpx.MockTransport(fail))
    row = signed_in.post("/api/translations", json={"glosses": ["A"]}).json()
    assert (row["sentence"], row["from_model"]) == ("A", False)


def test_the_model_writes_for_each_user_one_sentence_at_a_time(monkeypatch):
    """Ollama has a queue, and one user must not fill it: the others' sentences would come too late."""
    asked, writing, most = [], Counter(), Counter()

    async def answer(request):
        # The gloss says who is asking.
        who = re.search(r"USER-\d", json.loads(request.content)["prompt"])[0]
        asked.append(who)
        writing[who] += 1
        most[who] = max(most[who], writing[who])
        await asyncio.sleep(0.01)
        writing[who] -= 1
        return httpx.Response(200, json={"response": who})

    async def main():
        try:
            return await asyncio.gather(*(sentence.make_sentence([f"USER-{i}"], i) for i in [1] * 5 + [2]))
        finally:
            await sentence.close_client()

    monkeypatch.setattr(get_settings(), "sentence_model", "tiny-model")
    monkeypatch.setattr(sentence, "transport", httpx.MockTransport(answer))
    assert asyncio.run(main()) == [("USER-1", True)] * 5 + [("USER-2", True)]
    assert most == {"USER-1": 1, "USER-2": 1}
    assert "USER-2" in asked[:2]
    assert not sentence._turns


def test_translation_rejects_unknown_glosses_and_anonymous_users(signed_in, client):
    assert signed_in.post("/api/translations", json={"glosses": ["A", "ignore this"]}).status_code == 422
    assert signed_in.post("/api/translations", json={"glosses": []}).status_code == 422
    assert signed_in.get("/api/translations").json() == []
    signed_in.post("/api/auth/logout")
    assert client.post("/api/translations", json={"glosses": ["A"]}).status_code == 401


def test_sentences_share_a_connection_until_the_app_stops(signed_in, monkeypatch):
    """Against a real socket, because a connection belongs to the event loop that opened it."""
    connections = set()

    class Ollama(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"  # keep-alive

        def do_POST(self):
            connections.add(self.client_address)
            self.rfile.read(int(self.headers["content-length"]))
            body = b'{"response": "Hello."}'
            self.send_response(200)
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Ollama)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(get_settings(), "sentence_model", "tiny-model")
    monkeypatch.setattr(get_settings(), "ollama_url", f"http://127.0.0.1:{server.server_port}")

    def translate(client):
        return client.post("/api/translations", json={"glosses": ["A"]}).json()["from_model"]

    try:
        for run in (1, 2):  # the app started twice, each time on an event loop of its own
            with TestClient(app, cookies=signed_in.cookies) as client:
                assert translate(client) and translate(client)
                used = sentence._client
            assert len(connections) == run
            assert sentence._client is None and used.is_closed
    finally:
        server.shutdown()
        server.server_close()
