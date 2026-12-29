"""Where recorded training clips live on disk and who owns them.

Clips are .npz files under CLIPS_DIR, one folder per label, named
<signer>_<uuid>.npz. The HTTP side is in app/routes/clips.py.
"""
import os
import threading
import uuid
from pathlib import Path

import numpy as np

from app.core.config import get_settings


# Reading a folder gives Python's interpreter lock away at every file. Threads that do so at once
# spend their time passing it round: with 5,000 clips, 20 took 170 times as long as one, not 20.
_counting = threading.Lock()


def get_clips_dir() -> Path:
    return Path(get_settings().clips_dir)


def signer_id(user_id: int) -> str:
    """An opaque id: clips must not carry names or email addresses."""
    return f"u{user_id}"


def count_clips(clips_dir: Path, signer: str) -> dict[str, int]:
    """How many clips the signer has for each label, without the labels that have none."""
    if not clips_dir.is_dir():
        return {}
    with _counting:
        counts = {
            folder.name: sum(1 for _ in folder.glob(f"{signer}_*.npz"))
            for folder in clips_dir.iterdir()
            if folder.is_dir()
        }
    return {label: n for label, n in counts.items() if n}


def count_clips_of(clips_dir: Path, signer: str, label: str) -> int:
    with _counting:
        return sum(1 for _ in (clips_dir / label).glob(f"{signer}_*.npz"))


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


def delete_clips_for(signer: str, clips_dir: Path) -> None:
    """Remove every clip a user recorded. Called when their account is deleted."""
    for path in clips_dir.glob(f"*/{signer}_*"):  # half-written ones too
        path.unlink(missing_ok=True)
