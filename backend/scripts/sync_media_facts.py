"""Write Duct's picture, video and transcript model facts from OpenRouter, or check them against it.

    python scripts/sync_media_facts.py                 # rewrite agents/media_facts.py
    python scripts/sync_media_facts.py --check         # change nothing; exit 1 on a difference
    python scripts/sync_media_facts.py --check --report FILE   # and say it in Markdown
    python scripts/sync_media_facts.py --source DIR_OR_FILE    # saved responses, offline

The Your AI page lists, for each job, the models a person can use and what
is true of each: the sizes it draws, whether it takes a reference picture,
what a picture costs. The rule for that page is that nothing shown about a
model is typed here: every fact comes from a feed, or is computed from one by
a rule written in this file, and what no feed holds is not shown.
``sync_model_facts.py`` does this for the chat models; this is the same for
every ``ImageModel``, every ``VideoModel`` and every speaker in
``service/speech.py``. It writes ``agents/media_facts.py``, checked in for
the reasons that script gives.

The feeds, all public and read without a key:

* OpenRouter's picture catalogue (``/api/v1/images/models``) and, for each of
  Duct's picture models, its hosts and their prices (``.../endpoints``).
* OpenRouter's video and transcript catalogues, and its chat catalogue for
  the one field ``is_open_weight``.
* models.dev, read as ``sync_model_facts.py`` reads it, for whether a maker
  has retired a model and whether its weights are open.

A model reached on a provider's own key (``gpt-image-2``) is found under that
vendor's prefix (``openai/gpt-image-2``), the way the chat sync falls back.
So its name is the model's, and its sizes and references are what OpenRouter
serves of it, which a provider's own endpoint can spell differently.

What is read, and what is left out:

* ``name`` is the catalogue's, without the "Vendor: " in front and without a
  second name in brackets ("Nano Banana 2 Lite (Gemini 3.1 Flash Lite
  Image)" is "Nano Banana 2 Lite").
* ``sizes`` is the ``resolution`` list in the catalogue's order, empty when
  the model takes none. ``references_min`` and ``references_max`` are how
  many pictures it takes as references, ``None`` when it takes none.
  ``transparent`` is a ``background`` that offers it; ``vector`` is an
  ``output_format`` that is SVG and nothing else.
* ``price`` is what one unit of output costs on the vendor's own host, or on
  the cheapest host when the vendor has none there: the lowest rate, the
  highest when quality or size changes it, and what a reference costs when
  the model cannot be called without one. The unit is the feed's (a picture,
  a megapixel, a token) and is never converted. **A model billed by the token
  (every Google and OpenAI one) therefore has no price per picture here, and
  none is worked out**: the tokens in a picture move with its size and
  quality, and no feed states them.
* ``retired`` is models.dev marking the model deprecated under its maker
  (and under OpenRouter, for a model reached there). A retired model stays in
  the catalogue until it stops working (``ImageModel``'s docstring).
* ``open`` is OpenRouter's ``is_open_weight`` where its chat catalogue lists
  the model, else models.dev's ``open_weights``, else False: no feed calls it
  open.
* A video model has its name, ``retired``, ``open`` and the unit its price is
  counted in, and no rate: a clip's cost moves with length, size and sound,
  and OpenRouter reports each job's own.
* A speaker has its name, and only when OpenRouter's transcript catalogue
  lists that exact model. Its price for an hour stays in ``SPEAKERS``, which
  says where it was read: the catalogue lists none.

A model a feed does not list is a warning and has no row: a newer model can
reach Duct before the catalogue has it, and the page then shows only what
Duct itself knows (its label, its provider). A feed that lists no model at
all is not that: it is broken (an outage that answers 200, a renamed field),
and the run stops there (``empty_feeds``).

``--source`` takes what the feeds answered, saved: a folder holding
``images.json``, ``videos.json``, ``transcripts.json``, ``models.json``,
``models_dev.json`` and ``image_endpoints/<id, "/" as "__">.json``, or one
JSON file holding the same under those names.

The exit code and ``--report`` mean what they mean in
``sync_model_facts.py``: 1 is a difference, which ``make media-facts`` fixes
and the weekly workflow reports in its issue; no report is written when there
is nothing to say. Nothing here is typed by hand, so there is no 2. A feed
with no rows ends the run as that script's ``FeedBroken`` does: non-zero, no
report, nothing written, so the weekly run goes red instead of filing an
issue that says to sync from it.
"""

from __future__ import annotations

import ast
import json
import sys
import urllib.error
from datetime import date
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))
# The chat sync, beside this file: the fetch, the diff and the facts files'
# spelling are its own, so the three syncs cannot drift apart.
sys.path.insert(0, str(Path(__file__).resolve().parent))

import sync_model_facts as shared  # noqa: E402
from agents.media_facts import IMAGE_FACTS, SPEECH_FACTS, VIDEO_FACTS  # noqa: E402
from agents.models import ImageModel, Provider, VideoModel, provider_of  # noqa: E402

OPENROUTER_API = "https://openrouter.ai/api/v1"
# models.dev answers ``{provider: {"models": {id: entry}}}``.
MODELS_DEV = "models_dev"
# Each feed, under the name ``--source`` saves it by.
FEEDS = {
    "images": f"{OPENROUTER_API}/images/models",
    "videos": f"{OPENROUTER_API}/videos/models",
    "transcripts": f"{OPENROUTER_API}/audio/transcriptions/models",
    "models": f"{OPENROUTER_API}/models",
    MODELS_DEV: shared.SOURCE_URL,
}
# OpenRouter's four catalogues: each answers ``{"data": [a row with an id, ...]}``.
CATALOGUES = ("images", "videos", "transcripts", "models")
# One answer per picture model, keyed by its OpenRouter id.
ENDPOINTS = "image_endpoints"
FEED = "OpenRouter"
FACTS_FILE = BACKEND / "agents" / "media_facts.py"
SPEECH_FILE = BACKEND / "service" / "speech.py"
SYNC_COMMAND = "make media-facts"

# The tables of the generated file, in its order.
IMAGES, VIDEOS, SPEECH = "IMAGE_FACTS", "VIDEO_FACTS", "SPEECH_FACTS"
# What OpenRouter prices a picture model's output in.
PRICE_UNITS = ("image", "megapixel", "token")
# A video model's price keys (``pricing_skus``) open with what is counted.
VIDEO_PRICE_UNITS = (("video_tokens", "token"), ("duration_seconds", "second"))
RETIRED_STATUS = "deprecated"
# OpenRouter's vendor prefix → models.dev's provider key, where they differ.
MODELS_DEV_KEY = {vendor: key for key, vendor in shared.OPENROUTER_VENDOR.items()}
# ``model`` is the third field of ``Speaker`` (``speaker_models``).
SPEAKER_MODEL_FIELD = 2

FILE_HEADER = '''"""Picture, video and transcript model facts from OpenRouter. Generated: do not edit by hand.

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

'''


def openrouter_id(model_id: str) -> str | None:
    """The id OpenRouter lists this model under: its own when it is reached
    there, else the vendor's prefix in front of it."""
    provider = provider_of(model_id)
    if provider is Provider.OPENROUTER:
        return model_id
    key = shared.DIRECT.get(provider)
    return f"{shared.OPENROUTER_VENDOR.get(key, key)}/{model_id}" if key else None


def display_name(listed: str) -> str:
    """The catalogue's name without the vendor in front or a second name in
    brackets: "Google: Nano Banana Pro (Gemini 3 Pro Image)" is "Nano Banana
    Pro"."""
    return listed.split(": ", 1)[-1].split(" (", 1)[0].strip()


def _values(parameters: dict, name: str) -> tuple[str, ...]:
    return tuple((parameters.get(name) or {}).get("values") or ())


def _squash(text: str) -> str:
    return "".join(ch for ch in text.lower() if ch.isalnum())


def _first_party(slug: str, endpoint: dict) -> bool:
    """Whether this host is the model's own vendor. OpenRouter spells the two
    apart (``x-ai`` is served by ``xai``, ``bytedance-seed`` by ``seed``,
    ``google`` by ``google-vertex/global``), so one name inside the other is
    the test."""
    vendor = _squash(slug.split("/")[0])
    host = _squash(str(endpoint.get("provider_slug") or "").split("/")[0])
    return bool(vendor and host) and (vendor in host or host in vendor)


def _output_rates(endpoint: dict) -> list[tuple[float, str]]:
    """``(USD, unit)`` for each way this host bills a picture it draws."""
    return [
        (float(line["cost_usd"]), line["unit"])
        for line in endpoint.get("pricing") or []
        if line.get("billable") == "output_image" and line.get("unit") in PRICE_UNITS and line.get("cost_usd") is not None
    ]


def price_of(slug: str, endpoints: list[dict], *, needs_reference: bool) -> dict | None:
    """What a picture costs on the vendor's own host, else on the cheapest.

    ``usd`` to ``usd_max`` is one host's range (Grok Imagine is $0.04 at low
    quality and 1K, $0.08 at medium and 2K), never the spread between hosts.
    A reference is priced only for a model that cannot be called without
    one: for the rest it is a choice, and the page shows what a picture
    costs before any is made.
    """
    priced = [endpoint for endpoint in endpoints if _output_rates(endpoint)]
    hosts = [endpoint for endpoint in priced if _first_party(slug, endpoint)] or priced
    if not hosts:
        return None
    host = min(hosts, key=lambda endpoint: min(_output_rates(endpoint)))
    low, unit = min(_output_rates(host))
    high = max(rate for rate, counted in _output_rates(host) if counted == unit)
    reference = next(
        (
            float(line["cost_usd"])
            for line in host.get("pricing") or []
            if line.get("billable") == "input_reference" and line.get("unit") == "request"
        ),
        None,
    )
    return {
        "unit": unit,
        "usd": low,
        "usd_max": high if high != low else None,
        "reference_usd": reference if needs_reference else None,
    }


def video_price_unit(entry: dict) -> str | None:
    """What this video model's price is counted in, by its first price key."""
    for sku in entry.get("pricing_skus") or {}:
        for opens_with, unit in VIDEO_PRICE_UNITS:
            if sku.startswith(opens_with):
                return unit
    return None


def _standing(feeds: dict, model_id: str, slug: str) -> dict:
    """``retired`` and ``open`` for one model, from the entries that speak for
    it: its maker's on models.dev, OpenRouter's there, and OpenRouter's own."""
    vendor, _, bare = slug.partition("/")
    catalogue = feeds.get(MODELS_DEV) or {}
    maker = catalogue.get(MODELS_DEV_KEY.get(vendor, vendor), {}).get("models", {}).get(bare)
    routed = catalogue.get("openrouter", {}).get("models", {}).get(slug)
    # OpenRouter retiring its route says nothing of a model reached directly.
    retiring = [maker, routed] if provider_of(model_id) is Provider.OPENROUTER else [maker]
    listed = _by_id(feeds, "models").get(slug)
    if listed is not None and listed.get("is_open_weight") is not None:
        open_weights = bool(listed["is_open_weight"])
    else:
        open_weights = next((bool(e["open_weights"]) for e in (maker, routed) if e and e.get("open_weights") is not None), False)
    return {
        "retired": any(entry and entry.get("status") == RETIRED_STATUS for entry in retiring),
        "open": open_weights,
    }


def _by_id(feeds: dict, feed: str) -> dict[str, dict]:
    return {row["id"]: row for row in (feeds.get(feed) or {}).get("data") or [] if row.get("id")}


def empty_feeds(feeds: dict) -> list[str]:
    """The feeds that list no model at all, each as a line to print.

    Every one of them lists hundreds on any working day, so none is a fact
    about Duct's models: it is an outage answered with 200, or the list or
    its ``id`` renamed, which reads the same here. ``main`` stops on any
    (``shared.FeedBroken``), because ``facts_from`` would answer it with
    empty tables, or with every model closed and none retired, and a sync
    would write that.
    """
    empty = [f"{FEEDS[name]} lists no model" for name in CATALOGUES if not _by_id(feeds, name)]
    providers = feeds.get(MODELS_DEV)
    providers = providers.values() if isinstance(providers, dict) else ()
    if not any(isinstance(provider, dict) and provider.get("models") for provider in providers):
        empty.append(f"{FEEDS[MODELS_DEV]} lists no model")
    return empty


def speaker_models() -> tuple[str, ...]:
    """The model of each speaker in ``service/speech.py``, read from its
    source. That module imports the HTTP client and the settings; this script
    runs in the workflow on a bare Python, as the chat sync does.
    ``tests/test_media_facts.py`` holds this to the real ``SPEAKERS``."""
    for node in ast.parse(SPEECH_FILE.read_text()).body:
        target = getattr(node, "target", None) or next(iter(getattr(node, "targets", [])), None)
        if isinstance(target, ast.Name) and target.id == "SPEAKERS":
            return tuple(_speaker_model(call) for call in node.value.elts)
    raise SystemExit(f"{SPEECH_FILE.name} no longer assigns SPEAKERS: update speaker_models() in {Path(__file__).name}")


def _speaker_model(call: ast.Call) -> str:
    named = next((keyword.value for keyword in call.keywords if keyword.arg == "model"), None)
    return ast.literal_eval(named if named is not None else call.args[SPEAKER_MODEL_FIELD])


def facts_from(feeds: dict) -> tuple[dict[str, dict[str, dict]], list[str]]:
    """``(the facts file's three tables, what the feeds do not list)``."""
    tables: dict[str, dict[str, dict]] = {IMAGES: {}, VIDEOS: {}, SPEECH: {}}
    unlisted: list[str] = []

    def found(model_id: str, feed: str, kind: str) -> tuple[str, dict] | None:
        slug = openrouter_id(model_id)
        entry = _by_id(feeds, feed).get(slug) if slug else None
        if entry is None:
            unlisted.append(f"{model_id}: not in OpenRouter's {kind} catalogue ({slug or 'no vendor prefix'})")
            return None
        return slug, entry

    for model in ImageModel:
        if (hit := found(model.value, "images", "picture")) is None:
            continue
        slug, entry = hit
        parameters = entry.get("supported_parameters") or {}
        references = parameters.get("input_references") or {}
        takes = bool(references.get("max"))
        least = int(references.get("min") or 0) if takes else None
        price = price_of(slug, (feeds.get(ENDPOINTS) or {}).get(slug) or [], needs_reference=bool(least))
        if price is None:
            unlisted.append(f"{model.value}: no host lists what a picture costs ({slug})")
        tables[IMAGES][model.value] = {
            "listed": f"openrouter:{slug}",
            "name": display_name(entry.get("name") or "") or model.value,
            "sizes": _values(parameters, "resolution"),
            "references_min": least,
            "references_max": int(references["max"]) if takes else None,
            "transparent": "transparent" in _values(parameters, "background"),
            "vector": _values(parameters, "output_format") == ("svg",),
            "price": price,
            **_standing(feeds, model.value, slug),
        }

    for model in VideoModel:
        if (hit := found(model.value, "videos", "video")) is None:
            continue
        slug, entry = hit
        tables[VIDEOS][model.value] = {
            "listed": f"openrouter:{slug}",
            "name": display_name(entry.get("name") or "") or model.value,
            "price_unit": video_price_unit(entry),
            **_standing(feeds, model.value, slug),
        }

    for model_id in speaker_models():
        if (hit := found(model_id, "transcripts", "transcript")) is None:
            continue
        slug, entry = hit
        tables[SPEECH][model_id] = {
            "listed": f"openrouter:{slug}",
            "name": display_name(entry.get("name") or "") or model_id,
        }
    return tables, unlisted


def render(tables: dict[str, dict[str, dict]]) -> str:
    """The text of ``agents/media_facts.py`` for these tables."""
    return FILE_HEADER + "\n".join(
        f"{name}: dict[str, dict] = {{\n{shared.rows_text(rows)}}}\n" for name, rows in tables.items()
    )


def changes(old: dict[str, dict[str, dict]], new: dict[str, dict[str, dict]]) -> list[shared.Change]:
    """What a sync would change across the three tables, one fact each."""
    return [change for name in new for change in shared.changes(old.get(name) or {}, new[name], FEED)]


def report(drift: list[shared.Change], today: date) -> str:
    """This sync's part of the weekly issue. Empty when there is nothing to do."""
    if not drift:
        return ""
    return (
        f"The weekly check of Duct's picture, video and transcript model facts against {FEED} "
        f"found something to do, on {today.isoformat()}.\n\n"
        "### What differs\n\n"
        f"{shared.drift_table(drift)}\n\n"
        "A price is USD for one unit of output (a picture, a megapixel or a token), on the vendor's own host.\n\n"
        "### To apply it\n\n"
        f"1. On a branch off `main`, run `{SYNC_COMMAND}`.\n"
        "2. Read each changed fact against the model's page on OpenRouter. A model newly `retired` stays "
        "listed until it stops working; one that has stopped leaves `backend/agents/models.py`.\n"
        "3. Open a pull request with the diff, and close this issue from it.\n"
    )


def _saved(source: Path) -> dict:
    """What the feeds answered, from a folder of saved responses or one file."""
    if source.is_file():
        return json.loads(source.read_text())
    feeds = {name: json.loads(path.read_text()) for name in FEEDS if (path := source / f"{name}.json").is_file()}
    feeds[ENDPOINTS] = {
        path.stem.replace("__", "/"): _hosts(json.loads(path.read_text())) for path in sorted((source / ENDPOINTS).glob("*.json"))
    }
    return feeds


def _hosts(answer: dict) -> list[dict]:
    # Answered bare today (``{id, endpoints}``) where the catalogues wrap
    # theirs in ``data``; read either, so a tidy-up there is not a lost price.
    return (answer.get("data") or answer).get("endpoints") or []


def load(source: str | None) -> dict:
    """Every feed, and the hosts of each picture model OpenRouter lists."""
    if source:
        return _saved(Path(source))
    feeds = {name: shared.fetch(url) for name, url in FEEDS.items()}
    listed = _by_id(feeds, "images")
    feeds[ENDPOINTS] = {}
    for slug in dict.fromkeys(openrouter_id(model.value) for model in ImageModel):
        if slug not in listed:
            continue
        try:
            feeds[ENDPOINTS][slug] = _hosts(shared.fetch(f"{FEEDS['images']}/{slug}/endpoints"))
        except urllib.error.HTTPError as exc:
            # Listed without hosts is a model with no price, not a broken run.
            if exc.code != 404:
                raise
    return feeds


def main() -> int:
    args = shared.arguments(__doc__, "saved feed responses (a folder, or one JSON file), instead of fetching them")

    feeds = load(args.source)
    if empty := empty_feeds(feeds):
        raise shared.FeedBroken(empty)
    tables, unlisted = facts_from(feeds)
    for line in unlisted:
        print(f"warning  {line}")
    drift = changes({IMAGES: IMAGE_FACTS, VIDEOS: VIDEO_FACTS, SPEECH: SPEECH_FACTS}, tables)
    for change in drift:
        print(f"{'DRIFT  ' if args.check else 'changed'}  {change.line()}")

    # Compared as text when writing, for the reason sync_model_facts.py gives.
    text = render(tables)
    if not args.check and FACTS_FILE.read_text() != text:
        FACTS_FILE.write_text(text)
        print(f"\nwrote {FACTS_FILE.relative_to(BACKEND.parent)}: read the diff against each model's page on {FEED} before it merges.")
    elif drift and args.check:
        print(f"\n{len(drift)} fact(s) differ from {FEED}. Run `{SYNC_COMMAND}`, check the diff against each "
              "model's page there, and open a pull request.")
    if args.report and (found := report(drift, date.today())):
        Path(args.report).write_text(found)
    if drift and args.check:
        return shared.EXIT_DRIFT
    if not drift:
        print(f"media facts are current: {sum(len(rows) for rows in tables.values())} models match {FEED}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
