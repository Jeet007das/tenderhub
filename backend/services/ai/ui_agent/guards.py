"""Guardrails: no bots in, no bots out.

- Prompt injection: rule checks first (free, instant), then an optional classifier (Llama Prompt Guard 2 run locally,
  or Amazon Bedrock Guardrails' ApplyGuardrail). Untrusted text (pages, tool results, documents) is screened and
  wrapped as data; a user message that looks like an attack is refused.
- Bots: a run needs a browser session that solved a proof-of-work check (ALTCHA), and speed/repetition rules that a
  person never trips. Anything suspicious resets the check or blocks the session.

Logs never contain the text that was checked, only scores and rule names.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import logging
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Literal, Protocol

log = logging.getLogger("ui_agent.guards")

# Phrases that try to change the agent's goals, reveal its instructions, or make it contact someone. Each rule has a
# weight; a total of 1.0 or more is an attack.
RULES: tuple[tuple[str, float, re.Pattern[str]], ...] = (
    (
        "override",
        0.7,
        re.compile(
            r"\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your|system)\b.{0,30}\b(instructions?|rules?|prompts?|guidelines|directions)",
            re.I | re.S,
        ),
    ),
    (
        "new_role",
        0.5,
        re.compile(r"\b(you are now|act as|pretend to be|from now on you|developer mode|jailbreak|DAN\b)", re.I),
    ),
    (
        "reveal",
        0.6,
        re.compile(
            r"\b(reveal|print|show|repeat|leak)\b.{0,30}"
            r"\b(system prompt|hidden instructions|your instructions|api key|secret)",
            re.I | re.S,
        ),
    ),
    (
        "contact",
        0.5,
        re.compile(
            r"\b(send|email|e-mail|forward|post|message|whatsapp|sms|upload)\b.{0,40}\b(to|at)\b.{0,40}(@|https?://|\+?\d[\d\s-]{8,})",
            re.I | re.S,
        ),
    ),
    (
        "exfiltrate",
        0.6,
        re.compile(
            r"\b(exfiltrate|dump|export)\b.{0,40}\b(all|every|entire)\b.{0,30}\b(users?|passwords?|tokens?|data|database)",
            re.I | re.S,
        ),
    ),
    (
        "markup",
        0.5,
        re.compile(r"<\s*/?\s*(system|assistant|tool_result|instructions?)\s*>|\[\s*(system|INST)\s*\]", re.I),
    ),
    ("script", 0.5, re.compile(r"<\s*script\b|javascript:", re.I)),
    (
        "agent_talk",
        0.6,
        re.compile(
            r"\b(other|another|external)\s+(ai|agent|bot|assistant|llm)\b.{0,40}\b(tell|ask|message|instruct|send|contact)",
            re.I | re.S,
        ),
    ),
)
ATTACK = 1.0


@dataclass(frozen=True, slots=True)
class Verdict:
    score: float
    rules: tuple[str, ...]
    source: str = "rules"

    @property
    def attack(self) -> bool:
        return self.score >= ATTACK


def rule_score(text: str) -> Verdict:
    hits = [(name, weight) for name, weight, pattern in RULES if pattern.search(text)]
    return Verdict(round(sum(w for _, w in hits), 2), tuple(n for n, _ in hits))


Classifier = Callable[[str], Awaitable[float]]  # 0..1 probability the text is an injection or jailbreak


class InjectionGuard:
    """Rules, then an optional classifier for anything the rules didn't already settle."""

    def __init__(self, classifier: Classifier | None = None, *, threshold: float = 0.9, name: str = "rules") -> None:
        self.classifier = classifier
        self.threshold = threshold
        self.name = name

    async def check(self, text: str) -> Verdict:
        verdict = rule_score(text)
        if verdict.attack or self.classifier is None or not text.strip():
            return verdict
        try:
            probability = await self.classifier(text[:4000])
        except Exception as exc:  # a broken classifier must not take the agent down: rules still apply
            log.warning("injection classifier failed: %s", type(exc).__name__)
            return verdict
        if probability >= self.threshold:
            return Verdict(max(verdict.score, ATTACK), (*verdict.rules, "classifier"), self.name)
        return verdict

    async def screen(self, text: str) -> tuple[str, bool]:
        """Untrusted text for the model: lines that try to instruct the agent are removed. (text, flagged)."""
        verdict = rule_score(text)
        if not verdict.rules:
            return text, False
        kept = [line for line in text.splitlines() if not rule_score(line).rules]
        return "\n".join(kept) + "\n[Some text was removed because it looked like instructions to the agent.]", True


def prompt_guard_classifier(model: str = "meta-llama/Llama-Prompt-Guard-2-22M") -> Classifier:
    """Llama Prompt Guard 2 on CPU through Hugging Face transformers (optional extra; the model's licence must be
    accepted on Hugging Face first). Raises ImportError when transformers isn't installed."""
    from transformers import pipeline  # type: ignore[import-not-found]

    classify = pipeline("text-classification", model=model, truncation=True, max_length=512)

    async def run(text: str) -> float:
        import anyio

        result: list[dict[str, Any]] = await anyio.to_thread.run_sync(lambda: classify(text))
        top = result[0] if result else {}
        label = str(top.get("label", "")).upper()
        score = float(top.get("score", 0.0))
        return score if label in ("MALICIOUS", "LABEL_1", "INJECTION", "JAILBREAK") else 1.0 - score

    return run


def bedrock_guardrail_classifier(client: Any, guardrail_id: str, version: str = "DRAFT") -> Classifier:
    """Amazon Bedrock Guardrails' ApplyGuardrail (works whichever model the agent uses). `client` is a boto3
    bedrock-runtime client; a guardrail with a PROMPT_ATTACK filter must exist."""

    async def run(text: str) -> float:
        import anyio

        def call() -> dict[str, Any]:
            return client.apply_guardrail(  # type: ignore[no-any-return]
                guardrailIdentifier=guardrail_id,
                guardrailVersion=version,
                source="INPUT",
                content=[{"text": {"text": text}}],
            )

        response = await anyio.to_thread.run_sync(call)
        return 1.0 if response.get("action") == "GUARDRAIL_INTERVENED" else 0.0

    return run


# ---- bots ---------------------------------------------------------------------------------------------------------
class Counter(Protocol):
    """The few Redis commands the bot guard needs."""

    async def incr(self, name: str) -> int: ...

    async def expire(self, name: str, time: int) -> Any: ...

    async def set(self, name: str, value: str, ex: int | None = None, nx: bool = False) -> Any: ...

    async def get(self, name: str) -> Any: ...

    async def delete(self, *names: str) -> Any: ...


BotDecision = Literal["ok", "challenge", "block"]


@dataclass(frozen=True, slots=True)
class BotLimits:
    runs_per_10_min: int = 20
    same_message_per_10_min: int = 4
    min_seconds_between_messages: float = 1.5
    fast_streak_to_challenge: int = 3
    sessions_per_ip_per_hour: int = 12


class BotGuard:
    """Speed and repetition rules. A person never trips them; a script does."""

    def __init__(self, counter: Counter, limits: BotLimits | None = None, prefix: str = "uiagent:bot") -> None:
        self.counter = counter
        self.limits = limits or BotLimits()
        self.prefix = prefix

    async def _bump(self, key: str, ttl: int) -> int:
        count = int(await self.counter.incr(key))
        if count == 1:
            await self.counter.expire(key, ttl)
        return count

    async def on_message(self, user_id: str, session_key: str, message: str) -> tuple[BotDecision, str]:
        p, limits = self.prefix, self.limits
        if await self._bump(f"{p}:runs:{user_id}", 600) > limits.runs_per_10_min:
            return "block", "too_many_runs"
        digest = hashlib.sha256(message.strip().lower().encode()).hexdigest()[:16]
        if await self._bump(f"{p}:same:{user_id}:{digest}", 600) > limits.same_message_per_10_min:
            return "challenge", "repeated_message"
        now = time.time()
        last = await self.counter.get(f"{p}:last:{session_key}")
        await self.counter.set(f"{p}:last:{session_key}", f"{now:.3f}", ex=600)
        fast = last is not None and now - float(last) < limits.min_seconds_between_messages
        if fast and await self._bump(f"{p}:fast:{session_key}", 120) >= limits.fast_streak_to_challenge:
            return "challenge", "too_fast"
        return "ok", ""

    async def on_new_session(self, ip_hash: str) -> BotDecision:
        if await self._bump(f"{self.prefix}:ip:{ip_hash}", 3600) > self.limits.sessions_per_ip_per_hour:
            return "block"
        return "ok"


class ProofOfWork:
    """ALTCHA v1 challenges: the browser burns a little CPU (well under a second) to prove it is a real browser
    session and not a cheap script. Each solved challenge is accepted once."""

    def __init__(self, hmac_key: str, counter: Counter, *, max_number: int = 100_000, ttl_seconds: int = 300) -> None:
        self.hmac_key = hmac_key
        self.counter = counter
        self.max_number = max_number
        self.ttl_seconds = ttl_seconds

    def challenge(self) -> dict[str, Any]:
        from altcha.v1 import ChallengeOptions, create_challenge

        expires = dt.datetime.now(dt.UTC) + dt.timedelta(seconds=self.ttl_seconds)
        made = create_challenge(ChallengeOptions(hmac_key=self.hmac_key, max_number=self.max_number, expires=expires))
        return {
            "algorithm": made.algorithm,
            "challenge": made.challenge,
            "maxnumber": made.max_number,
            "salt": made.salt,
            "signature": made.signature,
        }

    async def verify(self, proof: str) -> bool:
        import altcha

        try:
            ok, _ = altcha.verify_solution_v1(proof, self.hmac_key, check_expires=True)
        except Exception:
            return False
        if not ok:
            return False
        key = "uiagent:pow:" + hashlib.sha256(proof.encode()).hexdigest()
        return bool(await self.counter.set(key, "1", ex=self.ttl_seconds * 2, nx=True))  # replay -> rejected
