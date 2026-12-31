"""What to tell learners about the model that is marking them.

A model trained on a handful of clips still loads and still gives scores, so
the screens show how much it was trained on and say plainly when that is too
little to trust.
"""
from app.recognition.recogniser import Recogniser

MIN_SIGNERS = 2  # with one signer the model has only ever seen that person's hands
MIN_TEST_CLIPS = 30  # fewer held-out clips than this and the accuracy means little
# From this share of its held-out clips misread on, a sign's misses are said to be partly the model's.
WEAK = 0.15


def _count(value) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def _outside_clips(sources) -> int | None:
    """How many training clips were not recorded in the app, or None if the model does not say.

    `sources` counts clips by origin; "recorded" is the app's own recorder and
    every other key is footage converted from somewhere else.
    """
    if not isinstance(sources, dict):
        return None
    counts = [_count(n) for origin, n in sources.items() if origin != "recorded"]
    return None if None in counts else sum(counts)


def _share(value) -> float | None:
    ok = isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value <= 1
    return float(value) if ok else None


def _own_mistakes(recogniser: Recogniser, gloss: str) -> tuple[int, int]:
    """How many of the sign's held-out clips the model misread, and how many there were. (0, 0) if it does not say."""
    info = getattr(recogniser, "info", None)
    signs = info.get("signs") if isinstance(info, dict) else None
    stats = signs.get(gloss) if isinstance(signs, dict) else None
    if not isinstance(stats, dict):
        return 0, 0
    tested, top1 = _count(stats.get("test_clips")), _share(stats.get("top1"))
    return (0, 0) if not tested or top1 is None else (round(tested * (1 - top1)), tested)


def misread_share(recogniser: Recogniser, gloss: str) -> float:
    """How often the model reads this sign as another one when it is made well, as far as its own test can tell.

    As if there had been one clip more of each kind: none misread out of three does not mean never,
    and without any test it is as likely as not.
    """
    misread, tested = _own_mistakes(recogniser, gloss)
    return (misread + 1) / (tested + 2)


def weak_at(recogniser: Recogniser, gloss: str) -> dict | None:
    """The model's own test of a sign that it is weak at, to be shown with a learner's misses. Else None."""
    misread, tested = _own_mistakes(recogniser, gloss)
    return {"misread": misread, "tested": tested} if tested and misread / tested >= WEAK else None


def known_from_one(recogniser: Recogniser) -> set[str]:
    """The signs, "No sign" included, that the model says it has learnt from one signer only."""
    info = getattr(recogniser, "info", None)
    signs = info.get("signs") if isinstance(info, dict) else None
    signs = signs if isinstance(signs, dict) else {}
    return {label for label, stats in signs.items() if isinstance(stats, dict) and _count(stats.get("signers")) == 1}


def _signs(labels, per_sign) -> list[dict]:
    """Every sign the model can output, with its training clips, held-out clips and
    held-out accuracy where the model records them (models from before it did list
    the signs with those left as None)."""
    if not isinstance(per_sign, dict):
        per_sign = {}
    rows = []
    for label in labels if isinstance(labels, list) else []:
        if not isinstance(label, str):
            continue
        stats = per_sign.get(label)
        stats = stats if isinstance(stats, dict) else {}
        rows.append({
            "label": label,
            "clips": _count(stats.get("clips")),
            "test_clips": _count(stats.get("test_clips")),
            "top1": _share(stats.get("top1")),
        })
    return rows


def describe(recogniser: Recogniser) -> dict:
    """The model's training details, cleaned up, with `limited` set when it should not be trusted.

    `info` is optional on a recogniser and comes from a file, so nothing in it is taken on faith.
    """
    info = getattr(recogniser, "info", None)
    labels = getattr(recogniser, "labels", None)
    if not isinstance(info, dict):
        return {"known": False, "limited": True, "signs": _signs(labels, None)}
    clips, signers = _count(info.get("clips")), _count(info.get("signers"))
    test_clips, untested = _count(info.get("test_clips")), _count(info.get("untested_signs"))
    top1 = _share(info.get("top1"))
    trained_at = info.get("trained_at")
    pretrained = info.get("pretrained")
    limited = (
        clips is None
        or signers is None
        or signers < MIN_SIGNERS
        or test_clips is None
        or test_clips < MIN_TEST_CLIPS
        or bool(untested)
    )
    return {
        "known": True,
        "clips": clips,
        "signers": signers,
        "top1": top1,
        "test_clips": test_clips,
        "untested_signs": untested,
        "trained_at": trained_at if isinstance(trained_at, str) and len(trained_at) <= 40 else None,
        "outside_clips": _outside_clips(info.get("sources")),
        "pretrained": pretrained if isinstance(pretrained, str) and len(pretrained) <= 80 else None,
        "limited": limited,
        "signs": _signs(labels, info.get("signs")),
    }
