import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pytest

from app.core.config import get_settings
from app.main import app
from app.models import User
from app.recognition.features import FRAME_SIZE, normalise
from app.services.clips import count_clips, get_clips_dir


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


def test_folders_are_counted_by_one_request_at_a_time(signed_in, clips_dir, monkeypatch):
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
        counts = [pool.submit(count_clips, clips_dir, "u1") for _ in range(2)]
        assert [c.result() for c in counts] == [{"A": 1}, {"A": 1}]
    assert met == []
