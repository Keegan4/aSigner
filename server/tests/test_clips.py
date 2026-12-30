import os
import threading
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pytest
from sqlalchemy import func, select

from app.core.config import get_settings
from app.main import app
from app.models import User
from app.recognition.features import FRAME_SIZE, LEFT_HAND, POSE, RIGHT_HAND, normalise
from app.services.clips import count_clips, find_clips, get_clips_dir, list_clips, list_unseen, write_clip


@pytest.fixture
def clips_dir(tmp_path):
    app.dependency_overrides[get_clips_dir] = lambda: tmp_path
    return tmp_path


def clip_bytes(frames: int = 30, seed: int = 0) -> bytes:
    rng = np.random.default_rng(seed)
    return rng.uniform(0.2, 0.8, (frames, FRAME_SIZE)).astype("<f4").tobytes()


TAKE = "0123456789abcdef" * 2


def post(client, body: bytes, label: str = "A", fps: float = 30):
    return client.post("/api/clips", params={"label": label, "fps": fps}, content=body)


def test_clips_need_a_session(client, clips_dir):
    assert post(client, clip_bytes()).status_code == 401
    assert client.get("/api/clips/counts").status_code == 401


def test_saved_clip_loads_and_normalises(signed_in, user, clips_dir):
    body = clip_bytes(frames=40)
    saved = post(signed_in, body).json()
    assert saved["frames"] == 40 and saved["label"] == "A"

    with np.load(clips_dir / "A" / f"{saved['id']}.npz") as clip:
        frames = clip["frames"]
        assert frames.shape == (40, FRAME_SIZE)
        assert frames.tobytes() == body  # stored raw, exactly as received
        assert str(clip["label"]) == "A"
        assert str(clip["signer"]) == f"u{user.id}"
        assert float(clip["fps"]) == 30
    assert np.isfinite(normalise(frames[0])).all()


def test_rejects_bad_clips(signed_in, clips_dir):
    assert post(signed_in, clip_bytes(), label="NOT-A-SIGN").status_code == 404
    assert post(signed_in, clip_bytes(), label="../A").status_code == 404
    assert post(signed_in, clip_bytes()[:-1]).status_code == 400  # not whole frames
    assert post(signed_in, clip_bytes(frames=2)).status_code == 400  # too short
    assert post(signed_in, clip_bytes(frames=301)).status_code == 413  # too long
    bad = np.frombuffer(clip_bytes(), dtype="<f4").copy()
    bad[3] = np.inf
    assert post(signed_in, bad.tobytes()).status_code == 400
    assert list(clips_dir.iterdir()) == []


def test_counts_and_delete_are_per_user(signed_in, user, db_factory, clips_dir):
    first = post(signed_in, clip_bytes(seed=1)).json()["id"]
    post(signed_in, clip_bytes(seed=2))
    post(signed_in, clip_bytes(seed=3), label="B")
    assert signed_in.get("/api/clips/counts").json() == {"A": 2, "B": 1}

    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.commit()
        other_id = other.id
    signed_in.post(f"/test/login/{other_id}")
    assert signed_in.get("/api/clips/counts").json() == {}
    assert signed_in.delete(f"/api/clips/A/{first}").status_code == 404

    signed_in.post(f"/test/login/{user.id}")
    assert signed_in.delete(f"/api/clips/A/{first}").status_code == 204
    assert signed_in.delete(f"/api/clips/A/{first}").status_code == 404
    assert signed_in.get("/api/clips/counts").json() == {"A": 1, "B": 1}


def test_deleting_the_account_deletes_its_clips(signed_in, user, db_factory, clips_dir):
    post(signed_in, clip_bytes(seed=1))
    post(signed_in, clip_bytes(seed=2), label="B")
    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.commit()
        other_id = other.id
    signed_in.post(f"/test/login/{other_id}")
    kept = post(signed_in, clip_bytes(seed=3)).json()["id"]

    signed_in.post(f"/test/login/{user.id}")
    assert signed_in.delete("/api/me").status_code == 204
    assert [p.stem for p in clips_dir.glob("*/*.npz")] == [kept]


def test_idle_clips_are_accepted_without_a_sign_row(signed_in, clips_dir):
    assert post(signed_in, clip_bytes(), label="_idle").status_code == 201
    assert signed_in.get("/api/clips/counts").json() == {"_idle": 1}


def test_so_many_clips_of_one_sign_and_no_more(signed_in, clips_dir, monkeypatch):
    monkeypatch.setattr(get_settings(), "max_clips_per_sign", 2)
    (clips_dir / "A").mkdir()
    (clips_dir / "A" / "u999_other.npz").touch()  # somebody else's does not count
    first = send(signed_in, take="1" * 32).json()["id"]
    assert send(signed_in, take="2" * 32).status_code == 201
    assert send(signed_in, take="3" * 32).status_code == 429
    assert send(signed_in, take="2" * 32).status_code == 201  # kept already, and sent again
    assert send(signed_in, take="3" * 32, label="B").status_code == 201
    assert signed_in.get("/api/clips/counts").json() == {"A": 2, "B": 1}
    assert signed_in.delete(f"/api/clips/A/{first}").status_code == 204
    assert send(signed_in, take="3" * 32).status_code == 201


def test_oversized_body_is_refused_without_reading_it_all(signed_in, clips_dir):
    def chunks():
        for _ in range(1000):  # 1 MB, well past any valid take
            yield b"\0" * 1024

    response = signed_in.post("/api/clips", params={"label": "A", "fps": 30}, content=chunks())
    assert response.status_code == 413
    assert list(clips_dir.iterdir()) == []


def send(client, take=TAKE, label="A", seed=1):
    return client.post("/api/clips", params={"label": label, "fps": 30, "take": take}, content=clip_bytes(seed=seed))


def test_a_clip_sent_twice_is_kept_once(signed_in, clips_dir):
    first = send(signed_in)
    kept = clips_dir / "A" / f"{first.json()['id']}.npz"
    before = kept.read_bytes()
    assert first.status_code == 201
    # The same answer, whatever comes along with the id the second time.
    for again in (send(signed_in), send(signed_in, label="B", seed=2)):
        assert (again.status_code, again.json()) == (201, first.json())
    assert list(clips_dir.glob("*/*")) == [kept]
    assert kept.read_bytes() == before


def test_a_clip_id_of_someone_else_reveals_and_changes_nothing(signed_in, user, db_factory, clips_dir):
    mine = send(signed_in).json()["id"]
    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.commit()
    signed_in.post(f"/test/login/{other.id}")
    theirs = send(signed_in, label="B", seed=2)
    assert theirs.json() == {"id": f"u{other.id}_{TAKE}", "label": "B", "frames": 30}
    assert signed_in.delete("/api/clips", params={"take": TAKE}).status_code == 204
    assert [p.stem for p in clips_dir.glob("*/*.npz")] == [mine]
    # Nor can it be told from an id nobody has.
    assert signed_in.delete("/api/clips", params={"take": TAKE}).status_code == 204


def test_a_clip_can_be_discarded_without_knowing_whether_it_arrived(signed_in, clips_dir):
    send(signed_in)
    for _ in range(2):
        assert signed_in.delete("/api/clips", params={"take": TAKE}).status_code == 204
        assert list(clips_dir.glob("*/*.npz")) == []


def test_a_clip_that_was_discarded_is_not_stored_when_it_comes_late(signed_in, clips_dir, monkeypatch):
    def discard():
        assert signed_in.delete("/api/clips", params={"take": TAKE}).status_code == 204

    discard()  # the browser had given up on it, and it was still on its way
    assert send(signed_in).status_code == 410
    assert list(clips_dir.glob("*/*")) == []

    # The same while it is being written.
    other = "f" * 32

    def write(path, *args):
        assert signed_in.delete("/api/clips", params={"take": other}).status_code == 204
        write_clip(path, *args)

    monkeypatch.setattr("app.routes.clips.write_clip", write)
    assert send(signed_in, take=other).status_code == 410
    assert list(clips_dir.glob("*/*")) == []


def test_a_clip_that_is_sent_again_and_discarded_at_that_moment_is_gone(signed_in, clips_dir, monkeypatch):
    send(signed_in)

    def find(*args):
        patch.undo()  # discarding asks as well
        found = find_clips(*args)
        assert found and signed_in.delete("/api/clips", params={"take": TAKE}).status_code == 204
        return found

    with monkeypatch.context() as patch:
        patch.setattr("app.routes.clips.find_clips", find)
        assert send(signed_in).status_code == 410
    assert list(clips_dir.glob("*/*")) == []


@pytest.mark.parametrize("take", ["", "x", TAKE.upper(), TAKE + "0", "../" + TAKE[3:], "*" * 32])
def test_strange_take_ids_are_refused(signed_in, clips_dir, take):
    assert send(signed_in, take=take).status_code == 422
    assert signed_in.delete("/api/clips", params={"take": take}).status_code == 422
    assert signed_in.post("/api/training/samples", params={"label": "A", "fps": 30, "take": take},
                          content=clip_bytes(), headers={"X-Contributor": "a" * 32}).status_code == 422


def test_a_clip_that_fails_to_be_written_leaves_nothing(signed_in, clips_dir, monkeypatch):
    def full(file, **_):
        file.write(b"half")
        raise OSError("disk full")

    monkeypatch.setattr(np, "savez_compressed", full)
    with pytest.raises(OSError, match="disk full"):
        send(signed_in)
    assert list(clips_dir.glob("*/*")) == []


def saved(client, count: int, clips_dir, label="A", start=1_800_000_000) -> list[str]:
    """Records so many clips, a second apart, and gives their ids, newest first."""
    ids = []
    for i in range(count):
        ids.insert(0, post(client, clip_bytes(frames=20 + i, seed=i), label=label, fps=20).json()["id"])
        os.utime(clips_dir / label / f"{ids[0]}.npz", (start + i, start + i))
    return ids


@pytest.fixture
def other(db_factory):
    """Whose id begins like that of `user`, as u1 and u11 do."""
    with db_factory() as db:
        other = User(id=int(f"{db.scalar(select(func.max(User.id)))}1"), google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.commit()
        return other


def test_clips_are_listed_newest_first_a_page_at_a_time(signed_in, user, other, clips_dir):
    ids = saved(signed_in, 5, clips_dir)
    saved(signed_in, 1, clips_dir, label="B")
    signed_in.post(f"/test/login/{other.id}")
    theirs = saved(signed_in, 2, clips_dir)
    assert [c["id"] for c in signed_in.get("/api/clips?label=A").json()["clips"]] == theirs
    signed_in.post(f"/test/login/{user.id}")

    first = signed_in.get("/api/clips?label=A&limit=2").json()
    assert first["clips"][0] == {"id": ids[0], "saved_at": "2027-01-15T08:00:04+00:00", "frames": 24, "fps": 20}
    signed_in.delete(f"/api/clips/A/{ids[1]}")  # the page goes on from there all the same
    second = signed_in.get("/api/clips", params={"label": "A", "limit": 2, "before": first["next"]}).json()
    third = signed_in.get("/api/clips", params={"label": "A", "limit": 2, "before": second["next"]}).json()
    assert [c["id"] for page in (first, second, third) for c in page["clips"]] == ids
    assert third["next"] is None
    exact = signed_in.get("/api/clips?label=A&limit=4").json()
    assert len(exact["clips"]) == 4 and exact["next"] is None
    assert signed_in.get("/api/clips?label=C").json() == {"clips": [], "next": None}


def test_clips_of_the_same_moment_are_neither_skipped_nor_repeated(signed_in, clips_dir):
    """As in a folder that was restored from a copy."""
    ids = saved(signed_in, 5, clips_dir)
    for path in clips_dir.glob("A/*"):
        os.utime(path, (1, 1))
    seen, place = [], {}
    while place is not None:
        page = signed_in.get("/api/clips", params={"label": "A", "limit": 2, **place}).json()
        seen += [c["id"] for c in page["clips"]]
        place = {"before": page["next"]} if page["next"] else None
    assert sorted(seen) == sorted(ids) and len(seen) == 5


def test_a_page_opens_only_its_own_files_and_unpacks_no_frames(signed_in, clips_dir, monkeypatch):
    saved(signed_in, 6, clips_dir)
    opened, unpacked = [], []
    real, read = zipfile.ZipFile, zipfile.ZipExtFile.read
    monkeypatch.setattr(zipfile, "ZipFile", lambda path, *args: opened.append(path) or real(path, *args))

    def counted(self, n=-1):
        data = read(self, n)
        unpacked.append(len(data))
        return data

    monkeypatch.setattr(zipfile.ZipExtFile, "read", counted)
    assert len(signed_in.get("/api/clips?label=A&limit=2").json()["clips"]) == 2
    assert len(opened) == 2
    assert sum(unpacked) < 1000  # one frame alone is 1024 bytes


def with_hand(pattern: str) -> bytes:
    """One frame for each character: L and R have that hand, a dot has none."""
    frames = np.frombuffer(clip_bytes(len(pattern)), dtype="<f4").reshape(-1, FRAME_SIZE).copy()
    for frame, seen in zip(frames, pattern):
        if seen != "L":
            frame[LEFT_HAND:RIGHT_HAND] = 0
        if seen != "R":
            frame[RIGHT_HAND:POSE] = 0
    return frames.tobytes()


def test_clips_with_no_hand_for_most_of_the_time_are_named_newest_first(signed_in, user, other, clips_dir, monkeypatch):
    signed_in.post(f"/test/login/{other.id}")
    post(signed_in, with_hand(".....RRR"))
    signed_in.post(f"/test/login/{user.id}")
    ids = {}
    for i, pattern in enumerate([".....RRR", "....RRLL", "RRR.....", "........"]):
        ids[pattern] = post(signed_in, with_hand(pattern), fps=8).json()["id"]
        os.utime(clips_dir / "A" / f"{ids[pattern]}.npz", (1_800_000_000 + i, 1_800_000_000 + i))
    post(signed_in, with_hand(".....RRR"), label="B")
    post(signed_in, with_hand(".....RRR"), label="_idle")
    (clips_dir / "A" / f"u{user.id}_damaged.npz").write_bytes(b"")

    found = signed_in.get("/api/clips/unseen?label=A").json()
    assert [(c["id"], c["hand"]) for c in found] == [(ids["........"], 0), (ids["RRR....."], 3), (ids[".....RRR"], 3)]
    assert found[2] == {"id": ids[".....RRR"], "saved_at": "2027-01-15T08:00:00+00:00", "frames": 8, "fps": 8, "hand": 3}
    assert signed_in.get("/api/clips/unseen?label=_idle").json() == []  # resting hands may be out of view
    assert signed_in.get("/api/clips/unseen?label=C").json() == []
    assert signed_in.get("/api/clips/unseen?label=..").status_code == 404

    os.remove(clips_dir / "A" / f"u{user.id}_damaged.npz")
    monkeypatch.setattr(get_settings(), "max_clips_per_sign", 2)  # no more are looked at than may be kept
    assert [c["hand"] for c in signed_in.get("/api/clips/unseen?label=A").json()] == [0, 3]
    signed_in.post("/api/auth/logout")
    assert signed_in.get("/api/clips/unseen?label=A").status_code == 401


def test_a_damaged_clip_is_listed_and_can_be_deleted(signed_in, user, clips_dir):
    (clips_dir / "A").mkdir()
    whole = post(signed_in, clip_bytes()).json()["id"]
    data = (clips_dir / "A" / f"{whole}.npz").read_bytes()
    entry = data.index(b"PK\x01\x02")
    broken = {
        "empty": b"",
        "cut": data[: len(data) // 2],
        "text": b"not a zip file",
        # One wrong byte in the list of what is in the file: the version it needs, or that it is encrypted.
        "version": data[: entry + 6] + b"\x72" + data[entry + 7 :],
        "locked": data[: entry + 8] + b"\x01" + data[entry + 9 :],
    }
    for name, content in broken.items():
        (clips_dir / "A" / f"u{user.id}_{name}.npz").write_bytes(content)
    listed = {c["id"]: c["frames"] for c in signed_in.get("/api/clips?label=A").json()["clips"]}
    assert listed == {whole: 30, **{f"u{user.id}_{name}": None for name in broken}}
    for name in broken:
        assert signed_in.get(f"/api/clips/A/u{user.id}_{name}").status_code == 422
        assert signed_in.delete(f"/api/clips/A/u{user.id}_{name}").status_code == 204


def test_a_clip_can_be_read_back_by_its_owner_alone(signed_in, user, other, clips_dir):
    clip = post(signed_in, clip_bytes()).json()["id"]
    response = signed_in.get(f"/api/clips/A/{clip}")
    assert response.content == clip_bytes()
    assert response.headers["cache-control"] == "no-store"
    assert signed_in.get(f"/api/clips/B/{clip}").status_code == 404
    signed_in.post(f"/test/login/{other.id}")
    assert signed_in.get(f"/api/clips/A/{clip}").status_code == 404
    signed_in.post("/api/auth/logout")
    for path in ("/api/clips?label=A", f"/api/clips/A/{clip}"):
        assert signed_in.get(path).status_code == 401
    assert signed_in.delete("/api/clips?label=A").status_code == 401


def test_deleting_needs_to_be_told_which_clips(signed_in, clips_dir):
    post(signed_in, clip_bytes())
    for query in ("", f"?take={TAKE}&label=A"):
        assert signed_in.delete(f"/api/clips{query}").status_code == 422
    assert signed_in.get("/api/clips/counts").json() == {"A": 1}


def test_all_clips_of_a_sign_go_and_no_others(signed_in, user, other, clips_dir):
    signed_in.post(f"/test/login/{other.id}")
    theirs = saved(signed_in, 1, clips_dir)
    signed_in.post(f"/test/login/{user.id}")
    saved(signed_in, 3, clips_dir)
    kept = saved(signed_in, 1, clips_dir, label="B")
    assert signed_in.delete("/api/clips?label=A", headers={"X-User-Id": str(other.id)}).status_code == 409
    assert signed_in.get("/api/clips/counts").json() == {"A": 3, "B": 1}
    for _ in range(2):  # again after a lost answer
        assert signed_in.delete("/api/clips?label=A").status_code == 204
    assert sorted(p.stem for p in clips_dir.glob("*/*")) == sorted(theirs + kept)


@pytest.mark.parametrize("trick", ["..", ".", "*", "[A]", "A%2F..%2FB", "%2e%2e", "..%2F..", "A%00", "A" * 300, "", "A%5C.."])
def test_a_label_or_id_cannot_lead_elsewhere(signed_in, user, clips_dir, trick):
    clip = post(signed_in, clip_bytes()).json()["id"]
    outside = clips_dir.parent / f"u{user.id}_x.npz"
    outside.write_bytes(b"")
    mine = f"u{user.id}_"
    refused = (404, 405, 422)
    assert signed_in.get(f"/api/clips?label={trick}").status_code in refused
    for path in (f"{trick}/{clip}", f"{trick}/{mine}x", f"A/{trick}", f"A/{mine}{trick}"):
        for ask in (signed_in.get, signed_in.delete):
            assert ask(f"/api/clips/{path}").status_code in refused, path
    assert signed_in.delete(f"/api/clips?label={trick}").status_code in refused
    for before in (trick, f"1-{trick}", f"-1-{clip}"):
        assert signed_in.get(f"/api/clips?label=A&before={before}").status_code == 422
    assert outside.exists()
    assert signed_in.get("/api/clips/counts").json() == {"A": 1}


@pytest.mark.parametrize("read", [count_clips, lambda folder, signer: list_clips(folder, signer, "A", 20),
                                  lambda folder, signer: list_unseen(folder, signer, "A", 20) == []])
def test_folders_are_read_by_one_request_at_a_time(signed_in, user, clips_dir, monkeypatch, read):
    """Together, each takes many times as long, and so does everything else."""
    post(signed_in, clip_bytes())
    both = threading.Barrier(2)
    met = []
    glob = Path.glob

    def meet(path, pattern):
        try:
            both.wait(timeout=0.5)
            met.append(path)
        except threading.BrokenBarrierError:
            pass
        return glob(path, pattern)

    monkeypatch.setattr(Path, "glob", meet)
    with ThreadPoolExecutor(2) as pool:
        answers = [pool.submit(read, clips_dir, f"u{user.id}") for _ in range(2)]
        assert all(a.result() for a in answers)
    assert met == []
