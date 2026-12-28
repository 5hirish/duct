"""The generated model facts, held offline.

``agents/model_facts.py`` is written by ``scripts/sync_model_facts.py`` from
models.dev, and ``agents/models.py`` builds its window, price, image and
label tables from it. The weekly workflow compares the file with the live
catalogue; these tests hold what needs no network: the file is the sync's
own output, it covers the catalogue and nothing else, and nothing is typed
by hand that the file already holds.
"""

from __future__ import annotations

import importlib.util
import json
import sys
from datetime import date
from pathlib import Path

import pytest

from agents.model_facts import FACTS
from agents.models import PRICE_HELD, PRICING, ModelName, ModelPrice

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "sync_model_facts.py"
spec = importlib.util.spec_from_file_location("sync_model_facts", SCRIPT)
sync = importlib.util.module_from_spec(spec)
sys.modules["sync_model_facts"] = sync
spec.loader.exec_module(sync)


def _entry(name: str, *, context: int, cost: dict | None = None, reads: tuple[str, ...] = ("text", "image"), **limit) -> dict:
    return {"name": name, "limit": {"context": context, **limit}, "cost": cost or {}, "modalities": {"input": list(reads)}}


# models.dev's shape, cut down to the three ways a catalogue model is found.
CATALOGUE = {
    "openai": {"models": {
        "gpt-6-astra": _entry("GPT-6 Astra", context=1_050_000, input=922_000,
                              cost={"input": 10, "output": 50, "cache_read": 1, "cache_write": 12.5}),
    }},
    "openrouter": {"models": {
        # OpenAI's own list has dropped it; OpenRouter still carries it.
        "openai/gpt-5-mini": _entry("GPT-5 Mini", context=400_000, input=272_000, cost={"input": 0.25, "output": 2}),
        # Open weights: the price is one host's.
        "deepseek/deepseek-v4-pro-0813": _entry("DeepSeek V4 Pro 0813", context=1_048_576,
                                                cost={"input": 0.66, "output": 1.98}, reads=("text",)),
    }},
}


def test_the_facts_file_is_exactly_what_the_sync_writes():
    """Byte for byte: a comment or a row typed into the generated file, or a
    change to the generator that was never run, fails here. A changed number
    does not (it reads back as itself); the workflow's check against
    models.dev is what catches that one."""
    assert sync.FACTS_FILE.read_text() == sync.render(FACTS), f"run `{sync.SYNC_COMMAND}`"


def test_the_facts_file_holds_the_catalogue_and_nothing_else():
    """A model that left ``ModelName`` leaves the file in the same change, or
    the weekly check reports its row as drift a week later."""
    left_behind = sorted(set(FACTS) - {model.value for model in ModelName})
    assert not left_behind, f"rows for ids no longer in ModelName, run `{sync.SYNC_COMMAND}`: {left_behind}"


def test_nothing_is_typed_by_hand_that_the_facts_file_holds():
    assert sync.typed_but_listed(FACTS) == []


def test_a_held_price_wins_over_the_generated_one_and_says_when_it_ends():
    """The table serves Duct's figure while the row stands, and the sync, not
    this suite, refuses the row once its day has passed."""
    for model, (through, held) in PRICE_HELD.items():
        assert PRICING[model] == held != ModelPrice(*FACTS[model.value]["price"])
        assert sync.held_past_their_date(through) == []
        assert any(model.value in line for line in sync.held_past_their_date(date.max))


def test_a_fact_is_read_from_the_entry_that_can_be_trusted_for_it():
    facts, unlisted = sync.facts_from(CATALOGUE)

    # Its own provider's entry: the input limit, not the whole context, and
    # the list price with both cache rates.
    astra = facts[ModelName.GPT_6_ASTRA.value]
    assert (astra["window"], astra["price"]) == (922_000, (10.0, 50.0, 1.0, 12.5))
    # Found only under OpenRouter: the window, and no price, which rounds there.
    assert facts[ModelName.GPT_5_MINI.value]["price"] is None
    assert facts[ModelName.GPT_5_MINI.value]["window"] == 272_000
    # An open-weight slug: one host's price is not a list price.
    deepseek = facts[ModelName.OR_DEEPSEEK_V4_PRO.value]
    assert (deepseek["price"], deepseek["sees_images"]) == (None, False)
    # Everything else is reported, not invented.
    assert len(facts) == 3 and len(unlisted) == len(ModelName) - 3


def test_a_changed_fact_is_reported_in_words_a_reviewer_can_check():
    now, _ = sync.facts_from(CATALOGUE)
    astra = ModelName.GPT_6_ASTRA.value
    before = {**now, astra: {**now[astra], "price": (5.0, 25.0, 0.5, 6.25)}}

    assert sync.changes(now, now) == []
    [change] = sync.changes(before, now)
    assert change.line() == (
        f"{astra}: price (5.0, 25.0, 0.5, 6.25) here, (10.0, 50.0, 1.0, 12.5) on models.dev (openai:{astra})"
    )


def test_the_weekly_issue_names_the_model_both_figures_and_the_command():
    """Nobody opens a log: the issue alone says what moved and what to run."""
    now, _ = sync.facts_from(CATALOGUE)
    astra = ModelName.GPT_6_ASTRA.value
    before = {**now, astra: {**now[astra], "window": 400_000}}

    issue = sync.report(sync.changes(before, now), [], date(2027, 1, 4))

    assert f"| `{astra}` | window | `400000` | `922000` |" in issue
    assert f"`{sync.SYNC_COMMAND}`" in issue
    # A row to delete is a different job from a sync, and is said apart.
    overdue = sync.report([], ["gemini-3.8-flash: its held price ended."], date(2027, 1, 4))
    assert "- gemini-3.8-flash: its held price ended." in overdue and "What differs" not in overdue


def test_a_clean_check_writes_no_issue():
    """An empty report is how the workflow tells "nothing to do" from "found
    something", so it must be empty, not a heading over nothing."""
    assert sync.report([], [], date(2027, 1, 4)) == ""


@pytest.mark.parametrize("answer", [{}, {"openai": {"models": {}}}, {"error": "try later"}], ids=["empty", "no models", "an error body"])
def test_a_catalogue_that_lists_none_of_ducts_models_breaks_the_run_and_files_nothing(monkeypatch, tmp_path, answer):
    """Taken as drift, every row would be reported as gone and a sync would
    empty the facts file, which the app's windows and prices are built from.
    No report and a non-zero exit is what the weekly workflow keeps red."""
    source, issue = tmp_path / "api.json", tmp_path / "issue.md"
    source.write_text(json.dumps(answer))
    monkeypatch.setattr(sys, "argv", [SCRIPT.name, "--check", "--source", str(source), "--report", str(issue)])

    with pytest.raises(sync.FeedBroken) as broken:
        sync.main()
    assert "lists none of Duct's" in broken.value.problems[0] and isinstance(broken.value.code, str)
    assert not issue.exists()


def _label_row(label: str) -> str:
    """The issue's table row for a model whose name changed to ``label``."""
    now, _ = sync.facts_from(CATALOGUE)
    astra = ModelName.GPT_6_ASTRA.value
    changed = {**now, astra: {**now[astra], "label": label}}
    issue = sync.report(sync.changes(now, changed), [], date(2027, 1, 4))
    [row] = [line for line in issue.splitlines() if line.startswith(f"| `{astra}` | label")]
    return row


def test_a_catalogue_name_cannot_mention_link_or_break_the_table():
    """The name is a stranger's text and the report becomes an issue."""
    row = _label_row("GPT | @someone `[x](http://evil.example)`")

    assert row.count("|") == 6 and row.count("`") == 8


def test_a_catalogue_name_cannot_end_its_row_with_any_line_ending():
    """Markdown ends a table row at a bare carriage return as well as a
    newline, and the text after it would no longer be inside code. Whatever
    the name holds, its row is one line that still ends the table cell."""
    for ending in ("\r", "\r\r", "\r\n", "\n", "\u2028", "\u2029", "\x85", "\x0b", "\x0c", "\x1c"):
        row = _label_row(f"GPT{ending}@someone [x](http://evil.example)")

        assert row.endswith("` |") and "GPT @someone" in row, repr(ending)
        assert row.count("`") == 8 and not any(ch in row for ch in "\r\n\u2028\u2029\x85\x0b\x0c\x1c"), repr(ending)


def test_a_catalogue_name_cannot_bury_the_table():
    row = _label_row("A" * 5_000 + "\x00\u200b")

    assert len(row) < 400 and "…" in row and "\x00" not in row and "\u200b" not in row
