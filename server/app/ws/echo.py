import asyncio

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect

from app.recognition.features import FRAME_BYTES
from app.ws.session import socket_user

router = APIRouter()


@router.websocket("/ws/echo")
async def echo(ws: WebSocket, user_id: int | None = Depends(socket_user)):
    """Plumbing check: counts landmark frames and reports their size."""
    if user_id is None:
        return
    frames = 0
    try:
        while True:
            await asyncio.sleep(0)  # receiving a queued message does not yield, so a flood would starve others
            data = await ws.receive_bytes()
            frames += max(1, len(data) // FRAME_BYTES)
            await ws.send_json({"frames": frames, "bytes": len(data)})
    except WebSocketDisconnect:
        pass
