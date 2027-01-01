"""The real server for the browser tests, with a stand-in sign model and a way to set up data.

Started by e2e/server.ts. The database is the SQLite file in DATABASE_URL, which
outlives a restart, as a real one does.
"""
import asyncio
import os
import shutil
import sys
from datetime import timedelta
from pathlib import Path

SERVER = Path(__file__).resolve().parents[2] / "server"
sys.path.insert(0, str(SERVER))
os.chdir(SERVER)

import httpx  # noqa: E402
import numpy as np  # noqa: E402
import uvicorn  # noqa: E402
from fastapi import Body, Request  # noqa: E402
from sqlalchemy import delete, select  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.db import Base, SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Attempt, Progress, Sign, TrainingSample, Translation, User, now  # noqa: E402
from app.recognition.features import IDLE_LABEL  # noqa: E402
from app.recognition.recogniser import get_recogniser  # noqa: E402
from app.routes.auth import upsert_user  # noqa: E402
from app.seed import load_seed  # noqa: E402
from app.services import sentence  # noqa: E402
from app.services.clips import get_clips_dir  # noqa: E402
from app.services.sessions import sign_in  # noqa: E402
from tests.test_translate import FakeRecogniser  # noqa: E402


class StandIn(FakeRecogniser):
    """Reads the frames e2e/FakeTracker.tsx makes: A, B, C or nothing. It has learnt
    E to J as well but never sees them, and has not learnt D."""

    letters = [*FakeRecogniser.labels, *"EFGHIJ"]
    labels = letters
    # Its own test: good at A and B, weak at C.
    info = {"signs": {"A": {"test_clips": 100, "top1": 0.96}, "B": {"test_clips": 100, "top1": 0.96},
                      "C": {"test_clips": 20, "top1": 0.6}}}

    def predict(self, frames):
        seen = super().predict(frames)
        return np.append(seen, np.zeros(len(self.labels) - len(seen)))


recogniser = StandIn()
app.dependency_overrides[get_recogniser] = lambda: recogniser

write = asyncio.Event()
write.set()


async def write_sentence(request: httpx.Request) -> httpx.Response:
    await write.wait()
    return httpx.Response(200, json={"response": "A sentence."})


get_settings().sentence_model = "stand-in"
sentence.transport = httpx.MockTransport(write_sentence)
sentence.keeps_spelling = lambda *_: True  # its one sentence has nothing of what was spelled


@app.post("/e2e/reset", status_code=204)
def reset(
    translations: int = Body(0),
    due: list[str] = Body([]),
    tried: list[str] = Body([]),
    attempts: list[tuple[str, float, bool] | tuple[str, float, bool, str]] = Body([]),
    clips: dict[str, int] = Body({}),
    learnt: list[str] = Body([]),
):
    """Leave the dev user with exactly this: so many translations, these signs
    due, these practised but not due, these attempts (sign, days ago, passed and
    maybe what it was read as) and so many takes by sign, "*" being every other
    sign. The model has learnt the signs in `learnt` as well, which it never sees."""
    write.set()
    recogniser.labels = [*StandIn.letters, *learnt]
    shutil.rmtree(get_clips_dir(), ignore_errors=True)
    with SessionLocal() as db:
        # Not the user: the test is signed in as them, and a new one would have another id.
        for table in (Attempt, Progress, Translation, TrainingSample):
            db.execute(delete(table))
        db.execute(delete(User).where(User.google_sub != "dev-local"))
        user = upsert_user(db, {"sub": "dev-local", "email": "dev@localhost", "name": "Local developer"})
        sign_ids = {gloss: id_ for id_, gloss in db.execute(select(Sign.id, Sign.gloss))}
        for i in range(translations):
            db.add(Translation(user_id=user.id, glosses=["A", "B"], sentence=f"Sentence {i + 1}."))
            db.flush()  # one id after another
        for i, gloss in enumerate(due):
            at = now() - timedelta(days=len(due) - i)
            db.add(Progress(user_id=user.id, sign_id=sign_ids[gloss], mastery=1, streak=1, next_review_at=at))
        for gloss in tried:
            at = now() + timedelta(days=3)
            db.add(Progress(user_id=user.id, sign_id=sign_ids[gloss], mastery=2, streak=2, next_review_at=at))
        for gloss, days_ago, passed, *read_as in attempts:
            at = now() - timedelta(days=days_ago)
            db.add(Attempt(user_id=user.id, sign_id=sign_ids[gloss], score=0.9 if passed else 0.1,
                           passed=passed, read_as=read_as[0] if read_as else None, created_at=at))
        for label in [*sign_ids, IDLE_LABEL]:
            folder = get_clips_dir() / label
            folder.mkdir(parents=True)
            for i in range(clips.get(label, clips.get("*", 0))):
                clip = folder / f"{user.signer}_{i}.npz"
                clip.touch()
                os.utime(clip, (1_700_000_000 + i, 1_700_000_000 + i))  # a second apart
        db.commit()


@app.post("/e2e/other-user", status_code=204)
def other_user(request: Request):
    """Signs the browser in as somebody else, until the next reset."""
    with SessionLocal() as db:
        user = upsert_user(db, {"sub": "other", "email": "other@localhost", "name": "Somebody else"})
        sign_in(db, user.id, request.session)


@app.post("/e2e/sentences/{state}", status_code=204)
async def sentences(state: str):
    """`hold` keeps the sentence model thinking until `write`."""
    write.clear() if state == "hold" else write.set()


if __name__ == "__main__":
    Base.metadata.create_all(engine)
    with SessionLocal() as session:
        load_seed(session)
    uvicorn.run(app, port=int(sys.argv[1]), log_level="warning", timeout_keep_alive=30)  # as in the Dockerfile
