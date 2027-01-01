import contextlib
import threading
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, wait
from types import SimpleNamespace

import numpy as np
import pytest
from sqlalchemy import event, select

from app.core.config import Settings, get_settings
from app.main import app
from app.models import TrainingSample, TrainingSign
from app.recognition.features import FRAME_SIZE
from app.recognition.recogniser import get_recogniser
from app.routes import training as training_route
from app.services import discarded
from app.services.training import TrainingError, add_sign, contributor_id, discard_take, remove_sign, save_sample
from app.takes import report

ME = {"X-Contributor": "a" * 32}
OTHER = {"X-Contributor": "b" * 32}


def take(frames: int = 30, seed: int = 0) -> bytes:
    rng = np.random.default_rng(seed)
    return rng.uniform(0.2, 0.8, (frames, FRAME_SIZE)).astype("<f4").tobytes()


def post(client, body: bytes, label: str = "A", fps: float = 30, headers=ME):
    return client.post(
        "/api/training/samples", params={"label": label, "fps": fps}, content=body, headers=headers
    )


def counts(client, headers=ME) -> dict[str, tuple[int, int]]:
    rows = client.get("/api/training/signs", headers=headers).json()
    return {r["label"]: (r["total"], r["mine"]) for r in rows if r["total"]}


def test_open_without_a_code_on_localhost_only(client, monkeypatch):
    assert client.get("/api/training/signs").status_code == 200
    monkeypatch.setattr(get_settings(), "frontend_url", "https://train.example.org")
    refused = client.get("/api/training/signs")
    # Word for word in web/src/lib/training.ts, which tells this from a server in trouble by it.
    assert (refused.status_code, refused.json()["detail"]) == (503, "Training collection is not set up on this server.")
    assert post(client, take()).status_code == 503


def test_access_code(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "training_access_code", "let-me-in")
    assert client.get("/api/training/signs").status_code == 403
    assert client.get("/api/training/signs", headers={"X-Training-Code": "nope"}).status_code == 403
    assert post(client, take()).status_code == 403
    ok = client.get("/api/training/signs", headers={"X-Training-Code": "let-me-in"})
    assert ok.status_code == 200


def test_sign_list_has_lessons_custom_and_idle(client):
    rows = client.get("/api/training/signs").json()
    assert rows[0] == {"label": "A", "description": "", "source": "lesson", "total": 0, "mine": 0, "can_score": None,
                       "sign_bank_url": "https://blogs.ntu.edu.sg/sgslsignbank/alphabet/"}
    assert rows[-1]["label"] == "_idle" and rows[-1]["source"] == "idle"

    made = client.post("/api/training/signs", json={"label": "  thank you ", "description": "Flat hand from chin"})
    assert made.status_code == 201 and made.json()["label"] == "THANK-YOU"
    custom = [r for r in client.get("/api/training/signs").json() if r["source"] == "custom"]
    assert custom == [
        {"label": "THANK-YOU", "description": "Flat hand from chin", "sign_bank_url": None, "source": "custom",
         "total": 0, "mine": 0, "can_score": None}
    ]


def test_sign_list_says_what_the_model_has_learnt(client):
    class Model:
        labels = ["A", "_idle"]

    client.post("/api/training/signs", json={"label": "WAVE"})
    app.dependency_overrides[get_recogniser] = Model
    learnt = {r["label"]: r["can_score"] for r in client.get("/api/training/signs").json()}
    assert [label for label, known in learnt.items() if known] == ["A", "_idle"]
    assert learnt["B"] is False and learnt["WAVE"] is False


@pytest.mark.parametrize("label", ["", "  ", "../x", "_idle", "café", "x" * 41, "-"])
def test_bad_sign_names_are_refused(client, label):
    assert client.post("/api/training/signs", json={"label": label}).status_code == 400


def test_duplicate_signs_are_refused(client):
    assert client.post("/api/training/signs", json={"label": "a"}).status_code == 409  # a lesson sign
    assert client.post("/api/training/signs", json={"label": "Hello"}).status_code == 201
    assert client.post("/api/training/signs", json={"label": "HELLO"}).status_code == 409


def test_a_sign_that_two_add_at_once_is_there_already_for_the_second(client, db_factory):
    def first(*_):
        with db_factory() as db:
            add_sign(db, "hello", "")

    event.listen(TrainingSign, "before_insert", first, once=True)
    assert client.post("/api/training/signs", json={"label": "Hello"}).status_code == 409
    assert [s["label"] for s in client.get("/api/training/signs").json()].count("HELLO") == 1


def test_saved_take_is_raw_landmarks_and_label(client, db_factory):
    body = take(frames=40)
    saved = post(client, body).json()
    assert saved["frames"] == 40 and saved["label"] == "A"
    with db_factory() as db:
        sample = db.get(TrainingSample, saved["id"])
        assert sample.frames == body
        assert sample.frame_count == 40 and sample.fps == 30
        assert sample.contributor == contributor_id(ME["X-Contributor"])
        assert ME["X-Contributor"] not in sample.contributor  # only the hash is kept


def test_bad_takes_are_refused(client, db_factory):
    assert post(client, take(), label="NOT-A-SIGN").status_code == 404
    assert post(client, take()[:-1]).status_code == 400
    assert post(client, take(frames=2)).status_code == 400
    assert post(client, take(frames=301)).status_code == 413
    bad = np.frombuffer(take(), dtype="<f4").copy()
    bad[3] = np.nan
    assert post(client, bad.tobytes()).status_code == 400
    assert post(client, take(), headers={}).status_code == 400  # no contributor token
    assert post(client, take(), headers={"X-Contributor": "short"}).status_code == 400
    with db_factory() as db:
        assert db.scalars(select(TrainingSample)).all() == []


def test_custom_and_idle_signs_can_be_recorded(client):
    client.post("/api/training/signs", json={"label": "wave"})
    assert post(client, take(), label="WAVE").status_code == 201
    assert post(client, take(), label="_idle").status_code == 201
    assert counts(client) == {"WAVE": (1, 1), "_idle": (1, 1)}


def test_counts_and_undo_are_per_contributor(client):
    first = post(client, take(seed=1)).json()["id"]
    post(client, take(seed=2))
    post(client, take(seed=3), label="B", headers=OTHER)
    assert counts(client) == {"A": (2, 2), "B": (1, 0)}
    assert counts(client, OTHER) == {"A": (2, 0), "B": (1, 1)}

    assert client.delete(f"/api/training/samples/{first}", headers=OTHER).status_code == 404
    assert client.delete(f"/api/training/samples/{first}", headers=ME).status_code == 204
    assert client.delete(f"/api/training/samples/{first}", headers=ME).status_code == 404
    assert counts(client) == {"A": (1, 1), "B": (1, 0)}


def test_everything_of_ones_own_can_be_deleted(client):
    for seed, label in enumerate(["A", "A", "B"]):
        post(client, take(seed=seed), label=label)
    post(client, take(seed=3), headers=OTHER)
    assert client.delete("/api/training/samples/mine").status_code == 400  # whose is not said
    for _ in range(2):  # the second time there is nothing left
        assert client.delete("/api/training/samples/mine", headers=ME).status_code == 204
        assert counts(client, OTHER) == {"A": (1, 1)}


def test_the_owner_sees_who_sent_how_much_and_what_to_ask_for(client, db_factory):
    class Model:
        labels = ["A", "B", "_idle"]
        info = {"signs": {"A": {"signers": 1}, "B": {"signers": 9}, "_idle": {"signers": 1}}}

    client.post("/api/training/signs", json={"label": "wave"})
    glosses = [r["label"] for r in client.get("/api/training/signs").json() if r["source"] == "lesson"]
    unknown = [g for g in glosses if g not in Model.labels]

    def said() -> str:
        with db_factory() as db:
            return report(db, Model(), "https://train.example.org")

    assert said().startswith("0 takes from 0 browsers.")
    assert "https://train.example.org/train?signs=A,NO-SIGN&takes=10\n" in said()
    assert f"/train?signs={','.join([*unknown, 'WAVE'])}&takes=10\n" in said()

    for seed in range(10):
        post(client, take(seed=seed))
        post(client, take(seed=seed), label="WAVE")
    post(client, take(), label="WAVE", headers=OTHER)
    me, other = (contributor_id(h["X-Contributor"]) for h in (ME, OTHER))
    assert said().startswith("21 takes from 2 browsers.")
    assert f"{me}: 20 takes\n  A 10, WAVE 10\n\n{other}: 1 take\n  WAVE 1 of 10\n\n10 takes of a sign are enough" in said()
    assert "/train?signs=NO-SIGN&takes=10\n" in said()  # a second person has given enough of A
    assert f"{unknown[-1]}&takes" in said()  # two people are needed
    assert f"Ask somebody who is not {me}:\n  https://train.example.org/train?signs=WAVE&takes=10\n  (about a minute" in said()

    with db_factory() as db:
        db.add_all(TrainingSample(label=label, frames=take(), frame_count=30, fps=30, contributor=who)
                   for label in (*unknown, "WAVE", "_idle") for who in (me, other) for _ in range(10))
        db.commit()
    assert said().endswith("Next: train the model (deploy/training-vm/README.md, 6).")


def test_only_unrecorded_custom_signs_can_be_removed(client):
    assert client.delete("/api/training/signs/A").status_code == 404  # lesson sign
    client.post("/api/training/signs", json={"label": "typo"})
    client.post("/api/training/signs", json={"label": "kept"})
    post(client, take(), label="KEPT")
    assert client.delete("/api/training/signs/KEPT").status_code == 409
    assert client.delete("/api/training/signs/TYPO").status_code == 204
    labels = {r["label"] for r in client.get("/api/training/signs").json()}
    assert "KEPT" in labels and "TYPO" not in labels


TAKE = "0123456789abcdef" * 2


@pytest.mark.parametrize("first", ["take", "removal"])
def test_a_sign_that_is_removed_as_its_first_take_is_saved_does_not_leave_the_take_behind(client, db_factory, first):
    client.post("/api/training/signs", json={"label": "wave"})

    def attempt(change, *args):
        with db_factory() as db:
            try:
                change(db, *args)
            except TrainingError as e:
                return e.status

    save, remove = (save_sample, "WAVE", 30, take(), "tme", TAKE), (remove_sign, "WAVE")
    one, other = (save, remove) if first == "take" else (remove, save)
    writes = "INSERT INTO training_samples" if first == "take" else "DELETE FROM training_signs"
    with ThreadPoolExecutor(1) as pool:
        second = []

        def meanwhile(conn, cursor, statement, *_):
            # The first has looked, and is about to write: time enough for the other, unless it has to wait.
            if statement.startswith(writes) and not second:
                second.append(pool.submit(attempt, *other))
                wait(second, timeout=0.5)

        event.listen(db_factory.kw["bind"], "before_cursor_execute", meanwhile)
        assert attempt(*one) is None
        assert second[0].result() == (409 if first == "take" else 404)
    labels = {r["label"] for r in client.get("/api/training/signs").json()}
    assert ("WAVE" in labels, counts(client)) == ((True, {"WAVE": (1, 0)}) if first == "take" else (False, {}))


def send(client, headers=ME, label="A", seed=1):
    return client.post("/api/training/samples", params={"label": label, "fps": 30, "take": TAKE},
                       content=take(seed=seed), headers=headers)


def test_a_take_sent_twice_is_kept_once(client, db_factory):
    first = send(client)
    for again in (send(client), send(client, label="B", seed=2)):
        assert (again.status_code, again.json()) == (201, first.json())
    with db_factory() as db:
        assert [(s.label, s.frames) for s in db.scalars(select(TrainingSample))] == [("A", take(seed=1))]


def test_a_take_sent_twice_at_once_is_kept_once(client, db_factory):
    both = threading.Barrier(2)

    def meet(*_):
        # Neither has seen the other's row yet. SQLite lets only one get this far.
        with contextlib.suppress(threading.BrokenBarrierError):
            both.wait(timeout=0.5)

    def save(seed):
        with db_factory() as db:
            return save_sample(db, "A", 30, take(seed=seed), "tme", TAKE).id

    event.listen(TrainingSample, "before_insert", meet)
    try:
        with ThreadPoolExecutor(2) as pool:
            ids = list(pool.map(save, (1, 1)))
    finally:
        event.remove(TrainingSample, "before_insert", meet)
    assert ids[0] == ids[1]
    assert counts(client) == {"A": (1, 0)}


def test_a_take_id_of_someone_else_reveals_and_changes_nothing(client):
    mine = send(client).json()["id"]
    theirs = send(client, OTHER, label="B", seed=2).json()
    assert theirs["id"] != mine and theirs["label"] == "B"
    for _ in range(2):  # the second time there is none of theirs left
        assert client.delete("/api/training/samples", params={"take": TAKE}, headers=OTHER).status_code == 204
        assert counts(client) == {"A": (1, 1)}
    assert client.delete("/api/training/samples", params={"take": TAKE}, headers=ME).status_code == 204
    assert counts(client) == {}


def test_a_take_that_was_discarded_is_not_stored_when_it_comes_late(client, db_factory):
    def discard():
        assert client.delete("/api/training/samples", params={"take": TAKE}, headers=ME).status_code == 204

    discard()  # the browser had given up on it, and it was still on its way
    assert send(client).status_code == 410
    assert counts(client) == {}
    assert send(client, OTHER).status_code == 201  # which is another take

    # The same when it is discarded while it is being stored.
    with db_factory() as db:
        event.listen(db, "before_commit", lambda _: discarded.note("tme", TAKE), once=True)
        with pytest.raises(TrainingError, match="discarded"):
            save_sample(db, "A", 30, take(), "tme", TAKE)
    assert counts(client) == {"A": (1, 0)}


def test_a_take_sent_twice_at_once_and_discarded_is_gone(client, db_factory):
    def other(change, *args):
        with db_factory() as db:
            change(db, *args)

    event.listen(TrainingSample, "before_insert", lambda *_: other(save_sample, "A", 30, take(), "tme", TAKE), once=True)
    with db_factory() as db:
        event.listen(db, "after_rollback", lambda _: other(discard_take, "tme", TAKE), once=True)
        with pytest.raises(TrainingError, match="discarded"):
            save_sample(db, "A", 30, take(), "tme", TAKE)
    assert counts(client) == {}


def test_what_was_discarded_is_forgotten_after_a_while(monkeypatch):
    now = 1000.0
    monkeypatch.setattr(discarded, "time", SimpleNamespace(monotonic=lambda: now))
    monkeypatch.setattr(discarded, "MAX_KEPT", 3)
    monkeypatch.setattr(discarded, "_at", OrderedDict())
    for i in range(5):
        discarded.note("tme", str(i))
    assert [discarded.was_discarded("tme", str(i)) for i in range(5)] == [False, False, True, True, True]
    assert not discarded.was_discarded("tme", None)
    now += discarded.KEPT_SECONDS + 1
    assert not discarded.was_discarded("tme", "4")
    discarded.note("tme", "5")
    assert len(discarded._at) == 1


# --- Guessing the access code ------------------------------------------------


@pytest.fixture
def guarded(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "training_access_code", "let-me-in")
    monkeypatch.setattr(training_route, "WRONG_CODE_SECONDS", 0.3)
    monkeypatch.setattr(training_route, "_wrong", 0)
    return client


def ask(client, code: str | None, **headers) -> tuple[int, float]:
    began = time.monotonic()
    sent = {**headers, **({} if code is None else {"X-Training-Code": code})}
    status = client.get("/api/training/signs", headers=sent).status_code
    return status, time.monotonic() - began


def test_a_wrong_code_waits_and_nobody_else_does(guarded):
    assert ask(guarded, None)[1] < 0.2  # a first visit has none yet, and is asked for one at once
    with ThreadPoolExecutor(60) as pool:  # more than there are threads for requests
        guesses = [pool.submit(ask, guarded, f"guess-{i}", **{"X-Forwarded-For": f"10.0.0.{i}"}) for i in range(59)]
        time.sleep(0.05)
        right = pool.submit(ask, guarded, "let-me-in").result()
        assert not all(guess.done() for guess in guesses)
        outcomes = [guess.result() for guess in guesses]
    assert right[0] == 200 and right[1] < 0.25
    assert {status for status, _ in outcomes} == {403}
    assert min(took for _, took in outcomes) >= 0.3


def test_wrong_codes_are_logged_but_neither_what_was_sent_nor_each_of_them(guarded, monkeypatch, caplog):
    monkeypatch.setattr(training_route, "WRONG_CODE_SECONDS", 0)
    monkeypatch.setattr(training_route, "LOG_SECONDS", 0.3)
    for code in (None, "", "let-me-in"):
        ask(guarded, code)
    assert caplog.messages == []
    for i in range(5):
        ask(guarded, f"let-me-{i}")
    assert caplog.messages == ["Wrong access code for /train."]
    time.sleep(0.4)
    ask(guarded, None)  # lets the event loop have its turn
    assert len(caplog.messages) == 2 and caplog.messages[1].startswith("4 more wrong access codes for /train")
    assert "let-me" not in caplog.text
    ask(guarded, "again")
    assert len(caplog.messages) == 3


@pytest.mark.parametrize("code, warned", [("", False), ("x" * 15, True), ("x" * 16, False)])
def test_a_short_code_is_warned_of_without_showing_it(code, warned, caplog):
    Settings(training_access_code=code, _env_file=None).warn_of_short_training_code()
    assert ("TRAINING_ACCESS_CODE" in caplog.text) == warned
    assert "xx" not in caplog.text


def test_one_browser_may_send_only_so_many_takes_of_a_sign(client, monkeypatch):
    """As on /record, where the page knows 429 already. Others and other signs are not held up by it."""
    monkeypatch.setattr(get_settings(), "max_clips_per_sign", 2)
    assert [post(client, take(seed=i)).status_code for i in range(3)] == [201, 201, 429]
    assert post(client, take(), label="B").status_code == post(client, take(), headers=OTHER).status_code == 201
    assert counts(client) == {"A": (3, 2), "B": (1, 1)}
