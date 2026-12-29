"""Writes the sentences of a live socket in the background, so that signing can go on."""
import asyncio
from collections import deque
from collections.abc import Awaitable, Callable
from types import TracebackType

# Sentences finished but not yet written, one being written included. Signing
# has to outrun the sentence model this many times over before anyone waits.
MAX_PENDING = 4

Write = Callable[[int, list[str]], Awaitable[None]]
Keep = Callable[[list[str]], None]


class SentenceWriter:
    """Calls `write(number, glosses)` for one sentence at a time, in the order they ended.

    It works for as long as the `async with` block lasts and then finishes what
    is left, so a sentence is stored even if its signer has gone. When the
    handler is cancelled (the server is stopping), `write` is cancelled too, and
    `keep(glosses)` is called at once for each sentence it had not begun.
    """

    def __init__(self, write: Write, keep: Keep):
        self._write, self._keep = write, keep
        self._not_begun: deque[list[str]] = deque()
        # One more is in hand, outside the queue.
        self._queue: asyncio.Queue[tuple[int, list[str]] | None] = asyncio.Queue(MAX_PENDING - 1)
        self._count = 0

    async def __aenter__(self) -> "SentenceWriter":
        self._task = asyncio.create_task(self._run())
        return self

    async def __aexit__(
        self, kind: type[BaseException] | None, _error: BaseException | None, _trace: TracebackType | None
    ) -> None:
        if kind is asyncio.CancelledError:
            self._task.cancel()
            return
        try:
            await self._put(None)
            await self._task
        finally:
            self._task.cancel()  # does nothing unless this was cancelled while waiting

    def next_number(self) -> int:
        """What the next sentence will be called. Counts from 1 on each socket."""
        self._count += 1
        return self._count

    async def add(self, number: int, glosses: list[str]) -> None:
        """Hand over a finished sentence. Waits only while MAX_PENDING others are unwritten."""
        self._not_begun.append(glosses)
        await self._put((number, glosses))

    def check(self) -> None:
        """Raise what stopped the writing, if anything did, so that the socket does not go on without it."""
        if self._task.done():
            self._task.result()

    async def _put(self, item: tuple[int, list[str]] | None) -> None:
        put = asyncio.ensure_future(self._queue.put(item))
        try:
            await asyncio.wait((put, self._task), return_when=asyncio.FIRST_COMPLETED)
        finally:
            put.cancel()  # does nothing once it is in the queue
        self.check()

    async def _run(self) -> None:
        try:
            while (item := await self._queue.get()) is not None:
                self._not_begun.popleft()
                await self._write(*item)
        except asyncio.CancelledError:
            for glosses in self._not_begun:
                self._keep(glosses)
            raise
