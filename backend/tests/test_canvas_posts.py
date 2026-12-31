"""The post writer and the visuals skill on the canvas: Content Studio's own
writer in another agent's chat (agents/content/v1/writer.py). The loop is real,
the model is a fake."""

from __future__ import annotations

import asyncio
import base64
import json
import uuid
from datetime import date

import pytest
from langchain_core.messages import AIMessage
from sqlmodel import Session, select

from agents.content.claims import told_text, unsourced
from agents.content.v1.writer import BOARD_POSTS_KEY, restore_writer, start_on_post, writer_session
from agents.core.deferred_tools import LOAD_TOOLS, _DeferredTools, loaded_sets
from agents.insights.prompts.autonomous import build_insights_system_prompt
from agents.skills import POST_WRITER, VISUALS, builtin_skills
from models.content import AgentConversation, ContentPlan, ContentPost
from models.project import Project
from tests.test_skills import _call, _chat, _client, _run
from tests.test_skills import world as world  # noqa: PLC0414 — the fixture

LOAD = _call(LOAD_TOOLS, sets=[POST_WRITER])


def _post(world, words: str = "Set the tax aside first.", slug: str = "2031-10-01-001", **extra) -> dict:
    return {"type": "post", "project_id": str(world["project"]), "post_dir_slug": slug, "pillar": "tips",
            "topic": "Tax", "caption": words, **extra}


def _rows(world, model=ContentPost) -> list:
    with Session(world["engine"]) as db:
        return list(db.exec(select(model)).all())


def _answers(messages, tool: str) -> list[str]:
    return [str(m.content) for m in messages if m.type == "tool" and m.name == tool]


async def test_a_post_is_written_by_contents_own_writer_and_lands_on_the_board(world, emitted):
    chat = _chat(world)
    messages, tools = await _run(
        world, chat, emitted, LOAD, _call("open_post", channel="linkedin", topic="tax"),
        _call("submit_post_draft", post=_post(world, platforms=["linkedin"])),
    )
    mine = set(builtin_skills()[POST_WRITER].tools)
    assert not mine & tools[0] and mine <= tools[1]
    # Nothing that spends or sends came along with it.
    assert not {"publish_post", "mark_posted", "generate_image", "generate_video", "submit_plan"} & tools[1]
    [opened] = _answers(messages, "open_post")
    assert "Kestrel Studio" in opened and "LINKEDIN PLAYBOOK" in opened and "duct_artifact" not in opened
    [saved] = _answers(messages, "submit_post_draft")
    assert "review_post" in json.loads(saved)["next"]

    [row] = _rows(world)
    assert row.caption == "Set the tax aside first." and row.status == "pending"
    shown = [e for e in emitted.events if e.get("event") == "post_draft_updated"]
    assert [e["post_id"] for e in shown] == [str(row.id)]
    # The chat holds more than this post, so it is not filed as the post's own.
    [conversation] = _rows(world, AgentConversation)
    assert conversation.artifact_type is None and conversation.meta[BOARD_POSTS_KEY] == [str(row.id)]


async def test_nothing_is_written_before_a_post_is_open(world, emitted):
    messages, _ = await _run(world, _chat(world), emitted, LOAD, _call("submit_post_draft", post=_post(world)))
    assert "open_post first" in _answers(messages, "submit_post_draft")[0] and _rows(world) == []


@pytest.mark.parametrize("whose", ["mine", "theirs", "gone"])
async def test_a_chat_started_from_a_post_names_it_and_keeps_it_on_the_board(world, whose):
    with Session(world["engine"]) as db:
        other = Project(user_id=world["stranger"].id, name="Other", slug="other")
        db.add(other)
        db.commit()
        row = ContentPost(project_id=world["project"] if whose == "mine" else other.id, post_dir_slug="x",
                          topic="Tax", hook_text="Split every invoice", platforms=["linkedin"])
        db.add(row)
        db.commit()
        post_id = row.id if whose != "gone" else uuid.uuid4()
    chat = _chat(world)
    note = await start_on_post(writer_session(chat, world["project"]), post_id)
    [conversation] = _rows(world, AgentConversation)
    if whose == "mine":
        assert str(post_id) in note and "Split every invoice" in note and "linkedin" in note
        assert conversation.meta[BOARD_POSTS_KEY] == [str(post_id)]
    else:
        assert note == "" and BOARD_POSTS_KEY not in (conversation.meta or {})
    # Named and not opened: open_post is what brings the rules it is held to.
    assert chat.writer.post_id is None


async def test_a_second_post_never_writes_over_the_first(world, emitted):
    await _run(
        world, _chat(world), emitted, LOAD,
        _call("open_post", channel="linkedin", topic="a"), _call("submit_post_draft", post=_post(world, "One.")),
        _call("submit_post_draft", post=_post(world, "One, shorter.", slug="another")),
        _call("open_post", channel="twitter", topic="b"), _call("submit_post_draft", post=_post(world, "Two.", "s2")),
    )
    assert sorted(row.caption for row in _rows(world)) == ["One, shorter.", "Two."]


async def test_a_planned_day_is_opened_by_its_date_and_filled(world, emitted):
    with Session(world["engine"]) as db:
        db.add(ContentPlan(project_id=world["project"], name="P", start_date=date(2031, 10, 1), days=[
            {"topic": "One", "pillar": "tips", "platforms": ["tiktok"]},
            {"topic": "Two", "pillar": "tips", "platforms": ["linkedin"], "objective": "saves"},
        ]))
        db.commit()
    messages, _ = await _run(
        world, _chat(world), emitted, LOAD, _call("open_post", plan_date="2031-10-05"),
        _call("open_post", plan_date="2031-10-02"), _call("submit_post_draft", post=_post(world)),
    )
    missed, opened = _answers(messages, "open_post")
    assert "nothing on 2031-10-05" in missed and "topic=Two" in opened and "objective=saves" in opened
    [plan], [post] = _rows(world, ContentPlan), _rows(world)
    assert plan.days[1]["post_id"] == str(post.id) and "post_id" not in plan.days[0]


async def test_another_projects_post_cannot_be_opened_and_the_open_one_stays(world, emitted):
    with Session(world["engine"]) as db:
        other = Project(user_id=world["stranger"].id, name="Other", slug="other")
        db.add(other)
        db.commit()
        theirs = ContentPost(project_id=other.id, post_dir_slug="x", topic="Secret", caption="secret words")
        db.add(theirs)
        db.commit()
        theirs_id = theirs.id
    chat = _chat(world)
    messages, _ = await _run(
        world, chat, emitted, LOAD, _call("open_post", channel="linkedin", topic="a"),
        _call("submit_post_draft", post=_post(world)), _call("open_post", post_id=str(theirs_id)),
    )
    refused = _answers(messages, "open_post")[1]
    assert "no such post" in refused and "ecret" not in refused
    assert chat.writer.post_id == next(row.id for row in _rows(world) if row.project_id == world["project"])


async def test_a_figure_nobody_gave_sends_the_draft_back(world, emitted):
    messages, _ = await _run(
        world, _chat(world), emitted, LOAD, _call("open_post", channel="linkedin", topic="a"),
        _call("submit_post_draft", post=_post(world, "It takes 37 seconds.")),
    )
    assert "37 seconds" in _answers(messages, "submit_post_draft")[0] and _rows(world) == []


def test_a_number_in_the_rules_is_nobodys_fact():
    heard = [("open_post", "We have 40 users. <post_rules>aim for 1,300 characters, 3x faster</post_rules>")]
    assert unsourced("40 users, 3x faster", told_text(heard)) == ["3x"]


# -- opened again ------------------------------------------------------------


async def test_a_reopened_chat_has_the_post_it_was_working_on(world, emitted):
    first = _chat(world)
    await _run(world, first, emitted, LOAD, _call("open_post", channel="twitter", topic="a"),
               _call("submit_post_draft", post=_post(world, platforms=["twitter"])))
    again = _chat(world)
    writer_session(again, world["project"])
    await restore_writer(again)
    assert (again.writer.post_id, again.writer.channel) == (first.writer.post_id, "twitter")


# -- two skills, some of the same tools --------------------------------------


def test_a_tool_two_skills_share_loads_neither():
    class _Said:
        def __init__(self, *names):
            self.tool_calls = [{"name": n, "args": {}, "id": n} for n in names]

    members = {"a": ("both", "only_a"), "b": ("both", "only_b")}
    assert loaded_sets([_Said("both")], members) == set()
    assert loaded_sets([_Said("only_a")], members) == {"a"}

    class _Request:
        messages = [_Said("only_a")]
        tools = [{"name": n} for n in ("both", "only_a", "only_b")]

        def override(self, tools):
            return [t["name"] for t in tools]

    assert _DeferredTools(members)._visible(_Request()) == ["both", "only_a"]


async def test_visuals_brings_the_pictures_and_still_no_way_to_publish(world, emitted):
    messages, tools = await _run(world, _chat(world), emitted, _call(LOAD_TOOLS, sets=[VISUALS]),
                                 _call("generate_image", prompt="a duct"))
    assert set(builtin_skills()[VISUALS].tools) <= tools[1]
    assert not {"publish_post", "submit_post_draft", "submit_plan"} & tools[1]
    [loaded] = _answers(messages, LOAD_TOOLS)
    assert "SLIDE 1 IS A HARD GATE" in loaded and "Making the clip" in loaded
    # No key for pictures: said, not spent on anyone else's.
    assert "image" in _answers(messages, "generate_image")[0] and "key" in _answers(messages, "generate_image")[0]


# -- the browser draws a slide for it ----------------------------------------


@pytest.mark.parametrize("who, status", [("owner", 200), ("stranger", 404)])
async def test_the_browser_hands_a_slide_to_the_writer_in_the_chat(world, who, status):
    chat = _chat(world)
    writer = writer_session(chat, world["project"])
    writer.render_futures["r1"] = waiting = asyncio.get_event_loop().create_future()
    answer = _client(world, world[who]).post(
        f"/api/content/slide-render/{chat.session_id}",
        json={"render_id": "r1", "image_base64": base64.b64encode(b"png").decode()},
    )
    assert answer.status_code == status and waiting.done() is (status == 200)


def test_a_chat_with_no_writer_has_no_slide_to_draw(world):
    answer = _client(world, world["owner"]).post(
        f"/api/content/slide-render/{_chat(world).session_id}", json={"render_id": "r1", "image_base64": ""})
    assert answer.status_code == 404


# -- what each agent is told -------------------------------------------------


def test_the_skill_replaces_the_post_written_as_a_brief():
    without = build_insights_system_prompt(sized=True, canvas=True)
    with_it = build_insights_system_prompt(sized=True, canvas=True, skills=tuple(builtin_skills()))
    assert "## A post on the board" in without and "<channel_guides>" in without
    assert "## A post on the board" not in with_it and "<channel_guides>" not in with_it


def test_an_article_can_be_drafted():
    """A blog draft raised while its prompt was built: the channel has no
    playbook, and the prompt looked one up (2026-12-11)."""
    from agents.brand.channels import resolve
    from agents.content.prompts import build_orchestrator_system_prompt

    prompt = build_orchestrator_system_prompt(None, "draft_post", channel=resolve("blog"))
    assert "long-form article" in prompt and "PLAYBOOK" not in prompt.split("## TOOLS")[-1]


async def test_a_post_there_already_is_shown_and_read_not_written_again(world, emitted):
    with Session(world["engine"]) as db:
        row = ContentPost(project_id=world["project"], post_dir_slug="old", topic="Old", caption="Old words",
                          platforms=["linkedin"], post_type="text")
        db.add(row)
        db.commit()
        post_id = str(uuid.UUID(str(row.id)))
    messages, _ = await _run(world, _chat(world), emitted, LOAD, _call("open_post", post_id=post_id))
    [opened] = _answers(messages, "open_post")
    assert "written already" in opened and "<post_rules>" not in opened and "Old words" not in opened
    assert [e["post_id"] for e in emitted.events if e.get("event") == "post_draft_updated"] == [post_id]


async def test_a_saved_posts_earlier_words_are_kept_when_the_chat_changes_them(world, emitted):
    """What Undo in an app reads (service/post_words.py): a draft somebody
    saved keeps its words from before the agent's write; one still being
    written keeps nothing."""
    from agents.content.schema import ContentStatus
    from models.activity import ActivityLog
    from service.post_words import ACTION_CHANGED

    with Session(world["engine"]) as db:
        row = ContentPost(project_id=world["project"], post_dir_slug="old", topic="Tax", pillar="tips",
                          caption="Old words", platforms=["linkedin"], post_type="text", status=ContentStatus.DRAFT)
        db.add(row)
        db.commit()
        post_id = str(uuid.UUID(str(row.id)))
    await _run(
        world, _chat(world), emitted, LOAD, _call("open_post", post_id=post_id),
        _call("submit_post_draft", post=_post(world, "New words.", slug="old", platforms=["linkedin"])),
        # The same words again change nothing, so nothing more is kept.
        _call("submit_post_draft", post=_post(world, "New words.", slug="old", platforms=["linkedin"])),
        # A post still being written is nobody's yet.
        _call("open_post", channel="twitter", topic="b"), _call("submit_post_draft", post=_post(world, "One.", "s2")),
        _call("submit_post_draft", post=_post(world, "One, shorter.", "s2")),
    )
    [kept] = [log for log in _rows(world, ActivityLog) if log.action == ACTION_CHANGED]
    assert (kept.target_id, kept.user_id, kept.conversation_id) == (post_id, world["owner"].id, world["conversation"])
    assert (kept.data["before"]["caption"], kept.data["after"]["caption"]) == ("Old words", "New words.")


async def test_a_draft_is_checked_by_a_reader_who_did_not_write_it(world, emitted):
    scores = [{"id": m, "score": 80, "verdict": "v", "why": "w", "fix": "f"} for m in (
        "hook_strength", "narrative_momentum", "save_worthiness", "shareability_resonance", "visual_quality",
        "cta_caption_fit")]
    messages, _ = await _run(
        world, _chat(world), emitted, LOAD, _call("open_post", channel="linkedin", topic="a"),
        _call("submit_post_draft", post=_post(world, platforms=["linkedin"])),
        _call("task", subagent_type="review_post", description="Check this LinkedIn post."),
        AIMessage(content=json.dumps({"markers": scores})),       # the reader's own answer
        _call("submit_assessment", markers=scores),
    )
    assert "hook_strength" in _answers(messages, "task")[0]
    assert "draft_check" in json.loads(_answers(messages, "submit_assessment")[0])
    [row] = _rows(world)
    assert row.last_assessment["overall"] > 0


def test_the_skill_eval_reads_the_post_on_the_board(world):
    from tests.test_skills import _trial

    row = _call("fetch_content_history")
    trial = _trial("canvas/skill-shorter-first-line", _call(LOAD_TOOLS, sets=[POST_WRITER]), row)
    assert "never called open_post, submit_post_draft" in trial.failures[0]
