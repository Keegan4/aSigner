"""The sign model interface that scoring is written against.

The trained model comes from ml/ (handoff task T2). `get_recogniser` returns
None until a model has been exported to MODEL_PATH, and practice then reports
that scoring is unavailable. Tests replace it through FastAPI's dependency
overrides.
"""
from pathlib import Path
from typing import Protocol

import numpy as np

from app.recognition.onnx_recogniser import load_recogniser


class Recogniser(Protocol):
    labels: list[str]
    """Sign glosses, in the order of the model's outputs."""

    def predict(self, frames: np.ndarray) -> np.ndarray:
        """Return one probability per label for a clip.

        `frames` has shape (time, NORMALISED_SIZE): the output of
        `features.normalise` for each frame, oldest first.
        """
        ...


class UnusableModel:
    """Stands in for a model file that is there but cannot be loaded.

    Most often an export from before the feature layout changed. Callers tell
    the learner scoring is unavailable instead of failing the connection.
    """

    labels: list[str] = []


def get_recogniser() -> "Recogniser | UnusableModel | None":
    """The installed model, None when there is none, or UnusableModel when the file will not load."""
    from app.core.config import get_settings  # not at the top, for ml/ (see HANDOFF.md)

    path = get_settings().model_path
    recogniser = load_recogniser(path)
    if recogniser is None and Path(path).is_file():
        return UnusableModel()
    return recogniser
