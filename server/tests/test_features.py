import numpy as np
import pytest

from app.recognition.features import (
    FACE,
    COORDINATE_SIZE,
    FRAME_SIZE,
    LEFT_HAND,
    NORMALISED_SIZE,
    POSE,
    PRESENCE,
    RIGHT_HAND,
    decode,
    normalise,
)


def make_frame(seed: int = 0, right_hand: bool = True) -> np.ndarray:
    rng = np.random.default_rng(seed)
    frame = rng.uniform(0.2, 0.8, FRAME_SIZE).astype(np.float32)
    if not right_hand:
        frame[RIGHT_HAND:POSE] = 0
    return frame


def moved(frame: np.ndarray, scale: float, shift: float) -> np.ndarray:
    """The same pose, as if the signer stood elsewhere at a different distance."""
    out = frame.copy()
    out[:FACE] = frame[:FACE] * scale + shift
    return out


def test_layout_matches_the_browser():
    # web/src/lib/tracking/features.ts sends 256 floats per frame.
    assert (LEFT_HAND, RIGHT_HAND, POSE, FACE, FRAME_SIZE) == (0, 63, 126, 201, 256)


def test_decode_round_trip_and_validation():
    frame = make_frame()
    assert np.array_equal(decode(frame.tobytes()), frame)
    with pytest.raises(ValueError):
        decode(b"\x00" * 10)
    bad = frame.copy()
    bad[5] = np.nan
    with pytest.raises(ValueError):
        decode(bad.tobytes())


def test_normalise_ignores_position_and_distance():
    frame = make_frame()
    a = normalise(frame)
    b = normalise(moved(frame, scale=0.5, shift=0.13))
    assert a.shape == (NORMALISED_SIZE,)
    assert np.allclose(a, b, atol=1e-4)


def test_missing_parts_stay_zero():
    out = normalise(make_frame(right_hand=False))
    assert not out[63:126].any()  # right hand shape
    assert not out[189:252].any()  # right hand placement
    assert out[:63].any() and out[126:189].any()  # left hand still present

    empty = normalise(np.zeros(FRAME_SIZE, dtype=np.float32))
    assert not empty.any()
    assert np.isfinite(empty).all()


def test_presence_tracks_normalisation_validity():
    frame = make_frame(right_hand=False)
    assert normalise(frame).shape == (388,)
    np.testing.assert_array_equal(normalise(frame)[PRESENCE], [1, 0, 1, 0, 1, 1])
    # A detected but collapsed hand has placement, but no usable palm scale.
    frame[:63] = 0.5
    np.testing.assert_array_equal(normalise(frame)[PRESENCE], [0, 0, 1, 0, 1, 1])
    frame[POSE:FACE] = 0
    np.testing.assert_array_equal(normalise(frame)[PRESENCE], [0, 0, 0, 0, 0, 1])
    assert not normalise(frame)[:COORDINATE_SIZE - 55].any()


def test_neutral_face_is_ambiguous_but_valid_zero_hand_coordinates_are_not_missing():
    frame = make_frame()
    frame[FACE:] = 0
    out = normalise(frame)
    assert out[COORDINATE_SIZE + 5] == 0
    assert out[COORDINATE_SIZE] == 1
    assert not out[:3].any()  # wrist-relative wrist is zero despite a valid hand


def plainly_normalised(frame: np.ndarray) -> np.ndarray:
    """`normalise` as it was first written, one part after the other: what the installed model was trained on."""
    left, right = frame[LEFT_HAND:RIGHT_HAND].reshape(-1, 3), frame[RIGHT_HAND:POSE].reshape(-1, 3)
    pose = frame[POSE:FACE].reshape(-1, 3)
    centre = (pose[11] + pose[12]) / 2
    width = float(np.linalg.norm(pose[11, :2] - pose[12, :2]))

    def shape(hand):
        palm = float(np.linalg.norm(hand[9] - hand[0]))
        return (hand - hand[0]) / palm if palm >= 1e-6 else np.zeros_like(hand)

    def placed(points):
        return (points - centre) / width if width > 1e-6 and points.any() else np.zeros_like(points)

    parts = [shape(left), shape(right), placed(left), placed(right), placed(pose), frame[FACE:]]
    palms = [np.linalg.norm(hand[9] - hand[0]) >= 1e-6 for hand in (left, right)]
    body = width > 1e-6
    flags = [*palms, body and left.any(), body and right.any(), body, frame[FACE:].any()]
    return np.concatenate([*(part.ravel() for part in parts), flags]).astype(np.float32)


@pytest.mark.parametrize("collapsed", [False, True])
@pytest.mark.parametrize("missing", range(16))
def test_normalise_gives_exactly_the_numbers_the_model_was_trained_on(missing, collapsed):
    parts = [slice(LEFT_HAND, RIGHT_HAND), slice(RIGHT_HAND, POSE), slice(POSE, FACE), slice(FACE, FRAME_SIZE)]
    for seed in range(50):
        frame = make_frame(seed)
        if collapsed:  # every point of a part in one place
            frame[LEFT_HAND:FACE] = np.repeat(frame[LEFT_HAND:FACE:63], 63)[: FACE - LEFT_HAND]
        for i, part in enumerate(parts):
            if missing & 1 << i:
                frame[part] = 0
        np.testing.assert_array_equal(normalise(frame), plainly_normalised(frame))
