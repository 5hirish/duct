"""A page the agent writes reaches the person, wherever it wrote it.

Models file finished briefs with ``write_file`` and say they are on the board
(``agents/insights/scratch_pages.py``). Driven through the real harness:

  * a filed page is published once, as it ended up, in a chat and in a
    scheduled brief;
  * a page wrapped the usual way is not published twice, and notes, drafts and
    files in the person's own folders stay where they are.
"""

from __future__ import annotations

import pytest
from langchain_core.messages import AIMessage

from agents.core.events import AgentEvent
from agents.core.prompts import DUCT_ARTIFACT_CLOSE, DUCT_ARTIFACT_OPEN
from agents.insights.scratch_pages import ScratchPages
from agents.insights.v1.runner import AutonomousInsightsRunner
from tests.fakes import ToolCallingFake

PAGE = "# The tax guide slipped\n\n" + "It fell from position 3 to 6 and lost a quarter of its clicks. " * 4
OTHER = "# Post draft: LinkedIn\n\n" + "Brand search converts for less than half of what we aimed at. " * 4
PATH = "/root/.duct/artifacts/tax-guide.md"
RUNNER = AutonomousInsightsRunner(api_key="unused")


def _file(text: str, path: str = PATH, call: str = "w1", content: str = "") -> AIMessage:
    return AIMessage(content=content, tool_calls=[
        {"name": "write_file", "id": call, "args": {"file_path": path, "content": text}}])


def _wrap(page: str) -> str:
    return f"{DUCT_ARTIFACT_OPEN}\n{page}\n{DUCT_ARTIFACT_CLOSE}"


def _pages(emitted) -> list[str]:
    return [e["payload"]["content"].strip() for e in emitted.events if e["event"] == AgentEvent.ARTIFACT_VERSION]


async def _chat(emitted, *replies: AIMessage) -> list[str]:
    await RUNNER.run_session("scratch", emitted, llm=ToolCallingFake(responses=list(replies)), prompt="why?",
                             remember=False, execute=False, chat_idle_timeout=0.01)
    return _pages(emitted)


@pytest.mark.asyncio
async def test_a_filed_page_is_published_when_the_turn_ends(emitted):
    assert await _chat(emitted, _file(PAGE), AIMessage(content="The brief is on your board.")) == [PAGE.strip()]
    version = next(e for e in emitted.events if e["event"] == AgentEvent.ARTIFACT_VERSION)
    assert version["version_id"] == 1 and version["payload"]["title"] == "The tax guide slipped"
    kinds = [e["event"] for e in emitted.events]
    assert kinds.index(AgentEvent.ARTIFACT_VERSION) < kinds.index(AgentEvent.PIPELINE_FINISHED)


@pytest.mark.asyncio
async def test_a_scheduled_brief_that_was_filed_is_the_brief(emitted):
    brief = await RUNNER.run_once(
        emitted, llm=ToolCallingFake(responses=[_file(PAGE, "/brief.md"), AIMessage(content="Written.")]),
        prompt="weekly brief", remember=False)
    assert brief["title"] == "The tax guide slipped" and _pages(emitted) == [PAGE.strip()]


@pytest.mark.asyncio
async def test_an_edited_page_is_published_as_it_ended_up(emitted):
    edit = AIMessage(content="", tool_calls=[{"name": "edit_file", "id": "e1", "args": {
        "file_path": PATH, "old_string": "# The tax guide slipped", "new_string": "# The tax guide lost its place"}}])
    [page] = await _chat(emitted, _file(PAGE), edit, AIMessage(content="Done."))
    assert page.startswith("# The tax guide lost its place")


@pytest.mark.asyncio
async def test_two_filed_pages_are_both_published(emitted):
    pages = await _chat(emitted, _file(PAGE), _file(OTHER, "/post.md", "w2"), AIMessage(content="Both are up."))
    assert pages == [PAGE.strip(), OTHER.strip()]


@pytest.mark.asyncio
@pytest.mark.parametrize("replies", [
    # Filed as a draft, then wrapped.
    (_file(PAGE.replace("3 to 6", "3 to 5")), AIMessage(content=_wrap(PAGE))),
    # Wrapped, with a copy filed in the same breath.
    (_file(PAGE, content=_wrap(PAGE)), AIMessage(content="It is on your board.")),
])
async def test_a_wrapped_page_is_published_once(emitted, replies):
    assert await _chat(emitted, *replies) == [PAGE.strip()]


@pytest.mark.parametrize("path, text", [
    ("/folders/solo/brief.md", PAGE),                     # the person's own folder
    ("/x/../folders/solo/brief.md", PAGE),
    ("/notes.md", "sessions 10,616 clicks 10,085 " * 10),  # no heading
    ("/notes.md", "# Todo"),
    ("/rows.json", PAGE),
])
def test_what_is_not_a_page_stays_a_file(path, text):
    filed = ScratchPages()
    filed.saw("write_file", {"file_path": path, "content": text})
    assert filed.take({}) == []


def test_a_page_is_not_published_again_unless_it_changed():
    filed = ScratchPages()
    files = {PATH: {"content": PAGE}}
    for expected, stored in (([PAGE], files), ([], files), ([OTHER], {PATH: {"content": OTHER}})):
        filed.saw("write_file", {"file_path": PATH, "content": PAGE})
        assert filed.take(stored) == expected


def test_a_lookup_files_nothing_and_publishes_nothing():
    filed = ScratchPages()
    filed.saw("FetchData", {"entity_id": "ga4_landing_pages"})
    filed.saw("write_file", None)
    assert not filed.waiting and filed.take(None) == []
