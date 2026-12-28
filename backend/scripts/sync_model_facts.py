"""Write Duct's model facts from models.dev, or check them against it.

    python scripts/sync_model_facts.py                 # rewrite agents/model_facts.py
    python scripts/sync_model_facts.py --check         # change nothing; exit 1 on a difference
    python scripts/sync_model_facts.py --check --report FILE   # and say it in Markdown
    python scripts/sync_model_facts.py --source FILE   # a saved api.json, offline

Four facts about each chat model are not typed in this repository: its
context window, its list price, the name a person calls it, and whether it
reads images. They were typed once, and they drifted: the chat's gauge showed
a 200k window under Claude Opus 5.5, whose window is 1M, and Sonnet 5.5's
cache reads were priced at twice the rate Anthropic charges. A weekly check
then caught the drift, and the fix was still a person retyping a number the
catalogue already held.

models.dev is the source: an open-source (MIT) catalogue of every provider's
models, with each provider's own limits and list prices, cache rates
included, served free as one JSON file (models.dev/api.json, source at
github.com/anomalyco/models.dev). This script reads it for the ids in
``ModelName`` and nothing else, and writes ``agents/model_facts.py``, which
``agents/models.py`` builds its tables from. The file is checked in, so the
app never reads the network for a fact and a change to one is a diff someone
reviews. It is a Python module, not JSON, so the frozen desktop sidecar
carries it as code, with no data file to remember.

What is read, and what is left out:

* The window is the most a request may *send* (``limit.input``, else
  ``limit.context``): GPT-6 publishes 1.05M of context of which 922k is
  input, and the gauge measures input.
* A model reached directly is read from its provider's own entry. When the
  provider has dropped an older model it still serves, OpenRouter's entry
  gives the window, the name and the modalities, and no price: OpenRouter's
  rounds (gpt-5-mini's $0.025 cache read shows as $0.03).
* A model reached through OpenRouter is read from OpenRouter's entry. Its
  price is taken only for the vendors whose OpenRouter price is their list
  price (Anthropic, OpenAI, Google, xAI): an open-weight model's price there
  is one host's, and ``PRICE_BY_HAND`` carries the model vendor's own rate.
* The price is the base rate. A tier above a prompt size (GPT-6 above 272k,
  Haiku 5.5 above 100k) and a dated change are not in this feed's flat
  ``cost``: the notes above ``PRICING`` say where the base rate
  under-reports, and ``SCHEDULED_PRICES`` and ``PRICE_HELD`` hold the dates.
* Whether a model takes a temperature stays typed (``takes_temperature``):
  the catalogue says GPT-6 Luna takes one at OpenAI and refuses one through
  OpenRouter, and a wrong answer is a refused request.

A typed fact must not outlive its reason, so both modes fail when
``agents/models.py`` still types something models.dev now lists, or holds a
price past its date. A model models.dev does not list is a warning: a newer
model can reach Duct before the catalogue has it, and ``UNLISTED_MODELS`` is
where its facts go until then.

The exit code says which kind of problem, because the weekly workflow
(.github/workflows/model-facts.yml) treats them differently: 1 is a
difference from models.dev, which ``make model-facts`` fixes and the workflow
reports as an issue; 2 is a typed fact with no reason left, which only an
edit to ``agents/models.py`` fixes, so that run also stays red. ``--report``
writes what the issue says, and writes nothing when there is nothing to say,
so a run that broke (the network, a traceback) is never mistaken for one
that found something. A feed that answers and lists none of Duct's models is
a run that broke too (``FeedBroken``): nothing is compared, written or
reported.
"""

from __future__ import annotations

import argparse
import http.client
import json
import sys
import urllib.error
import urllib.request
from collections.abc import Callable
from datetime import date
from pathlib import Path
from typing import Any, NamedTuple

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from agents.model_facts import FACTS  # noqa: E402
from agents.models import (  # noqa: E402
    PRICE_BY_HAND,
    PRICE_HELD,
    UNLISTED_MODELS,
    ModelName,
    ModelPrice,
    Provider,
    provider_of,
)

SOURCE_URL = "https://models.dev/api.json"
FACTS_FILE = BACKEND / "agents" / "model_facts.py"
# What a person runs to apply a difference; every message that asks for it
# names it the same way.
SYNC_COMMAND = "make model-facts"
# Exit codes, read by the weekly workflow (the module docstring says why two).
EXIT_DRIFT = 1
EXIT_OVERDUE = 2


class FeedBroken(SystemExit):
    """A feed that answered and cannot be synced from: it lists no model, or
    a file without its hash. An outage answers 200 with an empty list, and a
    renamed field reads as one.

    Raised before anything is compared, so the run ends non-zero having
    written no report, which the weekly workflow reads as a check that broke
    and stays red on. Taken as drift, every row would be reported as gone,
    the issue would say to run the sync, and the sync would write the empty
    answer into the facts file. The sibling syncs raise it too.
    """

    def __init__(self, problems: list[str]) -> None:
        self.problems = problems
        said = "\n".join(f"  {problem}" for problem in problems)
        # A string argument is what Python prints on the way out, with exit code 1.
        super().__init__(
            f"A feed's answer cannot be synced from:\n{said}\n"
            "Nothing was compared, written or reported. Look at what it answers before running a sync."
        )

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
# models.dev's names for the four rates, in ``ModelPrice``'s order. Spelled
# out, though the two match today: a field added to ModelPrice must not start
# reading whichever catalogue key happens to share its name.
COST_FIELDS = ("input", "output", "cache_read", "cache_write")

# The top of the generated file. Its docstring is for whoever opens the file
# before this script: what it is, and where a correction goes instead.
FILE_HEADER = '''"""Model facts from models.dev. Generated: do not edit by hand.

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
'''


def fetch(url: str, parse: Callable[[bytes], Any] = json.loads) -> Any:
    """One public document, parsed. The sibling syncs (``sync_media_facts.py``,
    ``sync_local_facts.py``) read their feeds through this too, so all three
    treat a bad download alike."""
    request = urllib.request.Request(url, headers={"User-Agent": "duct-model-facts-sync"})
    # models.dev is seven megabytes: a download cut short is a network blip,
    # not drift, so it is tried once more before the run fails on it.
    for attempt in (1, 2):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return parse(response.read())
        except (http.client.IncompleteRead, urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            if attempt == 2:
                raise
    raise AssertionError("unreachable")


def load(source: str | None) -> dict:
    if source:
        return json.loads(Path(source).read_text())
    return fetch(SOURCE_URL)


def entry_for(catalogue: dict, model: ModelName) -> tuple[str, dict | None, bool]:
    """Where models.dev lists this model, its entry, and whether the entry's
    price is the model's list price."""
    provider = provider_of(model)
    openrouter = catalogue.get("openrouter", {}).get("models", {})
    if provider is Provider.OPENROUTER:
        listed_price = model.value.startswith(LIST_PRICED_ON_OPENROUTER)
        return f"openrouter:{model.value}", openrouter.get(model.value), listed_price
    key = DIRECT.get(provider)
    found = catalogue.get(key, {}).get("models", {}).get(model.value) if key else None
    if found is None and key:
        # A provider drops an older model from its own list before it stops
        # serving it; OpenRouter often still lists it.
        slug = f"{OPENROUTER_VENDOR.get(key, key)}/{model.value}"
        return f"openrouter:{slug}", openrouter.get(slug), False
    return f"{key}:{model.value}", found, True


def window_of(entry: dict) -> int | None:
    limit = entry.get("limit") or {}
    return limit.get("input") or limit.get("context")


def price_of(entry: dict) -> tuple[float, ...] | None:
    """The entry's base rates in ``ModelPrice``'s order, or ``None`` when it
    names no input or output rate. A cache rate it leaves out is one the
    provider does not charge on that path, which is 0, not unknown."""
    cost = entry.get("cost") or {}
    if cost.get("input") is None or cost.get("output") is None:
        return None
    return tuple(float(cost.get(field) or 0.0) for field in COST_FIELDS)


def facts_from(catalogue: dict) -> tuple[dict[str, dict], list[str]]:
    """``(the facts file's rows, the catalogue models models.dev does not list)``."""
    facts: dict[str, dict] = {}
    unlisted: list[str] = []
    for model in ModelName:
        where, entry, listed_price = entry_for(catalogue, model)
        window = window_of(entry) if entry else None
        if not window:
            unlisted.append(f"{model.value}: not on models.dev, or listed without a window ({where})")
            continue
        facts[model.value] = {
            "listed": where,
            "label": entry.get("name") or model.value,
            "window": window,
            "sees_images": "image" in ((entry.get("modalities") or {}).get("input") or []),
            "price": price_of(entry) if listed_price else None,
        }
    return facts, unlisted


def literal(value: Any) -> str:
    """A fact as Python source, in the one style the generated facts modules
    share (this one and the sibling syncs'): double quotes, digits grouped."""
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if value is None or isinstance(value, (bool, float)):
        return repr(value)
    if isinstance(value, int):
        return f"{value:_}"
    if isinstance(value, tuple):
        inner = ", ".join(literal(item) for item in value)
        return f"({inner}{',' if len(value) == 1 else ''})"
    if isinstance(value, dict):
        return "{" + ", ".join(f"{literal(key)}: {literal(item)}" for key, item in value.items()) + "}"
    raise TypeError(f"no facts-file spelling for {type(value).__name__}")


def _fact(value: Any) -> str:
    """A list of records (a model's files) takes a line each; the rest fit one."""
    if isinstance(value, tuple) and value and all(isinstance(item, dict) for item in value):
        return "(\n" + "".join(f"            {literal(item)},\n" for item in value) + "        )"
    return literal(value)


def rows_text(rows: dict[str, dict]) -> str:
    """Rows as the body of a dict literal. One fact a line, so a changed
    price is a one-line diff."""
    return "".join(
        f"    {literal(key)}: {{\n"
        + "".join(f"        {literal(fact)}: {_fact(value)},\n" for fact, value in row.items())
        + "    },\n"
        for key, row in rows.items()
    )


def render(facts: dict[str, dict]) -> str:
    """The text of ``agents/model_facts.py`` for these rows."""
    return FILE_HEADER + rows_text(facts) + "}\n"


class Change(NamedTuple):
    """One fact that differs between the checked-in file and its feed."""

    model_id: str
    fact: str  # a row's key, or "row" for a whole row that appeared or left
    here: Any
    there: Any
    listed: str  # where the feed lists the model
    feed: str = "models.dev"

    def line(self) -> str:
        return f"{self.model_id}: {self.fact} {self.here} here, {self.there} on {self.feed} ({self.listed})"


def changes(old: dict[str, dict], new: dict[str, dict], feed: str = "models.dev") -> list[Change]:
    """What a sync would change, one fact each, so a reviewer can check every
    one against the provider's page."""
    found: list[Change] = []
    for model_id in sorted(set(old) | set(new)):
        before, after = old.get(model_id), new.get(model_id)
        if before is None:
            found.append(Change(model_id, "row", "none", "listed", after["listed"], feed))
        elif after is None:
            # It left the catalogue, or the feed stopped listing it.
            found.append(Change(model_id, "row", "present", "none", before["listed"], feed))
        else:
            found.extend(
                Change(model_id, fact, before.get(fact), after[fact], after["listed"], feed)
                for fact in after
                if fact != "listed" and before.get(fact) != after[fact]
            )
    return found


def typed_but_listed(facts: dict[str, dict]) -> list[str]:
    """Rows in ``agents/models.py`` that type a fact these rows already hold."""
    found: list[str] = []
    for model in UNLISTED_MODELS:
        if model.value in facts:
            found.append(f"{model.value}: models.dev lists it now. Delete its UNLISTED_MODELS row.")
    for model in PRICE_BY_HAND:
        if (facts.get(model.value) or {}).get("price"):
            found.append(f"{model.value}: models.dev lists its price now. Delete its PRICE_BY_HAND row.")
    for model, (_, held) in PRICE_HELD.items():
        listed = (facts.get(model.value) or {}).get("price")
        if listed is None:
            found.append(f"{model.value}: PRICE_HELD holds a price against a listed one, and none is listed. Move the row to PRICE_BY_HAND.")
        elif ModelPrice(*listed) == held:
            found.append(f"{model.value}: models.dev agrees with the held price now. Delete its PRICE_HELD row.")
    return found


def held_past_their_date(today: date) -> list[str]:
    """Held prices whose last day has gone. Kept out of ``typed_but_listed``
    because the offline test runs that one, and a test that fails on a date
    turns every branch red on the same morning."""
    return [
        f"{model.value}: its held price ended on {through.isoformat()}. Delete its PRICE_HELD row."
        for model, (through, _) in PRICE_HELD.items()
        if today > through
    ]


# The longest a catalogue value runs in the issue. A real name, id or price is
# a few dozen characters; past this it is cut, so one field cannot bury the
# rest of the table.
REPORT_VALUE_LIMIT = 120


def _code(value: Any) -> str:
    """A value as inline code on one line of a Markdown table. A model's name
    is text a stranger can change with a pull request to models.dev, and the
    report becomes an issue: inside code, on one line, it cannot mention
    anyone, link anywhere or break the table.

    Every line ending has to go, not only ``\n``: Markdown ends a table row
    at a bare carriage return too, and whatever followed it would be read as
    the issue's own text. ``split`` takes all of Unicode's, and what is left
    that does not print (a control or format character) is dropped."""
    text = "none" if value is None else " ".join(str(value).split())
    text = "".join(ch for ch in text if ch.isprintable())
    text = text.replace("`", "'").replace("|", "/")
    if len(text) > REPORT_VALUE_LIMIT:
        text = text[: REPORT_VALUE_LIMIT - 1] + "…"
    return f"`{text or 'empty'}`"


def drift_table(drift: list[Change]) -> str:
    """The differences as a Markdown table, every value a stranger wrote held
    inside code. All of them come from one feed: one sync, one feed."""
    rows = "\n".join(
        f"| {_code(c.model_id)} | {c.fact} | {_code(c.here)} | {_code(c.there)} | {_code(c.listed)} |" for c in drift
    )
    return f"| Model | Fact | In the facts file | On {drift[0].feed} | Listed at |\n|---|---|---|---|---|\n{rows}"


def report(drift: list[Change], overdue: list[str], today: date) -> str:
    """The issue the weekly workflow opens: each difference with both
    figures, and what to do about it. Empty when there is nothing to do."""
    if not drift and not overdue:
        return ""
    parts = [f"The weekly check of Duct's model facts against models.dev found something to do, on {today.isoformat()}."]
    if drift:
        parts.append(
            "### What differs\n\n"
            f"{drift_table(drift)}\n\n"
            "A price is USD per million tokens: input, output, cache read, cache write."
        )
        parts.append(
            "### To apply it\n\n"
            f"1. On a branch off `main`, run `{SYNC_COMMAND}`.\n"
            "2. Read each changed fact against the provider's own pricing or models page. "
            "models.dev is a catalogue, not the provider.\n"
            "3. Open a pull request with the diff, and close this issue from it.\n\n"
            "If models.dev is the one that is wrong, keep Duct's figure: a `PRICE_HELD` row or a label row "
            "in `backend/agents/models.py`, with its reason."
        )
    if overdue:
        parts.append(
            "### Typed by hand with no reason left\n\n"
            f"Each is a row to delete in `backend/agents/models.py`; `{SYNC_COMMAND}` does not do it. "
            "The weekly run stays red until they are gone.\n\n"
            + "\n".join(f"- {line}" for line in overdue)
        )
    return "\n\n".join(parts) + "\n"


def arguments(doc: str, source_help: str) -> argparse.Namespace:
    """The three flags every facts sync takes, read the same way."""
    parser = argparse.ArgumentParser(description=doc.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="change nothing; exit 1 on a difference")
    parser.add_argument("--report", metavar="FILE", help="with --check: write what differs, as Markdown, when anything does")
    parser.add_argument("--source", help=source_help)
    args = parser.parse_args()
    if args.report and not args.check:
        parser.error("--report describes a check: pass --check with it")
    return args


def main() -> int:
    args = arguments(__doc__, "a saved models.dev api.json, instead of fetching it")

    facts, unlisted = facts_from(load(args.source))
    if not facts:
        # One model missing is a model newer than the catalogue; all of them
        # is a catalogue that did not answer what it holds.
        raise FeedBroken([f"{SOURCE_URL} lists none of Duct's {len(ModelName)} chat models"])
    for line in unlisted:
        print(f"warning  {line}")
    drift = changes(FACTS, facts)
    for change in drift:
        print(f"{'DRIFT  ' if args.check else 'changed'}  {change.line()}")
    overdue = typed_but_listed(facts) + held_past_their_date(date.today())
    for line in overdue:
        print(f"TYPED    {line}")

    # Compared as text, not as rows, when writing: a change to this script's
    # header or layout has to reach the file too, or the offline test that
    # holds the file to ``render`` fails with nothing a sync would fix.
    text = render(facts)
    if not args.check and FACTS_FILE.read_text() != text:
        FACTS_FILE.write_text(text)
        print(f"\nwrote {FACTS_FILE.relative_to(BACKEND.parent)}: read the diff against each provider's own page before it merges.")
    elif drift and args.check:
        print(f"\n{len(drift)} fact(s) differ from models.dev. Run `{SYNC_COMMAND}`, check the diff against the "
              "provider's pricing or models page, and open a pull request. If models.dev is the one that is "
              "wrong, hold Duct's figure in agents/models.py (PRICE_HELD, or a label row) with its reason.")
    if overdue:
        print(f"\n{len(overdue)} fact(s) in agents/models.py are typed by hand without a reason left to type them.")
    if args.report and (found := report(drift, overdue, date.today())):
        Path(args.report).write_text(found)
    if overdue:
        return EXIT_OVERDUE
    if drift and args.check:
        return EXIT_DRIFT
    if not drift:
        print(f"model facts are current: {len(facts)} models match models.dev")
    return 0


if __name__ == "__main__":
    sys.exit(main())
