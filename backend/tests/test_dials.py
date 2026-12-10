"""The tier and the effort on the composer are what answers the message.

Both bound when a session was built, so moving the dial in an open chat moved
the dial and nothing else, in every agent (2026-12-10). These start each agent
through its real route, post through the real messages route, and read which
model the turn was sent to. A fourth agent joins ``START``.
"""

from __future__ import annotations

import asyncio
import uuid
from types import SimpleNamespace

import pytest
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

import agents.audit.v1.runner as audit_v1
import agents.content.v1.runner as content_v1
import agents.core.deep_session as deep_session
import agents.core.dials as dials
import agents.insights.setup as insights_setup
import agents.insights.v1.runner as insights_v1
import config
import routes.agents as agents_routes
import routes.content as content_routes
import service.model_settings as model_settings
from agents.audit.crawl import create_audit_session
from agents.content.v1.runner import create_draft_session
from agents.core.events import AgentEvent
from agents.core.lc import UNSEEN_IMAGE_NOTE, portable_history
from agents.core.session import close_session
from agents.insights.schema import create_insights_session
from agents.models import ModelName, Provider
from agents.registry import AgentType, list_specs
from tests.fakes import RecordingFake

PROJECT = uuid.uuid4()
PERSON = SimpleNamespace(id=uuid.uuid4())
# The caller's only key, so every tier is a rung of Anthropic's ladder.
KEYS = {Provider.ANTHROPIC: "sk-ant-api03-unused-no-network"}
OPUS, SONNET, HAIKU = ModelName.CLAUDE_OPUS, ModelName.CLAUDE_SONNET, ModelName.CLAUDE_HAIKU

START = {
    AgentType.INSIGHTS: (create_insights_session, {"prompt": "open"}, OPUS),
    AgentType.TIKTOK_STUDIO: (
        lambda sid: create_draft_session(sid, PROJECT),
        {"mode": "draft_post", "project_id": str(PROJECT), "topic": "t", "pillar": "p"},
        SONNET,
    ),
    AgentType.SEO_AUDIT: (create_audit_session, {"url": "https://example.com"}, OPUS),
}
EVERY = pytest.mark.parametrize("agent_type", sorted(START))


class _Chat:
    """One agent started by its route, and the model calls it made."""

    def __init__(self):
        self.models: list[tuple[str, str, RecordingFake]] = []
        self.session = None
        self.agent_type = ""
        self.events: list[dict] = []

    def resolve(self, _provider, model, _key="", _temperature=1.0, *, thinking="", **_kw):
        llm = RecordingFake(responses=[AIMessage(content="ok")] * 8)
        self.models.append((str(getattr(model, "value", model)), thinking, llm))
        return llm

    async def emit(self, body):
        self.events.append(body)

    def answered(self, text) -> tuple[str, str]:
        """The model and the effort whose turn ended on this message."""
        found = [
            (model, thinking)
            for model, thinking, llm in self.models
            for request in llm.requests
            if text in str([m for m in request["messages"] if isinstance(m, HumanMessage)][-1].content)
        ]
        assert found, f"no model was asked {text!r}"
        return found[-1]

    async def settle(self):
        for _ in range(300):
            await asyncio.sleep(0.01)
            if self.session.chat_queue.empty() and not self.session.turn_active and any(
                e["event"] == AgentEvent.PIPELINE_FINISHED for e in self.events
            ):
                return
        raise AssertionError([e for e in self.events if "fail" in str(e["event"])] or "the turn never ended")

    async def say(self, text, **dials_):
        await agents_routes.send_message(
            self.agent_type, self.session.session_id,
            agents_routes.AgentMessage(type="chat", content=text, **dials_), user=PERSON, user_keys={},
        )
        await asyncio.sleep(0.02)
        await self.settle()

    def changes(self):
        return [e for e in self.events if e["event"] == AgentEvent.MODEL_CHANGED]


@pytest.fixture
async def chat(monkeypatch):
    made = _Chat()
    # The person's key and nobody else's, whatever this machine's env holds.
    monkeypatch.setattr(config, "allow_server_provider_keys", lambda: False)
    monkeypatch.setattr(model_settings, "get_model_settings", lambda _user: model_settings.DEFAULTS)
    for module in (insights_v1, content_v1, audit_v1, deep_session):
        monkeypatch.setattr(module, "resolve_chat_model", made.resolve)

    # What each agent does before its loop needs a site or a project; the loop
    # and the assembly it builds are the real ones.
    async def audit_chat(self, session_id, url, emit, **_kw):
        await self.run_resume(session_id=session_id, url=url, emit=emit, chat_idle_timeout=5)

    async def content_chat(self, session_id, _project, emit, **_kw):
        await self._run_session(
            made.session, emit, system_prompt="x", opening_prompt="open", llm=None,
            chat_idle_timeout=5, resume=False,
        )

    monkeypatch.setattr(audit_v1.LangChainAuditRunner, "run_pipeline", audit_chat)
    monkeypatch.setattr(content_v1.ContentRunner, "run_draft", content_chat)
    monkeypatch.setattr(agents_routes, "validate_public_url", lambda url: url)

    async def start(agent_type, **preferences):
        create, body, _auto = START[agent_type]
        made.agent_type = agent_type
        made.session = create(str(uuid.uuid4()))
        made.session.preferences = agents_routes.UserPreferences(**preferences)
        made.session.lent_keys = dict(KEYS)
        await agents_routes._dispatch_start(
            agent_type, made.session.session_id, {**body, "user_preferences": preferences}, made.emit, user_keys=KEYS,
        )
        await made.settle()
        made.session.user_id = PERSON.id
        return made

    yield start
    if made.session is not None:
        close_session(made.session.session_id)


def test_every_active_agent_is_held_here():
    assert {spec.type for spec in list_specs(active_only=True)} == set(START)


@EVERY
async def test_a_chat_opens_on_the_dials_it_was_sent(agent_type, chat):
    run = await chat(agent_type, tier="light", thinking="deep")
    await run.say("first", tier="light", thinking="deep")
    assert run.answered("first") == (HAIKU, "deep")
    assert not run.changes(), "nothing moved, so nothing is announced"


@EVERY
async def test_auto_is_ducts_pick_for_the_job(agent_type, chat):
    run = await chat(agent_type, thinking="balanced")
    await run.say("first")
    assert run.answered("first") == (START[agent_type][2], "balanced")


@EVERY
async def test_a_tier_moved_mid_chat_answers_the_next_message(agent_type, chat):
    run = await chat(agent_type, thinking="balanced")
    await run.say("on light", tier="light", thinking="balanced")
    assert run.answered("on light") == (HAIKU, "balanced")
    await run.say("back to auto", tier="", thinking="balanced")
    assert run.answered("back to auto") == (START[agent_type][2], "balanced")
    assert [e["model"] for e in run.changes()] == [HAIKU, START[agent_type][2]]
    assert run.changes()[0]["model_label"] == "Claude Haiku 5.5"


@EVERY
async def test_an_effort_moved_mid_chat_answers_the_next_message(agent_type, chat):
    run = await chat(agent_type, thinking="balanced")
    await run.say("think harder", tier="", thinking="exhaustive")
    assert run.answered("think harder") == (START[agent_type][2], "exhaustive")


@EVERY
async def test_the_chat_keeps_its_history_across_the_move(agent_type, chat):
    run = await chat(agent_type)
    await run.say("remember the blue kettle")
    await run.say("which kettle?", tier="light")
    asked = [llm for model, _t, llm in run.models if model == HAIKU and llm.requests][-1].requests[-1]
    assert "remember the blue kettle" in str(asked["messages"])


@EVERY
async def test_a_model_changed_in_settings_reaches_an_open_chat(agent_type, chat, monkeypatch):
    run = await chat(agent_type, tier="heavy")
    await run.say("first", tier="heavy")
    saved = SimpleNamespace(
        tiers={"heavy": HAIKU.value}, engine="", auto_fallback=True, image_model="", video_model="",
    )
    for module in (model_settings, agents_routes, insights_setup, content_routes):
        monkeypatch.setattr(module, "get_model_settings", lambda _user: saved)
    await run.say("second", tier="heavy")
    assert (run.answered("first")[0], run.answered("second")[0]) == (OPUS, HAIKU)


@EVERY
async def test_a_choice_with_no_key_keeps_the_chat_going_and_is_tried_again(agent_type, chat):
    run = await chat(agent_type)
    run.session.lent_keys = {}
    await run.say("no key for this", tier="light")
    assert run.answered("no key for this")[0] == START[agent_type][2]
    run.session.lent_keys = dict(KEYS)
    await run.say("now there is", tier="light")
    assert run.answered("now there is")[0] == HAIKU


@EVERY
async def test_a_build_that_fails_leaves_the_chat_on_the_model_it_had(agent_type, chat, monkeypatch):
    run = await chat(agent_type)
    real = run.resolve

    def broken(provider, model, *a, **kw):
        if model == HAIKU:
            raise RuntimeError("no such model class")
        return real(provider, model, *a, **kw)

    for module in (insights_v1, content_v1, audit_v1):
        monkeypatch.setattr(module, "resolve_chat_model", broken)
    await run.say("still here", tier="light")
    assert run.answered("still here")[0] == START[agent_type][2]
    assert not run.changes()
    for module in (insights_v1, content_v1, audit_v1):
        monkeypatch.setattr(module, "resolve_chat_model", real)
    await run.say("and now", tier="light")
    assert run.answered("and now")[0] == HAIKU


async def test_a_key_added_mid_chat_is_used_by_the_tier_that_lacked_it(chat, monkeypatch):
    """Heavy is a model they had no key for, so the chat opened a rung down."""
    saved = SimpleNamespace(
        tiers={"heavy": ModelName.GPT_6_1_SOL.value, "standard": SONNET.value},
        engine="", auto_fallback=True, image_model="", video_model="",
    )
    for module in (model_settings, insights_setup):
        monkeypatch.setattr(module, "get_model_settings", lambda _user: saved)
    run = await chat(AgentType.INSIGHTS, tier="heavy")
    await run.say("first", tier="heavy")
    run.session.lent_keys = {**KEYS, Provider.OPENAI: "sk-proj-unused"}
    await run.say("second", tier="heavy")
    assert (run.answered("first")[0], run.answered("second")[0]) == (SONNET, ModelName.GPT_6_1_SOL)


async def test_the_teaser_on_ducts_key_cannot_be_moved(chat, monkeypatch):
    monkeypatch.setitem(START, AgentType.SEO_AUDIT, (
        create_audit_session, {"url": "https://example.com", "lead_magnet": True}, OPUS,
    ))
    run = await chat(AgentType.SEO_AUDIT)
    opened_on = run.models[0][:2]
    await run.say("use the big one", tier="light", thinking="exhaustive")
    assert run.answered("use the big one") == opened_on and not run.changes()


async def test_an_older_client_that_names_no_dial_changes_nothing():
    asked = []
    session = SimpleNamespace(
        session_id="s", user_id=None, next_run=None,
        dials=dials.Dials(tier="light", thinking="deep", models=("",)),
        resolve_run=lambda tier, _keys: asked.append(tier),
    )
    await dials.redial(session, tier=None, thinking=None)
    assert not asked and session.next_run is None


# ---------------------------------------------------------------------------
# A thread another provider wrote
# ---------------------------------------------------------------------------

def _reply(provider, content, calls=()):
    return AIMessage(content=content, tool_calls=list(calls), response_metadata={"model_provider": provider})


def test_a_thread_of_our_own_is_untouched():
    thread = [HumanMessage("q"), _reply("anthropic", [{"type": "thinking", "thinking": "h", "signature": "S"}])]
    assert portable_history(thread, Provider.ANTHROPIC, OPUS) == thread


def test_geminis_thinking_is_not_sent_to_claude_under_geminis_signature():
    """Both are ``thinking`` blocks, so the Anthropic adapter passed it on and
    Claude refuses a signature it did not write."""
    thread = [_reply("google_genai", [
        {"type": "thinking", "thinking": "h", "signature": "R0VNSU5J"},
        {"type": "text", "text": "Looking.", "extras": {"signature": "R0VNSU5J"}},
    ])]
    [said] = portable_history(thread, Provider.ANTHROPIC, OPUS)
    assert said.content == [{"type": "text", "text": "Looking."}]
    assert thread[0].content[0]["type"] == "thinking", "the thread itself keeps it"


def test_call_ids_claude_would_refuse_are_renamed_with_their_results():
    """A gateway's ids can hold dots and colons, and start again each turn."""
    call = {"name": "FetchData", "args": {}, "id": "functions.FetchData:0", "type": "tool_call"}
    thread = [
        _reply("openrouter", "", [call]), ToolMessage("one", tool_call_id=call["id"]),
        _reply("openrouter", "", [call]), ToolMessage("two", tool_call_id=call["id"]),
    ]
    first, one, second, two = portable_history(thread, Provider.ANTHROPIC, OPUS)
    ids = [first.tool_calls[0]["id"], second.tool_calls[0]["id"]]
    assert [one.tool_call_id, two.tool_call_id] == ids
    assert len(set(ids)) == 2 and all(i.replace("_", "").replace("-", "").isalnum() for i in ids)


def test_a_reply_that_was_only_reasoning_is_left_out():
    thread = [HumanMessage("q"), _reply("openai", [{"type": "reasoning", "summary": []}]), HumanMessage("next")]
    assert [m.type for m in portable_history(thread, Provider.ANTHROPIC, OPUS)] == ["human", "human"]


def test_a_model_known_to_be_blind_is_not_handed_an_old_picture():
    picture = HumanMessage([{"type": "text", "text": "this"}, {"type": "image", "base64": "QUFB"}])
    [blind] = portable_history([picture], Provider.OPENROUTER, ModelName.OR_DEEPSEEK_V4_PRO)
    assert [b["text"] for b in blind.content] == ["this", UNSEEN_IMAGE_NOTE]
    for sees in (ModelName.OR_KIMI_K3, "some-lab/unlisted"):
        assert portable_history([picture], Provider.OPENROUTER, sees) == [picture]
