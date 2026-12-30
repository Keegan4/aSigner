"""What the account page (/account) asks of the server: counts, the download and deleting the account."""
import json
import os
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, event, insert, select, text

from app.main import app
from app.models import Attempt, Progress, Sign, TrainingSample, Translation, User
from app.recognition.features import TAKE_MAX_BYTES
from app.routes import clips as clips_route
from app.routes import translations as translations_route
from app.services import account
from app.services.clips import delete_clips_for, get_clips_dir, signer_id
from tests.test_clips import clip_bytes, post

START = datetime(2026, 1, 1, tzinfo=timezone.utc)


@pytest.fixture
def clips_dir(tmp_path):
    app.dependency_overrides[get_clips_dir] = lambda: tmp_path
    return tmp_path


@pytest.fixture
def other(db_factory):
    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com", name="Other")
        db.add(other)
        db.commit()
        return other


def fill(db_factory, user, rows: int, sentence="Hello."):
    """So many attempts and translations, and progress in two signs. Attempts come in
    threes with the same time, which a page may end in the middle of."""
    with db_factory() as db:
        signs = db.scalars(select(Sign.id).order_by(Sign.id).limit(2)).all()
        db.execute(insert(Attempt), [
            {"user_id": user.id, "sign_id": signs[i % 2], "score": i / rows, "passed": i % 2 == 0, "read_as": "A" if i % 2 == 0 else None,
             "created_at": START + timedelta(seconds=i // 3)}
            for i in range(rows)
        ])
        db.execute(insert(Translation), [
            {"user_id": user.id, "glosses": ["A", "B"], "sentence": f"{sentence} {i}", "created_at": START}
            for i in range(rows)
        ])
        db.add_all(Progress(user_id=user.id, sign_id=s, mastery=2, streak=1, next_review_at=START) for s in signs)
        db.commit()


@pytest.mark.parametrize("path", ["/api/me/stored", "/api/me/export"])
def test_needs_a_session(client, path):
    assert client.get(path).status_code == 401


def test_a_named_download_needs_a_session(client, user):
    assert client.post("/api/me/export", data={"user": user.id}).status_code == 401


def test_counts_are_of_the_user_alone(signed_in, user, other, db_factory, clips_dir):
    empty = {"id": user.id, "email": user.email, "name": user.name,
             "attempts": 0, "progress": 0, "translations": 0, "clips": 0}
    fill(db_factory, other, 5)
    assert signed_in.get("/api/me/stored").json() == empty
    fill(db_factory, user, 7)
    post(signed_in, clip_bytes())
    post(signed_in, clip_bytes(seed=1), label="B")
    assert signed_in.get("/api/me/stored").json() == {
        **empty, "attempts": 7, "progress": 2, "translations": 7, "clips": 2}


def test_the_download_has_everything_of_the_user_and_nothing_else(
    signed_in, user, other, db_factory, clips_dir, monkeypatch
):
    monkeypatch.setattr(account, "PAGE", 4)
    fill(db_factory, user, 12, sentence='Zoë said "hi"\n')  # the last page is empty
    fill(db_factory, other, 5, sentence="Not yours.")
    post(signed_in, clip_bytes())
    response = signed_in.get("/api/me/export")
    assert response.headers["content-type"] == "application/json"
    assert response.headers["content-disposition"].startswith('attachment; filename="asigner-data-')
    assert response.headers["cache-control"] == "no-store"
    data = json.loads(response.text)
    assert data["profile"] == {
        "name": "Learner", "email": "learner@example.com", "picture": None, "google_account_id": "sub-1",
        "joined_at": data["profile"]["joined_at"],
    }
    assert datetime.fromisoformat(data["profile"]["joined_at"]).utcoffset() == timedelta(0)
    assert data["recorded_clips"] == {"count": 1, "by_sign": {"A": 1}}
    assert [a["score"] for a in data["attempts"]] == [i / 12 for i in range(12)]
    assert data["attempts"][4] == {
        "sign": "A", "score": 4 / 12, "passed": True, "read_as": "A", "created_at": "2026-01-01T00:00:01+00:00"}
    assert [t["sentence"] for t in data["translations"]] == [f'Zoë said "hi"\n {i}' for i in range(12)]
    assert data["translations"][0]["glosses"] == ["A", "B"]
    assert data["progress"][1] == {
        "sign": "B", "mastery": 2, "streak": 1, "next_review_at": "2026-01-01T00:00:00+00:00"}
    assert "Not yours." not in response.text and "other@example.com" not in response.text
    assert any("/record" in line for line in data["left_out"])


def test_a_page_downloads_only_the_data_of_the_user_it_names(signed_in, user, other, db_factory, clips_dir):
    fill(db_factory, user, 3)
    named = signed_in.post("/api/me/export", data={"user": user.id})
    assert named.headers["content-disposition"].startswith('attachment; filename="asigner-data-')
    assert len(named.json()["attempts"]) == 3
    signed_in.post(f"/test/login/{other.id}")  # in another tab
    for body in ({"user": user.id}, {}, {"user": "x"}):
        refused = signed_in.post("/api/me/export", data=body)
        assert refused.status_code == 409
        assert "content-disposition" not in refused.headers
    assert signed_in.get("/api/me/export", headers={"X-User-Id": str(user.id)}).status_code == 409


def test_a_download_does_not_hold_a_long_body(signed_in):
    assert signed_in.post("/api/me/export", content=b"x" * (TAKE_MAX_BYTES + 1)).status_code == 413


def test_the_download_of_a_new_account_is_whole(signed_in, clips_dir):
    data = signed_in.get("/api/me/export").json()
    assert (data["attempts"], data["progress"], data["translations"]) == ([], [], [])
    assert data["recorded_clips"] == {"count": 0, "by_sign": {}}


def test_a_long_download_is_read_in_pages_and_holds_no_connection(
    client, user, db_factory, connections_held, queries
):
    fill(db_factory, user, 3000)
    queries.clear()
    held, sizes, text = set(), [], ""
    for chunk in account.export(db_factory, user, {}):
        held.add(connections_held())  # while the browser takes its time with it
        sizes.append(len(chunk))
        text += chunk
    assert held == {0}
    data = json.loads(text)
    assert len(data["attempts"]) == len(data["translations"]) == 3000
    assert max(sizes) < 200 * account.PAGE < len(text)
    assert len([q for q in queries if q.startswith("SELECT")]) == 2 + 2 * (3000 // account.PAGE + 1)


def test_a_page_of_translations_does_not_go_through_everybody_s(signed_in, user, other, db_factory):
    """One of two users with thousands each, and the page wanted is at the far end of the other's."""
    fill(db_factory, user, 6000)
    fill(db_factory, other, 6000)
    asked = []
    with db_factory() as db:
        db.execute(text("ANALYZE"))
        db.commit()
    event.listen(db_factory.kw["bind"], "before_cursor_execute", lambda *args: asked.append(args[2:4]))
    newest = signed_in.get("/api/translations?limit=50").json()
    older = signed_in.get(f"/api/translations?limit=50&before={newest[-1]['id']}").json()
    assert [t["sentence"] for t in newest + older] == [f"Hello. {i}" for i in range(5999, 5899, -1)]
    assert signed_in.get(f"/api/translations?limit=50&before={10**12}").json() == newest
    "".join(account.export(db_factory, other, {}))
    read = [q for q in asked if "FROM translations" in q[0]]
    assert len(read) == 3 + 6000 // account.PAGE + 1
    with db_factory() as db:
        explain = "EXPLAIN " if db.bind.dialect.name == "postgresql" else "EXPLAIN QUERY PLAN "
        for statement, values in read:
            plan = str(db.connection().exec_driver_sql(explain + statement, values).all())
            assert "ix_translations_user_id_id" in plan and "SCAN" not in plan, plan


def test_deleting_removes_rows_and_clips_and_the_cookie(signed_in, user, other, db_factory, clips_dir):
    for owner in (user, other):
        fill(db_factory, owner, 3)
        signed_in.post(f"/test/login/{owner.id}")
        post(signed_in, clip_bytes())
    with db_factory() as db:  # anonymous, so it stays
        db.add(TrainingSample(label="A", frames=b"", frame_count=0, fps=30, contributor="t"))
        db.commit()
    signed_in.post(f"/test/login/{user.id}")
    response = signed_in.delete("/api/me", headers={"X-User-Id": str(user.id)})
    assert response.status_code == 204
    assert "expires=Thu, 01 Jan 1970" in response.headers["set-cookie"]
    assert not signed_in.cookies
    with db_factory() as db:
        assert db.scalars(select(User.id)).all() == [other.id]
        for table in (Attempt, Progress, Translation):
            assert set(db.scalars(select(table.user_id))) == {other.id}
        assert len(db.scalars(select(TrainingSample)).all()) == 1
    assert [p.name.split("_")[0] for p in clips_dir.glob("*/*")] == [f"u{other.id}"]


def test_asking_again_after_a_lost_answer_says_the_same(signed_in, user, other, clips_dir):
    cookies = dict(signed_in.cookies)
    assert signed_in.delete("/api/me").status_code == 204
    assert signed_in.delete("/api/me").status_code == 401  # no cookie, so nobody to delete
    signed_in.cookies.update(cookies)  # as when the answer never came
    assert signed_in.get("/api/me").status_code == 401
    assert signed_in.delete("/api/me", headers={"X-User-Id": str(user.id)}).status_code == 204
    signed_in.cookies.clear()
    signed_in.post(f"/test/login/{other.id}")
    assert signed_in.get("/api/me").status_code == 200


def test_a_page_of_somebody_else_changes_nothing(signed_in, user, other, clips_dir):
    """Left open in one tab while another signs in as `user`."""
    theirs = {"X-User-Id": str(other.id)}
    clip = post(signed_in, clip_bytes()).json()["id"]
    take = {"label": "A", "fps": 30, "take": "a" * 32}
    assert signed_in.delete("/api/me", headers=theirs).status_code == 409
    assert signed_in.post("/api/clips", params=take, content=clip_bytes(), headers=theirs).status_code == 409
    assert signed_in.delete("/api/clips", params={"take": "a" * 32}, headers=theirs).status_code == 409
    assert signed_in.delete(f"/api/clips/A/{clip}", headers=theirs).status_code == 409
    assert signed_in.get("/api/me").json()["id"] == user.id
    assert signed_in.get("/api/clips/counts").json() == {"A": 1}


@pytest.mark.parametrize("deleted", ["before it is written", "while it is written", "but for the account itself", "after it is written"])
def test_a_clip_saved_while_the_account_goes_is_not_left_behind(
    signed_in, user, clips_dir, monkeypatch, deleted
):
    write_clip = clips_route.write_clip

    def write(*args):
        if deleted == "after it is written":
            write_clip(*args)
        assert signed_in.delete("/api/me").status_code == 204
        if deleted == "before it is written":
            write_clip(*args)

    def move(*args):
        if deleted == "while it is written":
            assert signed_in.delete("/api/me").status_code == 204
        else:
            delete_clips_for(signer_id(user.id), clips_dir)
        replace(*args)

    if deleted in ("while it is written", "but for the account itself"):
        replace = os.replace
        monkeypatch.setattr(os, "replace", move)
    else:
        monkeypatch.setattr(clips_route, "write_clip", write)
    assert post(signed_in, clip_bytes()).status_code == 401
    assert list(clips_dir.glob("*/*")) == []


def test_a_sentence_saved_while_the_account_goes_is_refused(signed_in, db_factory, monkeypatch):
    save = translations_route.save_translation

    async def after_all_is_gone(sessions, user_id, glosses):
        with sessions() as db:
            db.execute(delete(User).where(User.id == user_id))
            db.commit()
        return await save(sessions, user_id, glosses)

    monkeypatch.setattr(translations_route, "save_translation", after_all_is_gone)
    assert signed_in.post("/api/translations", json={"glosses": ["A"]}).status_code == 401
    with db_factory() as db:
        assert db.scalars(select(Translation)).all() == []


def test_other_sites_cannot_delete_the_account(client, user):
    """The cookie is not sent along from another site, and a browser asks first before a
    DELETE from any other origin, even one on the same site, and is not allowed."""
    cookie = client.post(f"/test/login/{user.id}").headers["set-cookie"].lower()
    assert "samesite=lax" in cookie and "httponly" in cookie
    asked = client.options("/api/me", headers={
        "Origin": "https://evil.example", "Access-Control-Request-Method": "DELETE"})
    assert not asked.is_success
    assert not [name for name in asked.headers if name.startswith("access-control-")]
    for path in ("/api/me", "/api/me/delete"):  # nothing a form could send does it
        assert client.post(path).status_code in (404, 405)
    assert client.get("/api/me").status_code == 200
