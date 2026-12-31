"""Turn a run of sign glosses into an English sentence with the local Ollama model.

There is no external LLM API. When SENTENCE_MODEL is unset, Ollama is down or
it answers with nothing useful, the glosses themselves are the sentence.
"""
import asyncio
from itertools import groupby
from weakref import WeakValueDictionary

import httpx

from app.core.config import get_settings
from app.core.trouble import say

TIMEOUT_SECONDS = 15
MAX_SENTENCE_CHARS = 500

PROMPT = (
    "These are sign language glosses in the order they were signed: {glosses}\n"
    "{spelling}Write the one plain English sentence they most likely mean. "
    "Reply with the sentence only."
)

# Only sent along when there is such a run, so that a small model is not told of what is not there.
SPELLING = (
    "Letters joined by hyphens, such as C-A-T, were fingerspelled one by one. "
    "They spell a word or a name, or more than one without a gap.\n"
)

# Tests swap this for an httpx.MockTransport. Read when the client is made.
transport: httpx.AsyncBaseTransport | None = None

_client: httpx.AsyncClient | None = None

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
    global _client
    client, _client = _client, None
    if client is not None:
        await client.aclose()


def _is_letter(gloss: str) -> bool:
    return len(gloss) == 1 and gloss.isalpha()


def plain(glosses: list[str], between_letters: str = "") -> str:
    """The glosses as text, with each run of single letters as one word: C, A, T is CAT.

    A letter by itself stays as it is, so I is still I. Where one word ends and
    the next begins within a run cannot be told, so I, C, A, T is ICAT.
    """
    words: list[str] = []
    for letters, run in groupby(glosses, _is_letter):
        words += [between_letters.join(run)] if letters else run
    return " ".join(words)


def make_prompt(glosses: list[str]) -> str:
    """Marks spelled words, which the model could otherwise take for signs."""
    spelled = plain(glosses) != " ".join(glosses)
    return PROMPT.format(glosses=plain(glosses, "-"), spelling=SPELLING if spelled else "")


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


async def _ask_model(glosses: list[str]) -> tuple[str, bool]:
    settings = get_settings()
    try:
        response = await _shared_client().post(
            f"{settings.ollama_url}/api/generate",
            json={
                "model": settings.sentence_model,
                "prompt": make_prompt(glosses),
                "stream": False,
            },
        )
        response.raise_for_status()
        sentence = response.json()["response"].strip()
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as exc:
        say(
            "sentence model",
            "The sentence model %r at %s does not work, so translations are kept as plain glosses: %s",
            settings.sentence_model, settings.ollama_url, _reason(exc),
        )
        return plain(glosses), False
    if not sentence or len(sentence) > MAX_SENTENCE_CHARS:
        return plain(glosses), False
    return sentence, True
