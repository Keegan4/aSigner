"""Training-clip collection (handoff task T1).

A clip is a short run of raw landmark frames with the sign it shows. Clips are
written under CLIPS_DIR as one .npz each and read by the training code in ml/.
No video is involved at any point.
"""
import re
import uuid
from pathlib import Path

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_db
from app.models import Sign, User
from app.recognition.features import IDLE_LABEL, decode_take
from app.routes.deps import TAKE_ROUTE_MAX_BODY, TakeId, current_user, read_take
from app.services.clips import count_clips, count_clips_of, find_clips, get_clips_dir, signer_id, write_clip

router = APIRouter(prefix="/api/clips", tags=["clips"])

_SAFE = re.compile(r"[A-Za-z0-9_-]+")


@router.post("", status_code=201, max_body_size=TAKE_ROUTE_MAX_BODY)
async def save_clip(
    request: Request,
    label: str = Query(max_length=80),
    fps: float = Query(gt=0, le=120),
    take: TakeId | None = None,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    clips_dir: Path = Depends(get_clips_dir),
):
    """Store one clip. The body is the raw frames back to back, 1024 bytes each.

    With a `take` id this user has sent before, the first clip is the answer and
    nothing is stored. Pages from before there were ids send none."""
    body = await read_take(request)
    return await run_in_threadpool(_store_clip, db, clips_dir, user.id, label, fps, body, take)


def _store_clip(
    db: Session, clips_dir: Path, user_id: int, label: str, fps: float, body: bytes, take: str | None
) -> dict:
    """The blocking part of save_clip: check the label, then compress and write the file."""
    signer = signer_id(user_id)
    for path in find_clips(clips_dir, signer, take) if take else ():
        with np.load(path) as clip:
            return {"id": path.stem, "label": path.parent.name, "frames": len(clip["frames"])}
    known = label == IDLE_LABEL or (
        _SAFE.fullmatch(label) and db.scalar(select(Sign).where(Sign.gloss == label)) is not None
    )
    if not known:
        raise HTTPException(404, "Unknown sign.")
    db.commit()  # gives the connection back: the folder may be slow, or being read for somebody else
    try:
        frames = decode_take(body)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    if count_clips_of(clips_dir, signer, label) >= get_settings().max_clips_per_sign:
        raise HTTPException(429, "There are too many clips of this sign already.")
    clip_id = f"{signer}_{take or uuid.uuid4().hex}"
    path = clips_dir / label / f"{clip_id}.npz"
    write_clip(path, frames, label, signer, fps)
    # Deleting an account removes its clips last. If it was gone before this one was
    # written, that may have been too early to find it, so it is removed here.
    db.commit()
    if db.scalar(select(User.id).where(User.id == user_id)) is None:
        path.unlink(missing_ok=True)
        raise HTTPException(401, "Not signed in")
    return {"id": clip_id, "label": label, "frames": len(frames)}


@router.get("/counts")
def clip_counts(user: User = Depends(current_user), clips_dir: Path = Depends(get_clips_dir)):
    """How many clips this user has recorded for each sign."""
    return count_clips(clips_dir, signer_id(user.id))


@router.delete("", status_code=204)
def discard_clip(
    take: TakeId, user: User = Depends(current_user), clips_dir: Path = Depends(get_clips_dir)
):
    """Make sure that the user's clip with this `take` id is not kept, whether or not it ever arrived."""
    for path in find_clips(clips_dir, signer_id(user.id), take):
        path.unlink(missing_ok=True)


@router.delete("/{label}/{clip_id}", status_code=204)
def delete_clip(
    label: str,
    clip_id: str,
    user: User = Depends(current_user),
    clips_dir: Path = Depends(get_clips_dir),
):
    """Remove one of the user's own clips, for undoing a bad take."""
    owned = clip_id.startswith(f"{signer_id(user.id)}_")
    if not (owned and _SAFE.fullmatch(label) and _SAFE.fullmatch(clip_id)):
        raise HTTPException(404, "Clip not found.")
    path = clips_dir / label / f"{clip_id}.npz"
    if not path.is_file():
        raise HTTPException(404, "Clip not found.")
    path.unlink()
