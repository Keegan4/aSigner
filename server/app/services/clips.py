"""Where recorded training clips live on disk and who owns them.

Clips are .npz files under CLIPS_DIR, one folder per label, named
<signer>_<uuid>.npz. The HTTP side is in app/routes/clips.py.
"""
import heapq
import os
import threading
import uuid
import zipfile
from datetime import datetime, timezone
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


def list_clips(
    clips_dir: Path, signer: str, label: str, limit: int, before: tuple[int, str] | None = None
) -> tuple[list[dict], tuple[int, str] | None]:
    """The signer's clips of one label, newest first, and where the next page begins (None at the end).

    The time is the file's own: nothing inside a clip says when it was made. Only
    the clips of this page are opened, and of those only the lengths are read.
    """
    found = []  # (time, id)
    try:
        with os.scandir(clips_dir / label) as files:
            for file in files:
                if file.name.startswith(f"{signer}_") and file.name.endswith(".npz"):
                    try:
                        found.append((file.stat().st_mtime_ns, file.name.removesuffix(".npz")))
                    except FileNotFoundError:
                        continue  # deleted since
    except (FileNotFoundError, NotADirectoryError):
        return [], None
    if before is not None:
        found = [clip for clip in found if clip < before]
    page = heapq.nlargest(limit, found)
    clips = [
        {
            "id": clip_id,
            "saved_at": datetime.fromtimestamp(at / 1e9, timezone.utc),
            **_length(clips_dir / label / f"{clip_id}.npz"),
        }
        for at, clip_id in page
    ]
    return clips, page[-1] if len(found) > limit else None


def _length(path: Path) -> dict:
    """The number of frames and the rate, without unpacking the frames; null in a file that is damaged or gone."""
    try:
        with zipfile.ZipFile(path) as clip:
            with clip.open("frames.npy") as frames:
                np.lib.format.read_magic(frames)
                (count, _), _, _ = np.lib.format.read_array_header_1_0(frames)
            with clip.open("fps.npy") as fps:
                return {"frames": count, "fps": float(np.lib.format.read_array(fps))}
    except Exception:  # numpy and zipfile raise many kinds for a damaged file, and it must not hide the others
        return {"frames": None, "fps": None}


def read_frames(path: Path) -> bytes:
    """The clip's raw frames back to back, as they were uploaded. ValueError if it is damaged."""
    try:
        with np.load(path) as clip:
            return clip["frames"].astype("<f4").tobytes()
    except FileNotFoundError:
        raise
    except Exception as e:  # as in _length
        raise ValueError("The clip cannot be read.") from e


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


def delete_clips_of(clips_dir: Path, signer: str, label: str) -> None:
    """Remove every clip the signer has of one label."""
    for path in (clips_dir / label).glob(f"{signer}_*.npz"):
        path.unlink(missing_ok=True)


def delete_clips_for(signer: str, clips_dir: Path) -> None:
    """Remove every clip a user recorded. Called when their account is deleted."""
    for path in clips_dir.glob(f"*/{signer}_*"):  # half-written ones too
        path.unlink(missing_ok=True)
