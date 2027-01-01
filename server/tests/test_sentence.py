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
from app.recognition.recogniser import get_recogniser
from app.services import sentence
from app.services.translations import save_translation
from tests.test_translate import ORIGIN, FakeRecogniser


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


@pytest.fixture
def translate(signed_in, db_factory, user):
    return lambda *glosses: signed_in.portal.call(save_translation, db_factory, user.id, list(glosses))


def test_translation_uses_the_local_model(signed_in, ollama, translate):
    calls = ollama(lambda request: httpx.Response(200, json={"response": " Hi, friend. \n"}))
    row = translate("H", "I", "FRIEND")
    assert (row["sentence"], row["from_model"], row["glosses"]) == ("Hi, friend.", True, ["H", "I", "FRIEND"])
    assert calls[0]["model"] == "tiny-model" and calls[0]["stream"] is False
    assert "Hi FRIEND" in calls[0]["prompt"]
    assert [r["sentence"] for r in signed_in.get("/api/translations").json()] == ["Hi, friend."]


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
def test_translation_falls_back_to_glosses(ollama, translate, handler):
    ollama(handler)
    row = translate("H", "I")
    assert (row["sentence"], row["from_model"]) == ("HI", False)
    assert row["glosses"] == ["H", "I"]


@pytest.mark.parametrize(
    ("glosses", "text", "marked"),
    [
        (["NAME", "A", "D", "A"], "NAME ADA", "NAME Ada"),
        (["C", "A", "T", "EAT", "D", "O", "G"], "CAT EAT DOG", "Cat EAT Dog"),
        (["B", "O", "O", "K"], "BOOK", "Book"),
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
    assert prompt.endswith(f"Glosses: {marked}\nSentence:")


def test_translation_without_a_model_does_not_call_ollama(translate, monkeypatch):
    def fail(request):
        raise AssertionError("Ollama was called")

    monkeypatch.setattr(sentence, "transport", httpx.MockTransport(fail))
    row = translate("A")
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


def test_sentences_share_a_connection_until_the_app_stops(monkeypatch):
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

    def written(client):
        return client.portal.call(sentence.make_sentence, ["A"], 1) == ("Hello.", True)

    try:
        for run in (1, 2):  # the app started twice, each time on an event loop of its own
            with TestClient(app) as client:
                assert written(client) and written(client)
                used = sentence._client
            assert len(connections) == run
            assert sentence._client is None and used.is_closed
    finally:
        server.shutdown()
        server.server_close()


def test_the_model_is_shown_what_is_asked_and_must_not_think(ollama, translate):
    calls = ollama(lambda request: httpx.Response(200, json={"response": "Hello."}))
    translate("WHERE", "SCHOOL")
    sent = calls[0]
    assert sent["prompt"].startswith("Glosses: Hey\nSentence: Hey.\n\nGlosses: NAME Ben\nSentence: My name is Ben.\n")
    assert sent["prompt"].endswith("\n\nGlosses: WHERE SCHOOL\nSentence:")
    assert sent["think"] is False and sent["options"]["temperature"] == 0


@pytest.mark.parametrize(
    ("answer", "kept"),
    [
        ({"response": ' "Where is the school?"\n'}, "Where is the school?"),
        ({"response": "Where is the school?\n\nGlosses: WANT\nSentence: I want it."}, "Where is the school?"),
        # It was cut off, so it is half a sentence or no sentence at all.
        ({"response": "The school is where the school is where", "done_reason": "length"}, None),
        ({"response": '""'}, None),
    ],
)
def test_only_a_whole_sentence_is_kept(ollama, translate, answer, kept):
    ollama(lambda request: httpx.Response(200, json=answer))
    row = translate("WHERE", "SCHOOL")
    assert (row["sentence"], row["from_model"]) == (kept or "WHERE SCHOOL", kept is not None)


@pytest.mark.parametrize(
    ("glosses", "answer", "kept"),
    [
        ("NAME A D A", "My name is Ada.", True),
        ("NAME A D A", "My name is Adam.", False),
        ("C A T WANT DRINK", "The cats want to drink.", True),
        ("NAME W E I L I N G", "My name is Wilson.", False),
        ("NAME W E I L I N G", "My name is Wei Ling.", True),
        ("A D A", "A dog.", False),
        ("NAME A D A FRIEND S A M", "My name is Ada and my friend is Tom.", False),
        ("I WANT WATER", "We want water.", True),  # a letter alone may be a sign of its own
    ],
)
def test_what_was_spelled_is_not_changed(ollama, translate, glosses, answer, kept):
    """A name above all. Such a sentence is not shown, and the signs themselves are kept."""
    ollama(lambda request: httpx.Response(200, json={"response": answer}))
    row = translate(*glosses.split())
    assert row["from_model"] is kept
    assert row["sentence"] == (answer if kept else sentence.plain(glosses.split()))


def test_the_model_is_loaded_when_somebody_begins_to_translate(signed_in, ollama):
    """With nothing but that asked of it, once for all who begin meanwhile, and nobody waits."""
    loading, loaded = threading.Event(), threading.Event()

    async def load(request):
        loading.set()
        while not loaded.is_set():
            await asyncio.sleep(0.01)
        return httpx.Response(200, json={"response": ""})

    calls = ollama(load)
    app.dependency_overrides[get_recogniser] = lambda: FakeRecogniser()
    try:
        for _ in range(2):
            with signed_in.websocket_connect("/ws/translate", headers=ORIGIN) as ws:
                assert ws.receive_json()["type"] == "ready"
                assert loading.wait(5)
    finally:
        loaded.set()
    assert len(calls) == 1 and "prompt" not in calls[0]
    # Ollama would load it again for other ones.
    assert calls[0]["options"] == sentence.ASKED["options"] and calls[0]["model"] == "tiny-model"


def test_a_model_that_cannot_be_loaded_stops_nobody(signed_in, ollama):
    ollama(lambda request: (_ for _ in ()).throw(httpx.ConnectError("refused")))
    app.dependency_overrides[get_recogniser] = lambda: FakeRecogniser()
    with signed_in.websocket_connect("/ws/translate", headers=ORIGIN) as ws:
        assert ws.receive_json()["type"] == "ready"
        ws.send_json({"type": "clear"})
        assert ws.receive_json()["type"] == "cleared"
