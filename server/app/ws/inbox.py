"""Notes when each message of a live socket arrived, also while the server is busy with an earlier one."""
import asyncio
from collections import deque
from collections.abc import Callable
from contextlib import suppress

from fastapi import WebSocket

# Enough for the longest wait for a sentence (TIMEOUT_SECONDS in
# app/services/sentence.py) at 30 messages a second, at most 3 KB each.
MAX_WAITING = 512


class Inbox:
    """Reads `ws` in a task of its own for as long as the `async with` block lasts.

    Timing decides what is recognised, and the server may be busy for a while:
    with a prediction, or with more sentences to write than it will put off.
    Without this, every frame signed meanwhile would seem to arrive in the
    instant it is done, and those signs would be lost. When more than
    MAX_WAITING messages wait, the oldest frame is dropped.
    """

    def __init__(self, ws: WebSocket, clock: Callable[[], float]):
        self._ws, self._clock = ws, clock
        self._waiting: deque[tuple[dict, float]] = deque()
        self._arrived = asyncio.Event()

    async def __aenter__(self) -> "Inbox":
        self._reader = asyncio.create_task(self._read())
        return self

    async def __aexit__(self, *_) -> None:
        self._reader.cancel()
        with suppress(asyncio.CancelledError):
            await self._reader

    async def next(self) -> tuple[dict, float]:
        """The next message and when it arrived. A disconnect comes last, after all that was sent before it."""
        while not self._waiting:
            if self._reader.done():
                self._reader.result()  # raises what stopped it, if anything did
                return {"type": "websocket.disconnect"}, self._clock()
            self._arrived.clear()
            await self._arrived.wait()
        return self._waiting.popleft()

    async def _read(self) -> None:
        try:
            while (message := await self._ws.receive())["type"] != "websocket.disconnect":
                self._waiting.append((message, self._clock()))
                if len(self._waiting) > MAX_WAITING:
                    self._drop()
                self._arrived.set()
                await asyncio.sleep(0)  # receiving a queued message does not yield
        finally:
            self._arrived.set()

    def _drop(self) -> None:
        """Forget the oldest frame. Commands are kept, unless nothing else is waiting."""
        frames = (i for i, (message, _) in enumerate(self._waiting) if message.get("bytes") is not None)
        del self._waiting[next(frames, 0)]
