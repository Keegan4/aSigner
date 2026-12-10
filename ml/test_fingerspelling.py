"""Checks the fingerspelling pipeline (convert, align, cut, pretrain) on made-up files. Says nothing about real accuracy."""
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq
import pytest

import fingerspelling
import letter_clips
import spell_ctc
from data import load_clips
from fingerspelling import RAW_WIDTH, columns, convert, load_file, participant_split, phrase_frames
from letter_clips import choose, make_clips, steadiest
from pretrain import pretrain
from spell_ctc import BLANK, OTHER, TOKENS, force_align, letter_spans, tokens
from test_pretrain import write_samples

from app.recognition.features import FACE, FRAME_SIZE, LEFT_HAND, POSE, RIGHT_HAND

FPS = 30


def letter_shape(letter: str) -> np.ndarray:
    return np.random.default_rng(ord(letter)).uniform(0.35, 0.65, (21, 3))


def spelled(phrase: str, rng, hold: int = 8, move: int = 3) -> np.ndarray:
    """(time, 21, 3) right-hand points: each letter's shape held, with short moves between."""
    shapes = [letter_shape(c) for c in phrase]
    frames = []
    for k, shape in enumerate(shapes):
        frames += [shape] * hold
        if k + 1 < len(shapes):
            frames += [shape + (shapes[k + 1] - shape) * (i + 1) / (move + 1) for i in range(move)]
    return np.array(frames) + rng.normal(0, 0.002, (len(frames), 21, 3))


def wide_table(sequences: dict[int, np.ndarray], face: bool = True, shift: bool = False) -> pa.Table:
    """The competition's wide layout: one row per frame, x/y/z per point, sequence_id as a column."""
    cols = {"sequence_id": [], "frame": []}
    names = [c for c in columns() if c != "frame"]
    extra = [f"{a}_face_{i}" for i in range(3) for a in "xyz"] if face else []
    for name in names + extra:
        cols[name] = []
    pose = np.random.default_rng(1).uniform(0.2, 0.8, (33, 3))
    for sequence_id, right in sequences.items():
        for t, hand in enumerate(right):
            cols["sequence_id"].append(sequence_id)
            cols["frame"].append(t + 5)
            values = {"right_hand": hand, "pose": pose, "left_hand": np.full((21, 3), np.nan)}
            for part, points in values.items():
                for i in range(len(points) if part != "pose" else 25):
                    x, y, z = points[i]
                    if shift:  # FSboard's broken release: y and z are x moved along
                        flat = points[:, 0]
                        y, z = flat[(i + 1) % len(flat)], flat[(i + 2) % len(flat)]
                    for a, v in zip("xyz", (x, y, z)):
                        cols[f"{a}_{part}_{i}"].append(float(v))
            for name in extra:
                cols[name].append(0.5)
    return pa.table(cols)


def write_competition(root, phrases_by_participant: dict[str, list[str]], files: int = 2, seed: int = 0):
    """Converted files under root/landmarks, as `fingerspelling.py fetch` would leave them."""
    rng = np.random.default_rng(seed)
    number = 0
    for f in range(files):
        sequences, meta = {}, {}
        for participant, phrases in phrases_by_participant.items():
            for phrase in phrases[f::files]:
                number += 1
                sequences[number] = spelled(phrase, rng)
                meta[number] = {"participant_id": participant, "phrase": phrase}
        path = root / "raw" / f"{f}.parquet"
        path.parent.mkdir(parents=True, exist_ok=True)
        pq.write_table(wide_table(sequences), path)
        convert(path, meta, root / "landmarks" / f"train-{f}.npz")


def test_a_competition_file_becomes_compact_phrases_without_the_face(tmp_path):
    rng = np.random.default_rng(0)
    hand = spelled("abc", rng)
    hand[:2] = np.nan  # no hand yet: trimmed
    hand[10, 3, 1] = np.nan  # one bad coordinate: that hand is left out of that frame
    pq.write_table(wide_table({7: hand, 8: spelled("zz", rng), 9: spelled("q", rng)}), tmp_path / "a.parquet")
    meta = {7: {"participant_id": "p1", "phrase": "abc"}, 8: {"participant_id": "p2", "phrase": "zz"}}
    summary = convert(tmp_path / "a.parquet", meta, tmp_path / "out.npz")

    saved = load_file(tmp_path / "out.npz")
    assert summary["phrases"] == 2  # sequence 9 is not in the metadata
    assert saved["frames"].dtype == np.float16 and saved["frames"].shape[1] == RAW_WIDTH == FACE
    assert saved["phrases"].tolist() == ["abc", "zz"] and saved["participants"].tolist() == ["p1", "p2"]
    first = phrase_frames(saved, 0)
    assert first.shape == (len(hand) - 2, FRAME_SIZE)
    expected = hand[2].copy()
    expected[:, 0] = 0.5 + (expected[:, 0] - 0.5) * fingerspelling.X_SCALE  # portrait phone -> 4:3 camera
    assert np.allclose(first[0, RIGHT_HAND:POSE], expected.ravel(), atol=1e-3)
    assert not first[8, RIGHT_HAND:POSE].any() and first[9, RIGHT_HAND:POSE].any()
    assert not first[:, LEFT_HAND:RIGHT_HAND].any() and not first[:, FACE:].any()
    assert first[:, POSE:FACE].any()


def test_the_broken_fsboard_layout_is_refused(tmp_path):
    rng = np.random.default_rng(0)
    pq.write_table(wide_table({1: spelled("ab", rng)}, shift=True), tmp_path / "bad.parquet")
    with pytest.raises(SystemExit, match="shifted"):
        convert(tmp_path / "bad.parquet", {1: {"participant_id": "p", "phrase": "ab"}}, tmp_path / "bad.npz")


def test_phrases_become_letters_plus_one_token_for_anything_else():
    assert tokens("Ab 12-c") == [1, 2, OTHER, 3]
    assert tokens("www.") == [23, 23, 23, OTHER]
    assert spell_ctc.ctc_frames_needed([23, 23, 23, OTHER]) == 6


def test_forced_alignment_follows_the_frames_and_separates_repeated_letters():
    lp = np.full((12, TOKENS), np.log(0.01))
    for frames, token in ((range(0, 2), BLANK), (range(2, 5), 1), (range(5, 6), BLANK),
                          (range(6, 8), 1), (range(8, 10), BLANK), (range(10, 12), 2)):
        lp[list(frames), token] = np.log(0.9)
    path = force_align(lp, [1, 1, 2])
    assert path.tolist() == [-1, -1, 0, 0, 0, -1, 1, 1, -1, -1, 2, 2]
    spans = letter_spans(path, lp, [1, 1, 2], margin=3)
    assert [(s["first"], s["last"]) for s in spans] == [(2, 4), (6, 7), (10, 11)]
    assert spans[0]["lower"] == 0 and spans[0]["upper"] == 5 and spans[1]["lower"] == 6
    assert spans[2]["upper"] == 11 and spans[2]["confidence"] > 0.8
    assert force_align(lp[:2], [1, 1, 2]) is None


def test_the_steadiest_stretch_is_where_the_shape_is_held():
    shape = np.cumsum(np.r_[np.ones(5), np.zeros(6), np.ones(5)])[:, None] * np.ones((1, 3))
    present = np.ones(16, dtype=bool)
    assert steadiest(shape, present, 0, 15, 8, length=4) in range(5, 8)
    present[5:11] = False
    assert steadiest(shape, present, 5, 10, 8, length=4) is None


def test_caps_spread_a_letter_over_signers():
    found = [{"file": "f", "phrase": p, "letter": "e", "confidence": 0.9 - p / 100} for p in range(10)]
    participants = {("f", p): "busy" if p < 8 else "quiet" for p in range(10)}
    chosen = choose(found, participants, per_signer=3, per_letter=4)
    who = [participants[("f", c["phrase"])] for c in chosen]
    assert len(chosen) == 4 and who.count("quiet") == 2 and who.count("busy") == 2
    assert {c["phrase"] for c in chosen if participants[("f", c["phrase"])] == "busy"} == {0, 1}


def test_participants_are_split_whole_and_the_same_way_every_time():
    ids = [f"p{i}" for i in range(40)]
    split = participant_split(ids)
    assert split == participant_split(reversed(ids))
    assert list(split.values()).count("test") == 4 and list(split.values()).count("val") == 2


def test_phrases_to_letter_clips_to_pretraining(tmp_path, monkeypatch):
    root = tmp_path / "fs"
    words = ["cab", "bad", "dab", "aja", "cdz", "zab"]
    people = {f"p{i}": [words[(i + k) % len(words)] for k in range(6)] for i in range(10)}
    write_competition(root, people)
    spell_ctc.make_features(root, workers=1)
    report = spell_ctc.train(root, tmp_path / "speller.pt", epochs=2, seed=0, frames_per_batch=2000)
    assert 0 <= report["val_cer"] and report["train_phrases"] > 0
    assert spell_ctc.align(root, tmp_path / "speller.pt")["failed"] == 0

    # Two epochs teach the speller little, so accept every alignment for the rest of the check.
    summary = make_clips(root, tmp_path / "letters", min_confidence=0.0, max_cer=10.0, per_signer=2, per_letter=50)
    assert summary["train"]["clips"] > 0 and summary["test"]["clips"] > 0
    train, test = load_clips(tmp_path / "letters" / "train"), load_clips(tmp_path / "letters" / "test")
    assert {c.label for c in train} <= set("ABCDJZ")
    assert not {c.signer for c in train} & {c.signer for c in test}
    assert all(c.frames.shape == (FPS + 1, FRAME_SIZE) and c.fps == FPS for c in train + test)
    assert all(c.signer.startswith(fingerspelling.SIGNER_PREFIX) for c in train)

    write_samples(tmp_path / "aslnow")
    result = pretrain(tmp_path / "aslnow", tmp_path / "p.pt", epochs=2, seed=0, letters=tmp_path / "letters")
    assert result["source"].endswith(fingerspelling.SOURCE)
    assert result["history"][-1]["fingerspelling"]["samples"] == len(test)
    assert 0 <= result["letters_top1"] <= 1
    assert "Z" in result["labels"] or not any(c.label == "Z" for c in train)
