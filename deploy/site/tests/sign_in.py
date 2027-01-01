"""Makes a user on the site and prints a cookie that is signed in as them, in place of Google.

Runs in the server's container, where the database and the secret are:
    docker compose exec -T server python - < tests/sign_in.py
Only for a site that is being tested: it leaves the user there.
"""
import json
from base64 import b64encode

from itsdangerous import TimestampSigner

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.routes.auth import upsert_user
from app.services.sessions import sign_in

cookie = {}
with SessionLocal() as db:
    sign_in(db, upsert_user(db, {"sub": "site-test", "email": "test@example.com", "name": "Site Test"}).id, cookie)
print(TimestampSigner(get_settings().session_secret).sign(b64encode(json.dumps(cookie).encode())).decode())
