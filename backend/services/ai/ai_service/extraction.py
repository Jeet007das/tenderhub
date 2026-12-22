"""Text from uploaded files (PDF, DOCX, XLSX, TXT/MD) and chunking for embeddings."""

from __future__ import annotations

import io
import re

MAX_CHARS = 400_000
WORDS_PER_CHUNK = 600  # about 800 tokens
OVERLAP_WORDS = 80


class ExtractionError(ValueError):
    pass


def extract_text(data: bytes, content_type: str, filename: str) -> str:
    name = filename.lower()
    try:
        if content_type == "application/pdf" or name.endswith(".pdf"):
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(data))
            text = "\n".join((page.extract_text() or "") for page in reader.pages[:300])
        elif name.endswith(".docx") or "wordprocessingml" in content_type:
            import docx

            document = docx.Document(io.BytesIO(data))
            parts = [p.text for p in document.paragraphs]
            for table in document.tables:
                for row in table.rows:
                    parts.append(" | ".join(cell.text for cell in row.cells))
            text = "\n".join(parts)
        elif name.endswith(".xlsx") or "spreadsheetml" in content_type:
            from openpyxl import load_workbook

            workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
            rows = []
            for sheet in workbook.worksheets:
                rows.append(f"# {sheet.title}")
                for row in sheet.iter_rows(max_row=2000, values_only=True):
                    cells = [str(c) for c in row if c is not None]
                    if cells:
                        rows.append(" | ".join(cells))
            text = "\n".join(rows)
        elif content_type.startswith("text/") or name.endswith((".txt", ".md", ".csv")):
            text = data.decode("utf-8", errors="replace")
        else:
            raise ExtractionError("This file type has no text to index.")
    except ExtractionError:
        raise
    except Exception as exc:
        raise ExtractionError(f"Could not read the file ({type(exc).__name__}).") from exc
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text[:MAX_CHARS]


def chunk_text(text: str, words_per_chunk: int = WORDS_PER_CHUNK, overlap: int = OVERLAP_WORDS) -> list[str]:
    words = text.split()
    if not words:
        return []
    chunks = []
    step = max(words_per_chunk - overlap, 1)
    for start in range(0, len(words), step):
        chunks.append(" ".join(words[start : start + words_per_chunk]))
        if start + words_per_chunk >= len(words):
            break
    return chunks
