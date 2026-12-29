from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Response
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from starlette.middleware.sessions import SessionMiddleware

from app import routes, ws
from app.core.config import get_settings
from app.core.db import get_session_factory
from app.core.origin import OwnPagesOnly
from app.recognition.recogniser import Recogniser, UnusableModel, get_recogniser
from app.services import sessions
from app.services.sentence import close_client

settings = get_settings()
settings.check_session_secret()
settings.warn_of_short_training_code()


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    await close_client()


# Of any request, signed in or not, in bytes: a body is read and parsed before anything else is
# looked at. Uploads of takes have their own limit.
MAX_BODY = 16 * 1024

app = FastAPI(title="aSigner API", lifespan=lifespan, max_body_size=MAX_BODY)
app.add_middleware(
    SessionMiddleware,
    secret_key=settings.session_secret,
    session_cookie="asigner_session",
    same_site="lax",
    https_only=settings.frontend_url.startswith("https://"),
    max_age=int(sessions.LIFETIME.total_seconds()),
)
app.add_middleware(OwnPagesOnly)  # the last one added is the first one asked

app.include_router(routes.router)
app.include_router(ws.router)


@app.get("/api/health")
def health():
    """The process is up. Says nothing about what it depends on; see /api/ready."""
    return {"status": "ok"}


@app.get("/api/ready")
def ready(
    response: Response,
    sessions: sessionmaker[Session] = Depends(get_session_factory),
    recogniser: Recogniser | UnusableModel | None = Depends(get_recogniser),
):
    """Whether requests can be served: 503 while the database cannot be reached.

    The model is only reported, because lessons and history work without one.
    """
    try:
        with sessions() as db:
            db.execute(text("SELECT 1"))
        database = True
    except SQLAlchemyError:
        database = False
        response.status_code = 503
    return {
        "status": "ok" if database else "unavailable",
        "database": database,
        "model": recogniser is not None and not isinstance(recogniser, UnusableModel),
    }
