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
