import re
from pathlib import Path

import pytest
import yaml


def test_only_the_app_itself_is_open_to_the_network():
    """The database's password is in the file, and Ollama has none."""
    compose = yaml.safe_load((Path(__file__).parents[2] / "docker-compose.yml").read_text())
    published = {
        name for name, service in compose["services"].items()
        if any(not str(port).startswith("127.0.0.1:") for port in service.get("ports", []))
    }
    assert published == {"server", "web"}


@pytest.mark.parametrize("path", ["docker-compose.yml", "deploy/training-vm/docker-compose.yml"])
def test_every_service_starts_again_and_its_log_does_not_fill_the_disk(path):
    """The database ends itself when its disk is full, and would otherwise stay away once there is room again."""
    compose = yaml.safe_load((Path(__file__).parents[2] / path).read_text(encoding="utf-8"))
    for name, service in compose["services"].items():
        assert service.get("restart") == "unless-stopped", name
        assert {"max-size", "max-file"} <= service["logging"]["options"].keys(), name


def test_the_address_for_sockets_reaches_the_build_of_the_web_app():
    """Pages opened at another address than localhost would otherwise look for the server on the visitor's own machine."""
    root = Path(__file__).parents[2]
    compose = yaml.safe_load((root / "docker-compose.yml").read_text())
    assert "NEXT_PUBLIC_WS_URL" in compose["services"]["web"]["build"]["args"]
    assert "ARG NEXT_PUBLIC_WS_URL=" in (root / "web/Dockerfile").read_text()


def test_the_proxy_of_the_training_vm_hangs_up_before_what_is_behind_it():
    """A take sent just as the server hung up was answered 502. The web app's 5 s are Node's own."""
    root = Path(__file__).parents[2]
    caddy = (root / "deploy/training-vm/Caddyfile").read_text()
    kept = {to: int(s) for to, s in re.findall(r"reverse_proxy (\w+):\d+ \{\s+transport http \{\s+keepalive (\d+)s", caddy)}
    server = re.search(r"--timeout-keep-alive (\d+)", (root / "server/Dockerfile").read_text())
    assert kept["server"] < int(server[1]) and kept["web"] < 5
