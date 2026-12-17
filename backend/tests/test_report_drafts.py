"""A report on the board while it is written (``ReportDrafts``, ``ToolArgStream``).

What must hold: a cut-off argument stream still reads as the arguments so far;
the deltas of a watched call reach the board throttled, a provider that sends
the call whole reaches it once, complete; a stored call says which artifact it
became and a refused one how many lines it is fixing, never what the reply
said; and a run that passes no ``drafts`` (an unattended run, the insights
chat) emits nothing new. The app's fixture is the shape this emits.
"""

from __future__ import annotations

import json
import uuid
from pathlib import Path

import pytest
from langchain_core.messages import AIMessage, AIMessageChunk
from langchain_core.outputs import ChatGenerationChunk
from sqlmodel import Session

import service.artifact_store as store
from agents.core import lc
from agents.core.activity import ActivityKind
from agents.core.events import AgentEvent
from agents.core.lc import ToolArgStream, partial_arguments, stream_agent
from agents.insights.report_tools import BUILD_REPORT_TOOL, BuildReportArgs, MappedReportArgs, ReportDrafts
from agents.insights.v1.runner import AutonomousInsightsRunner
from agents.models import ModelName, Provider
from models.auth import User
from models.membership import ProjectMember
from models.project import Project
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine
from tests.fakes import ToolCallingFake

FIXTURE = Path(__file__).resolve().parents[2] / "app" / "src" / "lib" / "__fixtures__" / "report-draft.json"

PAGE = """<!doctype html><html><head><style>body{margin:0}</style></head><body><main id="app" data-role="verdict"><h2>Do these first</h2></main>
<script>
const send = (m) => parent.postMessage(Object.assign({ jsonrpc: "2.0" }, m), "*");
addEventListener("message", (e) => {
  const m = e.data || {};
  if (m.method === "ui/notifications/tool-result") document.getElementById("app").textContent = m.params.structuredContent.verdict;
});
send({ id: 1, method: "ui/initialize", params: {} });
</script></body></html>"""
RUN = {
    "verdict": "Half your visitors read the blog, and almost none sign up.",
    "title": "Where to start improving the site",
    "window": {"from": "2026-11-14", "to": "2026-12-11"},
    "goal": {"value": 105, "target": 900, "label": "conversions a week"},
    "sources": [{"id": "ga4", "status": "read"}],
}


def _drafts(events):
    return [e for e in events if e.get("event") == AgentEvent.TOOL_ACTIVITY and e.get("kind") == ActivityKind.DRAFT]


# ---------------------------------------------------------------------------
# The parser, on arguments cut off anywhere
# ---------------------------------------------------------------------------

@pytest.mark.parametrize(("cut", "read"), [
    ('{"title": "Keywords worth a po', {"title": "Keywords worth a po"}),            # mid-string
    ('{"run": {"verdict": "Write \\"invoice\\" po', {"run": {"verdict": 'Write "invoice" po'}}),  # escaped quotes
    ('{"run": {"verdict": "a\\', {"run": {"verdict": "a"}}),                          # a dangling escape
    ('{"goal": {"value": 10', {"goal": {"value": 10}}),                                # mid-number
    ('{"goal": {"value": 10.', {"goal": {"value": 10}}),                               # a cut decimal
    ('{"rows": [1, 2, 3', {"rows": [1, 2, 3]}),                                        # mid-array
    ('{"rows": [{"q": "a"}, {"q": "b', {"rows": [{"q": "a"}, {"q": "b"}]}),           # mid-object in an array
    ('{"title": "t", "ru', {"title": "t"}),                                            # mid-key
    ('{"title": "t", "run": ', {"title": "t"}),                                        # a key with no value yet
    ('{"page": "<h1 class=\\"v\\">Hi\\n', {"page": '<h1 class="v">Hi\n'}),           # markup with escapes
])
def test_a_cut_off_argument_stream_reads_as_far_as_it_is_written(cut, read):
    assert partial_arguments(cut) == read


@pytest.mark.parametrize("nothing", ["", "  ", "[1, 2", '"just a string', "}"])
def test_nothing_readable_is_an_empty_draft(nothing):
    assert partial_arguments(nothing) == {}


# ---------------------------------------------------------------------------
# The stream: deltas in, throttled frames out
# ---------------------------------------------------------------------------

class _Sink:
    names = frozenset({BUILD_REPORT_TOOL})

    def __init__(self):
        self.partials: list[tuple[str, dict, bool]] = []
        self.results: list[tuple[str, bool]] = []

    async def partial(self, call_id, name, args, whole):
        self.partials.append((call_id, args, whole))

    async def result(self, call_id, name, result, is_error):
        self.results.append((call_id, is_error))


def _deltas(text: str, size: int, *, name: str = BUILD_REPORT_TOOL, call_id: str = "c1", msg: str = "m1") -> list[AIMessageChunk]:
    """A call's arguments as Anthropic streams them: the first names the tool."""
    out = []
    for n, at in enumerate(range(0, len(text), size)):
        first = n == 0
        out.append(AIMessageChunk(content="", id=msg, tool_call_chunks=[{
            "name": name if first else None, "id": call_id if first else None, "args": text[at:at + size], "index": 1,
        }]))
    return out


async def test_deltas_reach_the_board_no_more_often_than_the_throttle_allows():
    sink, now = _Sink(), [0.0]
    stream = ToolArgStream(sink, clock=lambda: now[0])
    text = json.dumps({"title": "Keywords", "run": RUN, "page": PAGE})
    for chunk in _deltas(text, 20):
        now[0] += 0.05  # twenty characters every 50 ms
        await stream.feed(chunk)
    assert sink.partials, "the first readable draft goes out at once"
    gaps = len(text) / 20 * 0.05
    assert len(sink.partials) <= gaps / lc.DRAFT_EVERY_S + 1
    assert all(not whole for *_, whole in sink.partials)
    # Each frame is a prefix of the next: the title first, the verdict before the page.
    assert sink.partials[0][1].get("title", "Keywords").startswith("K")
    assert any(p[1].get("run", {}).get("verdict") and not p[1].get("page") for p in sink.partials)

    await stream.whole(BUILD_REPORT_TOOL, json.loads(text), "c1")
    assert sink.partials[-1] == ("c1", json.loads(text), True)


async def test_a_big_draft_is_sent_less_often():
    sink, now = _Sink(), [0.0]
    stream = ToolArgStream(sink, clock=lambda: now[0])
    text = json.dumps({"title": "t", "run": RUN, "page": PAGE + "<!--" + "x" * lc.DRAFT_BIG_CHARS + "-->"})
    for chunk in _deltas(text, 400):
        now[0] += lc.DRAFT_EVERY_S
        await stream.feed(chunk)
    big = [p for p in sink.partials if len(json.dumps(p[1])) > lc.DRAFT_BIG_CHARS]
    assert big and len(big) <= (len(text) - lc.DRAFT_BIG_CHARS) / 400 * lc.DRAFT_EVERY_S / lc.DRAFT_BIG_EVERY_S + 1


async def test_a_call_nobody_watches_and_a_continuation_never_seen_open_send_nothing():
    sink = _Sink()
    stream = ToolArgStream(sink, clock=lambda: 0.0)
    for chunk in _deltas(json.dumps({"entity_id": "gsc_queries"}), 5, name="FetchData"):
        await stream.feed(chunk)
    for chunk in _deltas(json.dumps({"title": "t"}), 5)[1:]:
        await stream.feed(chunk)
    await stream.whole("FetchData", {"entity_id": "x"}, "f1")
    await stream.result("FetchData", "{}", "f1", False)
    assert sink.partials == [] and sink.results == []


async def test_a_provider_that_sends_the_call_whole_reaches_the_final_frame_once():
    """Gemini: one chunk holds the whole call; the updates stream then brings it complete."""
    sink = _Sink()
    stream = ToolArgStream(sink, clock=lambda: 0.0)
    args = {"title": "t", "run": RUN, "page": PAGE}
    await stream.feed(AIMessage(content="", tool_calls=[{"name": BUILD_REPORT_TOOL, "args": args, "id": "g1"}]))
    await stream.whole(BUILD_REPORT_TOOL, args, "g1")
    assert sink.partials == [("g1", args, True)]


# ---------------------------------------------------------------------------
# What the board is sent
# ---------------------------------------------------------------------------

async def test_a_draft_carries_the_calls_arguments_and_never_the_manifest(emitted):
    drafts = ReportDrafts(emitted)
    await drafts.partial("c1", BUILD_REPORT_TOOL, {"title": " Keywords ", "run": RUN, "page": "<!doctype", "manifest": {"description": "d"}, "sections": []}, False)
    [event] = emitted.events
    assert event["kind"] == ActivityKind.DRAFT and event["status"] == "running" and event["activity_id"] == "c1"
    assert event["title"] == "Keywords" and event["tool"] == BUILD_REPORT_TOOL
    assert event["meta"] == {"draft": {"title": " Keywords ", "run": RUN, "page": "<!doctype"}, "whole": False}


async def test_a_stored_call_names_its_artifact_and_a_refused_one_counts_its_lines_only(emitted):
    drafts = ReportDrafts(emitted)
    await drafts.result("c1", BUILD_REPORT_TOOL, json.dumps({"stored": {"artifact_id": "a1", "group_id": "g1"}, "adjusted": []}), False)
    refusal = "The report was not stored. Fix each of these with edits to this attempt, sending only what changes:\n- run/verdict: 18 words\n- page.html: loads https://x.example/a.js"
    await drafts.result("c2", BUILD_REPORT_TOOL, refusal, False)
    await drafts.result("c3", BUILD_REPORT_TOOL, "The report was not stored: no report 'x' in this project", False)
    stored, refused, bare = emitted.events
    assert stored["status"] == "success" and stored["meta"] == {"artifact_id": "a1", "group_id": "g1"}
    assert refused["status"] == "error" and refused["meta"] == {"problems": 2}
    assert bare["meta"] == {"problems": 1}
    # The reply's words never ride along: they can quote a page's markup back.
    assert "x.example" not in json.dumps(emitted.events)


def test_the_schema_asks_for_the_title_and_the_run_before_the_page_or_app():
    order = list(BuildReportArgs.model_json_schema()["properties"])
    assert order[:5] == ["title", "artboard", "run", "page", "app"]
    assert "verdict first" in BuildReportArgs.model_fields["run"].description
    # On a board what it rests on comes first, so its frame opens in its place.
    assert list(MappedReportArgs.model_json_schema()["properties"]) == ["builds_on", *order]


async def test_the_apps_fixture_is_the_shape_drafts_are_sent_in(emitted):
    drafts = ReportDrafts(emitted)
    await drafts.partial("c1", BUILD_REPORT_TOOL, {"title": "t", "run": RUN}, False)
    await drafts.result("c1", BUILD_REPORT_TOOL, "The report was not stored:\n- x", False)
    await drafts.result("c2", BUILD_REPORT_TOOL, json.dumps({"stored": {"artifact_id": "a", "group_id": "g"}}), False)
    keys = {frozenset(e) for e in emitted.events}
    fixture = [f for f in json.loads(FIXTURE.read_text()) if f.get("kind") == ActivityKind.DRAFT]
    assert fixture and all(frozenset(f) in keys for f in fixture)
    for frame in fixture:
        assert set(frame["meta"]) <= {"draft", "whole", "artifact_id", "group_id", "problems"}
        assert set(frame["meta"].get("draft", {})) <= set(BuildReportArgs.model_fields) - {"manifest"}


# ---------------------------------------------------------------------------
# Through the canvas agent's real loop, against a real store
# ---------------------------------------------------------------------------

class StreamingFake(ToolCallingFake):
    """Replies in order, streaming each tool call's arguments in pieces as
    Anthropic does, so the loop sees ``tool_call_chunks``."""

    piece: int = 40

    def _stream(self, messages, stop=None, run_manager=None, **kwargs):
        message = self._generate(messages, stop=stop, run_manager=run_manager, **kwargs).generations[0].message
        if message.content:
            yield ChatGenerationChunk(message=AIMessageChunk(content=message.content, id="m"))
        for index, call in enumerate(message.tool_calls):
            for chunk in _deltas(json.dumps(call["args"]), self.piece, name=call["name"], call_id=call["id"], msg=f"m-{call['id']}"):
                chunk.tool_call_chunks[0]["index"] = index
                yield ChatGenerationChunk(message=chunk)


@pytest.fixture
def engine(monkeypatch):
    engine = make_sqlite_engine()

    def _fake_db():
        yield Session(engine)

    monkeypatch.setattr(store, "db_session", _fake_db)
    monkeypatch.setattr("db.session.get_session", _fake_db)
    return engine


@pytest.fixture
def project(engine):
    with Session(engine) as db:
        user = User(email="drafts@example.com")
        db.add(user)
        db.commit()
        db.refresh(user)
        row = Project(user_id=user.id, name="Drafts")
        db.add(row)
        db.commit()
        db.refresh(row)
        db.add(ProjectMember(project_id=row.id, user_id=user.id, role=ROLE_OWNER))
        db.commit()
        db.refresh(row)
        return row


def _runner(**kw) -> AutonomousInsightsRunner:
    return AutonomousInsightsRunner(api_key="unused-no-network", provider=Provider.ANTHROPIC, model=ModelName.CLAUDE_SONNET, **kw)


async def _turn(runner, project, emitted, *replies, drafts=True, interactive=True):
    from agents.insights.schema import create_insights_session

    session = create_insights_session(str(uuid.uuid4()))
    agent = runner.build_agent(
        llm=StreamingFake(responses=list(replies)), project_id=project.id, user_id=project.user_id,
        conversation_id=uuid.uuid4(), remember=False, session=session, session_id=session.session_id,
        emit=emitted, interactive=interactive,
    )

    async def _no_artifact(*_):
        return None

    await stream_agent(
        agent, "Which search terms are worth a post?", emitted, on_artifact_close=_no_artifact,
        config={"configurable": {"thread_id": str(uuid.uuid4())}, "recursion_limit": 40},
        drafts=ReportDrafts(emitted) if drafts and runner._drafted else None,
    )


def _call(call_id: str, **args) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": BUILD_REPORT_TOOL, "args": args, "id": call_id}])


async def test_a_frame_streams_then_stores_in_place(monkeypatch, engine, project, emitted):
    monkeypatch.setattr(lc, "DRAFT_EVERY_S", 0.0)
    runner = _runner(canvas=True)
    await _turn(runner, project, emitted, _call("c1", title="Where to start", run=RUN, page=PAGE, manifest={"description": "d"}), AIMessage(content="Stored."))
    assert runner._drafted
    frames = _drafts(emitted.events)
    running = [f for f in frames if f["status"] == "running"]
    assert len(running) > 2 and {f["activity_id"] for f in frames} == {"c1"}
    # The verdict is on the board before a character of the page is.
    first_verdict = next(i for i, f in enumerate(running) if f["meta"]["draft"].get("run", {}).get("verdict"))
    first_page = next(i for i, f in enumerate(running) if f["meta"]["draft"].get("page"))
    assert first_verdict < first_page
    assert running[-1]["meta"]["whole"] and running[-1]["meta"]["draft"]["page"] == PAGE
    stored = frames[-1]
    card = next(e["artifact"] for e in emitted.events if e.get("event") == AgentEvent.ARTIFACT_UPDATED)
    assert stored["status"] == "success" and stored["meta"] == {"artifact_id": card["artifact_id"], "group_id": card["group_id"]}


async def test_a_frame_streams_then_is_refused_then_repaired_by_edits(monkeypatch, engine, project, emitted):
    monkeypatch.setattr(lc, "DRAFT_EVERY_S", 0.0)
    long = {**RUN, "verdict": " ".join(["word"] * 18)}
    await _turn(
        _runner(canvas=True), project, emitted,
        _call("c1", title="Where to start", run=long, page=PAGE),
        _call("c2", edits=[], run={"verdict": "Fix the blog's sign-up box first."}),
        AIMessage(content="Stored."),
    )
    frames = _drafts(emitted.events)
    refused = next(f for f in frames if f["status"] == "error")
    assert refused["activity_id"] == "c1" and refused["meta"] == {"problems": 1}
    repair = [f for f in frames if f["activity_id"] == "c2"]
    assert repair[0]["status"] == "running" and repair[-2]["meta"]["draft"]["run"] == {"verdict": "Fix the blog's sign-up box first."}
    assert repair[-1]["status"] == "success" and repair[-1]["meta"]["artifact_id"]


@pytest.mark.parametrize("build", [{"canvas": False}, {"canvas": True, "interactive": False}])
async def test_the_insights_chat_and_an_unattended_run_emit_no_draft(engine, project, emitted, build):
    interactive = build.pop("interactive", True)
    runner = _runner(**build)
    await _turn(runner, project, emitted, _call("c1", title="t", run=RUN, page=PAGE), AIMessage(content="Done."), interactive=interactive)
    assert not runner._drafted and _drafts(emitted.events) == []


async def test_a_loop_given_no_drafts_streams_none_even_with_the_tool_mounted(engine, project, emitted):
    runner = _runner(canvas=True)
    await _turn(runner, project, emitted, _call("c1", title="t", run=RUN, page=PAGE), AIMessage(content="Done."), drafts=False)
    assert runner._drafted and _drafts(emitted.events) == []


def test_the_apps_stored_fixture_is_what_duct_stores_once_the_repair_lands():
    """The preview swaps this row in where the draft was; it must be what the
    fixture's page and run, repaired by its edits, would be stored as."""
    from agents.artifacts.runtime import build_page_report

    frames = [f for f in json.loads(FIXTURE.read_text()) if f.get("kind") == ActivityKind.DRAFT]
    whole = next(f for f in frames if f["meta"].get("whole"))["meta"]["draft"]
    repair = next(f for f in frames if f["meta"].get("whole") and "edits" in f["meta"].get("draft", {}))["meta"]["draft"]
    page = whole["page"]
    for edit in repair["edits"]:
        assert page.count(edit["find"]) == 1
        page = page.replace(edit["find"], edit["replace"])
    row = json.loads(FIXTURE.with_name("report-draft-stored.json").read_text())["row"]
    built, problems = build_page_report(whole["title"], page, {**whole["run"], **repair["run"]}, story=True)
    assert problems == [] and built["page"] == row["meta"]["page"] and built["schema"] == row["meta"]["schema"]
    assert built["run"] == row["structured_json"] and row["id"] == frames[-1]["meta"]["artifact_id"]


@pytest.mark.parametrize("canvas", [True, False])
def test_anthropic_streams_buildreports_input_as_written_only_on_the_canvas(canvas, emitted):
    """Without the field Anthropic holds each argument until its JSON is whole:
    in a real run the run and the app's source arrived together, 40 s after
    the title. Other providers ignore it; only the canvas, which draws the
    draft, asks for it."""
    from langchain_anthropic.chat_models import convert_to_anthropic_tool
    from langchain_core.utils.function_calling import convert_to_openai_tool

    from agents.insights.report_tools import EAGER_INPUT_STREAMING, build_report_tools_lc

    [tool] = build_report_tools_lc(uuid.uuid4(), stream_arguments=canvas)
    assert convert_to_anthropic_tool(tool).get(EAGER_INPUT_STREAMING) is (True if canvas else None)
    assert EAGER_INPUT_STREAMING not in json.dumps(convert_to_openai_tool(tool))
