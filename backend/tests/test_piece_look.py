"""The agent sees a piece it designed once, before it says it is done
(``agents/artifacts/look.py``), and is told plainly when nobody could show it."""

from __future__ import annotations

import asyncio
import base64
import json
import uuid
from io import BytesIO

import pytest
from PIL import Image

from agents.artifacts import look as look_module
from agents.artifacts.look import LOOK_MAX_PICTURES, LOOK_MAX_SIDE, Looks
from agents.core.events import AgentEvent
from agents.insights.report_tools import BUILD_REPORT_TOOL, ReportDrafts
from agents.insights.schema import create_insights_session
from agents.core.session import close_session
from agents.models import ModelName
from tests.test_designed_reports import LANDING, RUN, SECTIONS, engine, project  # noqa: F401 — fixtures
from tests.test_device_bridge import AGENT, _client, _user
from tests.test_report_drafts import _call, _runner, _turn


def _jpeg(width: int = 40, height: int = 30, kind: str = "JPEG") -> str:
    out = BytesIO()
    Image.new("RGB", (width, height), "white").save(out, format=kind)
    return base64.b64encode(out.getvalue()).decode()


class App:
    """The app the person has open: answers each request for a picture."""

    def __init__(self, looks: Looks, **answer) -> None:
        self.looks, self.answer, self.asked = looks, answer, []

    async def __call__(self, event: dict) -> None:
        if event["event"] == AgentEvent.PIECE_LOOK_REQUESTED:
            self.asked.append(event["artifact_id"])
            assert self.looks.answer(event["look_id"], self.answer)
            assert not self.looks.answer(event["look_id"], self.answer), "one answer is enough"


async def test_a_piece_is_shown_once_for_each_message():
    looks = Looks()
    app = App(looks, pictures=[_jpeg()], drawn=7680, whole=9000)
    seen = await looks.at(app, artifact_id="v1", group_id="g")
    assert len(seen.pictures) == 1 and "7680 of 9000" in seen.note["stops_at"] and "only" not in seen.note
    assert await looks.at(app, artifact_id="v2", group_id="g") is None, "the fix is one round, not a loop"
    assert (await looks.at(app, artifact_id="o1", group_id="other", app=True)).note["only"]
    looks.person_wrote()
    assert await looks.at(app, artifact_id="v3", group_id="g") is not None
    assert app.asked == ["v1", "o1", "v3"]


async def test_with_no_app_open_it_waits_once_and_says_it_was_not_seen(monkeypatch, emitted):
    monkeypatch.setattr(look_module, "LOOK_TIMEOUT_SECONDS", 0.01)
    looks = Looks()
    for group in ("a", "b"):
        unseen = await looks.at(emitted, artifact_id=group, group_id=group)
        assert unseen.pictures == [] and "not_seen" in unseen.note
    assert len(emitted.events) == 1, "nobody answered, so nobody is asked again"
    looks.person_wrote()
    await looks.at(emitted, artifact_id="c", group_id="c")
    assert len(emitted.events) == 2


@pytest.mark.parametrize("picture", ["", "not base64!", _jpeg(kind="PNG"), _jpeg(LOOK_MAX_SIDE + 1, 10)])
async def test_a_picture_a_provider_would_refuse_never_reaches_one(picture):
    looks = Looks()
    unseen = await looks.at(App(looks, pictures=[picture], problem="x is not defined"), artifact_id="a", group_id="a")
    assert unseen.pictures == [] and unseen.note["page_error"] == "x is not defined"


def test_the_app_draws_within_the_same_limits():
    from pathlib import Path

    source = (Path(__file__).parents[2] / "app/src/lib/pieceCamera.js").read_text(encoding="utf-8")
    assert f"MAX_PICTURES = {LOOK_MAX_PICTURES};" in source and f"MAX_SIDE = {LOOK_MAX_SIDE};" in source


# -- through the canvas agent's real loop --

async def _built(project, emitted, monkeypatch, *calls, canvas=True, model=ModelName.CLAUDE_SONNET):  # noqa: F811
    """One turn that makes ``calls``; the pictures asked for and BuildReport's replies."""
    import agents.insights.schema as schema

    asked: list[str] = []
    made = []
    create = schema.create_insights_session

    def keep(*args, **kw):
        made.append(create(*args, **kw))
        return made[-1]

    monkeypatch.setattr(schema, "create_insights_session", keep)
    replies: list = []
    result = ReportDrafts.result

    async def heard(self, call_id, name, said, is_error):
        replies.append(said)
        await result(self, call_id, name, said, is_error)

    monkeypatch.setattr(ReportDrafts, "result", heard)

    async def emit(event):
        await emitted(event)
        if event["event"] == AgentEvent.PIECE_LOOK_REQUESTED:
            asked.append(event["artifact_id"])
            made[-1].looks.answer(event["look_id"], {"pictures": [_jpeg()], "drawn": 10, "whole": 10})

    from langchain_core.messages import AIMessage

    runner = _runner(canvas=canvas)
    runner.model = model
    await _turn(runner, project, emit, *calls, AIMessage(content="Done."))
    return asked, replies


async def test_the_canvas_agent_is_handed_the_picture_and_its_frame_is_settled_first(project, emitted, monkeypatch):  # noqa: F811
    asked, replies = await _built(project, emitted, monkeypatch, _call("c1", title="Landing", artboard="desktop", page=LANDING))
    assert len(asked) == 1
    before, reply = replies
    assert isinstance(before, str) and json.loads(before)["stored"]["artifact_id"] == asked[0]
    assert [b["type"] for b in reply] == ["image", "text"] and "seen" in json.loads(reply[-1]["text"])["look"]
    order = [(e["event"], e.get("status")) for e in emitted.events if e.get("tool") == BUILD_REPORT_TOOL or e["event"] == AgentEvent.PIECE_LOOK_REQUESTED]
    assert order.index((AgentEvent.TOOL_ACTIVITY, "success")) < order.index((AgentEvent.PIECE_LOOK_REQUESTED, None))


async def test_a_report_the_insights_chat_and_a_blind_model_get_no_picture(project, emitted, monkeypatch):  # noqa: F811
    piece = _call("c1", title="Landing", artboard="desktop", page=LANDING)
    assert (await _built(project, emitted, monkeypatch, _call("c1", title="t", sections=SECTIONS, run=RUN)))[0] == []
    assert (await _built(project, emitted, monkeypatch, piece, canvas=False))[0] == []
    monkeypatch.setattr("agents.insights.v1.runner.model_sees_images", lambda _model: False)
    assert (await _built(project, emitted, monkeypatch, piece))[0] == []


# -- the route --

def test_only_the_chats_owner_can_answer_and_only_once():
    owner, stranger = _user(), _user("stranger@example.com")
    sid = str(uuid.uuid4())
    loop = asyncio.new_event_loop()
    try:
        session = create_insights_session(sid, AGENT)
        session.user_id = owner.id
        fut = session.looks._waiting["l1"] = loop.create_future()
        url = f"/api/agents/{AGENT}/sessions/{sid}/looks/l1"
        assert _client(stranger).post(url, json={"pictures": []}).status_code == 404 and not fut.done()
        assert _client(owner).post(url, json={"pictures": ["x"] * (LOOK_MAX_PICTURES + 1)}).status_code == 422
        assert _client(owner).post(url, json={"pictures": ["x"], "drawn": 1, "whole": 2}).status_code == 200
        assert fut.result()["pictures"] == ["x"]
        assert _client(owner).post(url, json={"pictures": []}).status_code == 409
    finally:
        loop.close()
        close_session(sid)
