import logging
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlparse

from pydantic import Field, ValidationError, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger(__name__)

LOCAL_HOSTS = ("localhost", "127.0.0.1")
# The built-in default and the placeholder in .env.example: anyone can read them,
# so a session cookie signed with either can be forged for any user id.
KNOWN_SECRETS = frozenset({"", "dev-only-secret", "change-me-to-a-long-random-string"})
MIN_SECRET_LENGTH = 32
# A script can try some hundred codes a second: six digits are found within the hour, 16 random characters never.
LONG_TRAINING_CODE = 16


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=("../.env", ".env"), extra="ignore")

    database_url: str = "sqlite:///./asigner.db"
    # Postgres connections kept open, how many more may open under load, and how long
    # a request waits for one before it fails. SQLite ignores these.
    db_pool_size: int = Field(default=5, ge=1)
    db_max_overflow: int = Field(default=10, ge=0)
    db_pool_timeout: float = Field(default=10, gt=0)
    session_secret: str = "dev-only-secret"
    google_client_id: str = ""
    google_client_secret: str = ""
    frontend_url: str = "http://localhost:3000"
    ollama_url: str = "http://localhost:11434"
    sentence_model: str = ""
    clips_dir: str = "data/clips"
    # Written by ml/train.py; labels and pass score are inside the file.
    model_path: str = "models/signs.onnx"
    # Model predictions each server process runs at once (app/services/inference.py); 0 means
    # two, or one on a single core. More make everything else wait (docs/capacity.md).
    inference_threads: int = Field(default=0, ge=0)
    # Sockets one user may have open at once in this process (app/ws/session.py). Each open
    # tab uses one, and a connection that broke can linger for 40 seconds beside its successor.
    max_sockets_per_user: int = Field(default=10, ge=1)
    # Clips one user may keep of one sign (app/routes/clips.py), and one contributor on /train. The page asks for 25; this only
    # stops a script from filling the disk.
    max_clips_per_sign: int = Field(default=200, ge=1)
    # Local development only: enables /api/auth/dev-login. Refused unless FRONTEND_URL is localhost.
    dev_login: bool = False
    # The training page (/train) takes takes from anyone with this code. It may be
    # empty only when FRONTEND_URL is localhost; elsewhere the page is closed until set.
    training_access_code: str = ""

    @model_validator(mode="before")
    @classmethod
    def empty_is_not_set(cls, given: dict) -> dict:
        """`DB_POOL_SIZE=` with nothing after it means the default. An empty FRONTEND_URL is refused
        below: its default counts as this machine alone, where a known secret and an open /train will do."""
        return {name: value for name, value in given.items() if value != "" or name == "frontend_url"}

    @field_validator("database_url")
    @classmethod
    def known_database(cls, url: str) -> str:
        if not url.startswith(("sqlite", "postgresql")):
            raise ValueError("must begin with postgresql+psycopg:// (or sqlite:///)")
        return url

    @field_validator("frontend_url")
    @classmethod
    def address_of_the_app(cls, url: str) -> str:
        """Without a / at the end, as browsers name it: with one, every socket would be refused and Google
        would not know the address that it sends people back to."""
        parts = urlparse(url)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise ValueError("must be the address people open, with http:// or https://, such as https://sign.example.org")
        return url.rstrip("/")

    @property
    def frontend_is_local(self) -> bool:
        """True when the app is only reachable from this machine (development)."""
        return urlparse(self.frontend_url).hostname in LOCAL_HOSTS

    def check_session_secret(self) -> None:
        """Refuse a guessable SESSION_SECRET anywhere but localhost."""
        if self.frontend_is_local:
            return
        secret = self.session_secret
        if secret in KNOWN_SECRETS or len(secret) < MIN_SECRET_LENGTH:
            raise RuntimeError(
                f"SESSION_SECRET must be a random string of at least {MIN_SECRET_LENGTH} "
                f"characters when FRONTEND_URL ({self.frontend_url}) is not localhost. "
                "Generate one with: openssl rand -hex 32"
            )

    def warn_of_short_training_code(self) -> None:
        """Also on localhost, which a tunnel may lead to. Not refused: people may be recording with it."""
        if 0 < len(self.training_access_code) < LONG_TRAINING_CODE:
            logger.warning(
                "TRAINING_ACCESS_CODE is short enough to be guessed. If others can reach this server, use a "
                "random one of at least %d characters (openssl rand -hex 8).",
                LONG_TRAINING_CODE,
            )

    def warn_of_what_will_not_work(self) -> None:
        """What would otherwise only be noticed by whoever tries to use it."""
        if urlparse(self.frontend_url).path:
            logger.warning(
                "FRONTEND_URL (%s) should end after the host. No page has that address, so practice and "
                "translation will be refused.", self.frontend_url,
            )
        if bool(self.google_client_id) != bool(self.google_client_secret):
            logger.warning("Google sign-in is off: it needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, and one is empty.")
        if not Path(self.model_path).is_file():
            logger.warning(
                "There is no sign model at %s (MODEL_PATH), so nothing can be scored or translated.",
                Path(self.model_path).resolve(),
            )


@lru_cache
def get_settings() -> Settings:
    try:
        return Settings()
    except ValidationError as exc:
        # Only the names and what is wrong: the values may hold passwords. Not a traceback, whose last
        # lines are all that is seen of why a container has stopped.
        wrong = [f"  {str(e['loc'][0]).upper()}: {e['msg'].removeprefix('Value error, ')}" for e in exc.errors()]
        raise SystemExit("\n".join(["Wrong settings, in .env or in the environment:", *wrong])) from None
