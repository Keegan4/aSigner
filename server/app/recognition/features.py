"""Decode and normalise landmark frames.

This is the only normaliser: the live server and the training code in ml/
both import it, so model inputs cannot drift between training and serving.
The raw layout must match web/src/lib/tracking/features.ts.
"""
import math

import numpy as np

HAND_POINTS = 21
POSE_POINTS = 25
BLENDSHAPES = 52

LEFT_HAND = 0
RIGHT_HAND = LEFT_HAND + HAND_POINTS * 3
POSE = RIGHT_HAND + HAND_POINTS * 3
FACE = POSE + POSE_POINTS * 3
HEAD = FACE + BLENDSHAPES
FRAME_SIZE = HEAD + 3  # 256 float32 values, 1024 bytes

# Normalised coordinates: hand shapes, hand placements, pose, face/head.
# The appended flags follow the same six-part order.
PART_WIDTHS = (63, 63, 63, 63, 75, 55)
_OFFSETS = np.cumsum((0, *PART_WIDTHS))
NORMALISED_PARTS = tuple(slice(int(a), int(b)) for a, b in zip(_OFFSETS[:-1], _OFFSETS[1:]))
COORDINATE_SIZE = int(_OFFSETS[-1])  # 382
PRESENCE = slice(COORDINATE_SIZE, COORDINATE_SIZE + len(PART_WIDTHS))
NORMALISED_SIZE = PRESENCE.stop  # 388, including six inferred validity flags
# Shape and placement for each hand, then pose and face/head.
REGION_PARTS = ((0, 2), (1, 3), (4,), (5,))

# The label for "not signing": hands at rest or moving between signs. It is a
# model class, not a Sign row, so it never appears in lessons.
IDLE_LABEL = "_idle"

# Every clip is resampled to this many frames before it reaches the model.
CLIP_FRAMES = 32

# How much signing the model is shown at a time, everywhere: the translator's
# window, the length training cuts every clip to (ml/data.py), and the length of
# a take on /record or /train and a practice attempt (CLIP_SECONDS in
# web/src/lib/tracking/features.ts, which must match).
WINDOW_SECONDS = 1.0

_L_SHOULDER, _R_SHOULDER = 11, 12
_WRIST, _MIDDLE_KNUCKLE = 0, 9
_EPS = 1e-6


# Nothing the tracker says comes near it: the largest value in 565 recorded clips is 4. Finite is not
# enough, because from 1e31 on the model's own sums overflow, and it answers with no number at all.
MAX_VALUE = 1000.0


def _plausible(frames: np.ndarray) -> bool:
    return bool(np.abs(frames).max() <= MAX_VALUE)  # false for NaN as well


def decode(payload: bytes) -> np.ndarray:
    """Turn one WebSocket message into a raw frame, rejecting malformed input."""
    if len(payload) != FRAME_SIZE * 4:
        raise ValueError(f"expected {FRAME_SIZE * 4} bytes, got {len(payload)}")
    frame = np.frombuffer(payload, dtype="<f4")
    if not _plausible(frame):
        raise ValueError("frame contains values that no landmark has")
    return frame


# Raw frames back to back, FRAME_BYTES each: a few in one message of a live socket, or a recorded take
# (/record or /train).
FRAME_BYTES = FRAME_SIZE * 4
# Not less than GROUP in web/src/lib/reconnect.ts. --ws-max-size in the Dockerfile has to let it through.
GROUP_MAX_FRAMES = 3
TAKE_MIN_FRAMES = 5
TAKE_MAX_FRAMES = 300
TAKE_MAX_BYTES = TAKE_MAX_FRAMES * FRAME_BYTES


def decode_group(payload: bytes) -> np.ndarray:
    """Turn one message with one or a few frames into a (frames, FRAME_SIZE) array, rejecting malformed input."""
    count, remainder = divmod(len(payload), FRAME_BYTES)
    if remainder or not 1 <= count <= GROUP_MAX_FRAMES:
        raise ValueError(f"expected 1-{GROUP_MAX_FRAMES} frames of {FRAME_BYTES} bytes each, got {len(payload)} bytes")
    frames = np.frombuffer(payload, dtype="<f4").reshape(count, FRAME_SIZE)
    if not _plausible(frames):
        raise ValueError("frame contains values that no landmark has")
    return frames


def decode_take(body: bytes) -> np.ndarray:
    """Turn an uploaded take into a (frames, FRAME_SIZE) array, rejecting malformed input."""
    count, remainder = divmod(len(body), FRAME_BYTES)
    if remainder or not TAKE_MIN_FRAMES <= count <= TAKE_MAX_FRAMES:
        raise ValueError(
            f"Expected {TAKE_MIN_FRAMES}-{TAKE_MAX_FRAMES} frames of {FRAME_BYTES} bytes each."
        )
    frames = np.frombuffer(body, dtype="<f4").reshape(count, FRAME_SIZE)
    if not _plausible(frames):
        raise ValueError("Take contains values that no landmark has.")
    return frames


def normalise(frame: np.ndarray) -> np.ndarray:
    """Make a raw frame independent of where and how large the signer appears.

    Body and hand placement are measured from the midpoint of the shoulders in
    units of shoulder width. Hand shape is measured from the wrist in units of
    palm length. Missing coordinates stay zero. Six appended flags distinguish
    usable parts from missing/degenerate observations before normalisation.
    An all-zero face/head cannot distinguish a neutral face from missing data.

    Runs for every frame of everybody who signs, so it makes few calls to numpy:
    written the obvious way it was the largest part of a busy server's work
    (docs/capacity.md). tests/test_features.py has that version, to compare with.
    """
    points = frame[:FACE].reshape(-1, 3)
    hands = points[:HAND_POINTS], points[HAND_POINTS : 2 * HAND_POINTS]
    pose = points[2 * HAND_POINTS :]
    seen = [np.count_nonzero(hand) > 0 for hand in hands]
    out = np.zeros(NORMALISED_SIZE, dtype=np.float32)
    flags = out[PRESENCE]

    for i, hand in enumerate(hands):
        if seen[i] and (palm := _length(hand[_MIDDLE_KNUCKLE] - hand[_WRIST])) >= _EPS:
            out[NORMALISED_PARTS[i]] = ((hand - hand[_WRIST]) / palm).ravel()
            flags[i] = 1

    width = _length(pose[_L_SHOULDER, :2] - pose[_R_SHOULDER, :2])
    if width > _EPS:
        body = (points - (pose[_L_SHOULDER] + pose[_R_SHOULDER]) / 2) / width
        placed = body[:HAND_POINTS], body[HAND_POINTS : 2 * HAND_POINTS], body[2 * HAND_POINTS :]
        for i, there in enumerate((*seen, True), start=2):
            if there:
                out[NORMALISED_PARTS[i]] = placed[i - 2].ravel()
                flags[i] = 1

    face = frame[FACE:]
    out[NORMALISED_PARTS[5]] = face
    flags[5] = np.count_nonzero(face) > 0
    return out


def _length(vector: np.ndarray) -> float:
    return math.sqrt(vector.dot(vector))


def resample(frames: np.ndarray, count: int = CLIP_FRAMES) -> np.ndarray:
    """Pick `count` frames evenly across a clip of any length, oldest first.

    Frames are selected, not blended: averaging a frame where a hand was
    missing (zeros) with one where it was present would invent a hand halfway
    to the origin.
    """
    index = np.rint(np.linspace(0, len(frames) - 1, count)).astype(int)
    return np.ascontiguousarray(frames[index], dtype=np.float32)
