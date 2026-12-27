"""Picture, video and transcript model facts from OpenRouter. Generated: do not edit by hand.

``scripts/sync_media_facts.py`` writes this file (``make media-facts``), one
row for each ``ImageModel``, ``VideoModel`` and speaker its feeds list, and
the next sync overwrites anything typed here. Its docstring says where each
fact is read and what is deliberately not shown. ``routes/providers.py``
serves the rows to the Your AI page.

A picture model's row: where the feed lists it, its name, the sizes it
draws, how many reference pictures it takes (``None`` for none), whether it
draws on a transparent background, whether it draws vectors, its price, and
whether its maker has retired it or opened its weights. ``price`` is USD for
one ``unit`` of output (a picture, a megapixel or a token: never converted,
so a model billed by the token has no price per picture), ``usd_max`` the
highest rate when quality or size changes it, and ``reference_usd`` what a
reference costs when the model needs one. A video model's row holds the unit
its price is counted in and no rate; a speaker's, its name.
"""

IMAGE_FACTS: dict[str, dict] = {
    "gemini-nano-banana-2.1": {
        "listed": "openrouter:google/gemini-nano-banana-2.1",
        "name": "Nano Banana 2.1",
        "sizes": ("1K", "2K", "4K"),
        "references_min": 0,
        "references_max": 14,
        "transparent": False,
        "vector": False,
        "price": {"unit": "token", "usd": 3e-05, "usd_max": None, "reference_usd": None},
        "retired": False,
        "open": False,
    },
    "gemini-3.1-flash-lite-image": {
        "listed": "openrouter:google/gemini-3.1-flash-lite-image",
        "name": "Nano Banana 2 Lite",
        "sizes": ("1K",),
        "references_min": 0,
        "references_max": 14,
        "transparent": False,
        "vector": False,
        "price": {"unit": "token", "usd": 3e-05, "usd_max": None, "reference_usd": None},
        "retired": False,
        "open": False,
    },
    "gemini-3-pro-image": {
        "listed": "openrouter:google/gemini-3-pro-image",
        "name": "Nano Banana Pro",
        "sizes": ("1K", "2K", "4K"),
        "references_min": 0,
        "references_max": 14,
        "transparent": False,
        "vector": False,
        "price": {"unit": "token", "usd": 0.00012, "usd_max": None, "reference_usd": None},
        "retired": False,
        "open": False,
    },
    "gpt-image-2.5-flare": {
        "listed": "openrouter:openai/gpt-image-2.5-flare",
        "name": "GPT Image 2.5 Flare",
        "sizes": (),
        "references_min": 0,
        "references_max": 16,
        "transparent": True,
        "vector": False,
        "price": {"unit": "token", "usd": 3e-05, "usd_max": None, "reference_usd": None},
        "retired": False,
        "open": False,
    },
    "gpt-image-2.5-sunburst": {
        "listed": "openrouter:openai/gpt-image-2.5-sunburst",
        "name": "GPT Image 2.5 Sunburst",
        "sizes": (),
        "references_min": 0,
        "references_max": 16,
        "transparent": True,
        "vector": False,
        "price": {"unit": "token", "usd": 3e-05, "usd_max": None, "reference_usd": None},
        "retired": False,
        "open": False,
    },
    "gpt-image-2": {
        "listed": "openrouter:openai/gpt-image-2",
        "name": "GPT Image 2",
        "sizes": (),
        "references_min": 0,
        "references_max": 16,
        "transparent": False,
        "vector": False,
        "price": {"unit": "token", "usd": 3e-05, "usd_max": None, "reference_usd": None},
        "retired": True,
        "open": False,
    },
    "grok-imagine-image-2.0": {
        "listed": "openrouter:x-ai/grok-imagine-image-2.0",
        "name": "Grok Imagine Image 2.0",
        "sizes": ("1K", "2K"),
        "references_min": 0,
        "references_max": 5,
        "transparent": False,
        "vector": False,
        "price": {"unit": "image", "usd": 0.04, "usd_max": 0.08, "reference_usd": None},
        "retired": False,
        "open": False,
    },
    "google/gemini-nano-banana-2.1": {
        "listed": "openrouter:google/gemini-nano-banana-2.1",
        "name": "Nano Banana 2.1",
        "sizes": ("1K", "2K", "4K"),
        "references_min": 0,
        "references_max": 14,
        "transparent": False,
        "vector": False,
        "price": {"unit": "token", "usd": 3e-05, "usd_max": None, "reference_usd": None},
        "retired": False,
        "open": False,
    },
    "bytedance-seed/seedream-5-0-pro": {
        "listed": "openrouter:bytedance-seed/seedream-5-0-pro",
        "name": "Seedream 5.0 Pro",
        "sizes": ("1K", "1.5K", "2K"),
        "references_min": 0,
        "references_max": 14,
        "transparent": True,
        "vector": False,
        "price": {"unit": "image", "usd": 0.045, "usd_max": 0.09, "reference_usd": None},
        "retired": False,
        "open": False,
    },
    "black-forest-labs/flux.2-pro": {
        "listed": "openrouter:black-forest-labs/flux.2-pro",
        "name": "FLUX.2 Pro",
        "sizes": (),
        "references_min": 0,
        "references_max": 8,
        "transparent": False,
        "vector": False,
        "price": {"unit": "megapixel", "usd": 0.03, "usd_max": None, "reference_usd": None},
        "retired": False,
        "open": False,
    },
    "recraft/recraft-v4-styles-vector": {
        "listed": "openrouter:recraft/recraft-v4-styles-vector",
        "name": "Recraft V4 Styles Vector",
        "sizes": (),
        "references_min": 1,
        "references_max": 10,
        "transparent": False,
        "vector": True,
        "price": {"unit": "image", "usd": 0.05, "usd_max": None, "reference_usd": 0.005},
        "retired": False,
        "open": False,
    },
}

VIDEO_FACTS: dict[str, dict] = {
    "gemini-omni-1.2-flash": {
        "listed": "openrouter:google/gemini-omni-1.2-flash",
        "name": "Gemini Omni 1.2 Flash",
        "price_unit": "second",
        "retired": False,
        "open": False,
    },
    "bytedance/seedance-2.5": {
        "listed": "openrouter:bytedance/seedance-2.5",
        "name": "Seedance 2.5",
        "price_unit": "token",
        "retired": False,
        "open": False,
    },
    "bytedance/seedance-2.0-mini": {
        "listed": "openrouter:bytedance/seedance-2.0-mini",
        "name": "Seedance 2.0 Mini",
        "price_unit": "token",
        "retired": False,
        "open": False,
    },
}

SPEECH_FACTS: dict[str, dict] = {
    "nvidia/parakeet-tdt-0.6b-v3": {
        "listed": "openrouter:nvidia/parakeet-tdt-0.6b-v3",
        "name": "Parakeet TDT 0.6B v3",
    },
}
