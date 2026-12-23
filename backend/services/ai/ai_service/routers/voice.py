"""Voice questions (/ai/chat/transcribe): a short recording from the chat's microphone becomes text.

The words go back to the browser, which puts them in the message box so the user can check or correct them before
sending; nothing is sent to the chat from here. Neither the audio nor the words are stored or logged.
"""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Annotated, Any

import anyio
from fastapi import APIRouter, Depends, Request
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import Message
from tenderhub_common.errors import AppError, bad_request
from tenderhub_common.features import require_feature
from tenderhub_common.security import Principal, require_permissions

from ..providers.base import ProviderError
from ..schemas import TranscriptOut

log = logging.getLogger("ai.voice")
router = APIRouter(prefix="/ai/chat", tags=["chat"], dependencies=[Depends(require_feature("ai_chat"))])
ChatUser = Annotated[Principal, Depends(require_permissions("ai.chat"))]

# What browsers record (Chrome and Firefox: WebM or Ogg with Opus; Safari: MP4/AAC), plus common audio files.
# Each maps to a file extension OpenAI accepts; the type parameters (";codecs=opus") are ignored.
AUDIO_TYPES = {
    "audio/webm": "webm",
    "video/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "mp4",
    "video/mp4": "mp4",
    "audio/m4a": "m4a",
    "audio/x-m4a": "m4a",
    "audio/aac": "m4a",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/flac": "flac",
    "audio/x-flac": "flac",
}
FORM_OVERHEAD = 64 * 1024

TRANSCRIBE_OPENAPI: dict[str, Any] = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["audio"],
                    "properties": {"audio": {"type": "string", "format": "binary"}},
                }
            }
        },
    }
}


class _BodyTooLarge(Exception):
    pass


def _capped(receive: Callable[[], Awaitable[Message]], limit: int) -> Callable[[], Awaitable[Message]]:
    received = 0

    async def wrapped() -> Message:
        nonlocal received
        message = await receive()
        if message["type"] == "http.request":
            received += len(message.get("body", b""))
            if received > limit:
                raise _BodyTooLarge
        return message

    return wrapped


def _too_large(max_bytes: int) -> AppError:
    return AppError(413, "audio_too_large", f"The recording is larger than {max_bytes // (1024 * 1024)} MB.")


async def _read_audio(request: Request, max_bytes: int) -> tuple[bytes, str]:
    """The uploaded recording and its media type, read with a hard byte cap so a large upload never fills memory."""
    limit = max_bytes + FORM_OVERHEAD
    length = request.headers.get("content-length", "")
    if length.isdigit() and int(length) > limit:
        raise _too_large(max_bytes)
    capped = Request(request.scope, receive=_capped(request.receive, limit))
    try:
        form = await capped.form(max_files=1, max_fields=2, max_part_size=1024)
    except _BodyTooLarge as exc:
        raise _too_large(max_bytes) from exc
    except StarletteHTTPException as exc:
        raise bad_request("The recording could not be read.", "invalid_audio") from exc
    try:
        upload = form.get("audio")
        if not isinstance(upload, UploadFile):
            raise bad_request("Send the recording in the 'audio' field.", "invalid_audio")
        media_type = (upload.content_type or "").split(";", 1)[0].strip().lower()
        if media_type not in AUDIO_TYPES:
            raise AppError(
                415,
                "unsupported_audio",
                "This audio format is not supported.",
                {"allowed": sorted(set(AUDIO_TYPES.values()))},
            )
        audio = await upload.read(max_bytes + 1)
    finally:
        await form.close()
    if len(audio) > max_bytes:
        raise _too_large(max_bytes)
    if not audio:
        raise bad_request("The recording is empty.", "empty_audio")
    return audio, media_type


@router.post("/transcribe", response_model=TranscriptOut, openapi_extra=TRANSCRIBE_OPENAPI)
async def transcribe(request: Request, principal: ChatUser) -> TranscriptOut:
    cfg = request.app.state.settings
    transcriber = request.app.state.hub.transcriber()
    if transcriber is None:
        raise AppError(503, "voice_unavailable", "Voice questions are turned off. Please type your question.")
    audio, media_type = await _read_audio(request, cfg.transcribe_max_bytes)
    try:
        with anyio.fail_after(cfg.transcribe_timeout_seconds):
            text = await transcriber.transcribe(audio, f"question.{AUDIO_TYPES[media_type]}", media_type)
    except (ProviderError, TimeoutError) as exc:
        code = exc.code if isinstance(exc, ProviderError) else "timeout"
        log.warning("transcription failed (%s/%s)", transcriber.name, code)
        raise AppError(
            503, "voice_unavailable", "Voice input is unavailable right now. Please type your question."
        ) from exc
    if not text:
        raise AppError(422, "no_speech", "No speech was heard. Try again a little closer to the microphone.")
    return TranscriptOut(text=text[: cfg.max_message_chars])
