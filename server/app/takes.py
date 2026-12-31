"""What has come in on the training page (/train), and links that ask for what is missing.

Run with: python -m app.takes
"""
from urllib.parse import quote

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.recognition.features import IDLE_LABEL
from app.recognition.recogniser import get_recogniser
from app.services.model_info import known_from_one
from app.services.training import list_signs, takes_by_contributor

# Takes of a sign to ask one person for: enough to test the model on them. They take about a minute with "Keep going"
# (minutesToGo in web/src/lib/takes.ts).
ENOUGH = 10


def _name(label: str) -> str:
    return "NO-SIGN" if label == IDLE_LABEL else label


def _takes(n: int) -> str:
    return f"{n} take" if n == 1 else f"{n} takes"


def _signs_from(takes: dict[str, int]) -> str:
    counts = (f"{_name(label)} {n}" + ("" if n >= ENOUGH else f" of {ENOUGH}") for label, n in sorted(takes.items()))
    return ", ".join(counts)


def report(db: Session, recogniser, address: str) -> str:
    """Contributors go by the ids that their clip files and `train.py --test-signer` have. Nothing else is known of them."""
    by_contributor = takes_by_contributor(db)
    total = sum(sum(takes.values()) for takes in by_contributor.values())
    browsers = len(by_contributor)
    lines = [f"{_takes(total)} from {browsers} {'browser' if browsers == 1 else 'browsers'}."]
    if browsers > 1:
        lines.append("Somebody who used two phones or browsers is there twice.")
    for contributor, takes in by_contributor.items():
        lines += ["", f"{contributor}: {_takes(sum(takes.values()))}"]
        lines.append("  " + _signs_from(takes))
    if any(n < ENOUGH for takes in by_contributor.values() for n in takes.values()):
        lines += ["", f"{ENOUGH} takes of a sign are enough from one person. Whoever has fewer can go on with the same link, "
                  "phone and browser."]

    given: dict[str, list[str]] = {}  # who has recorded enough of each sign
    for contributor, takes in by_contributor.items():
        for label, n in takes.items():
            if n >= ENOUGH:
                given.setdefault(label, []).append(contributor)
    signs = [s.label for s in list_signs(db, None)]
    from_one = known_from_one(recogniser)
    learnt = getattr(recogniser, "labels", [])
    second = [s for s in signs if s in from_one and s not in given]
    new = [s for s in signs if s not in learnt]
    begun = [s for s in new if len(given.get(s, [])) == 1]
    whose = " or ".join(dict.fromkeys(given[s][0] for s in begun))
    wanted = [
        (second, "The model knows these from one person only. Ask somebody else for them:"),
        (begun, f"The model does not know these, and one person has recorded them. Ask somebody who is not {whose}:"),
        ([s for s in new if s not in given],
         "The model does not know these. Ask two people, one to learn from and one to test on:"),
    ]
    for asked, why in wanted:
        if asked:
            names = quote(",".join(map(_name, asked)), safe=",")
            time = "a minute" if len(asked) == 1 else f"{len(asked)} minutes"
            lines += ["", why, f"  {address}/train?signs={names}&takes={ENOUGH}", f"  (about {time} for each person)"]
    if any(asked for asked, _ in wanted):
        lines += ["", "Send the access code separately. Leave signs out of a link to ask for fewer."]
    else:
        lines += ["", "Every sign has been recorded by enough people. Next: train the model (deploy/training-vm/README.md, 6)."]
    return "\n".join(lines)


if __name__ == "__main__":
    from app.core.db import SessionLocal

    with SessionLocal() as session:
        print(report(session, get_recogniser(), get_settings().frontend_url))
