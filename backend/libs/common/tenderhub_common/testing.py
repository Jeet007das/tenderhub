"""Test helpers shared by every service's tests.

Call configure_test_env() at the top of a service's tests/conftest.py, BEFORE importing the service.
"""

from __future__ import annotations

import os
import tempfile
import uuid
from functools import lru_cache
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from .security import Principal, TokenSigner

TEST_DATABASE_URL = "postgresql+asyncpg://localhost:5432/tenderhub_test"
TEST_INTERNAL_TOKEN = "test-internal-token"  # noqa: S105


@lru_cache(maxsize=1)
def test_keys() -> tuple[bytes, bytes, Path]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_pem = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    )
    public_pem = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    folder = Path(tempfile.mkdtemp(prefix="tenderhub-keys-"))
    (folder / "jwt_private.pem").write_bytes(private_pem)
    (folder / "jwt_public.pem").write_bytes(public_pem)
    return private_pem, public_pem, folder


# Not a test, despite the name: stop pytest from collecting it when a test module imports it.
test_keys.__test__ = False  # type: ignore[attr-defined]


def configure_test_env(**overrides: str) -> None:
    _, _, folder = test_keys()
    values = {
        "APP_ENV": "test",
        "DATABASE_URL": os.environ.get("TEST_DATABASE_URL", TEST_DATABASE_URL),
        "REDIS_URL": "redis://localhost:6379/15",
        "INTERNAL_SERVICE_TOKEN": TEST_INTERNAL_TOKEN,
        "JWT_PUBLIC_KEY_PATH": str(folder / "jwt_public.pem"),
        "JWT_PRIVATE_KEY_PATH": str(folder / "jwt_private.pem"),
        "EMAIL_MODE": "console",
        "STORAGE_BACKEND": "local",
        "LOCAL_STORAGE_DIR": str(folder / "uploads"),
        "LLM_PROVIDER": "fake",
        "EMBEDDING_PROVIDER": "fake",
        "CHROMA_DIR": str(folder / "chroma"),
        "AWS_ACCESS_KEY_ID": "testing",
        "AWS_SECRET_ACCESS_KEY": "testing",
        "LOG_LEVEL": "WARNING",
    }
    values.update(overrides)
    os.environ.update(values)


def signer() -> TokenSigner:
    private_pem, _, _ = test_keys()
    return TokenSigner(private_pem, issuer="tenderhub-identity", audience="tenderhub")


def make_principal(
    *,
    roles: tuple[str, ...] = ("bidder",),
    permissions: tuple[str, ...] = (),
    org_type: str | None = "vendor",
    org_id: uuid.UUID | None = None,
    user_id: uuid.UUID | None = None,
    email: str = "user@demo.example",
    name: str = "Test User",
    org_name: str | None = "Test Org",
) -> Principal:
    return Principal(
        user_id=user_id or uuid.uuid4(),
        email=email,
        name=name,
        org_id=org_id or uuid.uuid4(),
        org_type=org_type,
        org_name=org_name,
        roles=frozenset(roles),
        permissions=frozenset(permissions),
    )


def auth_headers(principal: Principal) -> dict[str, str]:
    token, _ = signer().sign(principal)
    return {"Authorization": f"Bearer {token}"}


def internal_headers() -> dict[str, str]:
    return {"X-Internal-Token": TEST_INTERNAL_TOKEN}
