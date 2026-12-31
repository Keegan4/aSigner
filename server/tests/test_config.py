"""What the server says about settings that are missing, empty or wrong."""
import re
import sys
from pathlib import Path

import pytest

from app.core.config import Settings, get_settings

EXAMPLE = Path(__file__).resolve().parents[2] / ".env.example"


@pytest.fixture
def settings_from(monkeypatch, tmp_path):
    """The settings with exactly these variables, as the server reads them when it starts."""
    def read(**given: str) -> Settings:
        for name in Settings.model_fields:
            monkeypatch.delenv(name.upper(), raising=False)
        for name, value in given.items():
            monkeypatch.setenv(name, value)
        monkeypatch.chdir(tmp_path)  # away from any .env
        return get_settings.__wrapped__()

    return read


def test_an_empty_setting_is_one_that_is_not_there(settings_from):
    names = [name for name in Settings.model_fields if name != "frontend_url"]
    assert settings_from(**{name.upper(): "" for name in names}) == settings_from()


@pytest.mark.parametrize("name, value", [
    ("DB_POOL_SIZE", "many"),
    ("MAX_CLIPS_PER_SIGN", "0"),
    ("DEV_LOGIN", "ja"),
    ("DATABASE_URL", "postgres://asigner:pass-word@db/asigner"),
    ("FRONTEND_URL", "sign.example.org"),
    ("FRONTEND_URL", "localhost:3000"),
    # Not its default, which counts as this machine alone.
    ("FRONTEND_URL", ""),
])
def test_a_wrong_setting_stops_the_server_and_is_named(name, value, settings_from):
    with pytest.raises(SystemExit) as stopped:
        settings_from(**{name: value})
    first, *wrong = str(stopped.value).splitlines()
    assert ".env" in first
    assert len(wrong) == 1 and wrong[0].startswith(f"  {name}: ")
    assert "pass-word" not in str(stopped.value)


def test_the_address_of_the_app_may_end_with_a_slash(settings_from):
    assert settings_from(FRONTEND_URL="https://sign.example.org/").frontend_url == "https://sign.example.org"


@pytest.mark.parametrize("given, said", [
    ({}, ""),
    ({"GOOGLE_CLIENT_ID": "id", "GOOGLE_CLIENT_SECRET": "secret"}, ""),
    ({"GOOGLE_CLIENT_ID": "id"}, "GOOGLE_CLIENT_SECRET"),
    ({"GOOGLE_CLIENT_SECRET": "secret"}, "GOOGLE_CLIENT_ID"),
    ({"MODEL_PATH": "nowhere.onnx"}, "nowhere.onnx (MODEL_PATH)"),
    ({"FRONTEND_URL": "https://sign.example.org/train"}, "FRONTEND_URL (https://sign.example.org/train)"),
])
def test_what_will_not_work_is_said_at_the_start(given, said, settings_from, caplog):
    settings_from(**{"MODEL_PATH": sys.executable, **given}).warn_of_what_will_not_work()
    assert (said in caplog.text) if said else not caplog.messages


def test_the_example_names_every_setting_with_its_default():
    """The placeholder of the session secret aside, which has to be replaced."""
    lines = re.findall(r"^(?:# )?([A-Z_]+)=(.*)$", EXAMPLE.read_text(encoding="utf-8"), re.MULTILINE)
    example = {name.lower(): value for name, value in lines}
    # Not the server's own: read by uvicorn, and when the web app is built.
    assert set(example) - set(Settings.model_fields) == {"web_concurrency", "next_public_ws_url"}
    given = {name: value for name, value in example.items() if name not in ("session_secret", "database_url")}
    assert Settings(_env_file=None, **given).model_dump(include=given.keys()) == {
        name: field.default for name, field in Settings.model_fields.items() if name in given
    }
    assert set(Settings.model_fields) <= set(example)
