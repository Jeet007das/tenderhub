"""Cost per model call and the budget rules: a cap per run, a cap per user per day, and a cap on actions per run."""

from __future__ import annotations

from dataclasses import dataclass, field


def parse_prices(spec: str) -> dict[str, tuple[float, float]]:
    """ "gpt-6-luna=0.10/0.50,gpt-6.2-sol=2/10" -> {model: (USD per million input tokens, per million output)}."""
    prices: dict[str, tuple[float, float]] = {}
    for item in spec.split(","):
        name, _, pair = item.partition("=")
        inp, _, out = pair.partition("/")
        try:
            prices[name.strip()] = (float(inp), float(out))
        except ValueError:
            continue
    return {k: v for k, v in prices.items() if k}


@dataclass(slots=True)
class Meter:
    prices: dict[str, tuple[float, float]]
    free_prefixes: tuple[str, ...] = ("qwen", "ollama", "fake", "llama", "mistral-7b")
    usd: float = 0.0
    input_tokens: int = 0
    output_tokens: int = 0
    models: list[str] = field(default_factory=list)

    def price(self, model: str) -> tuple[float, float]:
        if model in self.prices:
            return self.prices[model]
        if model.startswith(self.free_prefixes):
            return (0.0, 0.0)  # local models
        # Unknown cloud model: assume the most expensive known price, so a budget can't be bypassed by a new name.
        return max(self.prices.values(), default=(10.0, 40.0))

    def add(self, model: str, input_tokens: int, output_tokens: int) -> float:
        p_in, p_out = self.price(model)
        cost = (input_tokens * p_in + output_tokens * p_out) / 1_000_000
        self.usd += cost
        self.input_tokens += input_tokens
        self.output_tokens += output_tokens
        if model not in self.models:
            self.models.append(model)
        return cost

    def snapshot(self) -> dict[str, object]:
        return {
            "usd": round(self.usd, 6),
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "models": list(self.models),
        }

    @classmethod
    def restore(cls, prices: dict[str, tuple[float, float]], data: dict[str, object] | None) -> Meter:
        meter = cls(prices)
        if data:
            meter.usd = float(data.get("usd", 0.0))  # type: ignore[arg-type]
            meter.input_tokens = int(data.get("input_tokens", 0))  # type: ignore[call-overload]
            meter.output_tokens = int(data.get("output_tokens", 0))  # type: ignore[call-overload]
            meter.models = [str(m) for m in data.get("models", [])]  # type: ignore[attr-defined]
        return meter


@dataclass(frozen=True, slots=True)
class Budget:
    run_usd: float = 0.50
    day_usd: float = 5.00
    max_actions: int = 40
