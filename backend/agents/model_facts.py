"""Model facts from models.dev. Generated: do not edit by hand.

``scripts/sync_model_facts.py`` writes this file (``make model-facts``), one
row for each ``ModelName`` id models.dev lists, and the next sync overwrites
anything typed here. ``agents/models.py`` builds ``PUBLISHED_WINDOW``,
``PRICING``, ``MODEL_SEES_IMAGES`` and ``MODEL_LABELS`` from it, and holds
what is typed by hand: a fact that is wrong here is corrected there
(``PRICE_HELD``, a label row), with its reason.

Each row: where models.dev lists the model, the name a person calls it, the
most tokens a request may send, whether it reads images, and its list price
in USD per million tokens as (input, output, cache read, cache write). The
price is ``None`` where the listed price is not the model's list price.
"""

FACTS: dict[str, dict] = {
    "gpt-6-astra": {
        "listed": "openai:gpt-6-astra",
        "label": "GPT-6 Astra",
        "window": 922_000,
        "sees_images": True,
        "price": (10.0, 50.0, 1.0, 12.5),
    },
    "gpt-6.1-sol": {
        "listed": "openai:gpt-6.1-sol",
        "label": "GPT-6.1 Sol",
        "window": 922_000,
        "sees_images": True,
        "price": (2.0, 10.0, 0.1, 2.5),
    },
    "gpt-6-luna": {
        "listed": "openai:gpt-6-luna",
        "label": "GPT-6 Luna",
        "window": 922_000,
        "sees_images": True,
        "price": (0.1, 0.5, 0.01, 0.125),
    },
    "gpt-5-mini": {
        "listed": "openrouter:openai/gpt-5-mini",
        "label": "GPT-5 Mini",
        "window": 272_000,
        "sees_images": True,
        "price": None,
    },
    "gpt-4o": {
        "listed": "openai:gpt-4o",
        "label": "GPT-4o",
        "window": 128_000,
        "sees_images": True,
        "price": (2.5, 10.0, 1.25, 0.0),
    },
    "gpt-4o-mini": {
        "listed": "openai:gpt-4o-mini",
        "label": "GPT-4o mini",
        "window": 128_000,
        "sees_images": True,
        "price": (0.15, 0.6, 0.075, 0.0),
    },
    "gemini-4-carbon": {
        "listed": "google:gemini-4-carbon",
        "label": "Gemini 4 Carbon",
        "window": 1_048_576,
        "sees_images": True,
        "price": (4.0, 20.0, 0.2, 0.0),
    },
    "gemini-4-neon": {
        "listed": "google:gemini-4-neon",
        "label": "Gemini 4 Neon",
        "window": 1_048_576,
        "sees_images": True,
        "price": (3.0, 15.0, 0.15, 0.0),
    },
    "gemini-4-hydrogen": {
        "listed": "google:gemini-4-hydrogen",
        "label": "Gemini 4 Hydrogen",
        "window": 1_048_576,
        "sees_images": True,
        "price": (1.5, 7.5, 0.075, 0.0),
    },
    "gemini-3.8-flash": {
        "listed": "google:gemini-3.8-flash",
        "label": "Gemini 3.8 Flash",
        "window": 1_048_576,
        "sees_images": True,
        "price": (1.5, 7.5, 0.15, 0.0),
    },
    "gemini-3.5-flash-lite": {
        "listed": "google:gemini-3.5-flash-lite",
        "label": "Gemini 3.5 Flash Lite",
        "window": 1_048_576,
        "sees_images": True,
        "price": (0.3, 2.5, 0.03, 0.0),
    },
    "claude-fable-5-2": {
        "listed": "anthropic:claude-fable-5-2",
        "label": "Claude Fable 5.2",
        "window": 1_000_000,
        "sees_images": True,
        "price": (8.0, 40.0, 0.2, 10.0),
    },
    "claude-opus-5-5": {
        "listed": "anthropic:claude-opus-5-5",
        "label": "Claude Opus 5.5",
        "window": 1_000_000,
        "sees_images": True,
        "price": (4.0, 20.0, 0.2, 5.0),
    },
    "claude-sonnet-5-5": {
        "listed": "anthropic:claude-sonnet-5-5",
        "label": "Claude Sonnet 5.5",
        "window": 1_000_000,
        "sees_images": True,
        "price": (2.0, 10.0, 0.1, 2.5),
    },
    "claude-haiku-5-5": {
        "listed": "anthropic:claude-haiku-5-5",
        "label": "Claude Haiku 5.5",
        "window": 1_000_000,
        "sees_images": True,
        "price": (0.1, 0.5, 0.01, 0.125),
    },
    "grok-4.7": {
        "listed": "xai:grok-4.7",
        "label": "Grok 4.7",
        "window": 500_000,
        "sees_images": True,
        "price": (2.0, 6.0, 0.5, 0.0),
    },
    "deepseek/deepseek-v4.1-flash": {
        "listed": "openrouter:deepseek/deepseek-v4.1-flash",
        "label": "DeepSeek V4.1 Flash",
        "window": 1_048_576,
        "sees_images": True,
        "price": None,
    },
    "deepseek/deepseek-v4-pro-0813": {
        "listed": "openrouter:deepseek/deepseek-v4-pro-0813",
        "label": "DeepSeek V4 Pro 0813",
        "window": 1_048_576,
        "sees_images": False,
        "price": None,
    },
    "qwen/qwen3.8-flash": {
        "listed": "openrouter:qwen/qwen3.8-flash",
        "label": "Qwen3.8 Flash",
        "window": 1_000_000,
        "sees_images": True,
        "price": None,
    },
    "moonshotai/kimi-k3": {
        "listed": "openrouter:moonshotai/kimi-k3",
        "label": "Kimi K3",
        "window": 1_048_576,
        "sees_images": True,
        "price": None,
    },
    "z-ai/glm-5.3-flash": {
        "listed": "openrouter:z-ai/glm-5.3-flash",
        "label": "GLM-5.3-Flash",
        "window": 1_048_576,
        "sees_images": True,
        "price": None,
    },
    "anthropic/claude-opus-5.5": {
        "listed": "openrouter:anthropic/claude-opus-5.5",
        "label": "Claude Opus 5.5",
        "window": 1_000_000,
        "sees_images": True,
        "price": (4.0, 20.0, 0.2, 5.0),
    },
    "anthropic/claude-sonnet-5.5": {
        "listed": "openrouter:anthropic/claude-sonnet-5.5",
        "label": "Claude Sonnet 5.5",
        "window": 1_000_000,
        "sees_images": True,
        "price": (2.0, 10.0, 0.1, 2.5),
    },
    "openai/gpt-6-luna": {
        "listed": "openrouter:openai/gpt-6-luna",
        "label": "GPT-6 Luna",
        "window": 922_000,
        "sees_images": True,
        "price": (0.1, 0.5, 0.01, 0.125),
    },
}
