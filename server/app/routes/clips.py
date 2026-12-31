"""Training-clip collection (handoff task T1).

A clip is a short run of raw landmark frames with the sign it shows. Clips are
written under CLIPS_DIR as one .npz each and read by the training code in ml/.
No video is involved at any point.
"""
import re
import uuid
from contextlib import suppress
from pathlib import Path

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_db
from app.models import Sign, User
from app.recognition.features import IDLE_LABEL, decode_take
from app.routes.deps import TAKE_ROUTE_MAX_BODY, TakeId, current_user, on_clip_thread, read_take, uses_clips
from app.services import discarded
from app.services.clips import (
    count_clips,
    count_clips_of,
    delete_clips_of,
    find_clips,
    get_clips_dir,
    list_clips,
    list_unseen,
    read_frames,
    signer_id,
    write_clip,
)

router = APIRouter(prefix="/api/clips", tags=["clips"])

# What a label or clip id may be before it becomes part of a path: nothing that leads out of
# the folder or means something in a pattern, and no longer than a file name can be.
_SAFE = re.compile(r"[A-Za-z0-9_-]{1,80}")
# Where a page of clips begins: the time and id of the last one before it.
_CURSOR = re.compile(r"([0-9]{1,20})-([A-Za-z0-9_-]{1,80})")

MAX_PAGE = 100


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
    return await on_clip_thread(_store_clip, db, clips_dir, user.id, label, fps, body, take)


def _store_clip(
    db: Session, clips_dir: Path, user_id: int, label: str, fps: float, body: bytes, take: str | None
) -> dict:
    """The blocking part of save_clip: check the label, then compress and write the file."""
    signer = signer_id(user_id)
    if discarded.was_discarded(signer, take):
        raise HTTPException(410, "This take was discarded.")
    for path in find_clips(clips_dir, signer, take) if take else ():
        with suppress(FileNotFoundError):  # discarded since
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
    try:
        write_clip(path, frames, label, signer, fps)
    except FileNotFoundError as e:  # only deleting the account takes one that is half written
        raise HTTPException(401, "Not signed in") from e
    # Deleting an account removes its clips last. If it was gone before this one was
    # written, that may have been too early to find it, so it is removed here.
    db.commit()
    if db.scalar(select(User.id).where(User.id == user_id)) is None:
        path.unlink(missing_ok=True)
        raise HTTPException(401, "Not signed in")
    if discarded.was_discarded(signer, take):  # while it was being written
        path.unlink(missing_ok=True)
        raise HTTPException(410, "This take was discarded.")
    return {"id": clip_id, "label": label, "frames": len(frames)}


@router.get("/counts")
@uses_clips
def clip_counts(user: User = Depends(current_user), clips_dir: Path = Depends(get_clips_dir)):
    """How many clips this user has recorded for each sign."""
    return count_clips(clips_dir, signer_id(user.id))


@router.get("")
@uses_clips
def own_clips(
    label: str,
    limit: int = Query(default=MAX_PAGE, ge=1, le=MAX_PAGE),
    before: str | None = None,
    user: User = Depends(current_user),
    clips_dir: Path = Depends(get_clips_dir),
):
    """The user's clips of one sign, newest first. For the next page, pass `next` as `before`; it is null at the end."""
    if not _SAFE.fullmatch(label):
        raise HTTPException(404, "Unknown sign.")
    cursor = None
    if before is not None:
        match = _CURSOR.fullmatch(before)
        if match is None:
            raise HTTPException(422, "Not a place in the list.")
        cursor = (int(match[1]), match[2])
    clips, after = list_clips(clips_dir, signer_id(user.id), label, limit, cursor)
    return {"clips": clips, "next": after and f"{after[0]}-{after[1]}"}


@router.get("/unseen")
@uses_clips
def unseen_clips(
    label: str,
    user: User = Depends(current_user),
    clips_dir: Path = Depends(get_clips_dir),
):
    """Those of the user's clips of one sign in which no hand was seen for more than half of the time,
    newest first. None of "No sign", where hands may be out of view."""
    if not _SAFE.fullmatch(label):
        raise HTTPException(404, "Unknown sign.")
    if label == IDLE_LABEL:
        return []
    return list_unseen(clips_dir, signer_id(user.id), label, get_settings().max_clips_per_sign)


@router.get("/{label}/{clip_id}")
@uses_clips
def clip_frames(
    label: str,
    clip_id: str,
    user: User = Depends(current_user),
    clips_dir: Path = Depends(get_clips_dir),
):
    """The raw frames of one of the user's own clips, as they were uploaded."""
    try:
        frames = read_frames(_own_clip(clips_dir, user, label, clip_id))
    except FileNotFoundError as e:
        raise HTTPException(404, "Clip not found.") from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    return Response(frames, media_type="application/octet-stream", headers={"Cache-Control": "no-store"})


@router.delete("", status_code=204)
@uses_clips
def discard_clips(
    take: TakeId | None = None,
    label: str | None = None,
    user: User = Depends(current_user),
    clips_dir: Path = Depends(get_clips_dir),
):
    """Make sure that none of these clips of the user are kept, whether or not there are any:
    the one with this `take` id, which may never have arrived, or all of one sign."""
    if (take is None) == (label is None):
        raise HTTPException(422, "Say which clips: by take or by label.")
    if take is not None:
        discarded.note(signer_id(user.id), take)  # it may still be on its way, or be being written
        for path in find_clips(clips_dir, signer_id(user.id), take):
            path.unlink(missing_ok=True)
    elif _SAFE.fullmatch(label):
        delete_clips_of(clips_dir, signer_id(user.id), label)
    else:
        raise HTTPException(404, "Unknown sign.")


@router.delete("/{label}/{clip_id}", status_code=204)
@uses_clips
def delete_clip(
    label: str,
    clip_id: str,
    user: User = Depends(current_user),
    clips_dir: Path = Depends(get_clips_dir),
):
    """Remove one of the user's own clips."""
    try:
        _own_clip(clips_dir, user, label, clip_id).unlink()
    except FileNotFoundError as e:
        raise HTTPException(404, "Clip not found.") from e


def _own_clip(clips_dir: Path, user: User, label: str, clip_id: str) -> Path:
    """Where the user's clip would be; 404 for anything that cannot be one of theirs."""
    owned = clip_id.startswith(f"{signer_id(user.id)}_")
    if not (owned and _SAFE.fullmatch(label) and _SAFE.fullmatch(clip_id)):
        raise HTTPException(404, "Clip not found.")
    return clips_dir / label / f"{clip_id}.npz"
