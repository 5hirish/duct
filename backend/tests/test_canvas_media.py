"""Pictures and clips on the canvas that are for no post: made by Duct's own
tools on the person's key, whatever model the chat runs on, kept on the board,
and put in a report by id. The loop is real; the chat model, the picture model
and the video model are fakes."""

from __future__ import annotations

import json
from uuid import uuid4

import pytest
from sqlmodel import Session, select

import service.images as images
import service.videos as videos
from agents.artifacts.runtime import build_report, keep_media, media_assets
from agents.content.v1.writer import BOARD_MEDIA_KEY, writer_session
from agents.core.deferred_tools import LOAD_TOOLS
from agents.insights.prompts.autonomous import designed_plan_block
from agents.models import Provider
from agents.skills import VISUALS
from config import Configs
from models.content import AgentConversation, ContentAsset, ContentPost
from service import storage
from service.images.schema import GeneratedImage
from service.videos import GeneratedVideo
from tests.test_skills import _call, _chat, _client, _run
from tests.test_skills import world as world  # noqa: PLC0414 — the fixture

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
LOAD = _call(LOAD_TOOLS, sets=[VISUALS])


@pytest.fixture
def studio(world, tmp_path, monkeypatch):
    """A chat with keys for pictures and clips, and fake models behind them."""
    cfg = Configs(storage_backend="local", uploads_dir=str(tmp_path))
    monkeypatch.setattr(storage, "get_configs", lambda: cfg)

    class _Maker:
        async def generate_image(self, request, **_):
            return [GeneratedImage(data=PNG)] * request.number_of_images

        async def edit_image(self, request, **_):
            return [GeneratedImage(data=PNG)]

        async def generate_video(self, request, **_):
            return GeneratedVideo(data=b"mp4", cost_usd=0.4)

    monkeypatch.setattr(images, "image_client_for", lambda *_: _Maker())
    monkeypatch.setattr(videos, "video_client_for", lambda *_: _Maker())
    chat = _chat(world)
    writer = writer_session(chat, world["project"])
    writer.image_provider = writer.video_provider = Provider.GOOGLE_GENAI
    writer.image_api_key = writer.video_api_key = "key"
    return chat


def _assets(world) -> list[ContentAsset]:
    with Session(world["engine"]) as db:
        return list(db.exec(select(ContentAsset).order_by(ContentAsset.created_at)).all())


def _board(world) -> list[str]:
    with Session(world["engine"]) as db:
        return (db.exec(select(AgentConversation)).one().meta or {}).get(BOARD_MEDIA_KEY) or []


def _added(emitted) -> list[dict]:
    return [e for e in emitted.events if e.get("event") == "media_added"]


async def test_a_picture_and_a_clip_for_no_post_stand_on_the_board(world, studio, emitted):
    await _run(
        world, studio, emitted, LOAD,
        _call("generate_image", prompt="a shoebox of receipts", title="The shoebox", aspect_ratio="16:9"),
        _call("generate_video", prompt="a kettle boils", title="Kettle", duration_seconds=8),
    )
    picture, clip = _assets(world)
    assert picture.post_id is None and clip.post_id is None and clip.mime_type == "video/mp4"
    shown = [e["media"] for e in _added(emitted)]
    assert [(m["id"], m["params"]["title"]) for m in shown] == [(str(picture.id), "The shoebox"), (str(clip.id), "Kettle")]
    assert shown[0]["params"]["aspect_ratio"] == "16:9" and shown[1]["params"]["cost_usd"] == 0.4
    assert _board(world) == [str(picture.id), str(clip.id)]


async def test_a_changed_picture_takes_the_old_ones_place(world, studio, emitted):
    await _run(world, studio, emitted, LOAD, _call("generate_image", prompt="a", title="A"),
               _call("generate_image", prompt="b", title="B"))
    first, second = _assets(world)
    await _run(world, studio, emitted, LOAD, _call("edit_image", prompt="warmer", input_asset_id=str(first.id)))
    changed = _assets(world)[-1]
    last = _added(emitted)[-1]
    assert last["replaces"] == str(first.id) and last["media"]["params"]["title"] == "A"
    assert _board(world) == [str(changed.id), str(second.id)]


async def test_a_clip_of_its_own_leaves_the_open_post_as_it_is(world, studio, emitted):
    with Session(world["engine"]) as db:
        row = ContentPost(project_id=world["project"], post_dir_slug="p", topic="T", caption="Words", post_type="text",
                          platforms=["linkedin"])
        db.add(row)
        db.commit()
        post_id = row.id
    await _run(world, studio, emitted, LOAD, _call("open_post", post_id=str(post_id)),
               _call("generate_video", prompt="a kettle", on_its_own=True))
    with Session(world["engine"]) as db:
        row = db.get(ContentPost, post_id)
        assert row.post_type == "text" and row.video is None
    assert len(_added(emitted)) == 1
    await _run(world, studio, emitted, LOAD, _call("generate_video", prompt="a kettle"))
    with Session(world["engine"]) as db:
        assert db.get(ContentPost, post_id).post_type == "video"
    assert len(_added(emitted)) == 1


def test_a_member_reads_a_picture_by_its_id_and_nobody_else(world):
    with Session(world["engine"]) as db:
        row = ContentAsset(project_id=world["project"], asset_type="generated", url="/uploads/a.png", mime_type="image/png")
        db.add(row)
        db.commit()
        path = f"/api/content/assets/{row.id}"
    assert _client(world, world["owner"]).get(path).json()["url"] == "/uploads/a.png"
    assert _client(world, world["stranger"]).get(path).status_code == 404


# -- in a report -------------------------------------------------------------

SECTIONS = [{"id": "look", "block": "Media", "title": "What it looks like"}]


def _report(asset: str, **extra) -> dict:
    return {"title": "T", "window": {"from": "2026-11-01", "to": "2026-11-30"}, "verdict": "V.",
            "look": {"items": [{"asset": asset, "caption": "The shoebox"}]}, **extra}


def test_a_report_names_a_picture_by_id_and_never_by_address():
    made = str(uuid4())
    built, problems = build_report("T", SECTIONS, _report(made))
    assert problems == [] and media_assets(SECTIONS, built["run"]) == [made]
    built, problems = build_report("T", SECTIONS, _report("https://example.com/x.png"))
    assert built is None and any("look/items/0/asset" in p for p in problems)


async def test_a_report_with_somebody_elses_picture_is_not_stored(world, emitted):
    with Session(world["engine"]) as db:
        row = ContentAsset(project_id=world["project"], asset_type="generated", url="/uploads/a.png", mime_type="image/png")
        db.add(row)
        db.commit()
        mine = str(row.id)
    theirs = str(uuid4())
    messages, _ = await _run(
        world, _chat(world), emitted,
        _call("BuildReport", title="T", sections=SECTIONS, run=_report(theirs)),
        _call("BuildReport", title="T", sections=SECTIONS, run=_report(mine)),
    )
    refused, stored = [str(m.content) for m in messages if m.type == "tool"]
    assert theirs in refused and "not stored" in refused
    assert json.loads(stored)["stored"]


def test_a_weekly_refresh_keeps_the_pictures_it_had():
    made = str(uuid4())
    before = _report(made)
    fresh = keep_media(SECTIONS, before, {**before, "verdict": "New.", "look": {"items": [{"asset": str(uuid4())}]}})
    assert fresh["verdict"] == "New." and fresh["look"] == before["look"]
    plan = designed_plan_block(title="T", sections=SECTIONS, schema={}, previous=before, date_from="a", date_to="b")
    assert "look (Media): What it looks like. Leave it null" in plan
