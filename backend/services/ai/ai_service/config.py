from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import SecretStr, field_validator
from tenderhub_common.config import CommonSettings, backend_path

Provider = Literal["bedrock", "ollama", "fake"]


class Settings(CommonSettings):
    # Bedrock is the default. With "bedrock", Ollama is the automatic fallback (OLLAMA_FALLBACK) for chat when
    # Bedrock fails, and for embeddings when the startup probe of Titan fails. "ollama" means Ollama only.
    llm_provider: Provider = "bedrock"
    embedding_provider: Provider = "bedrock"
    ollama_fallback: bool = True
    # Extra providers to offer besides LLM_PROVIDER (e.g. Bedrock models next to local Ollama).
    bedrock_enabled: bool = False
    ollama_enabled: bool = False
    # Circuit breaker: skip Bedrock this long after an auth/model failure, or after a transient one.
    bedrock_retry_after_seconds: float = 300.0
    bedrock_transient_retry_seconds: float = 30.0
    embedding_probe_timeout_seconds: float = 15.0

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
    tool_timeout_seconds: float = 25.0
    index_on_startup: bool = True
    consume_events: bool = True
    seed_knowledge: bool = True
    max_tool_rounds: int = 5
    global_memory_window: int = 12
    max_message_chars: int = 4000

    @field_validator("chroma_dir", mode="after")
    @classmethod
    def _resolve_chroma(cls, value: Path) -> Path:
        return backend_path(value)


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
