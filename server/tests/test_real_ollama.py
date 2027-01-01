"""The sentences of a real model, which a made-up Ollama cannot show to be any good.

Run with Ollama and the model there, as in CI:
    TEST_SENTENCE_MODEL=ibm/granite4:1b-q4_K_M python -m pytest tests/test_real_ollama.py
"""
import asyncio
import os
import re
import time

import pytest

from app.core.config import get_settings
from app.services import sentence

MODEL = os.environ.get("TEST_SENTENCE_MODEL")
pytestmark = pytest.mark.skipif(not MODEL, reason="TEST_SENTENCE_MODEL names no model of a running Ollama")

# What was signed, and what any good sentence of it has in it. None of these is among sentence.EXAMPLES.
SIGNED = {
    "NAME A D A": r"^My name is Ada\b",
    "NAME S I T I": r"^My name is Siti\b",
    "NAME W E I L I N G": r"^My name is Weiling\b",
    "NAME K E E G A N": r"^My name is Keegan\b",
    "NAME R A V I": r"^My name is Ravi\b",
    "NAME H A F I Z": r"^My name is Hafiz\b",  # not "His"
    "S I T I LIKE SCHOOL": r"^Siti likes",
    "FRIEND NAME S A M": r"friend.*\bSam\b",
    "H I": r"^Hi\b",
    "HELP PLEASE": r"help",
    "PLEASE HELP FRIEND": r"help.*friend",
    "GOOD FRIEND": r"good friend",
    "BAD": r"\bbad\b",
    "YES PLEASE": r"^Yes,? please",
    "NO": r"^No\b",
    "WANT WATER": r"want.*water",
    "WHERE SCHOOL": r"^Where is .*school\?$",
    "WHAT NAME": r"^What is .*name\?$",
    "MOTHER LIKE EAT": r"mother likes.*eat",
    "FATHER LEARN SIGN": r"father.*(learn).*sign",
    "DEAF FRIEND UNDERSTAND SIGN": r"deaf friend understands.*sign",
    "NO UNDERSTAND": r"(do not|don't|don’t) understand",
    "C A T WANT DRINK": r"\bcat wants",
}


@pytest.fixture(scope="module")
def written():
    """Each sentence, whether the model wrote it, and how long it took once the model was loaded."""
    async def write():
        sentence.warm_up()
        await sentence._loading
        answers = {}
        for signed in SIGNED:
            began = time.monotonic()
            answers[signed] = *await sentence.make_sentence(signed.split(), 1), time.monotonic() - began
        await sentence.close_client()
        return answers

    settings = get_settings()
    before, settings.sentence_model = settings.sentence_model, MODEL
    try:
        answers = asyncio.run(write())
    finally:
        settings.sentence_model = before
    for signed, (text, _, seconds) in answers.items():
        print(f"{seconds:5.2f} s  {signed:30} {text}")
    return answers


@pytest.mark.parametrize("signed", SIGNED)
def test_the_sentence_says_what_was_signed(written, signed):
    text, from_model, _ = written[signed]
    assert from_model
    assert re.search(SIGNED[signed], text, re.IGNORECASE), text
    assert len(text.split()) <= 2 * len(signed.split()) + 4, f"more than was signed: {text}"


def test_nobody_is_given_a_gender_that_was_not_signed(written):
    assert not [text for text, *_ in written.values() if re.search(r"\b(he|she|his|her|him)\b", text, re.IGNORECASE)]


def test_a_sentence_comes_long_before_it_is_given_up(written):
    assert max(seconds for *_, seconds in written.values()) < sentence.TIMEOUT_SECONDS / 2
