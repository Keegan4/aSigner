"""What has come in on the training page (/train), and links that ask for what is missing.

Run with: python -m app.takes
"""
from collections import Counter
from urllib.parse import quote

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.recognition.features import IDLE_LABEL
from app.recognition.recogniser import get_recogniser
from app.services.model_info import known_from_one
from app.services.training import list_signs, takes_by_contributor

# Takes of a sign to ask one person for: enough to test the model on them, in a quarter of an hour for all.
ENOUGH = 10


def _name(label: str) -> str:
    return "NO-SIGN" if label == IDLE_LABEL else label


def _takes(n: int) -> str:
    return f"{n} take" if n == 1 else f"{n} takes"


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
        lines.append("  " + ", ".join(f"{_name(label)} {n}" for label, n in sorted(takes.items())))

    people = Counter(label for takes in by_contributor.values() for label, n in takes.items() if n >= ENOUGH)
    signs = [s.label for s in list_signs(db, None)]
    from_one = known_from_one(recogniser)
    learnt = getattr(recogniser, "labels", [])
    second = [s for s in signs if s in from_one and not people[s]]
    new = [s for s in signs if s not in learnt and people[s] < 2]
    for asked, why in (
        (second, "The model knows these from one person only. To ask a second person for them:"),
        (new, "The model does not know these. They need two people, one to learn from and one to test on:"),
    ):
        if asked:
            names = quote(",".join(map(_name, asked)), safe=",")
            lines += ["", why, f"  {address}/train?signs={names}&takes={ENOUGH}"]
    lines += ["", "Send the access code separately. Leave signs out of a link to ask for fewer."]
    return "\n".join(lines)


if __name__ == "__main__":
    from app.core.db import SessionLocal

    with SessionLocal() as session:
        print(report(session, get_recogniser(), get_settings().frontend_url))
