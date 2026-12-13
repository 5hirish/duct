"""Print the model companies this checkout holds a key for, one a line.

Names, never keys, and a name only says a key is written down: a dead one
shows up when it is first used. Run from backend/ (backend.mjs does).
"""

from agents.engines import resolve_provider_key
from agents.models import Provider

for provider in Provider:
    try:
        resolve_provider_key(provider)
    except Exception:  # noqa: BLE001, S112 — no key is an answer here
        continue
    print(provider.value)
