"""Where recorded training clips live on disk and who owns them.

Clips are .npz files under CLIPS_DIR, one folder per label, named
<signer>_<uuid>.npz. The HTTP side is in app/routes/clips.py.
"""
import os
import uuid
from pathlib import Path

import numpy as np

from app.core.config import get_settings
from app.models import User


def get_clips_dir() -> Path:
    return Path(get_settings().clips_dir)


def signer_id(user: User) -> str:
    """An opaque id: clips must not carry names or email addresses."""
    return f"u{user.id}"


def find_clips(clips_dir: Path, signer: str, take: str) -> list[Path]:
    """The signer's clip with this take id, whatever its label: none or one."""
    return list(clips_dir.glob(f"*/{signer}_{take}.npz"))


def write_clip(path: Path, frames: np.ndarray, label: str, signer: str, fps: float) -> None:
    """Moved into place when whole, so that nobody finds half a clip, and the same
    take arriving twice at once is still one file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_name(f"{path.stem}.{uuid.uuid4().hex}.part")  # not .npz: no clip yet
    try:
        with pending.open("wb") as file:
            np.savez_compressed(file, frames=frames, label=label, signer=signer, fps=np.float32(fps))
        os.replace(pending, path)
    except BaseException:
        pending.unlink(missing_ok=True)
        raise


def delete_clips_for(user: User, clips_dir: Path) -> int:
    """Remove every clip a user recorded. Called when their account is deleted,
    which also stops a reused user id (SQLite) inheriting someone else's clips."""
    if not clips_dir.is_dir():
        return 0
    paths = list(clips_dir.glob(f"*/{signer_id(user)}_*"))  # half-written ones too
    for path in paths:
        path.unlink(missing_ok=True)
    return len(paths)
