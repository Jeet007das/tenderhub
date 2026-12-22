"""Per-kind upload rules and content sniffing. The type comes from the bytes, never the file name."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import PurePath

import filetype

PDF = "application/pdf"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
ZIP = "application/zip"
PNG, JPEG, WEBP = "image/png", "image/jpeg", "image/webp"
TEXT, MARKDOWN = "text/plain", "text/markdown"

EXTENSIONS = {
    PDF: ".pdf", DOCX: ".docx", XLSX: ".xlsx", ZIP: ".zip", PNG: ".png", JPEG: ".jpg", WEBP: ".webp",
    TEXT: ".txt", MARKDOWN: ".md",
}  # fmt: skip
MB = 1024 * 1024
OFFICE_AND_IMAGES = frozenset({PDF, DOCX, XLSX, PNG, JPEG, ZIP})


@dataclass(frozen=True, slots=True)
class KindRule:
    kind: str
    max_bytes: int
    types: frozenset[str]
    visibility: str  # public | org | private
    permissions: tuple[str, ...]  # any one of these; empty = any signed-in user
    feature: str | None
    link_type: str | None  # the only linked_entity_type allowed (None = no link)
    link_required: bool = False


RULES: dict[str, KindRule] = {
    "avatar": KindRule("avatar", 2 * MB, frozenset({PNG, JPEG, WEBP}), "public", (), None, "user"),
    "tender_document": KindRule(
        "tender_document", 25 * MB, OFFICE_AND_IMAGES, "public", ("tender.create",), "documents", "tender"
    ),
    "bid_document": KindRule(
        "bid_document", 25 * MB, OFFICE_AND_IMAGES, "org", ("bid.submit",), "documents", "bid", link_required=True
    ),
    "knowledge": KindRule(
        "knowledge", 25 * MB, frozenset({PDF, DOCX, TEXT, MARKDOWN}), "public", ("ai.kb_manage",), "documents", None
    ),
    "org_document": KindRule(
        "org_document",
        10 * MB,
        frozenset({PDF, PNG, JPEG}),
        "org",
        ("bid.submit", "tender.create"),
        "documents",
        "organization",
    ),
}
MAX_REQUEST_BYTES = 25 * MB + 512 * 1024  # largest file plus multipart overhead
SNIFF_BYTES = 8192
_UNSAFE = re.compile(r"[^A-Za-z0-9._ ()-]+")


def sniff(head: bytes, filename: str) -> str | None:
    """Return the detected MIME type, or None when the bytes match nothing we accept."""
    kind = filetype.guess(head)
    if kind is not None:
        return str(kind.mime)
    suffix = PurePath(filename).suffix.lower()
    if suffix in {".txt", ".md", ".markdown"} and b"\x00" not in head:
        try:
            head.decode("utf-8")
        except UnicodeDecodeError:
            # A multi-byte character may be cut at the sniff boundary; tolerate only that.
            try:
                head[:-3].decode("utf-8")
            except UnicodeDecodeError:
                return None
        return MARKDOWN if suffix in {".md", ".markdown"} else TEXT
    return None


def safe_filename(original: str, content_type: str) -> str:
    """Basename only, safe characters, at most 120 characters, extension from the sniffed type."""
    name = PurePath(original.replace("\\", "/")).name or "file"
    stem = PurePath(name).stem
    stem = _UNSAFE.sub("_", stem).strip(" ._") or "file"
    return f"{stem[:110]}{EXTENSIONS.get(content_type, '')}"
