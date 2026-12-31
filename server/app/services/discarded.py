"""Which takes their owners have discarded lately, on /record and /train.

An upload that the browser gave up on may still be on its way, and be stored after the take was
discarded. So a take that was discarded is not stored any more, whenever it comes. This is only in
the server's memory, for as long as an upload could take: each server process has its own.
"""
import threading
import time
from collections import OrderedDict

# Well beyond the minute that the browser gives an upload (UPLOAD_TIMEOUT_MS in web/src/lib/request.ts).
KEPT_SECONDS = 15 * 60
# So that a stuck script cannot fill the memory. The oldest go first.
MAX_KEPT = 10_000

_lock = threading.Lock()
_at: OrderedDict[tuple[str, str], float] = OrderedDict()


def note(owner: str, take: str) -> None:
    """To be called before the take is looked for and deleted: whoever stores one asks again afterwards."""
    now = time.monotonic()
    with _lock:
        _at.pop((owner, take), None)
        _at[owner, take] = now
        while len(_at) > MAX_KEPT or now - next(iter(_at.values())) > KEPT_SECONDS:
            _at.popitem(last=False)


def was_discarded(owner: str, take: str | None) -> bool:
    with _lock:
        at = _at.get((owner, take)) if take else None
    return at is not None and time.monotonic() - at <= KEPT_SECONDS
