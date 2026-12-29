"""Loads the sign model exported by ml/train.py and adapts it to `Recogniser`.

The model takes a clip resampled to CLIP_FRAMES normalised frames, shape
(1, CLIP_FRAMES, NORMALISED_SIZE), and returns one logit per label. It is a
single file: the labels and the pass score travel inside it as ONNX metadata,
so a retrained model replaces the old one in one atomic rename.
"""
import json
import logging
import threading
from functools import lru_cache
from pathlib import Path

import numpy as np
import onnxruntime as ort

from app.recognition.features import CLIP_FRAMES, NORMALISED_SIZE, resample

logger = logging.getLogger(__name__)

LABELS_KEY = "asigner.labels"  # JSON list of glosses, in output order
PASS_SCORE_KEY = "asigner.pass_score"  # optional float chosen at training time
INFO_KEY = "asigner.info"  # optional JSON object: how much data the model was trained on


class OnnxRecogniser:
    def __init__(self, model_path: Path):
        # InferenceSession.run may be called from several threads at once. The server
        # does, so each call stays on its own thread: letting every call
        # spread over all the cores makes them fight for them (a third fewer
        # predictions a second with four callers on four cores).
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        self._session = ort.InferenceSession(
            str(model_path), options, providers=["CPUExecutionProvider"]
        )
        metadata = self._session.get_modelmeta().custom_metadata_map
        if LABELS_KEY not in metadata:
            raise ValueError(f"{model_path} carries no labels; export it with ml/train.py")
        self.labels: list[str] = json.loads(metadata[LABELS_KEY])
        self.pass_score: float | None = (
            float(metadata[PASS_SCORE_KEY]) if PASS_SCORE_KEY in metadata else None
        )
        # clips, signers, top1, test_clips, untested_signs, trained_at. Shown to
        # learners so a model trained on very little is visibly weak.
        self.info: dict | None = json.loads(metadata[INFO_KEY]) if INFO_KEY in metadata else None
        model_input = self._session.get_inputs()[0]
        if len(model_input.shape) != 3 or model_input.shape[-1] != NORMALISED_SIZE:
            raise ValueError(f"model must accept {NORMALISED_SIZE} features including presence flags; "
                             "retrain and re-export it with ml/train.py")
        length = model_input.shape[1]
        if isinstance(length, int) and length != CLIP_FRAMES:  # it would load, and then fail at every attempt
            raise ValueError(f"model takes clips of {length} frames, not {CLIP_FRAMES}; "
                             "retrain and re-export it with ml/train.py")
        self._input = model_input.name
        outputs = self._session.get_outputs()[0].shape[-1]
        if isinstance(outputs, int) and outputs != len(self.labels):
            raise ValueError(f"model has {outputs} outputs but {len(self.labels)} labels")

    def predict(self, frames: np.ndarray) -> np.ndarray:
        frames = np.asarray(frames, dtype=np.float32)
        if frames.ndim != 2 or frames.shape[1] != NORMALISED_SIZE or len(frames) == 0:
            raise ValueError(f"expected (time, {NORMALISED_SIZE}) frames, got {frames.shape}")
        clip = resample(frames, CLIP_FRAMES)[None]
        logits = self._session.run(None, {self._input: clip})[0][0].astype(np.float64)
        exp = np.exp(logits - logits.max())
        return exp / exp.sum()


@lru_cache(maxsize=2)
def _load(path: str, version: tuple[int, ...]) -> OnnxRecogniser | None:
    """Remembers a failure as well as a model: this is asked for by every
    connection and readiness check, and a bad file does not get better by itself."""
    try:
        return OnnxRecogniser(Path(path))
    except Exception as exc:  # onnxruntime raises its own types for corrupt files
        logger.warning(
            "Ignoring the sign model at %s, so nothing is scored or translated until it is replaced: %s", path, exc
        )
        return None


# lru_cache lets everybody who asks before the first is done load the file too: after a start or with
# a new file that was up to 40 copies at once, and 300 MB that the process then kept.
_loading = threading.Lock()
# Where there has been a file. One that was never there is said when the server starts (Settings).
_seen: set[str] = set()


def load_recogniser(model_path: str) -> OnnxRecogniser | None:
    """The model at `model_path`, or None if there is no usable model.

    Reloads when the file changes, so a retrained model is picked up by the
    next connection without a restart. A file that cannot be used (for example
    one trained before the feature layout changed) is reported in the log and
    treated as no model, so practice says scoring is unavailable instead of
    the connection failing, and is not tried again until it changes.
    """
    path = Path(model_path)
    if not path.is_file():
        with _loading:
            if model_path in _seen:
                _seen.remove(model_path)
                logger.warning("There is no sign model at %s any more, so nothing is scored or translated.", path)
        return None
    stat = path.stat()
    # The change time as well: it moves when only the permissions are put right,
    # and when a file is replaced by one with the same modification time.
    with _loading:
        _seen.add(model_path)
        return _load(str(path), (stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size))
