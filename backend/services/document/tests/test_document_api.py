import io
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from document_service.rules import MB
from httpx import Response
from tenderhub_common.features import FeatureState
from tenderhub_common.testing import auth_headers, internal_headers, make_principal

PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + b"\x00" * 64
PDF = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<>>\nendobj\n" + b"0" * 64


def upload(client, principal, *, data: bytes, filename: str, kind: str, **fields):
    form = {"kind": kind, **{k: str(v) for k, v in fields.items()}}
    return client.post(
        "/documents",
        headers=auth_headers(principal),
        files={"file": (filename, data, "application/octet-stream")},
        data=form,
    )


async def test_avatar_upload_signed_url_and_content(client):
    user = make_principal(permissions=())
    r = await upload(client, user, data=PNG, filename="../../evil name.PNG", kind="avatar")
    assert r.status_code == 201, r.text
    doc = r.json()
    assert doc["filename"] == "evil name.png" and doc["content_type"] == "image/png"
    assert doc["visibility"] == "public" and doc["linked_entity_type"] == "user"
    assert doc["linked_entity_id"] == str(user.user_id) and len(doc["sha256"]) == 64

    r = await client.get(f"/documents/{doc['id']}/url", headers=auth_headers(user))
    url = r.json()["url"]
    assert url.startswith(f"/api/documents/{doc['id']}/content?exp=") and r.json()["expires_in"] == 600

    r = await client.get(url.removeprefix("/api"))  # no bearer: the signature is the grant
    assert r.status_code == 200 and r.content == PNG
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["content-disposition"].startswith("inline")

    tampered = url[:-4] + "0000"
    assert (await client.get(tampered.removeprefix("/api"))).json()["error"]["code"] == "link_expired"
    assert (await client.get(f"/documents/{doc['id']}/content")).status_code == 401
    other = make_principal()
    r = await client.get(f"/documents/{doc['id']}/content", headers=auth_headers(other))
    assert r.status_code == 200


async def test_type_size_and_form_errors(client):
    user = make_principal()
    r = await upload(client, user, data=PDF, filename="a.png", kind="avatar")
    assert r.status_code == 415 and r.json()["error"]["details"]["allowed"] == ["jpg", "png", "webp"]
    r = await upload(client, user, data=PNG + b"\x00" * (3 * MB), filename="big.png", kind="avatar")
    assert r.status_code == 413 and r.json()["error"]["code"] == "file_too_large"
    assert (await upload(client, user, data=b"", filename="e.png", kind="avatar")).json()["error"]["code"] == (
        "empty_file"
    )
    assert (await upload(client, user, data=PNG, filename="a.png", kind="nope")).json()["error"]["code"] == (
        "invalid_kind"
    )
    r = await client.post("/documents", headers=auth_headers(user), data={"kind": "avatar"})
    assert r.json()["error"]["code"] == "file_required"


async def test_streamed_body_over_cap_is_refused(client):
    user = make_principal()

    async def chunks():
        yield b'--x\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n\r\n'
        for _ in range(27):
            yield b"0" * MB

    r = await client.post(
        "/documents",
        headers={**auth_headers(user), "Content-Type": "multipart/form-data; boundary=x"},
        content=chunks(),
    )
    assert r.status_code == 413


async def test_tender_document_permission_and_ownership(client, tender_api):
    org = uuid.uuid4()
    officer = make_principal(
        roles=("procurement_officer",), permissions=("tender.create",), org_id=org, org_type="buyer"
    )
    tender_id, other_tender, missing = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    tender_api.get(f"/internal/tenders/{tender_id}").mock(Response(200, json={"buyer_org_id": str(org)}))
    tender_api.get(f"/internal/tenders/{other_tender}").mock(Response(200, json={"buyer_org_id": str(uuid.uuid4())}))
    tender_api.get(f"/internal/tenders/{missing}").mock(
        Response(404, json={"error": {"code": "not_found", "message": "Tender not found."}})
    )

    r = await upload(client, make_principal(), data=PDF, filename="nit.pdf", kind="tender_document")
    assert r.status_code == 403
    r = await upload(
        client,
        officer,
        data=PDF,
        filename="NIT.pdf",
        kind="tender_document",
        linked_entity_type="tender",
        linked_entity_id=tender_id,
        title="Notice inviting tender",
    )
    assert r.status_code == 201 and r.json()["visibility"] == "public" and r.json()["title"] == "Notice inviting tender"
    r = await upload(
        client,
        officer,
        data=PDF,
        filename="x.pdf",
        kind="tender_document",
        linked_entity_type="tender",
        linked_entity_id=other_tender,
    )
    assert r.status_code == 403
    r = await upload(
        client,
        officer,
        data=PDF,
        filename="x.pdf",
        kind="tender_document",
        linked_entity_type="tender",
        linked_entity_id=missing,
    )
    assert r.json()["error"]["code"] == "invalid_link"
    r = await upload(
        client,
        officer,
        data=PDF,
        filename="x.pdf",
        kind="tender_document",
        linked_entity_type="bid",
        linked_entity_id=tender_id,
    )
    assert r.json()["error"]["code"] == "invalid_link"


async def test_feature_switch_blocks_documents_but_not_avatars(client):
    await client.app.state.features.publish({"documents": FeatureState(enabled=False)})
    officer = make_principal(permissions=("tender.create",))
    r = await upload(client, officer, data=PDF, filename="a.pdf", kind="tender_document")
    assert r.status_code == 403 and r.json()["error"]["code"] == "feature_disabled"
    assert (await upload(client, officer, data=PNG, filename="me.png", kind="avatar")).status_code == 201


async def test_bid_document_visibility(client, tender_api):
    vendor, buyer = uuid.uuid4(), uuid.uuid4()
    bid_id, tender_id, locked_bid = uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    bid = {
        "id": str(bid_id),
        "tender_id": str(tender_id),
        "vendor_org_id": str(vendor),
        "buyer_org_id": str(buyer),
        "status": "draft",
    }
    tender_api.get(f"/internal/bids/{bid_id}").mock(Response(200, json=bid))
    tender_api.get(f"/internal/bids/{locked_bid}").mock(Response(200, json={**bid, "status": "submitted"}))
    future = (datetime.now(UTC) + timedelta(days=3)).isoformat()
    tender_route = tender_api.get(f"/internal/tenders/{tender_id}")
    tender_route.mock(Response(200, json={"status": "published", "bid_submission_end": future}))

    bidder = make_principal(permissions=("bid.submit", "bid.view_own"), org_id=vendor)
    r = await upload(
        client,
        bidder,
        data=PDF,
        filename="tech.pdf",
        kind="bid_document",
        linked_entity_type="bid",
        linked_entity_id=bid_id,
    )
    assert r.status_code == 201 and r.json()["visibility"] == "org"
    doc_id = r.json()["id"]
    r = await upload(client, bidder, data=PDF, filename="tech.pdf", kind="bid_document")
    assert r.json()["error"]["code"] == "link_required"
    r = await upload(
        client,
        bidder,
        data=PDF,
        filename="t.pdf",
        kind="bid_document",
        linked_entity_type="bid",
        linked_entity_id=locked_bid,
    )
    assert r.status_code == 409

    colleague = make_principal(org_id=vendor)
    assert (await client.get(f"/documents/{doc_id}", headers=auth_headers(colleague))).status_code == 200
    rival = make_principal(permissions=("bid.submit",))
    assert (await client.get(f"/documents/{doc_id}", headers=auth_headers(rival))).status_code == 404

    officer = make_principal(permissions=("bid.view_received",), org_id=buyer, org_type="buyer")
    assert (await client.get(f"/documents/{doc_id}", headers=auth_headers(officer))).status_code == 404
    tender_route.mock(Response(200, json={"status": "closed", "bid_submission_end": future}))
    assert (await client.get(f"/documents/{doc_id}", headers=auth_headers(officer))).status_code == 200
    auditor = make_principal(permissions=("bid.view_all",))
    assert (await client.get(f"/documents/{doc_id}", headers=auth_headers(auditor))).status_code == 200


async def test_list_and_delete(client):
    org = uuid.uuid4()
    me = make_principal(org_id=org, permissions=("bid.submit",))
    mate = make_principal(org_id=org)
    stranger = make_principal()
    mine = (await upload(client, me, data=PDF, filename="gst.pdf", kind="org_document")).json()
    await upload(client, stranger, data=PNG, filename="x.png", kind="avatar")

    listed = (await client.get("/documents", headers=auth_headers(mate))).json()
    assert [d["id"] for d in listed] == [mine["id"]]
    r = await client.get("/documents", params={"kind": "org_document"}, headers=auth_headers(stranger))
    assert r.json() == []
    assert (await client.get(f"/documents/{mine['id']}", headers=auth_headers(stranger))).status_code == 404

    assert (await client.delete(f"/documents/{mine['id']}", headers=auth_headers(mate))).status_code == 403
    assert (await client.delete(f"/documents/{mine['id']}", headers=auth_headers(me))).status_code == 204
    assert (await client.get(f"/documents/{mine['id']}", headers=auth_headers(me))).status_code == 404

    redis = client.app.state.redis
    types = [fields["type"] for _, fields in await redis.xrange("tenderhub:events")]
    assert types.count("document.uploaded") == 2 and "document.deleted" in types and "audit.recorded" in types


async def test_knowledge_text_files(client):
    curator = make_principal(permissions=("ai.kb_manage", "tender.create"))
    r = await upload(
        client, curator, data="# GFR notes\nEMD 2 to 5 percent, \u20b9".encode(), filename="rules.md", kind="knowledge"
    )
    assert r.status_code == 201 and r.json()["content_type"] == "text/markdown"
    r = await upload(client, curator, data=b"\x00\x01\x02binary", filename="x.txt", kind="knowledge")
    assert r.status_code == 415
    r = await upload(client, curator, data=b"plain text", filename="x.txt", kind="tender_document")
    assert r.status_code == 415


async def test_internal_routes(client):
    user = make_principal()
    doc = (await upload(client, user, data=PNG, filename="a.png", kind="avatar")).json()
    assert (await client.get(f"/internal/documents/{doc['id']}")).status_code == 401
    r = await client.get(f"/internal/documents/{doc['id']}", headers=internal_headers())
    assert r.status_code == 200 and r.json()["sha256"] == doc["sha256"]
    r = await client.get(f"/internal/documents/{doc['id']}/content", headers=internal_headers())
    assert r.content == PNG


@pytest.mark.parametrize("name", ["report.final.PDF", "रिपोर्ट.pdf", ""])
def test_safe_filename(name):
    from document_service.rules import PDF as PDF_TYPE
    from document_service.rules import safe_filename

    result = safe_filename(name, PDF_TYPE)
    assert result.endswith(".pdf") and "/" not in result and len(result) <= 120
    assert io.StringIO(result).read().isprintable()
