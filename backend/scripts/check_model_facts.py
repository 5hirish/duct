"""Check Duct's model facts against models.dev, and fail on any drift.

    python scripts/check_model_facts.py            # needs the network
    python scripts/check_model_facts.py --source FILE   # a saved api.json, offline

`agents/models.py` holds two tables of facts: each model's context window
(PUBLISHED_WINDOW) and its list price (PRICING). They are typed by hand from
the providers' pages, and they drifted: the chat's gauge showed a 200k window
under Claude Opus 5.5, whose window is 1M, and Sonnet 5.5's cache reads were
priced at twice the rate Anthropic charges. Nothing checked them.

models.dev is the reference: an open-source (MIT) catalogue of every
provider's models, with each provider's own limits and list prices, cache
rates included, served free as one JSON file (models.dev/api.json, source at
github.com/sst/models.dev). This script compares every catalogued model with
it and exits 1 when a window or a price differs. The weekly workflow
(.github/workflows/model-facts.yml) runs it, and so does every pull request
that touches agents/models.py.

What it compares, and why some things are left out:

* The window is the most a request may *send* (models.dev's `limit.input`,
  else `limit.context`): GPT-6 publishes 1.05M of context of which 922k is
  input, and the gauge measures input.
* A model reached directly is compared with its provider's own entry.
* A model reached through OpenRouter is compared with OpenRouter's entry for
  its window. Its price is compared only for the vendors whose OpenRouter
  price is their list price (Anthropic, OpenAI, Google, xAI): an open-weight
  model's OpenRouter price is one host's, and PRICING carries the model
  vendor's own rate instead (see the note above PRICING).
* A tier above a prompt size (GPT-6 above 272k, Haiku 5.5 above 100k) and a
  dated change (SCHEDULED_PRICES) are not compared: ModelPrice holds the base
  rate, and the notes in PRICING say where it under-reports.

A model models.dev does not list is a warning, not a failure: a newer model
can reach Duct before the catalogue has it.
"""

from __future__ import annotations

import argparse
import http.client
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from agents.models import PRICING, PUBLISHED_WINDOW, ModelName, Provider, provider_of  # noqa: E402

SOURCE_URL = "https://models.dev/api.json"

# Duct's provider → models.dev's provider key, for a model reached directly.
DIRECT = {
    Provider.ANTHROPIC: "anthropic",
    Provider.OPENAI: "openai",
    Provider.GOOGLE_GENAI: "google",
    Provider.XAI: "xai",
}
# models.dev's provider key → the vendor prefix OpenRouter uses.
OPENROUTER_VENDOR = {"xai": "x-ai"}
# Vendors whose OpenRouter price is their own list price.
LIST_PRICED_ON_OPENROUTER = ("anthropic/", "openai/", "google/", "x-ai/")
# Dollar figures are per million tokens; a difference under this is rounding.
PRICE_TOLERANCE = 1e-6


def load(source: str | None) -> dict:
    if source:
        return json.loads(Path(source).read_text())
    request = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "duct-model-facts-check"})
    # Seven megabytes: a download cut short is a network blip, not drift, so
    # it is tried once more before the check fails on it.
    for attempt in (1, 2):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.load(response)
        except (http.client.IncompleteRead, urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            if attempt == 2:
                raise
    raise AssertionError("unreachable")


def entry_for(catalogue: dict, model: ModelName) -> tuple[str, dict | None, bool]:
    """Where models.dev lists this model, its entry, and whether its price is
    the list price Duct compares against."""
    provider = provider_of(model)
    if provider is Provider.OPENROUTER:
        where = f"openrouter:{model.value}"
        found = catalogue.get("openrouter", {}).get("models", {}).get(model.value)
        return where, found, model.value.startswith(LIST_PRICED_ON_OPENROUTER)
    key = DIRECT.get(provider)
    where = f"{key}:{model.value}"
    found = catalogue.get(key, {}).get("models", {}).get(model.value) if key else None
    if found is None and key:
        # A provider drops an older model from its own list before it stops
        # serving it; OpenRouter often still lists it.
        slug = f"{OPENROUTER_VENDOR.get(key, key)}/{model.value}"
        found = catalogue.get("openrouter", {}).get("models", {}).get(slug)
        # Its window, not its price: OpenRouter's rounds (gpt-5-mini's
        # $0.025 cache read shows as $0.03).
        return f"openrouter:{slug}", found, False
    return where, found, True


def window_of(entry: dict) -> int | None:
    limit = entry.get("limit") or {}
    return limit.get("input") or limit.get("context")


def compare(catalogue: dict) -> tuple[list[str], list[str]]:
    drift: list[str] = []
    unlisted: list[str] = []
    for model in ModelName:
        where, entry, priced = entry_for(catalogue, model)
        if entry is None:
            unlisted.append(f"{model.value}: not on models.dev ({where})")
            continue
        theirs = window_of(entry)
        ours = PUBLISHED_WINDOW.get(model)
        if theirs and ours != theirs:
            drift.append(f"{model.value}: window {ours:,} here, {theirs:,} on models.dev ({where})")
        price = PRICING.get(model)
        cost = entry.get("cost") or {}
        if not priced or price is None or not cost:
            continue
        for field, ours_rate in (
            ("input", price.input),
            ("output", price.output),
            ("cache_read", price.cache_read),
            ("cache_write", price.cache_write),
        ):
            theirs_rate = cost.get(field)
            # A rate the table leaves at 0 is one Duct does not bill (no cache
            # writes on that provider's path); only a rate both sides name is
            # compared, except input and output, which every model has.
            if theirs_rate is None or (field.startswith("cache") and not ours_rate):
                continue
            if abs(float(theirs_rate) - ours_rate) > PRICE_TOLERANCE:
                drift.append(f"{model.value}: {field} ${ours_rate:g}/M here, ${theirs_rate:g}/M on models.dev ({where})")
    return drift, unlisted


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--source", help="a saved models.dev api.json, instead of fetching it")
    args = parser.parse_args()
    drift, unlisted = compare(load(args.source))
    for line in unlisted:
        print(f"warning  {line}")
    for line in drift:
        print(f"DRIFT    {line}")
    if drift:
        print(f"\n{len(drift)} fact(s) in agents/models.py differ from models.dev. Check the provider's "
              "pricing or models page, then fix the table (or this script, if models.dev is wrong).")
        return 1
    print(f"model facts OK: {len(list(ModelName)) - len(unlisted)} models match models.dev")
    return 0


if __name__ == "__main__":
    sys.exit(main())
