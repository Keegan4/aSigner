import asyncio
import json

import pytest

from app.ws import inbox as inbox_module
from app.ws.inbox import Inbox

GONE = {"type": "websocket.disconnect"}


def binary(n: int) -> dict:
    return {"type": "websocket.receive", "bytes": bytes([n])}


def text(kind: str) -> dict:
    return {"type": "websocket.receive", "text": json.dumps({"type": kind})}


class FakeSocket:
    """Gives out `messages`, then waits for ever, as a quiet client does. An exception is raised."""

    def __init__(self, *messages):
        self.messages = list(messages)

    async def receive(self):
        if not self.messages:
            await asyncio.Event().wait()
        message = self.messages.pop(0)
        if isinstance(message, Exception):
            raise message
        return message


def run(socket, use):
    """Runs `use(inbox)` and checks that nothing is still running afterwards."""

    async def main():
        ticks = iter(range(10_000))
        try:
            async with Inbox(socket, lambda: next(ticks)) as inbox:
                return await asyncio.wait_for(use(inbox), 5)
        finally:
            assert asyncio.all_tasks() == {asyncio.current_task()}

    return asyncio.run(main())


async def until_read(socket):
    while socket.messages:
        await asyncio.sleep(0)
    await asyncio.sleep(0)


def test_messages_keep_their_order_and_arrival_time():
    socket = FakeSocket(binary(0), text("flush"), binary(1), GONE)

    async def use(inbox):
        await until_read(socket)  # all arrived before the first is asked for
        return [await inbox.next() for _ in range(5)]

    *messages, first_end, second_end = run(socket, use)
    assert messages == [(binary(0), 0), (text("flush"), 1), (binary(1), 2)]
    assert first_end[0]["type"] == second_end[0]["type"] == "websocket.disconnect"


def test_the_oldest_frames_go_first_when_too_many_wait(monkeypatch):
    monkeypatch.setattr(inbox_module, "MAX_WAITING", 3)
    socket = FakeSocket(text("flush"), *(binary(n) for n in range(6)), GONE)

    async def use(inbox):
        await until_read(socket)
        return [await inbox.next() for _ in range(3)]

    assert run(socket, use) == [(text("flush"), 0), (binary(4), 5), (binary(5), 6)]


def test_a_flood_of_commands_is_bounded_too(monkeypatch):
    monkeypatch.setattr(inbox_module, "MAX_WAITING", 3)
    socket = FakeSocket(*(text(str(n)) for n in range(50)))

    async def use(inbox):
        await until_read(socket)
        return len(inbox._waiting)

    assert run(socket, use) == 3


def test_the_reader_stops_with_the_socket_quiet_or_the_handler_failing():
    async def nothing(inbox):
        await asyncio.sleep(0)

    async def fails(inbox):
        raise ValueError("handler")

    run(FakeSocket(), nothing)
    with pytest.raises(ValueError, match="handler"):
        run(FakeSocket(), fails)


def test_an_error_while_reading_reaches_the_handler():
    with pytest.raises(RuntimeError, match="broken"):
        run(FakeSocket(RuntimeError("broken")), lambda inbox: inbox.next())
