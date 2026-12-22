import io
import time
import uuid

import boto3
import pytest
from botocore.config import Config
from document_service.storage import LocalStorage, S3Storage, UrlSigner
from moto import mock_aws


async def test_s3_storage_round_trip_with_encryption():
    with mock_aws():
        client = boto3.client("s3", region_name="us-east-1", config=Config(signature_version="s3v4"))
        client.create_bucket(Bucket="bucket")
        storage = S3Storage("bucket", "tender-app/", "us-east-1", "test", client=client)
        key = storage.make_key("tender_document", ".pdf")
        assert key.startswith("tender-app/test/tender_document/") and key.endswith(".pdf")
        await storage.put(key, io.BytesIO(b"%PDF-1.4 data"), "application/pdf")
        head = client.head_object(Bucket="bucket", Key=key)
        assert head["ServerSideEncryption"] == "AES256" and head["ContentType"] == "application/pdf"
        assert b"".join([chunk async for chunk in storage.stream(key)]) == b"%PDF-1.4 data"
        url = await storage.url(
            document_id=uuid.uuid4(), key=key, filename="nit.pdf", content_type="application/pdf", ttl=600
        )
        assert "X-Amz-Signature" in url and "response-content-disposition=inline" in url
        await storage.delete(key)
        with pytest.raises(client.exceptions.ClientError):
            client.head_object(Bucket="bucket", Key=key)


async def test_local_storage_refuses_escaping_keys(tmp_path):
    storage = LocalStorage(tmp_path, UrlSigner(b"secret"), "test")
    with pytest.raises(ValueError):
        await storage.put("../outside.txt", io.BytesIO(b"x"), "text/plain")


def test_url_signer_expiry_and_tamper():
    signer = UrlSigner(b"secret")
    doc = uuid.uuid4()
    future = int(time.time()) + 60
    sig = signer.sign(doc, future)
    assert signer.verify(doc, future, sig)
    assert not signer.verify(uuid.uuid4(), future, sig)
    assert not signer.verify(doc, future + 1, sig)
    past = int(time.time()) - 1
    assert not signer.verify(doc, past, signer.sign(doc, past))
