"""Password hashing, password policy and opaque token helpers."""

from __future__ import annotations

import contextlib
import hashlib
import re
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from tenderhub_common.errors import AppError

from .config import get_settings

API_TOKEN_PREFIX = "th_pat_"  # noqa: S105 - a public prefix, not a secret


def _hasher() -> PasswordHasher:
    s = get_settings()
    return PasswordHasher(
        time_cost=s.argon2_time_cost, memory_cost=s.argon2_memory_cost, parallelism=s.argon2_parallelism
    )


_HASHER: PasswordHasher | None = None


def hasher() -> PasswordHasher:
    global _HASHER
    if _HASHER is None:
        _HASHER = _hasher()
    return _HASHER


def hash_password(password: str) -> str:
    return hasher().hash(password)


_DUMMY_HASH: str | None = None


def verify_password(password_hash: str | None, password: str) -> bool:
    """Constant-ish time: an unknown user still costs one Argon2 verification."""
    global _DUMMY_HASH
    if password_hash is None:
        if _DUMMY_HASH is None:
            _DUMMY_HASH = hash_password(secrets.token_urlsafe(16))
        password_hash = _DUMMY_HASH
        with contextlib.suppress(VerifyMismatchError, VerificationError, InvalidHashError):
            hasher().verify(password_hash, password)
        return False
    try:
        return hasher().verify(password_hash, password)
    except VerifyMismatchError, VerificationError, InvalidHashError:
        return False


def needs_rehash(password_hash: str) -> bool:
    return hasher().check_needs_rehash(password_hash)


def password_problems(password: str, email: str) -> list[str]:
    problems: list[str] = []
    if len(password) < 10:
        problems.append("at least 10 characters")
    if len(password) > 128:
        problems.append("at most 128 characters")
    if not re.search(r"[a-z]", password):
        problems.append("a lowercase letter")
    if not re.search(r"[A-Z]", password):
        problems.append("an uppercase letter")
    if not re.search(r"\d", password):
        problems.append("a digit")
    if not re.search(r"[^A-Za-z0-9]", password):
        problems.append("a symbol")
    local = email.split("@", 1)[0].lower()
    if len(local) >= 3 and local in password.lower():
        problems.append("not contain your email name")
    return problems


def enforce_password_policy(password: str, email: str, field: str = "password") -> None:
    problems = password_problems(password, email)
    if problems:
        raise AppError(
            422,
            "weak_password",
            "Password must have " + ", ".join(problems) + ".",
            [{"loc": ["body", field], "msg": p, "type": "weak_password"} for p in problems],
        )


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_api_token() -> str:
    return API_TOKEN_PREFIX + secrets.token_urlsafe(32)


def email_key(email: str) -> str:
    """Redis key fragment for an email without storing the address itself."""
    return hashlib.sha256(email.strip().lower().encode()).hexdigest()[:32]
