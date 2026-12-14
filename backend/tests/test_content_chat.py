"""A live Content chat against a scheduled run.

Four things are held here. **The scheduled run is untouched**: its prompt is
the base to the byte and every tool stays mounted. **The chat loads its rare
tools on request**, and the rules that leave the prompt are the rules that
come back, word for word. **Attached folders reach the post**: a picture or a
clip off the person's computer becomes an asset, without what the camera wrote
into it. **The composer's dials are obeyed**, and a run nobody set them for
keeps the defaults.

Nothing here judges the writing: what a chat says with this prompt is for
``content-eval.yml``, which spends money and is started by hand.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from io import BytesIO

import pytest
from langchain_core.messages import AIMessage
from PIL import Image
from sqlmodel import Session, select

import agents.content.folder_import as folder_import
from agents.content import chat
from agents.brand.channels import resolve
from agents.content.folder_import import IMPORT_TOOL, import_file
from agents.content.prompts import (
    ORCHESTRATOR_BASE_PROMPT,
    build_orchestrator_system_prompt,
    chat_toolsets,
)
from agents.content.schema import ContentTool
from agents.content.text_prompts import TEXT_ORCHESTRATOR_BASE_PROMPT
from agents.content.v1.runner import ContentRunner, close_session, create_draft_session, create_plan_session
from agents.content.video import made_by_model
from agents.tools.media_files import is_mp4, mp4_facts, redraw_picture
from agents.core.deferred_tools import LOAD_TOOLS
from agents.core.device import DeviceCode, mount_folders, resolve_device_call
from agents.core.events import AgentEvent
from models.content import ContentAsset, ContentPost
from tests.fakes import RecordingFake, tool_names
from tests.test_content_video import db, engine, owner, post, project, uploads  # noqa: F401 — fixtures

RUNNER = ContentRunner(api_key="unused-no-network")
X = resolve("twitter")
KINDS = [("plan_month", None), ("draft_post", None), ("draft_post", X)]


def _build(session, emit, **kw):
    return RUNNER.build_agent(
        llm=kw.pop("llm", RecordingFake(responses=[AIMessage(content="ok")])), session=session,
        session_id=session.session_id, emit=emit, project_id=session.project_id, mode=session.mode, **kw,
    )


@pytest.fixture
def sessions():
    made = []

    def make(mode="draft_post"):
        create = create_plan_session if mode == "plan_month" else create_draft_session
        made.append(create(str(uuid.uuid4()), uuid.uuid4()))
        return made[-1]

    yield make
    for session in made:
        close_session(session.session_id)


# --- the prompt ----------------------------------------------------------------


def test_a_scheduled_run_reads_the_base_untouched():
    """The insights brief fell from three in four to one in six when a chat's
    wording reached it. Nothing a chat adds may be in here."""
    for mode, channel in KINDS:
        prompt = build_orchestrator_system_prompt(None, mode, channel=channel)
        base = TEXT_ORCHESTRATOR_BASE_PROMPT if channel else ORCHESTRATOR_BASE_PROMPT
        assert base.rstrip() in prompt
        assert chat.SIZE_PROTOCOL not in prompt and LOAD_TOOLS not in prompt and IMPORT_TOOL not in prompt


@pytest.mark.parametrize("mode, channel", KINDS)
def test_a_chat_sizes_its_work_and_the_rules_it_lost_come_back_with_the_tools(mode, channel):
    prompt = build_orchestrator_system_prompt(None, mode, channel=channel, chat=True)
    base = TEXT_ORCHESTRATOR_BASE_PROMPT if channel else ORCHESTRATOR_BASE_PROMPT
    assert prompt.count(chat.SIZE_PROTOCOL) == 1
    assert IMPORT_TOOL in prompt, "the file rules name the attached folders"

    sets = chat_toolsets(mode, channel)
    for name, start, end, _left in chat._parts(mode, text=bool(channel)):
        part = chat._between(base, start, end).strip()
        assert part not in prompt
        assert part in sets[name][1], "moved, not rewritten"
    for name, (tools, guidance) in sets.items():
        assert tools and guidance
        assert f"`{name}`" in prompt, "a set nobody is told about is a tool that is gone"


def test_an_edit_that_orphans_a_cut_fails_when_the_prompt_is_built():
    with pytest.raises(ValueError, match="expected one"):
        chat.chat_base(ORCHESTRATOR_BASE_PROMPT.replace("Making the clip:\n", "Making a clip:\n"), "draft_post")


# --- the tools -----------------------------------------------------------------


@pytest.mark.parametrize("mode, channel", KINDS)
def test_every_set_names_tools_the_session_has(mode, channel, sessions, emitted):
    names = tool_names(_build(sessions(mode), emitted, channel=channel))
    for members, _guidance in chat_toolsets(mode, channel).values():
        assert set(members) <= names


async def test_the_model_is_sent_the_rare_tools_only_once_it_asks(sessions, emitted):
    llm = RecordingFake(responses=[
        AIMessage(content="", tool_calls=[{"name": LOAD_TOOLS, "args": {"sets": ["video"]}, "id": "c1"}]),
        AIMessage(content="Ready."),
    ])
    agent = _build(sessions(), emitted, llm=llm)
    await agent.ainvoke({"messages": [("user", "make it a clip")]}, {"configurable": {"thread_id": str(uuid.uuid4())}})

    def sent(request):
        return {tool["function"]["name"] for tool in request["tools"]}

    before, after = sent(llm.requests[0]), sent(llm.requests[1])
    rare = {name for members, _ in chat_toolsets("draft_post").values() for name in members}
    assert not rare & before
    assert after - before == {ContentTool.GENERATE_VIDEO, ContentTool.SEE_OPENING}
    # What an ordinary edit calls never costs a round trip.
    assert {ContentTool.EDIT_SLIDE, ContentTool.SUBMIT_POST_DRAFT, ContentTool.FETCH_POST} <= before


def test_a_scheduled_run_keeps_every_tool_and_loses_nothing_to_a_set(sessions, emitted):
    session = sessions("plan_month")
    session.unattended = True
    names = tool_names(_build(session, emitted, interactive=False))
    assert {t.value for t in ContentTool} <= names
    assert not {LOAD_TOOLS, IMPORT_TOOL, "AskUserQuestion"} & names


# --- a file off the person's computer -------------------------------------------


class Desktop:
    """The desktop page: hands over one file in the pieces it is asked for."""

    def __init__(self, session, data: bytes = b"", *, reply: dict | None = None):
        self.session, self.data, self.reply, self.events = session, data, reply, []

    async def emit(self, event: dict) -> None:
        self.events.append(event)
        if event["event"] != AgentEvent.DEVICE_CALL:
            return
        import base64

        at, size = event["args"]["offset"], event["args"]["limit"]
        resolve_device_call(self.session, event["call_id"], self.reply or {
            "ok": True, "data": base64.b64encode(self.data[at:at + size]).decode(), "size": len(self.data),
        })


def _picture(fmt="JPEG", size=(40, 20), **save) -> bytes:
    out = BytesIO()
    Image.new("RGB", size, "red").save(out, format=fmt, **save)
    return out.getvalue()


def _box(kind: bytes, body: bytes) -> bytes:
    return (len(body) + 8).to_bytes(4, "big") + kind + body


def _mp4(*, seconds=12, wide=1920, tall=1080, turned=False, brand=b"mp42") -> bytes:
    """The headers of a real MP4 and nothing to play."""
    def u32(*numbers):
        return b"".join(n.to_bytes(4, "big") for n in numbers)

    mvhd = u32(0, 0, 0, 1000, seconds * 1000) + b"\x00" * 80
    matrix = u32(0, 0x10000, 0, 0xFFFF0000, 0, 0, 0, 0, 0x40000000) if turned else u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000)
    tkhd = u32(0, 0, 0, 1, 0, 0) + b"\x00" * 16 + matrix + u32(wide << 16, tall << 16)
    sound = u32(0, 0, 0, 2, 0, 0) + b"\x00" * 16 + matrix + u32(0, 0)
    return _box(b"ftyp", brand + b"\x00" * 4) + _box(
        b"moov", _box(b"mvhd", mvhd) + _box(b"trak", _box(b"tkhd", sound)) + _box(b"trak", _box(b"tkhd", tkhd)),
    )


@pytest.fixture
def bring(engine, project, post, uploads, sessions, monkeypatch):  # noqa: F811
    """Import one file into the project's post; returns the answer and the page."""
    monkeypatch.setattr(folder_import, "_open_db", lambda: Session(engine))

    def run(data=b"", path="/folders/Launch/hero.jpg", *, reply=None, with_post=True, **kw):
        session = sessions()
        session.post_id = post.id if with_post else None
        session.folders = mount_folders([{"grant_id": "g1", "name": "Launch"}])
        page = Desktop(session, data, reply=reply)
        out = asyncio.run(import_file(project.id, session, page.emit, path=path, vision=kw.pop("vision", False), **kw))
        return (json.loads(out) if isinstance(out, str) else out), page

    return run


def test_a_photo_is_kept_without_where_it_was_taken(bring, db, uploads):  # noqa: F811
    exif = Image.Exif()
    exif[0x0112] = 6                       # turned on its side, as a phone writes it
    exif.get_ifd(0x8825)[1] = "N"          # GPS
    answer, _page = bring(_picture(exif=exif))

    assert answer["status"] == "ok" and answer["attached_to"] is None
    asset = db.get(ContentAsset, uuid.UUID(answer["asset_id"]))
    assert asset.source == "upload" and not made_by_model(asset)
    (kept,) = [p for p in uploads.rglob("*") if p.is_file()]
    with Image.open(kept) as image:
        assert not image.getexif() and image.size == (20, 40), "upright, and no camera data"


def test_a_picture_goes_on_the_slide_it_was_asked_for(bring, engine, post):  # noqa: F811
    with Session(engine) as s:
        row = s.get(ContentPost, post.id)
        row.slides = [{"slide_id": "s1", "kind": "photo", "role": "hook", "text": "Hi"}]
        s.add(row)
        s.commit()

    answer, page = bring(_picture("PNG"), "/folders/Launch/hero.png", slide_id="s1")
    assert answer["attached_to"] == "s1"
    assert page.events[-1]["event"] == AgentEvent.POST_DRAFT_UPDATED
    with Session(engine) as s:
        assert answer["asset_id"] in json.dumps(s.get(ContentPost, post.id).slides)


def test_a_slide_that_is_not_there_leaves_no_picture_behind(bring, db):  # noqa: F811
    answer, _page = bring(_picture(), slide_id="nope")
    assert answer["status"] == "error"
    assert not db.exec(select(ContentAsset)).all()


def test_a_model_that_can_see_is_shown_the_picture(bring):
    answer, _page = bring(_picture(), vision=True)
    assert [block["type"] for block in answer][-1] == "text" and len(answer) == 2


def test_a_clip_becomes_the_posts_newest_take_and_is_the_persons_own(bring, engine, db, post):  # noqa: F811
    answer, page = bring(_mp4(turned=True), "/folders/Launch/demo.mp4")
    assert answer["kind"] == "clip" and answer["duration_seconds"] == 12 and answer["aspect_ratio"] == "9:16"
    assert page.events[-1]["event"] == AgentEvent.POST_DRAFT_UPDATED
    with Session(engine) as s:
        row = s.get(ContentPost, post.id)
        assert row.post_type == "video" and row.video["asset_id"] == answer["asset_id"]
    assert not made_by_model(db.get(ContentAsset, uuid.UUID(answer["asset_id"])))


def test_a_clip_needs_a_post_to_join(bring):
    answer, _page = bring(_mp4(), "/folders/Launch/demo.mp4", with_post=False)
    assert answer["status"] == "error" and "Save the post" in answer["message"]


@pytest.mark.parametrize("data, path", [
    (_mp4(brand=b"qt  "), "/folders/Launch/demo.mov"),
    (b"#!/bin/sh\necho hi", "/folders/Launch/hero.jpg"),
    (b"<svg onload='alert(1)'/>", "/folders/Launch/logo.svg"),
])
def test_a_file_is_what_its_bytes_say_not_what_it_is_called(bring, db, data, path):  # noqa: F811
    answer, _page = bring(data, path)
    assert answer["status"] == "error" and "PNG, JPEG or WebP" in answer["message"]
    assert not db.exec(select(ContentAsset)).all()


def test_an_older_desktop_app_is_named_as_the_reason(bring):
    answer, _page = bring(reply={"ok": False, "code": DeviceCode.FAILED})
    assert "update" in answer["message"]


def test_a_file_over_the_limit_costs_one_call(bring):
    answer, page = bring(reply={"ok": True, "data": "AAAA", "size": folder_import.MAX_PICTURE_BYTES + 1})
    assert "20 MB" in answer["message"] and len(page.events) == 1
    # How far over, so the person knows how much smaller to export it.
    assert answer["message"].startswith("That file is 20.1 MB, over the limit")


def test_an_mp4_says_how_long_and_what_shape_it_is():
    assert mp4_facts(_mp4()) == {"duration_seconds": 12.0, "aspect_ratio": "16:9"}
    assert mp4_facts(_mp4(turned=True))["aspect_ratio"] == "9:16"
    assert mp4_facts(b"not a clip") == {}
    assert is_mp4(_mp4()) and not is_mp4(_mp4(brand=b"qt  "))


def test_a_see_through_picture_stays_see_through():
    out = BytesIO()
    Image.new("RGBA", (10, 10), (0, 0, 0, 0)).save(out, format="PNG")
    data, mime = redraw_picture(out.getvalue())
    assert mime == "image/png"
    with Image.open(BytesIO(data)) as image:
        assert image.getpixel((0, 0))[3] == 0


# --- the composer's dials -------------------------------------------------------


@pytest.fixture
def ran(monkeypatch):
    """What ``_runner_for`` asked the tier map for."""
    import routes.content as content_routes
    from agents.models import ModelName, Provider

    seen = {}

    class Run:
        api_key, provider, model = "sk-x", Provider.ANTHROPIC, ModelName.CLAUDE_SONNET

    def resolve_run(_sid, _keys=None, *, tier=""):
        seen["tier"] = tier
        return Run()

    monkeypatch.setattr(content_routes, "_resolve_run_model", resolve_run)
    for attach in ("_attach_image_run", "_attach_video_run", "_attach_search_key"):
        monkeypatch.setattr(content_routes, attach, lambda *a: None)
    return seen, content_routes._runner_for


def _open(body: dict):
    from routes.agents import _create_session_for

    return _create_session_for("tiktok_studio", str(uuid.uuid4()), {
        "mode": "draft_post", "project_id": str(uuid.uuid4()), **body,
    })


def test_the_effort_and_the_tier_picked_in_the_composer_reach_the_run(ran):
    seen, runner_for = ran
    session = _open({"user_preferences": {"thinking": "deep", "tier": "heavy"}})
    try:
        assert runner_for(session.session_id, None)._thinking == "deep"
        assert seen["tier"] == "heavy"
    finally:
        close_session(session.session_id)


def test_a_run_nobody_set_a_dial_for_keeps_the_defaults(ran, sessions):
    seen, runner_for = ran
    assert runner_for(sessions("plan_month").session_id, None)._thinking == ""
    assert seen["tier"] == ""


def test_a_dial_that_is_not_one_is_refused():
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as err:
        _open({"user_preferences": {"thinking": "as hard as you can"}})
    assert err.value.status_code == 422
