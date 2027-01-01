"""Turn a run of sign glosses into an English sentence with the local Ollama model.

There is no external LLM API. When SENTENCE_MODEL is unset, Ollama is down or
it answers with nothing useful, the glosses themselves are the sentence.
"""
import asyncio
import re
from collections.abc import Callable
from contextlib import suppress
from itertools import groupby
from weakref import WeakValueDictionary

import httpx

from app.core.config import get_settings
from app.core.trouble import say

TIMEOUT_SECONDS = 15
LOADING_SECONDS = 120
MAX_SENTENCE_CHARS = 500

# Small models need to be shown what is asked of them. Only told, they wrote about the signs ("This is a person's
# name.") or answered them (server/tests/test_real_ollama.py has what is expected).
SYSTEM = (
    "You turn sign language glosses into one short, plain English sentence. Glosses are the names of the signs "
    "in the order they were signed. Signing leaves out small words such as \"is\", \"the\" and \"my\", so add those. "
    "Add nothing else: no names, people, places or reasons that were not signed. A word in small letters, such as "
    "Ben, was fingerspelled: keep it as it is. Unless somebody else was signed, it is about the signer: \"I\" and "
    "\"my\". Answer with the sentence alone."
)
EXAMPLES = (
    ("Hey", "Hey."),
    # Of several languages, or a name that the model has not met becomes one that it has.
    ("NAME Ben", "My name is Ben."),
    ("NAME Nurul", "My name is Nurul."),
    ("NAME Harun", "My name is Harun."),
    ("WANT EAT", "I want to eat."),
    ("WHERE HOME", "Where is home?"),
    ("WHAT LIKE", "What do you like?"),
    ("THANK-YOU", "Thank you."),
    ("SISTER LIKE Book", "My sister likes the book."),
    ("NO WANT", "I do not want it."),
    # Without it a good friend was always a "he".
    ("GOOD TEACHER", "That is a good teacher."),
)

# The same in every request: Ollama loads the model again for another num_ctx.
ASKED = {
    "stream": False,
    # A model that thinks first takes minutes on a processor. Others take no notice.
    "think": False,
    # Ollama's own 5 minutes are over between two conversations, and loading takes some seconds.
    "keep_alive": "30m",
    "options": {"temperature": 0, "num_predict": 200, "num_ctx": 2048},
}

# Tests swap this for an httpx.MockTransport. Read when the client is made.
transport: httpx.AsyncBaseTransport | None = None

_client: httpx.AsyncClient | None = None
_loading: asyncio.Task[None] | None = None

# Whose turn it is among the sentences of one user, for as long as there are any.
_turns: WeakValueDictionary[int, asyncio.Lock] = WeakValueDictionary()


def _shared_client() -> httpx.AsyncClient:
    """One client for the life of the app, made on first use: a new one takes
    about 10 ms on the event loop (it loads the CA certificates) and reconnects."""
    global _client
    if _client is None:
        _client = httpx.AsyncClient(transport=transport, timeout=TIMEOUT_SECONDS)
    return _client


async def close_client() -> None:
    """Called when the app shuts down. The next use makes a new client."""
    global _client, _loading
    loading, _loading = _loading, None
    if loading is not None:
        loading.cancel()
    client, _client = _client, None
    if client is not None:
        await client.aclose()


def _is_letter(gloss: str) -> bool:
    return len(gloss) == 1 and gloss.isalpha()


def plain(glosses: list[str], spelled: Callable[[str], str] = str) -> str:
    """The glosses as text, with each run of single letters as one word: C, A, T is CAT.

    A letter by itself stays as it is, so I is still I. Where one word ends and
    the next begins within a run cannot be told, so I, C, A, T is ICAT.
    """
    words: list[str] = []
    for letters, run in groupby(glosses, _is_letter):
        run = list(run)
        words += [spelled("".join(run))] if letters and len(run) > 1 else run
    return " ".join(words)


def make_prompt(glosses: list[str]) -> str:
    """Spelled words are in small letters, so that the model does not take them for signs. With hyphens between
    their letters, it lost ten of 25 names and words."""
    shown = "".join(f"Glosses: {signed}\nSentence: {meant}\n\n" for signed, meant in EXAMPLES)
    return f"{shown}Glosses: {plain(glosses, str.capitalize)}\nSentence:"


def tidy(answer: str) -> str:
    """The sentence without what small models put around it: quotes, and more lines after it."""
    return answer.strip().partition("\n")[0].strip().strip('"\u201c\u201d').strip()


def keeps_spelling(text: str, glosses: list[str]) -> bool:
    """Whether every word that was spelled is in the sentence as it was. Small models take a name that they do not
    know for one that they do: Ada became Adam, and a sentence with the wrong name is worse than none."""
    words = re.findall(r"[^\W\d_]+", text.lower())
    # A spelled run may be more than one word, such as Wei Ling.
    there = {"".join(words[i:j]) for i in range(len(words)) for j in range(i + 1, i + 5)}
    spelled = ("".join(run).lower() for letters, run in groupby(glosses, _is_letter) if letters)
    return all(word in there or f"{word}s" in there for word in spelled if len(word) > 1)


async def make_sentence(glosses: list[str], user_id: int) -> tuple[str, bool]:
    """Return the sentence and whether the model wrote it.

    The model is asked for one sentence of a user at a time, whatever they have open. Ollama lets
    the rest wait, and with many of one user before them, everyone else's would time out.
    """
    if not get_settings().sentence_model:
        return plain(glosses), False
    turn = _turns.setdefault(user_id, asyncio.Lock())
    async with turn:
        return await _ask_model(glosses)


def _reason(exc: Exception) -> str:
    """In one line, and without what was signed. Ollama says itself what is wrong, such as a model that was not pulled."""
    if isinstance(exc, httpx.HTTPStatusError):
        return f"{exc.response.status_code} {exc.response.text[:200]!r}"
    return f"{type(exc).__name__} {exc}".partition("\n")[0].strip() if isinstance(exc, httpx.HTTPError) else "not an answer of Ollama"


def warm_up() -> None:
    """Have Ollama load the model while the first sentence is being signed, or that one may take too long and stay
    plain glosses. Waits for nothing, and costs next to nothing once the model is loaded."""
    global _loading
    if get_settings().sentence_model and (_loading is None or _loading.done()):
        _loading = asyncio.create_task(_load())


async def _load() -> None:
    settings = get_settings()
    with suppress(httpx.HTTPError):  # said when a sentence is asked for
        await _shared_client().post(
            f"{settings.ollama_url}/api/generate",
            json={"model": settings.sentence_model, **ASKED},
            timeout=LOADING_SECONDS,  # Ollama gives up on a model that nobody waits for any more
        )


async def _ask_model(glosses: list[str]) -> tuple[str, bool]:
    settings = get_settings()
    try:
        response = await _shared_client().post(
            f"{settings.ollama_url}/api/generate",
            json={"model": settings.sentence_model, "system": SYSTEM, "prompt": make_prompt(glosses), **ASKED},
        )
        response.raise_for_status()
        answer = response.json()
        sentence = tidy(answer["response"])
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as exc:
        say(
            "sentence model",
            "The sentence model %r at %s does not work, so translations are kept as plain glosses: %s",
            settings.sentence_model, settings.ollama_url, _reason(exc),
        )
        return plain(glosses), False
    whole = 0 < len(sentence) <= MAX_SENTENCE_CHARS and answer.get("done_reason") != "length"
    if not whole or not keeps_spelling(sentence, glosses):
        return plain(glosses), False
    return sentence, True
