"""Turns a live stream of landmark frames into a run of sign glosses.

The model is shown the last WINDOW_SECONDS of frames every STRIDE_SECONDS. That
is the length of a recorded take and of every window training cuts out of the
clips (ml/data.py), so the model has seen what this sends it. A sign is taken as made when
the model names it with enough confidence several times running. A stretch of
"no sign" (the idle class, low confidence, or no hands in view) separates one
sign from the next, and a longer one ends the sentence.
"""
from collections import deque
from dataclasses import dataclass, field

import numpy as np

from app.recognition.features import IDLE_LABEL, POSE, WINDOW_SECONDS, normalise
from app.recognition.recogniser import Recogniser
from app.services.practice import pass_score

STRIDE_SECONDS = 0.2
# No guesses until the window is full, so the model is only asked about the
# length it was trained on. The oldest frame kept is up to one frame gap younger
# than the window, hence not quite all of it.
MIN_WINDOW_SECONDS = 0.75 * WINDOW_SECONDS
MIN_WINDOW_FRAMES = 5
STABLE_PREDICTIONS = 3  # the same sign this many times running counts as signed
SENTENCE_GAP_SECONDS = 2.5  # this long without a sign ends the sentence
MAX_GLOSSES = 50
MAX_BUFFERED_FRAMES = 300
TOP_GUESSES = 5  # reported with each window, for debugging


@dataclass
class Update:
    gloss: str | None = None
    """A sign that has just been recognised."""
    sentence: list[str] | None = None
    """The glosses of a sentence that has just ended."""
    window: list[tuple[str, float]] | None = None
    """When the model was just asked about the window: its best guesses, most
    likely first (empty if the window was too short or showed no hands)."""
    seen: str | None = None
    """The sign the window was read as, before the stability check; None for no sign."""


@dataclass
class Segmenter:
    recogniser: Recogniser
    glosses: list[str] = field(default_factory=list)
    _frames: deque = field(default_factory=deque)  # (time, normalised frame, hand seen)
    _last_prediction: float = float("-inf")
    _candidate: str | None = None
    _run: int = 0
    _emitted: str | None = None  # the sign currently held up, already counted
    _last_sign: float | None = None

    def push(self, raw: np.ndarray, at: float) -> Update:
        """Take one raw frame that arrived at time `at` (seconds, monotonic)."""
        return self.predict(at) if self.add(raw, at) else Update()

    def add(self, raw: np.ndarray, at: float) -> bool:
        """The cheap half of `push`: keep the frame and say whether to call `predict` now.

        Split so the sockets only leave the event loop when the model is due.
        """
        self._frames.append((at, normalise(raw), bool(raw[:POSE].any())))
        while at - self._frames[0][0] > WINDOW_SECONDS or len(self._frames) > MAX_BUFFERED_FRAMES:
            self._frames.popleft()
        if at - self._last_prediction < STRIDE_SECONDS:
            return False
        self._last_prediction = at
        return True

    def predict(self, at: float) -> Update:
        """The slow half of `push`: ask the model about the window ending at `at`."""
        label, window = self._label(at)
        update = self._step(label, at)
        update.window, update.seen = window, label
        return update

    def _label(self, at: float) -> tuple[str | None, list[tuple[str, float]]]:
        """What the window shows (a gloss, or None for no sign) and the model's top guesses."""
        if (
            len(self._frames) < MIN_WINDOW_FRAMES
            or at - self._frames[0][0] < MIN_WINDOW_SECONDS
            or not any(hand for _, _, hand in list(self._frames)[-MIN_WINDOW_FRAMES:])
        ):
            return None, []
        probabilities = np.asarray(
            self.recogniser.predict(np.stack([frame for _, frame, _ in self._frames]))
        )
        order = np.argsort(probabilities)[::-1][:TOP_GUESSES]
        window = [(self.recogniser.labels[i], float(probabilities[i])) for i in order]
        best = int(order[0])
        label = self.recogniser.labels[best]
        if label == IDLE_LABEL or probabilities[best] < pass_score(self.recogniser):
            return None, window
        return label, window

    def _step(self, label: str | None, at: float) -> Update:
        if label != self._candidate:
            self._candidate, self._run = label, 0
        self._run += 1
        if self._run < STABLE_PREDICTIONS:
            return Update()

        if label is None:
            # A settled gap: the next sign counts even if it repeats the last one.
            self._emitted = None
            ended = (
                self.glosses
                and self._last_sign is not None
                and at - self._last_sign >= SENTENCE_GAP_SECONDS
            )
            return Update(sentence=self.flush()) if ended else Update()

        self._last_sign = at
        if label == self._emitted:
            return Update()
        self._emitted = label
        self.glosses.append(label)
        if len(self.glosses) >= MAX_GLOSSES:
            return Update(gloss=label, sentence=self.flush())
        return Update(gloss=label)

    def flush(self) -> list[str]:
        """End the sentence now and return its glosses (possibly none)."""
        glosses, self.glosses = self.glosses, []
        return glosses
