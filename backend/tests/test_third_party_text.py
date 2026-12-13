"""Words from outside Duct are labelled wherever a model meets them.

What an agent *says* is the part no tool boundary holds, so the label has to be
there every time: beside the rows, on a page it opened, and in the prompt of
every agent that talks to a person.
"""

from __future__ import annotations

import json
from uuid import uuid4

import pytest

from agents.core import mcp_tools, web_tools
from agents.core.third_party import NOTE, NOTE_KEY, THIRD_PARTY_RULE, label
from agents.insights import data_tools

ROWS = {"status": "ok", "entity_id": "search_terms", "data": {"rows": [{"search_term": "a"}]}}


async def _fetch(monkeypatch, result: dict, *, compress: bool = True) -> dict:
    monkeypatch.setattr(data_tools, "fetch_entity", lambda entity_id, **kw: dict(result))
    seen: list[dict] = []
    tools = data_tools.build_data_tools_lc(
        uuid4(), user_id=uuid4(), compress=compress, on_fetch=lambda entity, r: seen.append(r),
    )
    body = await next(t for t in tools if t.name == "FetchData").ainvoke({"entity_id": "search_terms"})
    assert NOTE_KEY not in seen[0]  # the interface gets the pull, not the model's label
    return json.loads(body)


@pytest.mark.asyncio
@pytest.mark.parametrize("compress", [True, False])
async def test_a_pull_opens_with_the_note(monkeypatch, compress):
    body = await _fetch(monkeypatch, ROWS, compress=compress)
    assert next(iter(body)) == NOTE_KEY and body[NOTE_KEY] == NOTE


@pytest.mark.asyncio
async def test_a_pull_cut_to_size_keeps_the_note(monkeypatch):
    body = await _fetch(monkeypatch, {**ROWS, "data": {"rows": ["x" * 1000] * 200}})
    assert "data_truncated" in body and body[NOTE_KEY] == NOTE


@pytest.mark.asyncio
async def test_a_page_opens_with_the_note(monkeypatch):
    async def page(url, **_):
        return {"status": "ok", "url": url, "text": "words"}

    monkeypatch.setattr(web_tools, "fetch_page_text", page)
    body = json.loads(await web_tools.build_web_fetch_tool_lc().ainvoke({"url": "https://example.com"}))
    assert body[NOTE_KEY] == NOTE


def test_a_connected_tools_result_keeps_the_note_when_cut():
    cut = json.loads(mcp_tools._bounded({NOTE_KEY: NOTE, "status": "ok", "content": "x" * 90_000}))
    assert cut[NOTE_KEY] == NOTE and "content_truncated" in cut


def test_a_failure_is_ducts_own_words_and_is_not_labelled():
    assert label({"status": "fetch_failed", "message": "m"}) == {"status": "fetch_failed", "message": "m"}


def _prompts() -> dict[str, str]:
    from agents.audit.prompts import build_unified_system_prompt
    from agents.content.prompts import build_orchestrator_system_prompt
    from agents.insights.prompts.autonomous import build_insights_system_prompt

    return {
        "audit": build_unified_system_prompt(),
        "insights": build_insights_system_prompt(),
        "content": build_orchestrator_system_prompt(None, "plan_month"),
    }


@pytest.mark.parametrize("agent", ["audit", "insights", "content"])
def test_every_agent_that_talks_to_a_person_carries_the_rule(agent):
    assert _prompts()[agent].count(THIRD_PARTY_RULE) == 1
