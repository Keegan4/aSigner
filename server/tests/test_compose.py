import re
from pathlib import Path

import pytest
import yaml

from app.core.config import Settings


def test_only_the_app_itself_is_open_to_the_network():
    """The database's password is in the file, and Ollama has none."""
    compose = yaml.safe_load((Path(__file__).parents[2] / "docker-compose.yml").read_text())
    published = {
        name for name, service in compose["services"].items()
        if any(not str(port).startswith("127.0.0.1:") for port in service.get("ports", []))
    }
    assert published == {"server", "web"}


ALL = ["docker-compose.yml", "deploy/training-vm/docker-compose.yml", "deploy/site/docker-compose.yml"]


@pytest.mark.parametrize("path", ALL)
def test_every_service_starts_again_and_its_log_does_not_fill_the_disk(path):
    """The database ends itself when its disk is full, and would otherwise stay away once there is room again."""
    compose = yaml.safe_load((Path(__file__).parents[2] / path).read_text(encoding="utf-8"))
    for name, service in compose["services"].items():
        # It has an end: once the model is there, it is not to run again.
        assert service.get("restart") == ("on-failure" if name == "ollama-pull" else "unless-stopped"), name
        assert {"max-size", "max-file"} <= service["logging"]["options"].keys(), name


def test_the_address_for_sockets_reaches_the_build_of_the_web_app():
    """Pages opened at another address than localhost would otherwise look for the server on the visitor's own machine."""
    root = Path(__file__).parents[2]
    compose = yaml.safe_load((root / "docker-compose.yml").read_text())
    assert "NEXT_PUBLIC_WS_URL" in compose["services"]["web"]["build"]["args"]
    assert "ARG NEXT_PUBLIC_WS_URL=" in (root / "web/Dockerfile").read_text()


@pytest.mark.parametrize("path", ["deploy/training-vm/Caddyfile", "deploy/site/Caddyfile"])
def test_a_proxy_hangs_up_before_what_is_behind_it(path):
    """A take sent just as the server hung up was answered 502. The web app's 5 s are Node's own."""
    root = Path(__file__).parents[2]
    caddy = (root / path).read_text()
    kept = {to: int(s) for to, s in re.findall(r"reverse_proxy (\w+):\d+ \{\s+transport http \{\s+keepalive (\d+)s", caddy)}
    server = re.search(r"--timeout-keep-alive (\d+)", (root / "server/Dockerfile").read_text())
    assert kept["server"] < int(server[1]) and kept["web"] < 5


SITE = Path(__file__).parents[2] / "deploy/site"


@pytest.fixture
def site():
    return yaml.safe_load((SITE / "docker-compose.yml").read_text())["services"]


def test_on_the_site_only_the_proxy_is_open(site):
    """Not even to the machine itself: its other users would find the database and Ollama there."""
    assert {name for name, service in site.items() if "ports" in service} == {"caddy"}


def test_the_site_asks_for_every_setting_it_cannot_do_without(site):
    """A missing one stops `docker compose up` with its name, and the example has a line for each that is read."""
    compose = (SITE / "docker-compose.yml").read_text()
    example = re.findall(r"^(?:# )?([A-Z_]+)=", (SITE / ".env.example").read_text(), re.MULTILINE)
    assert set(re.findall(r"(?<!\$)\$\{([A-Z_]+)", compose)) == set(example)
    needed = set(re.findall(r"\$\{([A-Z_]+):\?", compose))
    assert needed == {"SITE_ADDRESS", "POSTGRES_PASSWORD", "SESSION_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"}


def test_the_sites_server_gets_settings_that_it_knows(site):
    known = {name.upper() for name in Settings.model_fields} | {"WEB_CONCURRENCY"}
    assert site["server"]["environment"].keys() <= known
    assert "DEV_LOGIN" not in site["server"]["environment"]


def test_clips_recorded_on_the_site_stay_out_of_the_repository(site):
    """The repository is public, and a commit would publish whoever recorded them."""
    assert "./data:/app/data" in site["server"]["volumes"]
    assert "deploy/site/data/" in (SITE.parents[1] / ".gitignore").read_text().splitlines()
