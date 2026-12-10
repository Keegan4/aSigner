"""Many-signer fingerspelling: Kaggle's Google ASL Fingerspelling competition landmarks.

Source: https://www.kaggle.com/competitions/asl-fingerspelling (CC BY 4.0). Phrases
(addresses, URLs, phone numbers, and in the supplemental set everyday sentences)
fingerspelled to a phone camera by Deaf signers, already reduced to MediaPipe
Holistic landmarks. These are the same recordings as Google's FSboard, whose own
landmark release is broken (its y and z arrays are x shifted by one and two
values), so the competition files are used instead. Downloading needs a Kaggle
account that has accepted the competition rules.

The full set is large (train_landmarks 102 GB, supplemental_landmarks 87 GB, about
1,000 phrases per 1.6 GB file), so `fetch` takes one file at a time: download it,
read only the hand and pose columns, check the layout, save a compact .npz and
delete the original before the next one. Peak disk use is a few gigabytes.

    python fingerspelling.py fetch                        # train_landmarks, all 68 files
    python fingerspelling.py fetch --set supplemental     # the other 53
    python fingerspelling.py fetch --limit 1              # just one, to look at it first
    python fingerspelling.py check                        # layout and frame-rate checks on what is here

Each saved file holds every phrase from one parquet file, back to back:

    frames        (total frames, 201) float16  raw app frames up to the face part (hands and pose)
    starts        (phrases + 1,) int64         phrase i is frames[starts[i]:starts[i+1]]
    sequence_ids, participants, phrases        one per phrase

What is not there: face blendshapes and head angles (the face part stays zero, as
for asl-signs). Letters are found in the phrases by spell_ctc.py and cut into
one-second clips by letter_clips.py.
"""
import argparse
import csv
import json
import shutil
import sys
import zipfile
from collections import Counter
from pathlib import Path

import numpy as np

import data  # noqa: F401  (puts the server package on the path)
from app.recognition.features import FACE, FRAME_SIZE, HAND_POINTS, LEFT_HAND, POSE, POSE_POINTS, RIGHT_HAND

COMPETITION = "asl-fingerspelling"
SOURCE = "Google ASL Fingerspelling (Kaggle competition, CC BY 4.0)"
SIGNER_PREFIX = "fsboard-"
SETS = {"train": ("train.csv", "train_landmarks"), "supplemental": ("supplemental_metadata.csv", "supplemental_landmarks")}
# Columns kept per frame: the raw layout up to where the face part starts.
RAW_WIDTH = FACE
# The competition does not state a frame rate. Phone video at 30 a second is
# what the recordings are described as; `check` compares it against signing speed.
FPS = 30.0
# MediaPipe gives x as a share of the image's width and y of its height. These phones
# filmed portrait, 9:16 (checked: shoulder width against neck height is 2.4 times what
# it is in the app's recordings, in every phrase), while the app asks for a 640x480
# landscape camera, 4:3. Points are moved into the app's frame by scaling x about the
# centre by (9/16)/(4/3); without it every hand and body would be twice as wide as the
# model ever sees live.
X_SCALE = (9 / 16) / (4 / 3)
# Whole participants held out, as fixed shares of the sorted participant ids.
VALIDATION_SHARE, TEST_SHARE = 0.05, 0.1

# Holistic part name in the column names, where it goes in a raw frame, how many points the app keeps.
_PARTS = (("left_hand", LEFT_HAND, HAND_POINTS), ("right_hand", RIGHT_HAND, HAND_POINTS), ("pose", POSE, POSE_POINTS))


def columns() -> list[str]:
    """The parquet columns this needs: frame, then x/y/z for every kept point. The face mesh is never read."""
    return ["frame"] + [f"{axis}_{name}_{i}" for name, _, count in _PARTS for i in range(count) for axis in "xyz"]


def shifted_share(table) -> float:
    """Share of hand frames whose y and z arrays are the x array moved along by one and two
    values, as in FSboard's broken release. A real hand essentially never does that."""
    hits = total = 0
    for name in ("left_hand", "right_hand"):
        x = np.stack([table.column(f"x_{name}_{i}").to_numpy(zero_copy_only=False) for i in range(HAND_POINTS)], 1)
        y = np.stack([table.column(f"y_{name}_{i}").to_numpy(zero_copy_only=False) for i in range(HAND_POINTS)], 1)
        z = np.stack([table.column(f"z_{name}_{i}").to_numpy(zero_copy_only=False) for i in range(HAND_POINTS)], 1)
        seen = np.isfinite(x).all(axis=1) & np.isfinite(y).all(axis=1) & np.isfinite(z).all(axis=1)
        if not seen.any():
            continue
        x, y, z = x[seen], y[seen], z[seen]
        shifted = np.isclose(y[:, :-1], x[:, 1:]).all(axis=1) & np.isclose(z[:, :-2], x[:, 2:]).all(axis=1)
        hits += int(shifted.sum())
        total += len(x)
    return hits / total if total else 0.0


def table_to_frames(table) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Raw app frames (hands and pose only) for every row, with each row's sequence id and frame number,
    in the app's 4:3 image frame (X_SCALE).

    A part with any missing coordinate in a frame is left out of that frame (zeros),
    as the app does when the tracker loses a hand.
    """
    rows = table.num_rows
    out = np.zeros((rows, RAW_WIDTH), dtype=np.float32)
    for name, start, count in _PARTS:
        part = np.stack([
            np.stack([table.column(f"{axis}_{name}_{i}").to_numpy(zero_copy_only=False) for axis in "xyz"], 1)
            for i in range(count)
        ], 1).astype(np.float32)  # (rows, points, 3)
        missing = ~np.isfinite(part).all(axis=(1, 2))
        part[..., 0] = 0.5 + (part[..., 0] - 0.5) * X_SCALE
        part[missing] = 0.0
        out[:, start:start + count * 3] = part.reshape(rows, -1)
    sequence = table.column("sequence_id").to_numpy(zero_copy_only=False).astype(np.int64)
    frame = table.column("frame").to_numpy(zero_copy_only=False).astype(np.int64)
    return out, sequence, frame


def convert(parquet: Path, metadata: dict[int, dict], out: Path, min_frames: int = 2) -> dict:
    """One competition parquet file as one compact .npz (see the module docstring). Returns a summary.

    Refuses a file whose hands look shifted like FSboard's, rather than training on scrambled hands.
    Leading and trailing frames with no hand are dropped from each phrase.
    """
    import pyarrow.parquet as pq

    wanted = columns()
    schema = pq.read_schema(parquet)
    table = pq.read_table(parquet, columns=[c for c in ["sequence_id", *wanted] if c in schema.names])
    if "sequence_id" not in table.column_names:
        raise SystemExit(f"{parquet}: no sequence_id column")
    share = shifted_share(table)
    if share > 0.01:
        raise SystemExit(f"{parquet}: {share:.0%} of hand frames have y/z equal to x shifted; "
                         "this is the broken FSboard layout, not usable")
    frames, sequence, frame = table_to_frames(table)
    order = np.lexsort((frame, sequence))
    frames, sequence = frames[order], sequence[order]
    ids, first = np.unique(sequence, return_index=True)
    bounds = list(first) + [len(sequence)]

    kept, starts, seq_ids, participants, phrases, total = [], [0], [], [], [], 0
    for k, sequence_id in enumerate(ids):
        row = metadata.get(int(sequence_id))
        if row is None:
            continue
        clip = frames[bounds[k]:bounds[k + 1]]
        seen = np.flatnonzero(clip[:, LEFT_HAND:POSE].any(axis=1))
        if not len(seen):
            continue
        clip = clip[seen[0]:seen[-1] + 1]
        if len(clip) < min_frames:
            continue
        kept.append(clip.astype(np.float16))
        total += len(clip)
        starts.append(total)
        seq_ids.append(int(sequence_id))
        participants.append(str(row["participant_id"]))
        phrases.append(str(row["phrase"]))
    out.parent.mkdir(parents=True, exist_ok=True)
    pending = out.with_name(out.stem + ".part.npz")
    np.savez(pending, frames=np.concatenate(kept) if kept else np.zeros((0, RAW_WIDTH), np.float16),
             starts=np.array(starts, dtype=np.int64), sequence_ids=np.array(seq_ids, dtype=np.int64),
             participants=np.array(participants), phrases=np.array(phrases), fps=np.float32(FPS),
             x_scale=np.float32(X_SCALE))
    pending.replace(out)
    return {"phrases": len(phrases), "frames": total, "shifted_share": share,
            "sequences_in_file": len(ids), "hand_frame_share": float(frames[:, LEFT_HAND:POSE].any(axis=1).mean())}


def read_metadata(csv_path: Path) -> list[dict]:
    with open(csv_path, newline="", encoding="utf-8") as file:
        return list(csv.DictReader(file))


def converted(root: Path) -> list[Path]:
    """Every finished converted file (not one still being written)."""
    return sorted(p for p in (root / "landmarks").glob("*.npz") if not p.name.endswith(".part.npz"))


def load_file(path: Path) -> dict:
    """A converted file, as arrays. `frames` comes back as float16 (RAW_WIDTH wide)."""
    with np.load(path) as saved:
        return {key: saved[key] for key in saved.files}


def phrase_frames(saved: dict, i: int) -> np.ndarray:
    """Phrase `i` of a converted file as full raw app frames, (time, FRAME_SIZE) float32."""
    part = saved["frames"][saved["starts"][i]:saved["starts"][i + 1]].astype(np.float32)
    out = np.zeros((len(part), FRAME_SIZE), dtype=np.float32)
    out[:, :RAW_WIDTH] = part
    return out


def participant_split(participants) -> dict[str, str]:
    """"train", "val" or "test" for every participant id: whole people held out, the same way every time."""
    ids = sorted({str(p) for p in participants})
    order = np.random.default_rng(0).permutation(len(ids))
    test = max(1, round(len(ids) * TEST_SHARE)) if len(ids) > 2 else 0
    val = max(1, round(len(ids) * VALIDATION_SHARE)) if len(ids) > 2 else 0
    split = {}
    for rank, i in enumerate(order):
        split[ids[i]] = "test" if rank < test else "val" if rank < test + val else "train"
    return split


def _download(name: str, folder: Path) -> Path:
    """One competition file into an empty `folder`, unzipped. Needs Kaggle credentials."""
    from kaggle.api.kaggle_api_extended import KaggleApi

    api = KaggleApi()
    api.authenticate()
    folder.mkdir(parents=True, exist_ok=True)
    api.competition_download_file(COMPETITION, name, path=str(folder), quiet=True)
    for archive in list(folder.rglob("*.zip")):  # large files come wrapped in a zip, under their own path
        with zipfile.ZipFile(archive) as z:
            z.extractall(archive.parent)
        archive.unlink()
    found = [p for p in folder.rglob("*") if p.is_file() and p.name.endswith(Path(name).name)]
    if not found:
        raise SystemExit(f"downloaded {name} but cannot find it under {folder}")
    return found[0]


def fetch(root: Path, which: str, limit: int | None = None) -> None:
    """Download, convert and delete each parquet file of one set, skipping files already converted."""
    meta_name, folder_name = SETS[which]
    meta_path = root / meta_name
    if not meta_path.is_file():
        scratch = root / "_download"
        shutil.rmtree(scratch, ignore_errors=True)
        shutil.move(str(_download(meta_name, scratch)), meta_path)
        shutil.rmtree(scratch, ignore_errors=True)
    rows = read_metadata(meta_path)
    by_file: dict[str, dict[int, dict]] = {}
    for row in rows:
        by_file.setdefault(row["file_id"], {})[int(row["sequence_id"])] = row
    out_dir = root / "landmarks"
    todo = [f for f in sorted(by_file) if not (out_dir / f"{which}-{f}.npz").is_file()]
    print(f"{which}: {len(by_file)} files, {len(by_file) - len(todo)} already converted")
    for n, file_id in enumerate(todo[:limit] if limit else todo, 1):
        scratch = root / "_download"
        if not any(scratch.rglob("*.parquet.zip")):  # a download left from an interrupted run is reused
            shutil.rmtree(scratch, ignore_errors=True)
        parquet = _download(f"{folder_name}/{file_id}.parquet", scratch)
        summary = convert(parquet, by_file[file_id], out_dir / f"{which}-{file_id}.npz")
        shutil.rmtree(scratch, ignore_errors=True)
        print(f"[{n}/{len(todo)}] {file_id}: {summary['phrases']} phrases, {summary['frames']} frames, "
              f"hands in {summary['hand_frame_share']:.0%} of frames", flush=True)


def check(root: Path) -> dict:
    """Sanity figures on the converted files: hand geometry, and signing speed for the frame rate."""
    files = converted(root)
    if not files:
        raise SystemExit(f"nothing converted under {root / 'landmarks'} yet")
    palm_ratio, frames_per_char, participants, phrases = [], [], Counter(), 0
    for path in files:
        saved = load_file(path)
        participants.update(saved["participants"].tolist())
        phrases += len(saved["phrases"])
        for i in range(len(saved["phrases"])):
            length = saved["starts"][i + 1] - saved["starts"][i]
            frames_per_char.append(length / max(1, len(saved["phrases"][i])))
        hands = saved["frames"][:, LEFT_HAND:POSE].astype(np.float32).reshape(-1, 2, HAND_POINTS, 3)
        for h in range(2):
            pts = hands[:, h][hands[:, h].any(axis=(1, 2))]
            if len(pts):
                # Index knuckle to little knuckle against wrist to middle knuckle: a fixed proportion of
                # a real hand (about 0.7-0.9 in 2D image space), nonsense if points are scrambled.
                width = np.linalg.norm(pts[:, 5, :2] - pts[:, 17, :2], axis=1)
                length = np.linalg.norm(pts[:, 9, :2] - pts[:, 0, :2], axis=1)
                ok = length > 1e-4
                palm_ratio.append(np.median(width[ok] / length[ok]))
    per_char = float(np.median(frames_per_char))
    report = {
        "files": len(files), "phrases": phrases, "participants": len(participants),
        "median_palm_width_over_length": float(np.median(palm_ratio)) if palm_ratio else None,
        "median_frames_per_character": per_char,
        # FSboard's metadata puts typical signing at about 3 characters a second.
        "implied_fps_at_3_chars_per_second": per_char * 3,
    }
    print(json.dumps(report, indent=1))
    return report


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["fetch", "check"])
    parser.add_argument("--root", type=Path, default=here / "data" / "public" / "asl-fingerspelling")
    parser.add_argument("--set", choices=sorted(SETS), default="train")
    parser.add_argument("--limit", type=int, help="convert at most this many files this run")
    args = parser.parse_args()
    if args.command == "fetch":
        fetch(args.root, args.set, args.limit)
    else:
        check(args.root)
    sys.exit(0)
