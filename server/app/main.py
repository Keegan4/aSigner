import logging
from contextlib import asynccontextmanager, suppress

from fastapi import Depends, FastAPI, Request, Response, WebSocket
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import DataError, OperationalError, SQLAlchemyError
from sqlalchemy.exc import TimeoutError as PoolTimeout
from sqlalchemy.orm import Session, sessionmaker
from starlette.middleware.sessions import SessionMiddleware
from starlette.requests import ClientDisconnect

from app import routes, ws
from app.core import trouble
from app.core.config import get_settings
from app.core.db import get_session_factory
from app.core.origin import OwnPagesOnly
from app.recognition.recogniser import Recogniser, UnusableModel, get_recogniser
from app.services import sessions
from app.services.sentence import close_client

logger = logging.getLogger(__name__)

settings = get_settings()
settings.check_session_secret()
settings.warn_of_short_training_code()
settings.warn_of_what_will_not_work()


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


@app.exception_handler(DataError)  # from Postgres, for a NUL in a text or a number beyond its column
@app.exception_handler(OverflowError)  # from SQLite, for a number beyond any column
@app.exception_handler(UnicodeEncodeError)  # for half of a character, which JSON can spell
def refused_by_the_database(request: Request, exc: Exception):
    """A value that no column can hold is the sender's mistake, wherever it was sent. In the log in case it was ours."""
    logger.warning("%s %r: refused by the database (%s)", request.method, request.url.path, type(exc).__name__)
    return JSONResponse({"detail": "That holds a value that cannot be looked up or stored."}, status_code=422)


@app.exception_handler(PoolTimeout)
@app.exception_handler(OperationalError)
@app.exception_handler(OSError)
async def out_of_order(connection: Request | WebSocket, exc: Exception):
    """A full disk or a database that does not answer fails every request, so it gets one line and not a traceback for each."""
    if not trouble.explain(exc):
        raise exc
    if isinstance(connection, WebSocket):
        with suppress(RuntimeError):  # it may be closed already
            await connection.close(code=1011)  # as for any other error; the page tries again
        return None
    return JSONResponse({"detail": "The server has a problem right now."}, status_code=503)


@app.exception_handler(RequestValidationError)
def not_as_expected(_: Request, exc: RequestValidationError):
    """FastAPI's own answer, but without a copy of what was sent: that may not be text, and could not be answered with."""
    return JSONResponse({"detail": [{k: e[k] for k in ("type", "loc", "msg")} for e in exc.errors()]}, status_code=422)


@app.exception_handler(ClientDisconnect)
def gone(_: Request, exc: ClientDisconnect):
    """A phone that lost its connection while it was sending a take. No fault of the server's, and nobody is there to answer."""
    return Response(status_code=400)


# Not a plain function: that would wait for a thread, which it does not get while all of them wait for the database.
@app.get("/api/health")
async def health():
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
    except SQLAlchemyError as exc:
        trouble.explain(exc)
        database = False
        response.status_code = 503
    return {
        "status": "ok" if database else "unavailable",
        "database": database,
        "model": recogniser is not None and not isinstance(recogniser, UnusableModel),
    }
