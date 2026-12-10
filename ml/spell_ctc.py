"""Find where each letter is in fingerspelled phrases: a CTC speller and forced alignment.

The competition data (fingerspelling.py) says what phrase was spelled, not when
each letter was made. This trains a small phrase-to-letters model with CTC loss on
whole phrases, then forces its output onto the known phrase (Viterbi) to place
every letter in time. letter_clips.py cuts the letters out from there.

    python spell_ctc.py features      # normalise every converted file once (cached as float16)
    python spell_ctc.py train         # train on the training participants; reports validation CER
    python spell_ctc.py align         # place every letter of every phrase

Input per frame is the app's own normalise() (features.py), so the speller sees
what the sign model sees. Output tokens: a blank, the letters a-z, and one token
for any run of anything else (digits, punctuation, spaces), which the app never
teaches and which is only there so the alignment has somewhere to put it.

The character error rate reported is on validation participants the speller
never trained on: how well it reads new signers, and so a rough guide to how far
the alignments can be trusted.
"""
import argparse
import json
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import torch
from torch import nn

from data import worker_count
from fingerspelling import converted, load_file, participant_split, phrase_frames
from train import pick_device

from app.recognition.features import NORMALISED_SIZE, normalise  # path set up by data.py

LETTERS = "abcdefghijklmnopqrstuvwxyz"
BLANK, OTHER = 0, len(LETTERS) + 1
TOKENS = OTHER + 1
MAX_TRAIN_FRAMES = 600  # longer phrases are skipped in training (aligned all the same)


def tokens(phrase: str) -> list[int]:
    """Letters as 1-26; every run of anything else as one OTHER."""
    out = []
    for char in phrase.lower():
        if char in LETTERS:
            out.append(LETTERS.index(char) + 1)
        elif not out or out[-1] != OTHER:
            out.append(OTHER)
    return out


def ctc_frames_needed(target: list[int]) -> int:
    """Fewest frames CTC can fit `target` into: one per token, plus a blank between repeats."""
    return len(target) + sum(a == b for a, b in zip(target, target[1:]))


# ---------------------------------------------------------------- features

def _feature_path(root: Path, converted: Path) -> Path:
    return root / "features" / (converted.stem + ".npy")


def _features_for(job: tuple[Path, Path]) -> str:
    converted, out = job
    saved = load_file(converted)
    feats = np.zeros((len(saved["frames"]), NORMALISED_SIZE), dtype=np.float16)
    for i in range(len(saved["phrases"])):
        a, b = saved["starts"][i], saved["starts"][i + 1]
        feats[a:b] = np.stack([normalise(f) for f in phrase_frames(saved, i)])
    pending = out.with_name(out.stem + ".part.npy")
    np.save(pending, feats)
    pending.replace(out)
    return converted.name


def make_features(root: Path, workers: int | None = None) -> None:
    """normalise() every frame of every converted file not yet done, on every core."""
    (root / "features").mkdir(parents=True, exist_ok=True)
    jobs = [(p, _feature_path(root, p)) for p in converted(root)
            if not _feature_path(root, p).is_file()]
    print(f"{len(jobs)} files to normalise")
    if not jobs:
        return
    with ProcessPoolExecutor(min(len(jobs), workers or worker_count())) as pool:
        for n, name in enumerate(pool.map(_features_for, jobs), 1):
            print(f"[{n}/{len(jobs)}] {name}", flush=True)


# ---------------------------------------------------------------- data

class Phrases:
    """Every converted phrase: where its features are, its tokens and who signed it.

    Features stay memory-mapped on disk; a batch reads only its own frames.
    """

    def __init__(self, root: Path):
        self.files, self.items = [], []
        for path in converted(root):
            feature = _feature_path(root, path)
            if not feature.is_file():
                continue
            saved = load_file(path)
            index = len(self.files)
            self.files.append((path, np.load(feature, mmap_mode="r")))
            for i, phrase in enumerate(saved["phrases"]):
                self.items.append({"file": index, "phrase": i, "start": int(saved["starts"][i]),
                                   "end": int(saved["starts"][i + 1]), "text": str(phrase),
                                   "tokens": tokens(str(phrase)), "participant": str(saved["participants"][i])})
        self.split = participant_split(item["participant"] for item in self.items)

    def where(self, part: str) -> list[int]:
        return [k for k, item in enumerate(self.items) if self.split[item["participant"]] == part]

    def features(self, k: int) -> np.ndarray:
        item = self.items[k]
        return np.asarray(self.files[item["file"]][1][item["start"]:item["end"]], dtype=np.float32)


def augment(x: np.ndarray, rng: np.random.Generator) -> np.ndarray:
    """Speed change, a few masked stretches of time, and noise. Flags (the last six values) are left alone."""
    speed = rng.uniform(0.8, 1.25)
    index = np.clip(np.round(np.arange(0, len(x), speed)).astype(int), 0, len(x) - 1)
    x = x[index].copy()
    for _ in range(2):
        width = int(rng.integers(0, max(1, len(x) // 20)))
        start = int(rng.integers(0, max(1, len(x) - width)))
        x[start:start + width] = 0.0
    x[:, :-6] += rng.normal(0, 0.02, x[:, :-6].shape).astype(np.float32) * (x[:, :-6] != 0)
    return x


def batches(phrases: Phrases, chosen: list[int], frames_per_batch: int, rng: np.random.Generator | None):
    """Groups of similar length, at most `frames_per_batch` padded frames each, in random order when `rng` is given."""
    order = sorted(chosen, key=lambda k: phrases.items[k]["end"] - phrases.items[k]["start"])
    groups, group, longest = [], [], 0
    for k in order:
        length = phrases.items[k]["end"] - phrases.items[k]["start"]
        if group and max(longest, length) * (len(group) + 1) > frames_per_batch:
            groups.append(group)
            group, longest = [], 0
        group.append(k)
        longest = max(longest, length)
    if group:
        groups.append(group)
    if rng is not None:
        groups = [groups[i] for i in rng.permutation(len(groups))]
    return groups


def collate(phrases: Phrases, group: list[int], rng: np.random.Generator | None):
    xs = [phrases.features(k) for k in group]
    if rng is not None:
        xs = [augment(x, rng) for x in xs]
    lengths = torch.tensor([len(x) for x in xs])
    padded = torch.zeros(len(xs), int(lengths.max()), NORMALISED_SIZE)
    for i, x in enumerate(xs):
        padded[i, :len(x)] = torch.from_numpy(x)
    return padded, lengths


# ---------------------------------------------------------------- model

class ConvBlock(nn.Module):
    def __init__(self, width: int, kernel: int = 7):
        super().__init__()
        self.norm = nn.LayerNorm(width)
        self.conv = nn.Sequential(
            nn.Conv1d(width, width, kernel, padding=kernel // 2, groups=width),
            nn.Conv1d(width, width, 1), nn.GELU(), nn.Dropout(0.1),
        )

    def forward(self, x):  # (batch, time, width)
        return x + self.conv(self.norm(x).transpose(1, 2)).transpose(1, 2)


class Speller(nn.Module):
    """Per-frame features -> per-frame token log-probabilities."""

    def __init__(self, width: int = 256, hidden: int = 192):
        super().__init__()
        self.inp = nn.Sequential(nn.Linear(NORMALISED_SIZE, width), nn.LayerNorm(width), nn.GELU())
        self.convs = nn.Sequential(*(ConvBlock(width) for _ in range(3)))
        self.rnn = nn.GRU(width, hidden, num_layers=2, batch_first=True, bidirectional=True, dropout=0.2)
        self.out = nn.Linear(hidden * 2, TOKENS)

    def forward(self, x, lengths):
        x = self.convs(self.inp(x))
        packed = nn.utils.rnn.pack_padded_sequence(x, lengths.cpu(), batch_first=True, enforce_sorted=False)
        x, _ = self.rnn(packed)
        x, _ = nn.utils.rnn.pad_packed_sequence(x, batch_first=True)
        return self.out(x).log_softmax(-1)


def greedy(log_probs: np.ndarray) -> list[int]:
    best = log_probs.argmax(-1)
    out, previous = [], BLANK
    for t in best:
        if t != BLANK and t != previous:
            out.append(int(t))
        previous = t
    return out


def edit_distance(a: list[int], b: list[int]) -> int:
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        previous, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            previous, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, previous + (x != y))
    return row[-1]


def log_probs_for(model: Speller, phrases: Phrases, chosen: list[int], device, frames_per_batch: int = 40000):
    """Yield (index, (time, TOKENS) log-probabilities) for every chosen phrase."""
    model.eval()
    with torch.no_grad():
        for group in batches(phrases, chosen, frames_per_batch, None):
            x, lengths = collate(phrases, group, None)
            out = model(x.to(device), lengths).float().cpu().numpy()
            for i, k in enumerate(group):
                yield k, out[i, :int(lengths[i])]


def error_rate(model: Speller, phrases: Phrases, chosen: list[int], device) -> float:
    """Character (token) error rate of greedy decoding, over all chosen phrases together."""
    errors = total = 0
    for k, lp in log_probs_for(model, phrases, chosen, device):
        target = phrases.items[k]["tokens"]
        errors += edit_distance(greedy(lp), target)
        total += len(target)
    return errors / max(1, total)


def train(root: Path, out: Path, epochs: int, seed: int, frames_per_batch: int, limit: int | None = None) -> dict:
    rng = np.random.default_rng(seed)
    torch.manual_seed(seed)
    phrases = Phrases(root)
    if not phrases.items:
        raise SystemExit(f"no normalised phrases under {root}; run fetch and features first")
    usable = [k for k, item in enumerate(phrases.items)
              if item["tokens"] and ctc_frames_needed(item["tokens"]) <= item["end"] - item["start"]]
    usable_set = set(usable)
    train_ids = [k for k in phrases.where("train") if k in usable_set
                 and phrases.items[k]["end"] - phrases.items[k]["start"] <= MAX_TRAIN_FRAMES]
    val_ids = [k for k in phrases.where("val") if k in usable_set]
    if limit:
        train_ids = [train_ids[i] for i in rng.permutation(len(train_ids))[:limit]]
        val_ids = val_ids[:max(1, limit // 10)]
    print(f"{len(train_ids)} training phrases, {len(val_ids)} validation phrases "
          f"({sum(v == 'val' for v in phrases.split.values())} whole participants)")

    device = pick_device()
    model = Speller().to(device)
    optimiser = torch.optim.AdamW(model.parameters(), lr=2e-3, weight_decay=1e-2)
    steps = len(batches(phrases, train_ids, frames_per_batch, None))
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimiser, max_lr=2e-3, epochs=epochs, steps_per_epoch=steps,
                                                   pct_start=0.1)
    loss_fn = nn.CTCLoss(blank=BLANK, zero_infinity=True)
    history = []
    for epoch in range(1, epochs + 1):
        model.train()
        started, total, count = time.time(), 0.0, 0
        groups = batches(phrases, train_ids, frames_per_batch, rng)
        for group in groups[:steps]:
            x, lengths = collate(phrases, group, rng)
            targets = [torch.tensor(phrases.items[k]["tokens"]) for k in group]
            log_probs = model(x.to(device), lengths)
            loss = loss_fn(log_probs.transpose(0, 1), torch.cat(targets).to(device), lengths,
                           torch.tensor([len(t) for t in targets]))
            optimiser.zero_grad()
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimiser.step()
            schedule.step()
            total += loss.item() * len(group)
            count += len(group)
        cer = error_rate(model, phrases, val_ids, device)
        history.append({"epoch": epoch, "loss": total / count, "val_cer": cer})
        print(f"epoch {epoch:3d}  ctc loss {total / count:.3f}  validation CER {cer:.1%}  "
              f"({time.time() - started:.0f} s)", flush=True)
    out.parent.mkdir(parents=True, exist_ok=True)
    torch.save({"state": {k: v.cpu() for k, v in model.state_dict().items()}}, out)
    report = {"train_phrases": len(train_ids), "val_phrases": len(val_ids), "epochs": epochs,
              "val_cer": history[-1]["val_cer"], "history": history}
    out.with_suffix(".json").write_text(json.dumps(report, indent=1))
    print(f"speller: {out}  validation CER {report['val_cer']:.1%}")
    return report


# ---------------------------------------------------------------- alignment

def force_align(log_probs: np.ndarray, target: list[int]) -> np.ndarray | None:
    """The most likely CTC path that spells exactly `target`: for each frame, the index of the
    token it belongs to, or -1 for a blank. None when the phrase has too few frames to fit."""
    frames, length = len(log_probs), len(target)
    if length == 0 or ctc_frames_needed(target) > frames:
        return None
    states = np.full(2 * length + 1, BLANK)
    states[1::2] = target
    count = len(states)
    # A state may be entered from itself, the one before, or (for a token that is not a
    # repeat of the token before it) from two before, skipping the blank between them.
    skip = np.zeros(count, dtype=bool)
    skip[3::2] = states[3::2] != states[1:-2:2]
    score = np.full(count, -np.inf)
    score[0], score[1] = log_probs[0, states[0]], log_probs[0, states[1]]
    back = np.zeros((frames, count), dtype=np.int8)
    for t in range(1, frames):
        stay = score
        step = np.concatenate([[-np.inf], score[:-1]])
        jump = np.where(skip, np.concatenate([[-np.inf, -np.inf], score[:-2]]), -np.inf)
        options = np.stack([stay, step, jump])
        back[t] = options.argmax(0)
        score = options.max(0) + log_probs[t, states]
    state = count - 1 if score[-1] >= score[-2] else count - 2
    path = np.empty(frames, dtype=np.int64)
    for t in range(frames - 1, -1, -1):
        path[t] = state
        state -= back[t, state]
    return np.where(path % 2 == 1, path // 2, -1)


def letter_spans(path: np.ndarray, log_probs: np.ndarray, target: list[int], margin: int) -> list[dict]:
    """Where each token sits: the frames CTC gave it ("first".."last", often one frame, since CTC
    fires on a spike) and a wider stretch bounded halfway to its neighbours ("lower".."upper"),
    which is where its handshape is held. "confidence" is the mean probability on its own frames."""
    first, last = [], []
    for k in range(len(target)):
        own = np.flatnonzero(path == k)
        first.append(int(own[0]))
        last.append(int(own[-1]))
    spans = []
    for k, token in enumerate(target):
        lower = (last[k - 1] + first[k]) // 2 + 1 if k else max(0, first[k] - margin)
        upper = (last[k] + first[k + 1]) // 2 if k + 1 < len(target) else min(len(path) - 1, last[k] + margin)
        own = slice(first[k], last[k] + 1)
        spans.append({"token": int(token), "first": first[k], "last": last[k], "lower": int(lower),
                      "upper": int(max(upper, last[k])),
                      "confidence": float(np.exp(log_probs[own, token]).mean())})
    return spans


def align(root: Path, speller: Path, margin: int = 8) -> dict:
    """Place every token of every phrase; write one alignments/<file>.npz per converted file."""
    phrases = Phrases(root)
    device = pick_device()
    model = Speller().to(device)
    model.load_state_dict(torch.load(speller, map_location="cpu", weights_only=True)["state"])
    rows: dict[int, list] = {i: [] for i in range(len(phrases.files))}
    failed = 0
    for k, lp in log_probs_for(model, phrases, list(range(len(phrases.items))), device):
        item = phrases.items[k]
        target = item["tokens"]
        path = force_align(lp, target)
        if path is None:
            failed += 1
            continue
        cer = edit_distance(greedy(lp), target) / max(1, len(target))
        for position, span in enumerate(letter_spans(path, lp, target, margin)):
            rows[item["file"]].append((item["phrase"], position, span["token"], span["lower"], span["first"],
                                       span["last"], span["upper"], span["confidence"], cer))
    out_dir = root / "alignments"
    out_dir.mkdir(parents=True, exist_ok=True)
    spans = 0
    for index, (path, _) in enumerate(phrases.files):
        table = np.array(rows[index], dtype=np.float64).reshape(-1, 9)
        spans += len(table)
        np.savez(out_dir / path.name,
                 phrase=table[:, 0].astype(np.int64), position=table[:, 1].astype(np.int64),
                 token=table[:, 2].astype(np.int64), lower=table[:, 3].astype(np.int64),
                 first=table[:, 4].astype(np.int64), last=table[:, 5].astype(np.int64),
                 upper=table[:, 6].astype(np.int64), confidence=table[:, 7].astype(np.float32),
                 phrase_cer=table[:, 8].astype(np.float32))
    print(f"aligned {len(phrases.items) - failed} phrases ({spans} tokens); {failed} too short to align")
    return {"phrases": len(phrases.items) - failed, "tokens": spans, "failed": failed}


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("command", choices=["features", "train", "align"])
    parser.add_argument("--root", type=Path, default=here / "data" / "public" / "asl-fingerspelling")
    parser.add_argument("--speller", type=Path, default=here / "runs" / "speller.pt")
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--seed", type=int, default=0)
    parser.add_argument("--frames-per-batch", type=int, default=24000,
                        help="padded frames per batch; lower it if the GPU runs out of memory")
    parser.add_argument("--workers", type=int, default=4,
                        help="processes for features (each loads torch, so keep it small)")
    parser.add_argument("--limit", type=int, help="train on this many phrases only (a quick check)")
    args = parser.parse_args()
    if args.command == "features":
        make_features(args.root, args.workers)
    elif args.command == "train":
        train(args.root, args.speller, args.epochs, args.seed, args.frames_per_batch, args.limit)
    else:
        align(args.root, args.speller)
