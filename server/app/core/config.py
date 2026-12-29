import logging
from functools import lru_cache
from urllib.parse import urlparse

from pydantic import Field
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
    # Clips one user may keep of one sign (app/routes/clips.py). The page asks for 25; this only
    # stops a script from filling the disk.
    max_clips_per_sign: int = Field(default=200, ge=1)
    # Local development only: enables /api/auth/dev-login. Refused unless FRONTEND_URL is localhost.
    dev_login: bool = False
    # The training page (/train) takes takes from anyone with this code. It may be
    # empty only when FRONTEND_URL is localhost; elsewhere the page is closed until set.
    training_access_code: str = ""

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


@lru_cache
def get_settings() -> Settings:
    return Settings()
