"""A clips folder that hangs, as one on another machine may, stops what needs it and nothing else."""
import os
import time
from concurrent.futures import ThreadPoolExecutor

import pytest

from app.core.config import get_settings
from app.main import app
from app.recognition.recogniser import get_recogniser
from app.routes import deps
from tests import test_practice
from tests.test_clips import clip_bytes
from tests.test_practice import ORIGIN, sign_id

TAKE = "a" * 32
MANY = 60  # more than there are threads for all requests, which is 40


@pytest.fixture
def stuck(signed_in, user, monkeypatch):
    """A named pipe in the place of a clip: whoever opens it really waits. Called, it lets them all go on."""
    monkeypatch.setattr(deps, "CLIP_WAIT_SECONDS", 1.0)
    path = f"{get_settings().clips_dir}/A/{user.signer}_{TAKE}.npz"
    os.makedirs(os.path.dirname(path))
    os.mkfifo(path)

    def answer():
        if os.path.exists(path):
            os.close(os.open(path, os.O_RDWR | os.O_NONBLOCK))

    with ThreadPoolExecutor(MANY + 1) as pool:
        waiting = []

        def ask(method, path, **more):
            waiting.append(pool.submit(signed_in.request, method, path, **more))

        try:
            yield ask, waiting, pool
        finally:
            deadline = time.monotonic() + 20
            while not all(request.done() for request in waiting) and time.monotonic() < deadline:
                answer()
                time.sleep(0.02)
            os.unlink(path)


UPLOAD = {"params": {"label": "A", "fps": 30, "take": TAKE}, "content": clip_bytes()}


@pytest.mark.parametrize("method, path, more", [
    ("POST", "/api/clips", UPLOAD),
    ("GET", f"/api/clips/A/{{signer}}_{TAKE}", {}),
    ("GET", "/api/clips?label=A", {}),
], ids=["uploads", "clips", "lists"])
def test_practice_goes_on_while_the_clips_folder_hangs(signed_in, user, db_factory, stuck, method, path, more):
    ask, waiting, pool = stuck
    app.dependency_overrides[get_recogniser] = lambda: test_practice.FakeRecogniser()
    for _ in range(MANY):
        ask(method, path.format(signer=user.signer), **more)
    time.sleep(0.5)

    def practise():
        assert signed_in.get("/api/progress").status_code == 200
        with signed_in.websocket_connect("/ws/practice", headers=ORIGIN) as ws:
            return test_practice.attempt(ws, sign_id(db_factory, "A"), 0)["type"]

    assert pool.submit(practise).result(timeout=5) == "result"
    # Nobody else who needs the folder waits for ever, nor stays in memory.
    assert signed_in.get("/api/clips/counts").status_code == 503
    answered = [request.result().status_code for request in waiting if request.done()]
    assert answered == [503] * (MANY - deps.CLIP_THREADS)


def test_the_folder_is_used_again_once_it_answers(signed_in, stuck):
    ask, waiting, _pool = stuck
    for _ in range(deps.CLIP_THREADS):
        ask("POST", "/api/clips", **UPLOAD)
    time.sleep(0.3)
    assert signed_in.get("/api/clips/counts").status_code == 503
    folder = f"{get_settings().clips_dir}/A"
    (name,) = os.listdir(folder)
    while not all(request.done() for request in waiting):
        os.close(os.open(f"{folder}/{name}", os.O_RDWR | os.O_NONBLOCK))
        time.sleep(0.02)
    assert signed_in.get("/api/clips/counts").json() == {"A": 1}


def test_every_route_that_touches_the_clips_folder_has_the_clip_threads():
    """Any that asks for the folder is a coroutine: the plain ones run on the threads that all requests share."""
    import inspect

    from app.routes import clips, me
    from app.services.clips import get_clips_dir

    for module in (clips, me):
        for name, fn in vars(module).items():
            if inspect.isfunction(fn) and fn.__module__ == module.__name__:
                needs = any(getattr(p.default, "dependency", None) is get_clips_dir
                            for p in inspect.signature(fn).parameters.values())
                assert not needs or inspect.iscoroutinefunction(fn), name
