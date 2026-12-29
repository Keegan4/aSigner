from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session, sessionmaker

from app.core.db import get_db, get_session_factory
from app.models import User, now
from app.routes.deps import current_user, read_take, session_user_id
from app.services.account import count_rows, export
from app.services.clips import count_clips, delete_clips_for, get_clips_dir, signer_id
from app.services.sessions import signed_in_user

router = APIRouter(prefix="/api/me", tags=["me"])


@router.get("")
def read_me(user: User = Depends(current_user)):
    return {"id": user.id, "email": user.email, "name": user.name, "avatar_url": user.avatar_url}


@router.get("/stored")
def stored(
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
    clips_dir: Path = Depends(get_clips_dir),
):
    """What there is of the user: how many rows of each kind, and clips."""
    counts = count_rows(db, user.id)
    db.commit()  # hands the connection back before looking through the files
    clips = sum(count_clips(clips_dir, signer_id(user.id)).values())
    return {"id": user.id, "email": user.email, "name": user.name, "clips": clips, **counts}


@router.get("/export")
def download(
    user: User = Depends(current_user),
    sessions: sessionmaker[Session] = Depends(get_session_factory),
    clips_dir: Path = Depends(get_clips_dir),
):
    """Everything stored for the user as a JSON file, except the clips' frames."""
    clips = count_clips(clips_dir, signer_id(user.id))
    return StreamingResponse(
        export(sessions, user, clips),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="asigner-data-{now():%Y-%m-%d}.json"',
            "Cache-Control": "no-store",
        },
    )


@router.post("/export")
async def download_for(
    request: Request,
    user: User = Depends(current_user),
    sessions: sessionmaker[Session] = Depends(get_session_factory),
    clips_dir: Path = Depends(get_clips_dir),
):
    """The same, only for the user named in the body: `user=<id>`, as a form sends it.

    A page can send no X-User-Id with what the browser is to save by itself."""
    # Not a take, but read like one: never more of it than is allowed there.
    if await read_take(request) != f"user={user.id}".encode():
        raise HTTPException(409, "Somebody else has signed in")
    return await run_in_threadpool(download, user, sessions, clips_dir)


@router.delete("", status_code=204)
def delete_me(
    request: Request,
    user_id: int = Depends(session_user_id),
    db: Session = Depends(get_db),
    clips_dir: Path = Depends(get_clips_dir),
):
    """Remove the account and everything stored for it, including recorded clips.

    Asked again after the account is gone, because the first answer was lost, it says
    the same. No other account can be meant: ids are never used twice.

    Other sites cannot ask: the session cookie is SameSite=Lax, and browsers send a
    DELETE from another origin only if this server allows it, which it never does."""
    user = signed_in_user(db, request.session)
    if user is None and db.get(User, user_id) is not None:  # signed out, but the account is still there
        raise HTTPException(401, "Not signed in")
    db.commit()  # hands the connection back before looking through the files
    delete_clips_for(signer_id(user_id), clips_dir)
    if user is not None:
        db.delete(user)
        db.commit()
    # Once more for a clip that was being saved meanwhile; one saved later removes itself.
    delete_clips_for(signer_id(user_id), clips_dir)
    request.session.clear()
