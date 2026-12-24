"""UI agent run tickets: a short-lived, HMAC-signed proof that a request was made by the UI agent during a run.

The AI service issues a ticket when a run starts. While the run is active, the browser tab sends it as
`X-Agent-Run` on every API call. Services check it when they write the audit log, so changes made through the
agent read "via UI agent (run …)". The key is derived from the internal service token, which browsers never see,
so a ticket can't be forged. A ticket is bound to one user and is useless for anyone else.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any

HEADER = "X-Agent-Run"
_CONTEXT = b"tenderhub-ui-agent-ticket-v1"


def _key(internal_token: str) -> bytes:
    return hmac.new(internal_token.encode(), _CONTEXT, hashlib.sha256).digest()


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def issue(internal_token: str, *, run_id: str, user_id: str, session_id: str, tab_id: str, ttl_seconds: int) -> str:
    payload = {"r": run_id, "u": user_id, "s": session_id, "t": tab_id, "exp": int(time.time()) + ttl_seconds}
    body = _b64(json.dumps(payload, separators=(",", ":")).encode())
    signature = _b64(hmac.new(_key(internal_token), body.encode(), hashlib.sha256).digest())
    return f"{body}.{signature}"


def verify(internal_token: str, ticket: str, *, user_id: str) -> dict[str, Any] | None:
    """The ticket's claims when it is genuine, unexpired and belongs to this user; otherwise None."""
    if not ticket or len(ticket) > 600 or ticket.count(".") != 1:
        return None
    body, signature = ticket.split(".")
    expected = _b64(hmac.new(_key(internal_token), body.encode(), hashlib.sha256).digest())
    if not hmac.compare_digest(signature, expected):
        return None
    try:
        claims = json.loads(_unb64(body))
    except ValueError:
        return None
    if not isinstance(claims, dict) or claims.get("u") != user_id or int(claims.get("exp", 0)) < time.time():
        return None
    return claims
