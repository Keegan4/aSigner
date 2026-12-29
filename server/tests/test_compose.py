from pathlib import Path

import yaml


def test_only_the_app_itself_is_open_to_the_network():
    """The database's password is in the file, and Ollama has none."""
    compose = yaml.safe_load((Path(__file__).parents[2] / "docker-compose.yml").read_text())
    published = {
        name for name, service in compose["services"].items()
        if any(not str(port).startswith("127.0.0.1:") for port in service.get("ports", []))
    }
    assert published == {"server", "web"}


def test_the_address_for_sockets_reaches_the_build_of_the_web_app():
    """Pages opened at another address than localhost would otherwise look for the server on the visitor's own machine."""
    root = Path(__file__).parents[2]
    compose = yaml.safe_load((root / "docker-compose.yml").read_text())
    assert "NEXT_PUBLIC_WS_URL" in compose["services"]["web"]["build"]["args"]
    assert "ARG NEXT_PUBLIC_WS_URL=" in (root / "web/Dockerfile").read_text()
