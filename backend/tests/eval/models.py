"""The two models the gate runs on, one at each end of what Duct's users run.

One model says how a change reads to that model. A clear instruction can help
a small one and hold a capable one back, and a single model near the bottom,
as DeepSeek V4 Flash was by December 2026, cannot show either. Picked
2026-12-17 from Artificial Analysis's Intelligence Index and six trials a case
of our own, where Qwen4 35B was cheaper and left a brief unwritten:

* **capable:** DeepSeek V4.1 Flash, the 14 December build. 40.6 on the index,
  above DeepSeek V4 Pro (23) at about a tenth of its list price.
* **everyday:** GPT-6 Luna, 18 to 28 by effort, and Duct's own Light rung on
  an OpenAI key, so what it fails at somebody meets.

Both go through OpenRouter, so one key pays. A change here needs a baseline of
its own (``docs/engineering/agent-evaluation.md``).
"""

from __future__ import annotations

from agents.models import ModelPrice, cost_usd, price_for

PROVIDER = "openrouter"
CAPABLE = "deepseek/deepseek-v4.1-flash-1214"
EVERYDAY = "openai/gpt-6-luna"
GATE_MODELS = (CAPABLE, EVERYDAY)

#: Prices of models Duct does not offer, so ``agents/models.PRICING`` does not
#: list them. DeepSeek's own rate, read 2026-12-17: OpenRouter's cheaper hosts
#: bill about two thirds of it, so a run costs less than it says.
PRICES: dict[str, ModelPrice] = {CAPABLE: ModelPrice(0.15, 0.6, 0.003)}


def is_priced(model: str) -> bool:
    """Whether a budget can hold ``model``: an unpriced call counts as free."""
    return model in PRICES or price_for(model) is not None


def call_cost(model: str, *, input_tokens: int, output_tokens: int, cache_read_tokens: int) -> float:
    """What one call cost, on Duct's price list or the one here."""
    known = cost_usd(
        model, input_tokens=input_tokens, output_tokens=output_tokens, cache_read_tokens=cache_read_tokens,
    )
    if known is not None or model not in PRICES:
        return known or 0.0
    price = PRICES[model]
    uncached = max(0, input_tokens - cache_read_tokens)
    return (uncached * price.input + cache_read_tokens * price.cache_read + output_tokens * price.output) / 1e6
