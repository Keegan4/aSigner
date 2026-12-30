import json

import httpx
import pytest
from sqlalchemy import create_engine, func, select, text
from sqlalchemy.orm import Session, sessionmaker
from starlette.websockets import WebSocketDisconnect

from app.core.config import get_settings
from app.core.db import Base, get_session_factory, make_engine
from app.main import app
from app.models import Attempt, Lesson, LessonSign, Progress, Sign, Translation, User, UserSession, now
from app.recognition.recogniser import UnusableModel, get_recogniser
from app.routes import auth
from app.routes.auth import upsert_user
from app.seed import load_seed


def test_health(client):
    assert client.get("/api/health").json() == {"status": "ok"}


def test_ready_needs_the_database_but_not_a_model(client, tmp_path):
    response = client.get("/api/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ok", "database": True, "model": False}

    unreachable = make_engine(f"sqlite:///{tmp_path / 'missing' / 'x.db'}")
    app.dependency_overrides[get_session_factory] = lambda: sessionmaker(bind=unreachable)
    app.dependency_overrides[get_recogniser] = lambda: object()
    response = client.get("/api/ready")
    assert response.status_code == 503
    assert response.json() == {"status": "unavailable", "database": False, "model": True}
    assert client.get("/api/health").status_code == 200


def test_pool_settings_apply_to_postgres_only(monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "db_pool_size", 3)
    monkeypatch.setattr(settings, "db_max_overflow", 4)
    monkeypatch.setattr(settings, "db_pool_timeout", 2.5)
    pool = make_engine("postgresql+psycopg://nobody@localhost/none").pool  # does not connect
    assert (pool.size(), pool._max_overflow, pool.timeout()) == (3, 4, 2.5)
    with make_engine("sqlite://").connect() as connection:
        assert connection.scalar(text("SELECT 1")) == 1


def test_protected_routes_need_a_session(client):
    assert client.get("/api/me").status_code == 401
    assert client.get("/api/translations").status_code == 401
    assert client.delete("/api/me").status_code == 401


@pytest.mark.parametrize("given", [None, "google_client_id", "google_client_secret"])
def test_without_all_that_google_needs_its_sign_in_is_not_offered_and_leads_back(client, monkeypatch, given):
    if given:
        monkeypatch.setattr(get_settings(), given, "x")
    assert client.get("/api/auth/methods").json()["google"] is False
    answer = client.get("/api/auth/login", follow_redirects=False)
    assert answer.headers["location"] == "http://localhost:3000/?sign-in=failed"


def test_me_and_logout(signed_in):
    assert signed_in.get("/api/me").json()["email"] == "learner@example.com"
    assert signed_in.post("/api/auth/logout").status_code == 204
    assert signed_in.get("/api/me").status_code == 401


def test_lessons_are_seeded_in_order(client):
    lessons = client.get("/api/lessons").json()
    assert lessons[0]["slug"] == "alphabet"
    assert lessons[0]["sign_count"] == 26
    signs = client.get("/api/lessons/alphabet").json()["signs"]
    assert [s["gloss"] for s in signs] == list("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
    assert client.get("/api/lessons/nope").status_code == 404


def test_lessons_take_the_same_number_of_queries_however_long(client, db_factory, queries):
    with db_factory() as db:
        db.add(Lesson(slug="empty", title="Empty", position=99))
        db.commit()
    queries.clear()
    lessons = client.get("/api/lessons").json()
    assert (lessons[-1]["slug"], lessons[-1]["sign_count"]) == ("empty", 0)
    assert len(queries) == 1
    queries.clear()
    assert len(client.get("/api/lessons/alphabet").json()["signs"]) == 26
    assert len(queries) == 2  # the lesson, then its signs
    assert client.get("/api/lessons/empty").json()["signs"] == []


def test_lessons_say_which_signs_the_model_can_score(client):
    without = client.get("/api/lessons").json()
    assert [l["can_score_count"] for l in without] == [None, None]
    assert client.get("/api/lessons/alphabet").json()["signs"][0]["can_score"] is None

    class Model:
        labels = ["B", "A", "_idle"]

    for model, count, learnt in [(Model(), 2, ["A", "B"]), (UnusableModel(), None, [])]:
        app.dependency_overrides[get_recogniser] = lambda: model
        assert [l["can_score_count"] for l in client.get("/api/lessons").json()] == [count, count and 0]
        signs = client.get("/api/lessons/alphabet").json()["signs"]
        assert [s["gloss"] for s in signs if s["can_score"]] == learnt


def test_every_sign_is_listed_once_to_find_it_by_name(client, db_factory, queries):
    with db_factory() as db:
        again = db.scalar(select(Sign).where(Sign.gloss == "A"))
        db.add(Lesson(slug="mixed", title="Mixed", position=99, items=[LessonSign(sign_id=again.id)]))
        db.add(Sign(gloss="NOWHERE", category="gone"))
        db.commit()

    class Model:
        labels = ["B", "GOOD"]

    queries.clear()
    without = client.get("/api/signs").json()
    assert len(queries) == 1
    assert [(l["slug"], len(l["signs"])) for l in without] == [("alphabet", 26), ("basic-words", 24)]
    assert without[0]["title"] == "Fingerspelling A-Z"
    # As in its lesson, so that a review need not ask for the lessons of what is due.
    assert without[0]["signs"] == client.get("/api/lessons/alphabet").json()["signs"]
    assert without[1]["signs"] == client.get("/api/lessons/basic-words").json()["signs"]

    app.dependency_overrides[get_recogniser] = lambda: Model()
    signs = [s for l in client.get("/api/signs").json() for s in l["signs"]]
    assert [s["gloss"] for s in signs if s["can_score"]] == ["B", "GOOD"]


def test_every_letter_links_to_the_sign_banks_one_page_of_them(client):
    signs = client.get("/api/lessons/alphabet").json()["signs"]
    assert {sign["sign_bank_url"] for sign in signs} == {"https://blogs.ntu.edu.sg/sgslsignbank/alphabet/"}


def test_basic_words_link_to_the_sign_bank_and_describe_nothing(client):
    lessons = client.get("/api/lessons").json()
    assert [l["slug"] for l in lessons] == ["alphabet", "basic-words"]
    signs = client.get("/api/lessons/basic-words").json()["signs"]
    assert len(signs) == lessons[1]["sign_count"] == 24
    assert {"YES", "NO"} <= {s["gloss"] for s in signs}  # not read as YAML booleans
    for sign in signs:
        assert sign["sign_bank_url"].startswith("https://blogs.ntu.edu.sg/sgslsignbank/word/")
        assert sign["description"] is None and sign["demo_path"] is None


def test_upsert_user_updates_instead_of_duplicating(db_factory):
    with db_factory() as db:
        first = upsert_user(db, {"sub": "g-1", "email": "a@example.com", "name": "A"})
        second = upsert_user(db, {"sub": "g-1", "email": "b@example.com", "name": "B"})
        assert first.id == second.id
        assert db.scalars(select(User)).one().email == "b@example.com"


def test_translation_history_is_per_user(signed_in, user, db_factory):
    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.flush()
        mine = Translation(user_id=user.id, glosses=["ME", "HOME", "GO"], sentence="I am going home.")
        theirs = Translation(user_id=other.id, glosses=["HELLO"], sentence="Hello.")
        db.add_all([mine, theirs])
        db.commit()
        mine_id, theirs_id = mine.id, theirs.id

    rows = signed_in.get("/api/translations").json()
    assert [r["sentence"] for r in rows] == ["I am going home."]
    assert rows[0]["glosses"] == ["ME", "HOME", "GO"]
    assert signed_in.delete(f"/api/translations/{theirs_id}").status_code == 404
    assert signed_in.delete(f"/api/translations/{mine_id}").status_code == 204
    assert signed_in.get("/api/translations").json() == []


def test_a_correction_is_kept_beside_what_was_read(signed_in, user, db_factory):
    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.flush()
        mine = Translation(user_id=user.id, glosses=["C", "O", "F", "E"], sentence="COFE")
        theirs = Translation(user_id=other.id, glosses=["A"], sentence="A")
        db.add_all([mine, theirs])
        db.commit()
        mine_id, theirs_id = mine.id, theirs.id

    def correct(words, translation_id=mine_id, **kwargs):
        return signed_in.patch(f"/api/translations/{translation_id}", json={"corrected": words}, **kwargs)

    before = signed_in.get("/api/translations").json()
    assert before[0]["corrected"] is None
    answer = correct("  I want\n coffee ☕ ")
    assert answer.status_code == 200
    assert answer.json() == {**before[0], "corrected": "I want coffee ☕"}
    assert signed_in.get("/api/translations").json() == [answer.json()]
    [exported] = signed_in.get("/api/me/export").json()["translations"]
    assert (exported["glosses"], exported["sentence"], exported["corrected"]) == (
        ["C", "O", "F", "E"], "COFE", "I want coffee ☕")

    # What was written, or nothing, is no correction.
    for words in ("COFE", None, "", "  "):
        correct("COFFEE")
        assert correct(words).json()["corrected"] is None

    assert correct("x" * 500).status_code == 200
    assert correct("x" * 501).status_code == 422
    assert signed_in.patch(f"/api/translations/{mine_id}", json={}).status_code == 422
    assert correct("Mine now", theirs_id).status_code == 404
    assert correct("Not mine", headers={"X-User-Id": str(user.id + 1000)}).status_code == 409
    with db_factory() as db:
        assert db.get(Translation, theirs_id).corrected is None
        assert db.get(Translation, mine_id).corrected == "x" * 500
    signed_in.delete(f"/api/translations/{mine_id}")
    assert correct("Too late").status_code == 404


def test_translation_history_pages_through_everything_once(signed_in, user, db_factory):
    at = now()  # all at the same moment, so only the id can order them
    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.flush()
        for i in range(205):
            db.add(Translation(user_id=user.id, glosses=["A"], sentence=str(i), created_at=at))
            db.add(Translation(user_id=other.id, glosses=["B"], sentence="theirs", created_at=at))
            db.flush()
        db.commit()

    def page(**params):
        return signed_in.get("/api/translations", params=params).json()

    newest_first = [str(i) for i in reversed(range(205))]
    first = page()
    assert [r["sentence"] for r in first] == newest_first[:200]
    assert [r["sentence"] for r in page(before=first[-1]["id"])] == newest_first[200:]

    seen, rows = [], page(limit=50)
    while rows:
        seen += [r["sentence"] for r in rows]
        # The history page can delete the row it would page from.
        assert signed_in.delete(f"/api/translations/{rows[-1]['id']}").status_code == 204
        rows = page(limit=50, before=rows[-1]["id"])
    assert seen == newest_first


@pytest.mark.parametrize("params", [{"limit": 0}, {"limit": 201}, {"before": 0}, {"before": "x"}])
def test_translation_history_refuses_bad_pages(signed_in, params):
    assert signed_in.get("/api/translations", params=params).status_code == 422


def test_delete_me_removes_all_user_rows(signed_in, user, db_factory):
    with db_factory() as db:
        sign = db.scalars(select(Sign)).first()
        db.add(Translation(user_id=user.id, glosses=[], sentence="x"))
        db.add(Attempt(user_id=user.id, sign_id=sign.id, score=0.9, passed=True))
        db.commit()

    assert signed_in.delete("/api/me").status_code == 204
    assert signed_in.get("/api/me").status_code == 401
    with db_factory() as db:
        assert db.scalars(select(User)).all() == []
        assert db.scalars(select(Translation)).all() == []
        assert db.scalars(select(Attempt)).all() == []


def test_deleting_an_account_leaves_nothing_behind_and_loads_no_history(
    signed_in, user, db_factory, queries
):
    owned = [t for t in Base.metadata.sorted_tables if "user_id" in t.c]
    assert {t.name for t in owned} == {"attempts", "progress", "translations", "user_sessions"}
    with db_factory() as db:
        other = User(google_sub="sub-2", email="other@example.com")
        db.add(other)
        db.flush()
        signs = db.scalars(select(Sign)).all()[:20]
        for owner in (user.id, other.id):
            for sign in signs:
                db.add(Attempt(user_id=owner, sign_id=sign.id, score=0.9, passed=True))
                db.add(Progress(user_id=owner, sign_id=sign.id))
                db.add(Translation(user_id=owner, glosses=[], sentence="x"))
                db.add(UserSession(id=f"{owner}-{sign.id}", user_id=owner))
        db.commit()

    queries.clear()
    assert signed_in.delete("/api/me").status_code == 204
    assert len(queries) <= 3, queries  # who is asking, the user again, the delete
    with db_factory() as db:
        for table in owned:
            assert set(db.scalars(select(table.c.user_id))) == {other.id}, table.name
            assert db.scalar(select(func.count()).select_from(table)) == len(signs)
        assert db.scalars(select(User.id)).all() == [other.id]
        assert db.scalar(select(func.count()).select_from(Sign)) > len(signs)


def test_a_sqlite_file_from_before_foreign_keys_were_on_still_works(tmp_path):
    """Those files may hold rows whose user is gone; nothing may trip over them."""
    url = f"sqlite:///{tmp_path / 'old.db'}"
    old = create_engine(url)
    Base.metadata.create_all(old)
    with Session(old) as db:
        load_seed(db)
        db.add(Attempt(user_id=99, sign_id=1, score=0.9, passed=True))
        db.add(User(google_sub="s", email="e@example.com"))
        db.commit()
        db.add(Translation(user_id=1, glosses=[], sentence="x"))
        db.commit()
    old.dispose()

    engine = make_engine(url)
    with Session(engine) as db:
        assert db.scalar(text("PRAGMA foreign_keys")) == 1
        load_seed(db)  # runs at every start
        db.delete(db.get(User, 1))
        db.commit()
        assert db.scalars(select(Translation)).all() == []
        assert db.scalars(select(Attempt.user_id)).all() == [99]
    engine.dispose()


ORIGIN = {"origin": "http://localhost:3000"}


def test_ws_rejects_anonymous(client):
    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect("/ws/echo", headers=ORIGIN) as ws:
            ws.receive_json()
    assert exc.value.code == 4401


def test_ws_rejects_other_origins(signed_in):
    with pytest.raises(WebSocketDisconnect) as exc:
        with signed_in.websocket_connect("/ws/echo", headers={"origin": "https://evil.example"}):
            pass
    assert exc.value.code == 4403


def test_ws_echo_counts_frames(signed_in):
    with signed_in.websocket_connect("/ws/echo", headers=ORIGIN) as ws:
        ws.send_bytes(b"\x00" * 1024)
        assert ws.receive_json() == {"frames": 1, "bytes": 1024}
        ws.send_bytes(b"\x00" * 2048)  # two in one message
        assert ws.receive_json() == {"frames": 3, "bytes": 2048}
        ws.send_bytes(b"\x00" * 10)
        assert ws.receive_json() == {"frames": 4, "bytes": 10}


def test_dev_login_is_off_by_default(client):
    assert client.get("/api/auth/dev-login", follow_redirects=False).status_code == 404
    assert client.get("/api/auth/methods").json() == {"google": False, "dev": False}


def test_dev_login_needs_flag_and_localhost(client, monkeypatch):
    from app.core.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "dev_login", True)
    monkeypatch.setattr(settings, "frontend_url", "https://asigner.example")
    assert client.get("/api/auth/dev-login", follow_redirects=False).status_code == 404

    monkeypatch.setattr(settings, "frontend_url", "http://localhost:3000")
    assert client.get("/api/auth/dev-login", follow_redirects=False).status_code == 307
    assert client.get("/api/me").json()["email"] == "dev@localhost"


def test_session_secret_must_be_strong_off_localhost():
    from app.core.config import Settings

    local = Settings(_env_file=None, frontend_url="http://localhost:3000")
    local.check_session_secret()  # the default is fine for development

    for weak in ("dev-only-secret", "change-me-to-a-long-random-string", "short"):
        remote = Settings(_env_file=None, frontend_url="https://asigner.example", session_secret=weak)
        with pytest.raises(RuntimeError, match="SESSION_SECRET"):
            remote.check_session_secret()

    Settings(
        _env_file=None, frontend_url="https://asigner.example", session_secret="x" * 64
    ).check_session_secret()


def test_the_cookie_of_a_deleted_account_never_matches_a_later_one(signed_in, user, db_factory):
    old = signed_in.cookies.get("session")
    assert signed_in.delete("/api/me").status_code == 204
    with db_factory() as db:
        later = User(google_sub="sub-2", email="later@example.com")
        db.add(later)
        db.commit()
    signed_in.cookies.clear()
    signed_in.cookies.set("session", old)
    assert signed_in.get("/api/me").status_code == 401
    assert later.id != user.id


@pytest.mark.parametrize("query", ["error=access_denied", "code=abc&state=stale"])
def test_a_sign_in_that_fails_leads_back_into_the_app(client, query):
    # Cancelled at Google, or begun in a visit whose cookie has gone.
    answer = client.get(f"/api/auth/callback?{query}", follow_redirects=False)
    assert answer.status_code == 307
    assert answer.headers["location"] == "http://localhost:3000/?sign-in=failed"
    assert client.get("/api/me").status_code == 401


def test_so_does_one_while_google_cannot_be_reached(client, monkeypatch):
    def refuse(*_, **__):
        raise httpx.ConnectError("no route")

    monkeypatch.setattr(get_settings(), "google_client_id", "id")
    monkeypatch.setattr(get_settings(), "google_client_secret", "secret")
    monkeypatch.setattr(auth.oauth.google, "authorize_redirect", refuse)
    answer = client.get("/api/auth/login", follow_redirects=False)
    assert answer.headers["location"] == "http://localhost:3000/?sign-in=failed"


def test_so_does_one_that_google_answers_with_a_page(client, monkeypatch):
    def garbled(*_, **__):
        raise json.JSONDecodeError("Expecting value", "<html>", 0)

    monkeypatch.setattr(auth.oauth.google, "authorize_access_token", garbled)
    answer = client.get("/api/auth/callback?code=abc", follow_redirects=False)
    assert answer.status_code == 307
    assert answer.headers["location"] == "http://localhost:3000/?sign-in=failed"


def test_a_sign_in_that_fails_cannot_forge_lines_of_the_log(client, caplog):
    client.get("/api/auth/callback?error=x%0AINFO: forged", follow_redirects=False)
    logged = [r.getMessage() for r in caplog.records if "sign-in failed" in r.getMessage()]
    assert len(logged) == 1 and "forged" in logged[0] and "\n" not in logged[0]


def test_a_long_name_or_picture_address_from_google_does_not_stop_a_sign_in(db_factory):
    # Postgres refuses what is longer than its column; SQLite takes anything.
    with db_factory() as db:
        user = auth.upsert_user(
            db, {"sub": "s", "email": "a@example.com", "name": "N" * 300, "picture": "https://x/" + "p" * 600}
        )
        assert (user.name, user.avatar_url) == ("N" * 200, None)


@pytest.mark.parametrize("path", ["/api/translations", "/api/training/signs"])
@pytest.mark.parametrize("declared", [True, False])
def test_no_long_body_is_read_not_even_from_strangers(client, path, declared):
    """It would be held in memory and parsed before anyone asks who sent it."""

    def chunks():
        for _ in range(100):
            yield b" " * 1024

    headers = {"Content-Type": "application/json", **({"Content-Length": str(100 * 1024)} if declared else {})}
    assert client.post(path, content=chunks(), headers=headers).status_code == 413
    assert client.post(path, json={}).status_code != 413
