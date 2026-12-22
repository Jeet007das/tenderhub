"""Storage backends. LocalStorage serves through signed /api/documents/{id}/content URLs; S3Storage presigns."""

from __future__ import annotations

import hashlib
import hmac
import shutil
import time
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, BinaryIO, Protocol

import anyio
import anyio.to_thread

from .config import Settings

CHUNK = 64 * 1024


class Storage(Protocol):
    backend: str

    def make_key(self, kind: str, ext: str) -> str: ...

    async def put(self, key: str, source: BinaryIO, content_type: str) -> None: ...

    def stream(self, key: str) -> AsyncIterator[bytes]: ...

    async def delete(self, key: str) -> None: ...

    async def url(self, *, document_id: uuid.UUID, key: str, filename: str, content_type: str, ttl: int) -> str: ...


def _key(prefix: str, app_env: str, kind: str, ext: str) -> str:
    now = datetime.now(UTC)
    return f"{prefix}{app_env}/{kind}/{now:%Y}/{now:%m}/{uuid.uuid4().hex}{ext}"


class UrlSigner:
    """HMAC-SHA256 over "<document id>:<expiry>"; the key is derived, never the raw internal token."""

    def __init__(self, secret: bytes) -> None:
        self._key = hmac.new(secret, b"tenderhub/document-url/v1", hashlib.sha256).digest()

    def sign(self, document_id: uuid.UUID, expires_at: int) -> str:
        return hmac.new(self._key, f"{document_id}:{expires_at}".encode(), hashlib.sha256).hexdigest()

    def verify(self, document_id: uuid.UUID, expires_at: int, signature: str) -> bool:
        if expires_at < int(time.time()):
            return False
        return hmac.compare_digest(self.sign(document_id, expires_at), signature)

    def signed_path(self, document_id: uuid.UUID, ttl: int) -> str:
        expires_at = int(time.time()) + ttl
        return f"/api/documents/{document_id}/content?exp={expires_at}&sig={self.sign(document_id, expires_at)}"


class LocalStorage:
    backend = "local"

    def __init__(self, root: Path, signer: UrlSigner, app_env: str) -> None:
        self.root = root.resolve()
        self.signer = signer
        self.app_env = app_env

    def make_key(self, kind: str, ext: str) -> str:
        return _key("", self.app_env, kind, ext)

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if not path.is_relative_to(self.root):
            raise ValueError("storage key escapes the storage root")
        return path

    async def put(self, key: str, source: BinaryIO, content_type: str) -> None:
        path = self._path(key)

        def write() -> None:
            path.parent.mkdir(parents=True, exist_ok=True)
            source.seek(0)
            with path.open("wb") as out:
                shutil.copyfileobj(source, out, CHUNK)

        await anyio.to_thread.run_sync(write)

    async def stream(self, key: str) -> AsyncIterator[bytes]:
        async with await anyio.open_file(self._path(key), "rb") as handle:
            while chunk := await handle.read(CHUNK):
                yield chunk

    async def delete(self, key: str) -> None:
        await anyio.to_thread.run_sync(lambda: self._path(key).unlink(missing_ok=True))

    async def url(self, *, document_id: uuid.UUID, key: str, filename: str, content_type: str, ttl: int) -> str:
        return self.signer.signed_path(document_id, ttl)


class S3Storage:
    backend = "s3"

    def __init__(self, bucket: str, prefix: str, region: str, app_env: str, client: Any | None = None) -> None:
        self.bucket = bucket
        self.prefix = prefix
        self.region = region
        self.app_env = app_env
        self._client = client

    @property
    def client(self) -> Any:
        if self._client is None:
            import boto3
            from botocore.config import Config

            # SigV4 presigned URLs (required in newer regions, recommended everywhere).
            self._client = boto3.client("s3", region_name=self.region, config=Config(signature_version="s3v4"))
        return self._client

    def make_key(self, kind: str, ext: str) -> str:
        return _key(self.prefix, self.app_env, kind, ext)

    async def put(self, key: str, source: BinaryIO, content_type: str) -> None:
        source.seek(0)
        await anyio.to_thread.run_sync(
            lambda: self.client.upload_fileobj(
                source,
                self.bucket,
                key,
                ExtraArgs={"ContentType": content_type, "ServerSideEncryption": "AES256"},
            )
        )

    async def stream(self, key: str) -> AsyncIterator[bytes]:
        response = await anyio.to_thread.run_sync(lambda: self.client.get_object(Bucket=self.bucket, Key=key))
        body = response["Body"]
        try:
            while chunk := await anyio.to_thread.run_sync(body.read, CHUNK):
                yield chunk
        finally:
            body.close()

    async def delete(self, key: str) -> None:
        await anyio.to_thread.run_sync(lambda: self.client.delete_object(Bucket=self.bucket, Key=key))

    async def url(self, *, document_id: uuid.UUID, key: str, filename: str, content_type: str, ttl: int) -> str:
        disposition = f'{"inline" if inline_type(content_type) else "attachment"}; filename="{filename}"'
        params = {
            "Bucket": self.bucket,
            "Key": key,
            "ResponseContentDisposition": disposition,
            "ResponseContentType": content_type,
        }
        return str(
            await anyio.to_thread.run_sync(
                lambda: self.client.generate_presigned_url("get_object", Params=params, ExpiresIn=ttl)
            )
        )


def inline_type(content_type: str) -> bool:
    return content_type.startswith("image/") or content_type == "application/pdf"


def url_signer(settings: Settings) -> UrlSigner:
    secret = settings.document_url_secret or settings.internal_service_token
    return UrlSigner(secret.get_secret_value().encode())


def build_storage(settings: Settings) -> LocalStorage | S3Storage:
    if settings.storage_backend == "s3":
        if not settings.s3_bucket:
            raise RuntimeError("STORAGE_BACKEND=s3 needs S3_BUCKET")
        return S3Storage(settings.s3_bucket, settings.s3_prefix, settings.aws_region, settings.app_env)
    return LocalStorage(settings.local_storage_dir, url_signer(settings), settings.app_env)
