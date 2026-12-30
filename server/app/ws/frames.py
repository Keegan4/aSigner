"""The frames in the messages of a live socket: one in each, or a few."""
import math

import numpy as np

from app.recognition.features import decode_group

# Seconds between two frames: what most cameras give, and the most that is taken for signing without a break.
USUAL_GAP = 1 / 30
LONGEST_GAP = 0.1


class Unpacker:
    """Takes the messages of one socket apart and says when each frame was taken.

    Timing decides what is recognised, but the frames of a group arrive at once.
    So they are spread over the time since the message before, or as from most
    cameras when that is long ago.
    """

    def __init__(self):
        self._before = -math.inf

    def frames(self, payload: bytes, at: float) -> list[tuple[float, np.ndarray]]:
        """(time, frame) for each frame of a message that arrived at `at`, oldest first. ValueError if it is malformed."""
        group = decode_group(payload)
        gap = (at - self._before) / len(group)
        if gap > LONGEST_GAP:
            gap = USUAL_GAP
        self._before = at
        return [(at - gap * (len(group) - 1 - i), frame) for i, frame in enumerate(group)]
