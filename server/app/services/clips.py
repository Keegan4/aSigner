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
from app.recognition.features import LEFT_HAND, POSE


# Reading a folder gives Python's interpreter lock away at every file. Threads that do so at once
# spend their time passing it round: with 5,000 clips, 20 took 170 times as long as one, not 20.
# The page of one sign's clips is the same, with half as many a second when eight are asked for at once.
_reading = threading.Lock()


def get_clips_dir() -> Path:
    return Path(get_settings().clips_dir)


def signer_id(user_id: int) -> str:
    """An opaque id: clips must not carry names or email addresses."""
    return f"u{user_id}"


def count_clips(clips_dir: Path, signer: str) -> dict[str, int]:
    """How many clips the signer has for each label, without the labels that have none."""
    if not clips_dir.is_dir():
        return {}
    with _reading:
        counts = {
            folder.name: sum(1 for _ in folder.glob(f"{signer}_*.npz"))
            for folder in clips_dir.iterdir()
            if folder.is_dir()
        }
    return {label: n for label, n in counts.items() if n}


def count_clips_of(clips_dir: Path, signer: str, label: str) -> int:
    with _reading:
        return sum(1 for _ in (clips_dir / label).glob(f"{signer}_*.npz"))


def list_clips(
    clips_dir: Path, signer: str, label: str, limit: int, before: tuple[int, str] | None = None
) -> tuple[list[dict], tuple[int, str] | None]:
    """The signer's clips of one label, newest first, and where the next page begins (None at the end).

    The time is the file's own: nothing inside a clip says when it was made. Only
    the clips of this page are opened, and of those only the lengths are read.
    """
    folder = clips_dir / label
    with _reading:
        found = _dated(folder, signer)
        if before is not None:
            found = [clip for clip in found if clip < before]
        page = heapq.nlargest(limit, found)
        lengths = [_length(folder / f"{clip_id}.npz") for _, clip_id in page]
    clips = [
        {"id": clip_id, "saved_at": datetime.fromtimestamp(at / 1e9, timezone.utc), **length}
        for (at, clip_id), length in zip(page, lengths)
    ]
    return clips, page[-1] if len(found) > limit else None


def _dated(folder: Path, signer: str) -> list[tuple[int, str]]:
    """The time and id of each of the signer's clips in a folder. Called with `_reading` held."""
    found = []
    for path in folder.glob(f"{signer}_*.npz"):
        try:
            found.append((path.stat().st_mtime_ns, path.stem))
        except FileNotFoundError:
            continue  # deleted since
    return found


# The share of a clip's frames with a hand in them below which it is worth another look. Not higher: leaving out
# those below 0.75 made a trained model worse. Must match MOSTLY_SEEN in web/src/lib/takes.ts.
MOSTLY_SEEN = 0.5


def list_unseen(clips_dir: Path, signer: str, label: str, limit: int) -> list[dict]:
    """Those of the signer's newest `limit` clips in which no hand was seen for most of the time, newest first.

    `hand` is the number of frames with a hand. Unlike the list, this unpacks the clips, 0.3 ms for each.
    """
    folder = clips_dir / label
    with _reading:
        unseen = []
        for at, clip_id in heapq.nlargest(limit, _dated(folder, signer)):
            try:
                with np.load(folder / f"{clip_id}.npz") as clip:
                    frames, fps = clip["frames"], float(clip["fps"])
                hand = int(frames[:, LEFT_HAND:POSE].any(axis=1).sum())
            except Exception:  # damaged, as in _length, or deleted since
                continue
            if hand < MOSTLY_SEEN * len(frames):
                saved_at = datetime.fromtimestamp(at / 1e9, timezone.utc)
                unseen.append({"id": clip_id, "saved_at": saved_at, "frames": len(frames), "fps": fps, "hand": hand})
    return unseen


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
