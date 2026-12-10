"""Cut aligned letters out of fingerspelled phrases as ordinary one-second clips.

Input: converted phrases (fingerspelling.py) and where each letter sits in them
(spell_ctc.py align). Output: clip files in the same format as recorded ones
(frames, label, signer, fps), one folder per letter, split by whole participants:

    data/public/fingerspelling-letters/train/<A-Z>/*.npz
    data/public/fingerspelling-letters/test/<A-Z>/*.npz     participants the classifier never trains on

    python letter_clips.py

A static letter is the steadiest few frames of its handshape (least change in the
signing hand's shape, every frame with that hand tracked), held for one window,
the way ASLNow!'s still hands are. J and Z are traced, so they keep the whole
movement between their neighbours, resampled to one window.

Letters the speller was unsure of are skipped (low confidence on the letter, or
a phrase it read badly). Clips per letter and per signer are capped: E, A and O
are far more common in phrases than Q, Z and J, and a few prolific signers would
otherwise dominate.
"""
import argparse
import json
import shutil
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from fingerspelling import SIGNER_PREFIX, load_file, participant_split, phrase_frames
from spell_ctc import LETTERS

from app.recognition.features import (  # path set up by data.py
    COORDINATE_SIZE, NORMALISED_PARTS, WINDOW_SECONDS, resample,
)

MOVING = {"j", "z"}
STEADY_FRAMES = 6
MIN_CONFIDENCE = 0.5
MAX_PHRASE_CER = 0.4
PER_SIGNER = 40
PER_LETTER = 2500


def dominant_hand(features: np.ndarray) -> int:
    """0 (left slot) or 1 (right slot): the hand tracked in more of the phrase's frames."""
    flags = features[:, COORDINATE_SIZE:COORDINATE_SIZE + 2] > 0.5
    return int(flags[:, 1].sum() > flags[:, 0].sum())


def steadiest(shape: np.ndarray, present: np.ndarray, lower: int, upper: int, centre: int,
              length: int = STEADY_FRAMES) -> int | None:
    """Start of the `length` frames in lower..upper where the hand shape changes least, all
    with the hand tracked; ties go to the stretch nearest `centre`. None when there is none."""
    length = min(length, upper - lower + 1)
    if length < 2:
        return lower if length == 1 and present[lower] else None
    change = np.r_[0.0, np.linalg.norm(np.diff(shape, axis=0), axis=1)]
    best, best_score = None, np.inf
    for start in range(lower, upper - length + 2):
        if not present[start:start + length].all():
            continue
        score = change[start + 1:start + length].mean() + 1e-3 * abs(start + length / 2 - centre)
        if score < best_score:
            best, best_score = start, score
    return best


def cut(raw: np.ndarray, features: np.ndarray, span: dict, letter: str, fps: float) -> np.ndarray | None:
    """One letter as a raw clip of exactly one window, or None if the hand is not tracked well enough."""
    size = max(2, int(WINDOW_SECONDS * fps) + 1)  # what data.window_frames gives for this rate
    hand = dominant_hand(features)
    present = features[:, COORDINATE_SIZE + hand] > 0.5
    lower, upper = span["lower"], span["upper"]
    if letter in MOVING:
        if upper - lower < 3 or present[lower:upper + 1].mean() < 0.7:
            return None
        return resample(raw[lower:upper + 1], size)
    shape = features[:, NORMALISED_PARTS[hand]]
    start = steadiest(shape, present, lower, upper, (span["first"] + span["last"]) // 2)
    if start is None:
        return None
    steady = raw[start:start + min(STEADY_FRAMES, upper - lower + 1)]
    return resample(steady, size)


def candidates(root: Path, min_confidence: float, max_cer: float) -> list[dict]:
    """Every aligned letter good enough to use, with where to find it."""
    found = []
    for path in sorted((root / "alignments").glob("*.npz")):
        with np.load(path) as table:
            rows = {key: table[key] for key in table.files}
        keep = ((rows["token"] >= 1) & (rows["token"] <= len(LETTERS)) & (rows["confidence"] >= min_confidence)
                & (rows["phrase_cer"] <= max_cer))
        for i in np.flatnonzero(keep):
            found.append({"file": path.name, "phrase": int(rows["phrase"][i]), "position": int(rows["position"][i]),
                          "letter": LETTERS[int(rows["token"][i]) - 1], "lower": int(rows["lower"][i]),
                          "first": int(rows["first"][i]), "last": int(rows["last"][i]),
                          "upper": int(rows["upper"][i]), "confidence": float(rows["confidence"][i])})
    return found


def choose(found: list[dict], participants: dict, per_signer: int, per_letter: int, seed: int = 0) -> list[dict]:
    """At most `per_signer` of each letter from one signer and `per_letter` in all, most confident first
    within a signer, spread over as many signers as possible."""
    rng = np.random.default_rng(seed)
    groups = defaultdict(list)
    for c in found:
        groups[(c["letter"], participants[(c["file"], c["phrase"])])].append(c)
    by_letter = defaultdict(list)
    for (letter, _), group in sorted(groups.items()):
        group.sort(key=lambda c: -c["confidence"])
        by_letter[letter].append(group[:per_signer])
    chosen = []
    for letter, signer_groups in sorted(by_letter.items()):
        # Round robin over signers (in a fixed random order), so the cap cuts the most prolific first.
        signer_groups = [signer_groups[i] for i in rng.permutation(len(signer_groups))]
        taken, depth = [], 0
        while len(taken) < per_letter and any(depth < len(g) for g in signer_groups):
            for g in signer_groups:
                if depth < len(g) and len(taken) < per_letter:
                    taken.append(g[depth])
            depth += 1
        chosen += taken
    return chosen


def make_clips(root: Path, out: Path, min_confidence: float = MIN_CONFIDENCE, max_cer: float = MAX_PHRASE_CER,
               per_signer: int = PER_SIGNER, per_letter: int = PER_LETTER) -> dict:
    found = candidates(root, min_confidence, max_cer)
    if not found:
        raise SystemExit(f"no aligned letters under {root / 'alignments'}; run spell_ctc.py align first")
    participants, files = {}, {}
    for name in sorted({c["file"] for c in found}):
        saved = load_file(root / "landmarks" / name)
        files[name] = saved
        for i, who in enumerate(saved["participants"]):
            participants[(name, i)] = str(who)
    split = participant_split(participants.values())
    counts = {"train": Counter(), "test": Counter()}
    signers = {"train": set(), "test": set()}
    shutil.rmtree(out, ignore_errors=True)
    skipped = 0
    by_file = defaultdict(list)
    for c in choose(found, participants, per_signer, per_letter):
        by_file[c["file"]].append(c)
    for name in sorted(files):
        saved = files[name]
        features = np.load(root / "features" / (Path(name).stem + ".npy"), mmap_mode="r")
        fps = float(saved["fps"])
        for c in by_file[name]:
            i = c["phrase"]
            a, b = int(saved["starts"][i]), int(saved["starts"][i + 1])
            raw = phrase_frames(saved, i)
            clip = cut(raw, np.asarray(features[a:b], dtype=np.float32), c, c["letter"], fps)
            if clip is None:
                skipped += 1
                continue
            who = participants[(name, i)]
            part = "test" if split[who] == "test" else "train"
            label = c["letter"].upper()
            folder = out / part / label
            folder.mkdir(parents=True, exist_ok=True)
            signer = SIGNER_PREFIX + who
            np.savez(folder / f"{signer}-{saved['sequence_ids'][i]}-{c['position']}.npz",
                     frames=clip.astype(np.float16), label=label, signer=signer, fps=np.float32(fps))
            counts[part][label] += 1
            signers[part].add(signer)
    summary = {part: {"clips": sum(counts[part].values()), "signers": len(signers[part]),
                      "per_letter": dict(sorted(counts[part].items()))} for part in counts}
    summary["candidates"] = len(found)
    summary["skipped_hand_not_tracked"] = skipped
    out.mkdir(parents=True, exist_ok=True)
    (out / "summary.json").write_text(json.dumps(summary, indent=1))
    print(json.dumps(summary, indent=1))
    return summary


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, default=here / "data" / "public" / "asl-fingerspelling")
    parser.add_argument("--out", type=Path, default=here / "data" / "public" / "fingerspelling-letters")
    parser.add_argument("--min-confidence", type=float, default=MIN_CONFIDENCE)
    parser.add_argument("--max-phrase-cer", type=float, default=MAX_PHRASE_CER)
    parser.add_argument("--per-signer", type=int, default=PER_SIGNER)
    parser.add_argument("--per-letter", type=int, default=PER_LETTER)
    args = parser.parse_args()
    make_clips(args.root, args.out, args.min_confidence, args.max_phrase_cer, args.per_signer, args.per_letter)
