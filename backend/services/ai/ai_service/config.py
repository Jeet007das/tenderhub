from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import SecretStr, field_validator
from tenderhub_common.config import CommonSettings, backend_path

Provider = Literal["openai", "bedrock", "ollama", "fake"]


class Settings(CommonSettings):
    # OpenAI is the default. With a cloud provider ("openai" or "bedrock"), Ollama is the automatic fallback
    # (OLLAMA_FALLBACK) for chat when the cloud call fails, and for embeddings when the startup probe fails.
    # "ollama" means Ollama only.
    llm_provider: Provider = "openai"
    embedding_provider: Provider = "openai"
    ollama_fallback: bool = True
    # Extra providers to offer besides LLM_PROVIDER (e.g. Bedrock models next to OpenAI).
    openai_enabled: bool = False
    bedrock_enabled: bool = False
    ollama_enabled: bool = False
    # Circuit breaker: skip a cloud provider this long after an auth/model failure, or after a transient one.
    openai_retry_after_seconds: float = 300.0
    openai_transient_retry_seconds: float = 30.0
    bedrock_retry_after_seconds: float = 300.0
    bedrock_transient_retry_seconds: float = 30.0
    embedding_probe_timeout_seconds: float = 15.0

    openai_api_key: SecretStr | None = None
    openai_base_url: str = "https://api.openai.com/v1"
    # The chat default, then the other models offered in the picker (comma-separated model ids).
    openai_chat_model: str = "gpt-6-luna"
    openai_extra_models: str = "gpt-6.2-sol,gpt-6.3-astra"
    # For reasoning models (GPT-5 and later): "low" is accepted by every current GPT-6 model.
    openai_reasoning_effort: str = "low"
    # Per-model overrides, "model=effort,...". Luna at "none" is OpenAI's fastest, lowest-cost setting.
    openai_model_efforts: str = "gpt-6-luna=none"
    # Seconds to wait for OpenAI to start streaming, and then between streamed events.
    openai_first_event_timeout_seconds: float = 20.0
    openai_timeout_seconds: float = 45.0
    openai_reasoning_token_reserve: int = 4000
    openai_embedding_model: str = "text-embedding-3-small"
    # Voice questions: the chat's microphone sends a short recording to OpenAI speech-to-text, and the words come
    # back into the message box for the user to check before sending. "off" turns voice input off; "fake" is for
    # tests. gpt-transcribe replaces whisper-1 and the gpt-4o transcribe models (all shut down 26 February 2027).
    transcribe_provider: Literal["openai", "fake", "off"] = "openai"
    openai_transcribe_model: str = "gpt-transcribe"
    # Languages to expect (ISO-639-1), so Hindi or Hinglish questions come back in the right script. Empty: detect.
    transcribe_languages: str = "en,hi"
    transcribe_max_bytes: int = 10 * 1024 * 1024
    transcribe_timeout_seconds: float = 30.0

    aws_region: str = "us-east-1"
    aws_access_key_id: SecretStr | None = None
    aws_secret_access_key: SecretStr | None = None
    bedrock_model_claude_sonnet_4_5: str = ""
    bedrock_model_mistral_large: str = ""
    bedrock_model_mistral_7b: str = ""
    bedrock_embedding_model: str = "amazon.titan-embed-text-v2:0"

    ollama_base_url: str = "http://localhost:11434"
    ollama_chat_model: str = "qwen3:14b"
    ollama_embedding_model: str = "nomic-embed-text"

    chroma_dir: Path = Path("data/chroma")
    llm_timeout_seconds: float = 120.0
    # Chat looks up context before answering; past this, it answers without it (the tools still work).
    retrieval_timeout_seconds: float = 10.0
    tool_timeout_seconds: float = 25.0
    index_on_startup: bool = True
    consume_events: bool = True
    seed_knowledge: bool = True
    max_tool_rounds: int = 5
    # Memory. Short-term: each turn sends the chat's latest messages verbatim (at least GLOBAL_MEMORY_WINDOW). Once a
    # chat is SUMMARY_BATCH_MESSAGES past that, the older messages are folded into a running summary of the chat.
    global_memory_window: int = 12
    summary_batch_messages: int = 8
    # Long-term: lasting facts and preferences a user mentions are saved for that user and used in all their chats.
    # Users see and manage them (and can turn memory off); MEMORY_ENABLED=false turns it off for everyone.
    memory_enabled: bool = True
    memory_max_items: int = 50
    memory_prompt_chars: int = 2500
    max_message_chars: int = 4000

    @field_validator("chroma_dir", mode="after")
    @classmethod
    def _resolve_chroma(cls, value: Path) -> Path:
        return backend_path(value)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
