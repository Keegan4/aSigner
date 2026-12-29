"""One plain line in the log for what is wrong with the server, however many requests it fails."""
import errno
import logging
import threading
import time
from collections import Counter

from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from app.core.config import get_settings

logger = logging.getLogger(__name__)

# While something stays wrong it is said again this often, so that it is not only far up in the log.
AGAIN_SECONDS = 3600.0

# A name of its own so tests can replace it.
clock = time.monotonic

# By kind of trouble: when it was last said, and how often it came since. Each server process has its own.
_said: dict[str, float] = {}
_since: Counter[str] = Counter()
_lock = threading.Lock()


def say(kind: str, message: str, *args) -> None:
    """Log a warning, unless one of its kind was logged within AGAIN_SECONDS."""
    with _lock:
        last = _said.get(kind)
        if last is not None and clock() - last < AGAIN_SECONDS:
            _since[kind] += 1
            return
        _said[kind] = clock()
        more = _since.pop(kind, 0)
    if more:
        message, args = message + " (%d more times since this was last logged)", (*args, more)
    logger.warning(message, *args)


def explain(exc: Exception) -> bool:
    """Say what is wrong if this comes from the server's own trouble. False for anything else, which needs its traceback."""
    if isinstance(exc, PoolTimeout):
        say(
            "pool",
            "Every database connection was in use for %g s, so requests are refused. DB_POOL_SIZE and "
            "DB_MAX_OVERFLOW set how many there are; docs/capacity.md says what they are enough for.",
            get_settings().db_pool_timeout,
        )
    elif isinstance(exc, OperationalError):
        # Not the exception's own text: that has the statement with the user's values in it.
        reason = str(exc.orig).partition("\n")[0]
        if getattr(exc.orig, "sqlstate", None) == "53100" or "disk is full" in reason:
            say("database disk", "The disk of the database is full, so nothing can be saved: %s", reason)
        else:
            say("database", "The database does not work or cannot be reached: %s", reason)
    elif isinstance(exc, OSError) and exc.errno in (errno.ENOSPC, errno.EDQUOT):
        say("disk", "The disk is full, so recorded clips cannot be saved: %s", exc)
    else:
        return False
    return True
