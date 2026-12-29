"""python -m app.status, and the backup by deploy/backup.sh whose age it tells."""
import gzip
import os
import shutil
import subprocess
from datetime import timedelta
from pathlib import Path

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from app import status
from app.core.config import get_settings
from app.models import Attempt, Translation, now
from app.recognition.recogniser import UnusableModel
from tests.test_translate import FakeRecogniser

SCRIPT = Path(__file__).parents[2] / "deploy/backup.sh"


@pytest.fixture
def lines(db_factory, user, monkeypatch, tmp_path):
    monkeypatch.setattr(status.shutil, "disk_usage", lambda _: (100 * status.GB, 50 * status.GB, 50 * status.GB))
    monkeypatch.setattr(get_settings(), "clips_dir", str(tmp_path / "none" / "yet"))
    monkeypatch.setattr(get_settings(), "sentence_model", "")

    def lines(recogniser=FakeRecogniser(), sessions=db_factory):
        return status.report(sessions, recogniser).splitlines()

    return lines


def test_it_counts_learners_and_names_nobody(client, user, lines, db_factory):
    with db_factory() as db:
        db.add(Attempt(user_id=user.id, sign_id=1, score=1, passed=True, created_at=now() - timedelta(days=3)))
        db.add(Translation(user_id=user.id, glosses=["A"], sentence="Secret.", created_at=now() - timedelta(days=3)))
        db.commit()
    said = lines()
    assert "ok    Learners: 1 account; practised or translated: 0 in the last day, 1 in the last week" in said
    assert not any(secret in "\n".join(said) for secret in (user.email, "Secret"))


def test_it_points_at_what_is_wrong(lines, monkeypatch):
    def gone():
        raise OperationalError("SELECT secret", {}, Exception("Connection refused\nIs it running?"))

    def refuse(*_, **__):
        raise httpx.ConnectError("")

    monkeypatch.setattr(get_settings(), "sentence_model", "m")
    monkeypatch.setattr(status.httpx, "post", refuse)
    monkeypatch.setattr(status.shutil, "disk_usage", lambda _: (100 * status.GB, 91 * status.GB, 9 * status.GB))
    said = lines(UnusableModel(), gone)
    assert "LOOK  Database: does not work. Connection refused" in said
    assert "LOOK  Sentence model: Ollama does not answer (ConnectError)" in said
    assert "LOOK  Disk of the clips: 9.0 of 100 GB free" in said
    assert said[-1] == "To look at: 5."


def test_an_old_backup_wants_a_look(lines, db_factory):
    with db_factory() as db:
        if db.get_bind().dialect.name != "postgresql":
            assert "All is well." in lines()  # there the script is of no use
            return
        name = db.scalar(text("SELECT current_database()"))

        def backup(at):  # as deploy/backup.sh notes it
            db.execute(text(f"COMMENT ON DATABASE \"{name}\" IS 'Last backup: {at:%Y-%m-%dT%H:%M:%SZ}'"))
            db.commit()
            return next(line for line in lines() if "Last backup" in line)

        assert backup(now()).startswith("ok ")
        assert backup(now() - timedelta(days=3)).startswith("LOOK ")
        db.execute(text(f'COMMENT ON DATABASE "{name}" IS NULL'))
        db.commit()
        assert "LOOK  Last backup: none by deploy/backup.sh" in lines()


@pytest.mark.skipif(not shutil.which("rsync") or os.uname().sysname != "Linux", reason="made for Linux with rsync")
def test_backups_are_whole_and_only_a_whole_one_replaces_an_old_one(tmp_path):
    app, bin, to = tmp_path / "app", tmp_path / "bin", tmp_path / "backups"
    for folder in (app / "deploy", app / "server/data/clips/A", app / "server/models", bin):
        folder.mkdir(parents=True)
    shutil.copy(SCRIPT, app / "deploy")
    (app / ".env").write_text("SESSION_SECRET=x")
    (app / "server/models/signs.onnx").write_text("model")
    clip = app / "server/data/clips/A/u1_1.npz"
    clip.write_text("clip")
    (bin / "docker").write_text('#!/bin/sh\n[ -z "$BROKEN" ] || exit 1\necho dump\n')
    (bin / "docker").chmod(0o755)

    def run(broken=""):
        return subprocess.run(
            [app / "deploy/backup.sh", to], capture_output=True, text=True,
            env={"PATH": f"{bin}:/usr/local/bin:/usr/bin:/bin", "BROKEN": broken},
        )

    def days():
        return sorted(folder.name for folder in to.iterdir())

    for day in range(1, 15):
        (to / f"2020-01-{day:02}").mkdir(parents=True)
    assert run("yes").returncode != 0
    assert len(days()) == 14 and "2020-01-01" in days()

    first = run()
    assert first.returncode == 0 and "Backup made" in first.stdout, first.stderr
    assert len(days()) == 14 and "2020-01-01" not in days()
    new = to / days()[-1]
    assert gzip.decompress((new / "backup.sql.gz").read_bytes()) == b"dump\n"
    assert {file.name for file in new.iterdir()} == {".env", "backup.sql.gz", "clips", "signs.onnx"}
    assert (new / "clips/A/u1_1.npz").read_text() == "clip"
    assert new.stat().st_mode & 0o077 == 0

    new = new.rename(to / "2020-02-01")
    (app / "server/data/clips/A/u1_2.npz").write_text("another")
    run()
    again = to / days()[-1]
    assert (again / "clips/A/u1_1.npz").samefile(new / "clips/A/u1_1.npz")
    assert (again / "clips/A/u1_2.npz").exists()
    clip.unlink()  # its signer deleted it
    run()
    assert not (again / "clips/A/u1_1.npz").exists() and (new / "clips/A/u1_1.npz").exists()
