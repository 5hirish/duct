#!/usr/bin/env python3
"""Render every agent's prompts to one reviewable Markdown file.

The problem this solves is not where prompts are stored. It is that you cannot
read what a model actually receives without running a session: the insights
system prompt is ~4,700 tokens of composed text, and the user turn is assembled
at runtime from blocks whose order is a cache decision. A reviewer looking at a
pull request sees a Python string edit and has to assemble the result in their
head.

So this renders the assembled result and checks it in. Three things follow that
a prompt file format would not have given us:

  * Prompts read like docs, because they are docs.
  * A prompt change lands in the diff **as prose**. The Python diff says a
    constant moved; this one says what the model will now be told.
  * ``--check`` fails when the file is stale, so it cannot drift the way the
    old root ``AGENTS.md`` did.

**Output must be deterministic.** No timestamps, no run ids, no dict iteration
order that depends on insertion — a non-deterministic byte makes ``--check``
fail on every unrelated pull request, and a check that cries wolf is worse than
no check. The fixtures below are constants for the same reason.

Usage:
    python scripts/dump_prompts.py            # write the file
    python scripts/dump_prompts.py --check    # fail if it would change

``prompts.yml`` runs ``--check`` on a pull request that touched a prompt, and
``make check-backend`` runs it locally. We looked at the prompt file formats
(Prompty, dotprompt, POML, BAML) and did not adopt one: they solve
prompts-as-swappable-config, and Duct's prompts are composed (branches,
interpolations, a scoring table built from ``agents/audit/scoring.py``), so a
template language would move real logic somewhere with no types and no tests.
The reviewability problem was never the storage format; it was that nobody
could read the assembled result.
"""

from __future__ import annotations

import argparse
import sys
from datetime import date
from difflib import unified_diff
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND = REPO_ROOT / "backend"
OUTPUT = REPO_ROOT / "docs" / "engineering" / "agent-prompts.md"

if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))


# ---------------------------------------------------------------------------
# Fixtures — a plausible operator and project, held constant
# ---------------------------------------------------------------------------
#
# Deliberately filled in rather than empty. An empty profile renders no
# ``<user_context>`` at all (that is the point of the block), so an empty
# fixture would document the one case where the interesting part is missing.
# The name is invented; using a real customer's would put their details in a
# public repository.

FIXTURE_PROFILE = dict(
    display_name="Zerbina Quirkwood",
    role="Product Manager",
    writing_preset="executive",
    communication_language="Spanish",
    timezone="Europe/Madrid",
    notes="Lead with the money. Tell me what you could not verify.",
)

FIXTURE_BUSINESS = dict(
    business_name="Northwind Tools",
    business_description="Scheduling software for independent trades.",
    industry="B2B SaaS",
    business_model="Subscription",
    audience_segment="Solo electricians and plumbers",
    business_goals="Cut blended CAC below 90 days payback",
    competitors=["Jobber", "ServiceTitan"],
    target_keywords=["trade scheduling app", "electrician invoicing"],
    monthly_budget=12000.0,
    target_cpa=85.0,
    primary_organic_kpi="Signups from organic",
)

FIXTURE_MEMORY = (
    "<project_memory>\n"
    "Decision: paused Performance Max in June, CPA fell 22%.\n"
    "Fact: trial-to-paid sits at 11% and has not moved in three months.\n"
    "</project_memory>"
)

FIXTURE_REQUEST = "Why did CPA jump last week?"
# A fixed day, so the dump stays byte-identical whatever day it is run.
FIXTURE_TODAY = date(2026, 10, 30)

# A reference post for the clone prompts: a carousel that outran its
# creator's following, snake_case as a saved reference stores it. Invented.
FIXTURE_REFERENCE_POST = dict(
    id="7300000000000000001",
    text="3 invoicing mistakes that cost me a week of work\n#electrician #tradesbusiness",
    web_video_url="https://www.tiktok.com/@sparkybooks/video/7300000000000000001",
    is_slideshow=True,
    play_count=412_000,
    digg_count=31_000,
    comment_count=940,
    share_count=6_100,
    collect_count=18_200,
    author_meta=dict(name="sparkybooks", fans=9_800),
    music_meta=dict(music_name="original sound"),
    hashtags=["electrician", "tradesbusiness"],
    slideshow_image_links=["s1", "s2", "s3", "s4", "s5", "s6"],
)

FIXTURE_DIAGNOSIS = dict(
    hook="A confession with a cost attached: the week of work is the stake, so a tradesperson reads on to avoid it.",
    structure="One mistake per slide, each ending on the money it cost; slide 5 is a checklist people save; slide 6 asks which one hit them.",
    on_screen_text=[
        "3 invoicing mistakes that cost me a week of work",
        "1. Invoicing at the end of the month",
        "2. No deposit on jobs over $500",
        "3. Chasing payment by text",
        "The 4-line checklist I use now",
        "Which one got you?",
    ],
    lever="saves",
    why_it_worked="Slide 5's checklist is the save: a tool the viewer uses on Monday. 42x reach on a 9.8k account says the format, not the creator, carried it.",
    audience="Solo electricians and plumbers two to five years into running their own jobs.",
    creator="",
)

#: Rough token estimate. Not a tokenizer: the number is here to show which
#: prompts are large enough for the cache minimum (~1024 tokens) and which are
#: growing, and a tokenizer dependency for that is not worth the install.
CHARS_PER_TOKEN = 3.6


def approx_tokens(text: str) -> int:
    return int(len(text) / CHARS_PER_TOKEN)


def fenced(text: str) -> str:
    """Fence a prompt without its own backticks ending the block."""
    fence = "`" * max(3, _longest_backtick_run(text) + 1)
    return f"{fence}text\n{text}\n{fence}"


def _longest_backtick_run(text: str) -> int:
    longest = run = 0
    for ch in text:
        run = run + 1 if ch == "`" else 0
        longest = max(longest, run)
    return longest


def section(title: str, body: str, *, level: int = 3) -> str:
    return f"{'#' * level} {title}\n\n{body}\n"


# ---------------------------------------------------------------------------
# Per-agent renderers
# ---------------------------------------------------------------------------

def _profile():
    from service.profile import Profile

    return Profile(**FIXTURE_PROFILE)


def _business():
    from agents.core.context import BusinessContext

    return BusinessContext(**FIXTURE_BUSINESS)


def render_insights() -> str:
    from agents.core.voice import user_context_block
    from agents.core.context import format_business_context
    from agents.insights.prompts.autonomous import (
        CAPABILITIES_UNATTENDED,
        CONNECTED_TOOLS_CAPABILITY,
        EXECUTION_CAPABILITY,
        REPORT_CAPABILITY,
        TOOLSET_CHANGES,
        TOOLSET_HELPERS,
        TOOLSET_REPORT,
        build_insights_system_prompt,
        build_insights_user_prompt,
    )
    from agents.audit.prompts import report_rules
    from agents.content.prompts import planning_rules, post_rules, visual_rules
    from agents.insights.setup import render_data_sources
    from agents.skills import CONTENT_PLANNER, POST_WRITER, SITE_AUDIT, VISUALS, builtin_skills, skill_guidance

    out = []
    # The chat: the lookup lane, and the three rare tool sets behind
    # LoadTools (agents/core/deferred_tools.py). What the runner builds for a
    # live session with a project.
    system = build_insights_system_prompt(
        can_execute=True, can_build_reports=True, can_spawn=True,
        sized=True, deferred=(TOOLSET_CHANGES, TOOLSET_REPORT, TOOLSET_HELPERS),
    )
    out.append(section(
        f"System prompt, a chat · ~{approx_tokens(system):,} tokens",
        "Cache-stable: identical for every account, so it is the shared prefix. The entity "
        "catalog is not in it: what a project can reach rides in its opening turn, below.\n\n"
        + fenced(system),
    ))
    # The canvas agent (/canvas): the same runner and thread, with
    # instructions of its own (agents/insights/prompts/canvas.py).
    canvas = build_insights_system_prompt(
        can_execute=True, can_build_reports=True, can_spawn=True,
        sized=True, deferred=(TOOLSET_CHANGES,), canvas=True,
        web=True, can_search=True, skills=tuple(builtin_skills()),
    )
    out.append(section(
        f"System prompt, the canvas agent · ~{approx_tokens(canvas):,} tokens",
        "The chat's runner, tools and thread on `/canvas`, with instructions of its own: one "
        "way of working for an answer, a job or a project, and a section only for what is "
        "mounted. Shown with a project: the report tool, helpers, the open web and every skill.\n\n"
        + fenced(canvas),
    ))
    content, audit = "Content Studio's", "the SEO audit's"
    for name, rules, whose, opens in (
        (CONTENT_PLANNER, planning_rules(), content, "The brand, the last plan and the numbers come from its first tool, open_plan."),
        (POST_WRITER, post_rules(), content, "The brand, the channel's rules and a post's shape come from its first tool, open_post."),
        (VISUALS, visual_rules(), content, "Pictures and clips are made on the person's own key, one at a time."),
        (SITE_AUDIT, report_rules(), audit, "The site's pages and what Duct measured on them come from its first tool, CrawlSite."),
    ):
        skill = builtin_skills()[name]
        words = skill_guidance(skill, rules)
        out.append(section(
            f"Skill, the {skill.title.lower()} · ~{approx_tokens(words):,} tokens",
            "What LoadTools answers when the canvas agent loads it. The steps are its own file "
            f"(`backend/agents/skills/library/`); the rules after them are {whose}, unchanged. {opens}\n\n"
            + fenced(words),
        ))
    # A second call, never part of the agent's own prompt: what reads a job
    # the canvas agent finished, and what the agent is sent when it fails.
    from agents.core import answer_check

    note = answer_check.revision_note({"traced": "(one line for each criterion that failed)"})
    out.append(section(
        f"The answer check, for a job the canvas agent finished · ~{approx_tokens(answer_check.GRADER_PROMPT):,} tokens",
        "A turn in which the canvas agent stated a goal is read once more before it ends, by a call "
        "of its own on the verifier's model (`backend/agents/core/answer_check.py`). The grader's "
        "instructions:\n\n" + fenced(answer_check.GRADER_PROMPT)
        + "\n\nWhen a criterion fails the agent is sent this once, as Duct's note and never as the "
        "person's message:\n\n" + fenced(note),
    ))
    # The unattended brief: the prompt as it was before the lookup lane, to
    # the byte. Nobody to ask, every connector's catalog, and every tool
    # mounted with its section, since nothing waits on its first answer.
    unattended = build_insights_system_prompt(capabilities=CAPABILITIES_UNATTENDED, can_execute=True)
    out.append(section(
        f"System prompt, an unattended brief · ~{approx_tokens(unattended):,} tokens",
        "The scheduled brief. Against the chat's: no \"Size the work to the question\" and "
        "none of the sentences reworded for it, the unattended \"What you can reach\", every "
        "connector's entity catalog, and the change tools mounted with their section in "
        "place of the index.\n\n" + fenced(unattended),
    ))
    out.append(section(
        f"Changes, loaded on request · ~{approx_tokens(EXECUTION_CAPABILITY):,} tokens",
        "What LoadTools returns for `changes`, with the four change tools. The two sections "
        "after the next are what it returns for `report` and `helpers`.\n\n" + fenced(EXECUTION_CAPABILITY),
    ))
    # Added before memory discipline only when the session's user connected
    # an MCP server (agents/core/mcp_tools.py mounts the two tools then).
    out.append(section(
        f"Connected MCP servers addition · ~{approx_tokens(CONNECTED_TOOLS_CAPABILITY):,} tokens",
        fenced(CONNECTED_TOOLS_CAPABILITY),
    ))
    # Added in an interactive chat with a project: the agent may design a
    # report (agents/insights/report_tools.py), whose description follows.
    from agents.insights.report_tools import BUILD_REPORT_DESCRIPTION

    out.append(section(
        f"Building a report addition · ~{approx_tokens(REPORT_CAPABILITY):,} tokens",
        fenced(REPORT_CAPABILITY) + "\n\nThe BuildReport tool's description:\n\n" + fenced(BUILD_REPORT_DESCRIPTION),
    ))
    # Added in an interactive brief chat: the agent may bring in helpers
    # (agents/insights/spawn_tools.py); each helper gets the prompt below.
    from agents.insights.prompts.autonomous import SPAWN_CAPABILITY
    from agents.insights.spawn import helper_prompt
    from agents.insights.spawn_tools import (
        BACKGROUND_NOTE,
        SPAWN_DESCRIPTION,
        STEER_DESCRIPTION,
        STOP_DESCRIPTION,
        WAIT_DESCRIPTION,
    )

    out.append(section(
        f"Helpers addition · ~{approx_tokens(SPAWN_CAPABILITY):,} tokens",
        fenced(SPAWN_CAPABILITY)
        + "\n\nThe Spawn tool's description:\n\n" + fenced(SPAWN_DESCRIPTION)
        # The canvas agent may also start one in the background and manage it.
        + "\n\nOn the canvas Spawn's description goes on:\n\n" + fenced(BACKGROUND_NOTE.strip())
        + "\n\nand three tools manage a helper started that way. WaitForHelpers:\n\n" + fenced(WAIT_DESCRIPTION)
        + "\n\nSteerHelper:\n\n" + fenced(STEER_DESCRIPTION)
        + "\n\nStopHelper:\n\n" + fenced(STOP_DESCRIPTION)
        + "\n\nA helper's system prompt (read_data, edit_report):\n\n"
        + fenced(helper_prompt(["read_data", "edit_report"], "r-1")),
    ))
    turn = build_insights_user_prompt(
        prompt=FIXTURE_REQUEST,
        business_context=format_business_context(_business()),
        user_context=user_context_block(_profile()),
        memory=FIXTURE_MEMORY,
        # The chat's block, so the dump shows the catalog a project is sent:
        # one chosen account, one source authorized with no account yet. An
        # unattended run's block is the three status lines alone.
        data_sources=render_data_sources([
            {"connector_id": "google_ads", "status": "bound", "account_id": "123-456-7890",
             "account_name": "Northwind — Search"},
            {"connector_id": "ga4", "status": "available"},
            {"connector_id": "gsc", "status": "not_connected", "auth_kind": "oauth"},
        ], chat=True),
        today=FIXTURE_TODAY,
    )
    out.append(section(
        f"Opening user turn, a chat · ~{approx_tokens(turn):,} tokens",
        fenced(turn),
    ))
    # The verifier (agents/insights/subagents/verify.py) as a chat runs it:
    # one static prompt, and the per-project block the runner appends to the
    # task it is handed.
    from agents.insights.checks import coverage_block
    from agents.insights.subagents.verify import CHAT_SYSTEM_PROMPT as VERIFY_PROMPT

    coverage = coverage_block({"search_terms", "campaign_performance", "ga4_landing_pages"})
    out.append(section(
        f"Verifier sub-agent · ~{approx_tokens(VERIFY_PROMPT):,} tokens",
        "Its system prompt in a chat, the same for every account. An unattended run's differs "
        "in steps 3 and 4 only: it runs every check it has the data for and finds coverage "
        "by fetching.\n\n" + fenced(VERIFY_PROMPT)
        + f"\n\nAppended to its task in a chat, per project (~{approx_tokens(coverage):,} tokens): which "
        "checks the project's sources can answer, so it stops fetching to find out.\n\n" + fenced(coverage),
    ))
    out.append(render_insights_run())
    return "\n".join(out)


def render_insights_run() -> str:
    """A growth report (agents/insights/artifact_run.py): the run contract in
    place of the brief's, the artifact's plan and data schema in the user
    turn, and the skill the plan tells the agent to read."""
    from agents.artifacts import skill, skill_for
    from agents.insights.prompts.autonomous import RUN_CONTRACT, artifact_plan_block
    from agents.insights.report_templates import SOURCES, STATUS_READY, SourceState, template

    tmpl = template("seo")
    chosen = [
        SourceState(SOURCES["gsc"], STATUS_READY, "northwind.example"),
        SourceState(SOURCES["ga4"], STATUS_READY, "Northwind"),
    ]
    plan = artifact_plan_block(tmpl, chosen, date_from="2026-10-01", date_to="2026-10-30")
    body = skill(skill_for(tmpl.artifact_id))["files"]["SKILL.md"]
    return "\n".join([
        section(
            f"Run contract · ~{approx_tokens(RUN_CONTRACT):,} tokens",
            "Replaces \"Writing the brief\" when the template is an artifact: the layout exists, "
            "and the agent returns the data that fills it.\n\n" + fenced(RUN_CONTRACT),
        ),
        section(
            f"Artifact plan block · ~{approx_tokens(plan):,} tokens",
            "Per project, in the user turn: the artifact, the sources, the skill to read and the data schema.\n\n"
            + fenced(plan),
        ),
        section(
            f"Fill skill, read on demand · ~{approx_tokens(body):,} tokens",
            "What ReadSkill returns for the skill the plan names. Not in any prompt until the agent asks.\n\n"
            + fenced(body),
        ),
    ])


def render_audit() -> str:
    from agents.audit.prompts import build_audit_user_prompt, build_system_prompt
    from agents.audit.schema import CrawlPlan, CrawlResult
    from agents.preferences import UserPreferences

    out = []
    system = build_system_prompt()
    out.append(section(
        f"System prompt · ~{approx_tokens(system):,} tokens",
        fenced(system),
    ))
    # Appended to the system prompt only when the in-depth audit of a project
    # mounts FetchData (agents/audit/v1/runner.mounts_connected_data).
    from agents.audit.prompts import _CONNECTED_DATA_SECTION, _CONNECTED_TOOLS_SECTION

    out.append(section(
        f"In-depth audit addition · ~{approx_tokens(_CONNECTED_DATA_SECTION):,} tokens",
        fenced(_CONNECTED_DATA_SECTION.rstrip()),
    ))
    out.append(section(
        f"Connected MCP servers addition · ~{approx_tokens(_CONNECTED_TOOLS_SECTION):,} tokens",
        "Only when that audit's user connected an MCP server.\n\n" + fenced(_CONNECTED_TOOLS_SECTION.strip()),
    ))
    turn = build_audit_user_prompt(
        CrawlResult(plan=CrawlPlan(root_url="https://northwind.example")),
        _business(),
        UserPreferences(communication_style="executive", report_depth="summary"),
        extra_context=FIXTURE_MEMORY,
        profile=_profile(),
        today=FIXTURE_TODAY,
    )
    # The crawl payload is this run's own data and dwarfs everything shared;
    # cutting it keeps the file about the part a reviewer can act on.
    head, sep, _ = turn.partition("<crawl_data>")
    body = head + (sep and "<crawl_data>\n  … this run's crawl, elided …\n</crawl_data>")
    out.append(section(
        f"Opening user turn · ~{approx_tokens(turn):,} tokens (crawl elided)",
        fenced(body.rstrip()),
    ))
    return "\n".join(out)


def content_chat_difference(unattended: str, mode: str) -> str:
    """A live chat's system prompt, as its difference from the scheduled
    run's. The chat's is cut out of the other by ``agents/content/chat.py``, so
    the difference is everything a reviewer has to read: twice the whole prompt
    would hide it."""

    from agents.content.prompts import build_orchestrator_system_prompt
    from agents.content.schema import ContentBrandContext

    chat = build_orchestrator_system_prompt(
        ContentBrandContext(project_id="00000000-0000-0000-0000-000000000000"), mode, vision=True, chat=True,
    )
    diff = "\n".join(unified_diff(
        unattended.splitlines(), chat.splitlines(), "a scheduled run", "a chat", lineterm="", n=1,
    ))
    return section(
        f"System prompt, a chat · mode={mode} · ~{approx_tokens(chat):,} tokens",
        "What a live chat reads instead. A line taken out for a tool set comes back, word for "
        "word, when the agent loads the set.\n\n" + fenced(diff),
    )


def render_content() -> str:
    from agents.content.prompts import build_orchestrator_system_prompt
    from agents.content.schema import ContentBrandContext

    out = []
    for mode in ("plan_month", "draft_post"):
        # The brand argument is accepted for backwards compatibility and
        # ignored: brand context rides in the first user message, precisely so
        # this prefix stays cache-stable. A stub satisfies the signature.
        system = build_orchestrator_system_prompt(
            ContentBrandContext(project_id="00000000-0000-0000-0000-000000000000"),
            mode,
            vision=True,
        )
        out.append(section(
            f"System prompt · mode={mode} · ~{approx_tokens(system):,} tokens",
            fenced(system),
        ))
        out.append(content_chat_difference(system, mode))
    # A draft for a text channel runs on its own base (agents/content/text_prompts.py).
    from agents.brand.channels import TEXT_PLAYBOOKS, resolve
    for playbook in sorted(TEXT_PLAYBOOKS):
        system = build_orchestrator_system_prompt(
            ContentBrandContext(project_id="00000000-0000-0000-0000-000000000000"),
            "draft_post",
            channel=resolve(playbook),
            vision=True,
        )
        out.append(section(
            f"System prompt · mode=draft_post · channel={playbook} · ~{approx_tokens(system):,} tokens",
            fenced(system),
        ))
    out.append(render_content_clone())
    out.append(render_content_feed())
    return "\n".join(out)


def render_content_feed() -> str:
    """A plan from shipped work (#561) runs on plan_month's system prompt;
    what differs is the opening turn, built on a feed Duct already filtered.
    Synthetic events, so the render is deterministic."""
    from datetime import date

    from agents.content.feed import FeedOptions, build_digest, render_digest
    from agents.content.plan_period import requested_period
    from agents.content.prompts import build_feed_plan_prompt
    from agents.content.schema import ContentBrandContext

    rows = [
        {"kind": "release", "ref": "v1.4.0", "title": "v1.4.0: invoices in two clicks", "state": "release",
         "author": "maker", "url": "https://github.com/acme/app/releases/tag/v1.4.0", "at": "2026-10-06T09:00:00Z"},
        {"kind": "pull_request", "ref": "#412", "title": "feat(invoices): send from the job card",
         "state": "merged", "author": "maker", "url": "https://github.com/acme/app/pull/412",
         "at": "2026-10-05T15:00:00Z"},
        {"kind": "pull_request", "ref": "#413", "title": "chore(ci): cache dependencies", "state": "merged",
         "author": "maker", "url": "https://github.com/acme/app/pull/413", "at": "2026-10-05T12:00:00Z"},
        {"kind": "commit", "ref": "9f1c2d3e4", "title": "Bump httpx from 0.27 to 0.28",
         "author": "dependabot[bot]", "url": "", "at": "2026-10-04T08:00:00Z"},
    ]
    window = (date(2026, 9, 24), date(2026, 10, 7))
    digest = build_digest(FeedOptions(), window, github_rows=rows, duct=[], already=set())
    brand = ContentBrandContext(
        project_id="00000000-0000-0000-0000-000000000000",
        project_name=FIXTURE_BUSINESS["business_name"],
        audience=FIXTURE_BUSINESS["audience_segment"],
    )
    turn = build_feed_plan_prompt(
        brand, feed=render_digest(digest), max_days=2, performance=None,
        period=requested_period(date(2026, 10, 8), 7),
    )
    unattended = build_feed_plan_prompt(
        brand, feed=render_digest(digest), max_days=2, performance=None,
        period=requested_period(date(2026, 10, 8), 7), unattended=True,
    )
    return "\n".join([
        section(
            f"Plan from shipped work: opening user turn (system prompt is mode=plan_month) · "
            f"~{approx_tokens(turn):,} tokens",
            fenced(turn),
        ),
        section(
            f"Plan from shipped work, scheduled (nobody to ask) · ~{approx_tokens(unattended):,} tokens",
            fenced(unattended),
        ),
    ])


def render_content_clone() -> str:
    """A clone (issue #222) runs on draft_post's system prompt; what differs is
    the call that reads the reference and the opening turn built from it."""
    from agents.content.prompts import build_clone_user_prompt, build_reference_diagnosis_prompt
    from agents.content.schema import ContentBrandContext, ContentPillar, ReferenceDiagnosis
    from service.clone_reference import engagement_prior

    post = FIXTURE_REFERENCE_POST
    prior = engagement_prior(post)
    out = []
    diagnosis_prompt = build_reference_diagnosis_prompt(post, prior, images=6)
    out.append(section(
        f"Clone: reference diagnosis (one structured call) · ~{approx_tokens(diagnosis_prompt):,} tokens",
        fenced(diagnosis_prompt),
    ))
    brand = ContentBrandContext(
        project_id="00000000-0000-0000-0000-000000000000",
        project_name=FIXTURE_BUSINESS["business_name"],
        audience=FIXTURE_BUSINESS["audience_segment"],
        pillars=[
            ContentPillar(id="cashflow", name="Getting paid", description="Invoicing, deposits, chasing payment."),
            ContentPillar(id="scheduling", name="Running the week", description="Booking, routing, no-shows."),
        ],
    )
    turn = build_clone_user_prompt(
        brand,
        url=post["web_video_url"],
        post=post,
        prior=prior,
        diagnosis=ReferenceDiagnosis(**FIXTURE_DIAGNOSIS),
    )
    out.append(section(
        f"Clone: opening user turn (system prompt is mode=draft_post) · ~{approx_tokens(turn):,} tokens",
        fenced(turn),
    ))
    return "\n".join(out)


def render_editor() -> str:
    """Editor Studio's two prompts. Not an agent: each is one structured call
    whose whole input is this text, so the recording's words ride in it, fenced."""
    from agents.tools.video.cuts import build_cut_prompt
    from agents.editor.kit import build_kit_prompt
    from agents.tools.video.cut_list import CutLevel

    spoken = (
        "So um today the hook, the quality of the hook is what decides it. "
        "Actually let me show you. Thanks for watching. One more thing before we stop."
    )
    words, at = [], 0
    for i, text in enumerate(spoken.split()):
        at += 1400 if i in (14, 22) else 40
        words.append({"text": text, "startMs": at, "endMs": at + 200})
        at += 200
    out = []
    for level in CutLevel:
        prompt = build_cut_prompt(words, level, 0, len(words))
        out.append(section(f"Cut list · level={level.value} · ~{approx_tokens(prompt):,} tokens", fenced(prompt)))
    kit = build_kit_prompt("Today the quality of the hook is what decides it. Let me show you.", ["0:00 Why the hook decides it"])
    out.append(section(f"Publishing kit · ~{approx_tokens(kit):,} tokens", fenced(kit)))
    return "\n".join(out)


def render_post_ideas() -> str:
    """The Daily brief's one call (#910): a constant system prompt, and a turn
    that carries the project and its week. Synthetic events, so the render is
    deterministic."""
    from datetime import date

    from agents.content.feed import FeedOptions, build_digest
    from agents.content.post_ideas import IDEAS_SYSTEM, build_ideas_turn
    from agents.core.context import format_business_context

    rows = [
        {"kind": "release", "ref": "v1.4.0", "title": "v1.4.0: invoices in two clicks", "state": "release",
         "author": "maker", "url": "https://github.com/acme/app/releases/tag/v1.4.0", "at": "2026-10-06T09:00:00Z"},
        {"kind": "pull_request", "ref": "#412", "title": "feat(invoices): send from the job card",
         "state": "merged", "author": "maker", "url": "https://github.com/acme/app/pull/412",
         "at": "2026-10-05T15:00:00Z", "body": "Why: sending an invoice took six clicks from the job card."},
    ]
    today = date(2026, 10, 7)
    digest = build_digest(FeedOptions(), (date(2026, 10, 1), today), github_rows=rows, duct=[], already=set())
    turn = build_ideas_turn(
        digest, business=format_business_context(FIXTURE_BUSINESS, include_paid=False),
        audience=FIXTURE_BUSINESS["audience_segment"], language="Spanish", today=today,
    )
    return "\n".join([
        section(f"What is worth posting today: system prompt · ~{approx_tokens(IDEAS_SYSTEM):,} tokens", fenced(IDEAS_SYSTEM)),
        section(f"What is worth posting today: user turn · ~{approx_tokens(turn):,} tokens", fenced(turn)),
    ])


RENDERERS = {
    "insights": ("Growth Insights", render_insights),
    "audit_seo": ("SEO Audit", render_audit),
    "tiktok_studio": ("Content Studio", render_content),
}


# ---------------------------------------------------------------------------
# The document
# ---------------------------------------------------------------------------

HEADER = """\
# Agent prompts

**Generated — do not edit.** Run `python backend/scripts/dump_prompts.py` from
the repository root, or `make dump-prompts`. CI regenerates this and fails if
it differs, so a prompt change that skips it cannot merge.

This file exists because a prompt change is otherwise invisible in review. The
Python diff shows a string constant moving; this shows what the model will
actually be told. Read it as the deliverable of a prompt change, not as a
by-product of one.

Everything below is rendered against one fixed fictional operator and project
(see `dump_prompts.py`) so that a diff here is a prompt change and never a
fixture change.

## How a turn is assembled

Per-user and per-project text lives in the **user turn**, never the system
prompt: the system prompt is the cached prefix, and one customer's name in it
gives every account a prefix of its own. Blocks render most-stable first,
because two runs on one project a week apart share the system prompt, and
identical opening blocks extend the cached prefix past it into the turn.

`agents/core/turn.py` holds the order and the reasoning; `agents/registry.py`
holds each agent's `ContextSpec`.
"""


def build_document() -> str:
    from agents.core.turn import BLOCK_ORDER
    from agents.registry import AGENT_REGISTRY

    parts = [HEADER]

    parts.append("\n### Canonical block order\n")
    parts.append("| # | Block | |")
    parts.append("|---|-------|---|")
    for i, tag in enumerate(BLOCK_ORDER, 1):
        note = "most stable" if i == 1 else ("the ask" if tag == "request" else "")
        parts.append(f"| {i} | `<{tag}>` | {note} |")

    parts.append("\n### What each agent declares\n")
    parts.append("| Agent | Turned off |")
    parts.append("|-------|------------|")
    for agent_type, (label, _) in sorted(RENDERERS.items()):
        spec = getattr(AGENT_REGISTRY.get(agent_type), "context", None)
        off = sorted(f"`{f}`" for f in vars(spec) if not getattr(spec, f)) if spec else []
        parts.append(f"| {label} (`{agent_type}`) | {', '.join(off) if off else 'nothing'} |")

    parts.append(render_model_defaults())

    for agent_type, (label, render) in sorted(RENDERERS.items()):
        parts.append(f"\n---\n\n## {label} (`{agent_type}`)\n")
        parts.append(render())

    parts.append("\n---\n\n## Editor Studio (one structured call each, no agent)\n")
    parts.append(render_editor())

    parts.append("\n---\n\n## Daily brief (one structured call a day, no agent)\n")
    parts.append(render_post_ideas())

    return "\n".join(parts).rstrip() + "\n"


def render_model_defaults() -> str:
    """Which model, at what effort, under what limits: settings as prose.

    Anthropic's April 2026 postmortem traced a quality drop to an effort
    default and a caching change, neither of them a prompt, and neither of
    them visible in a diff a reviewer reads as behaviour. Rendered here, a
    lowered effort or a cheaper rung is a line in the pull request like any
    prompt edit, and ``--check`` fails the PR that changes one without it.
    """
    from agents.audit.v1.runner import LIMITS as AUDIT_LIMITS
    from agents.content.v1.runner import LIMITS as CONTENT_LIMITS
    from agents.insights.v1.runner import LIMITS as INSIGHTS_LIMITS
    from agents.models import PRICING, published_window_for, thread_budget_for
    from agents.thinking import support_for
    from agents.tiers import DEFAULT_PROVIDER, JOB_TIER, PROVIDER_TRIPLES, TIER_ORDER

    out = ["\n## Model defaults\n",
           "Generated from `agents/tiers.py`, `agents/thinking.py`, `agents/models.py` and "
           "each runner's `LIMITS`. Effort is what the provider does when Duct sends none.\n",
           "| Job | Tier |", "|-----|------|"]
    out += [f"| `{job.value}` | {tier.value} |" for job, tier in JOB_TIER.items()]

    out += ["", "| Provider | " + " | ".join(t.value.title() for t in TIER_ORDER) + " |",
            "|----------|" + "---|" * len(TIER_ORDER)]
    models = []
    for provider, triple in PROVIDER_TRIPLES.items():
        mark = " (default)" if provider == DEFAULT_PROVIDER else ""
        out.append(f"| {provider.value}{mark} | " + " | ".join(f"`{triple[t].value}`" for t in TIER_ORDER) + " |")
        for tier in TIER_ORDER:
            if triple[tier] not in models:
                models.append(triple[tier])

    out += ["", "| Model | Default effort | Window | Duct budget | $ in / out per M |", "|---|---|---:|---:|---:|"]
    for model in models:
        support = support_for(model)
        price = PRICING.get(model)
        cost = f"{price.input:g} / {price.output:g}" if price else "unpriced"
        window = published_window_for(model)
        out.append(
            f"| `{model.value}` | {support.default if support else 'no dial'} | "
            f"{f'{window:,}' if window else '?'} | {thread_budget_for(model):,} | {cost} |"
        )

    out += ["", "| Agent | Model calls per turn / thread | Tool calls per turn / thread | Prune tool results past |",
            "|---|---|---|---|"]
    for label, limits in (("audit", AUDIT_LIMITS), ("content", CONTENT_LIMITS), ("insights", INSIGHTS_LIMITS)):
        out.append(
            f"| {label} | {limits.model_calls_per_run} / {limits.model_calls_per_thread} | "
            f"{limits.tool_calls_per_run} / {limits.tool_calls_per_thread} | "
            f"{limits.tool_result_prune_trigger:,} tokens, keep {limits.tool_results_kept} |"
        )
    return "\n".join(out)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--check",
        action="store_true",
        help="exit non-zero if the checked-in file is not what this would write",
    )
    args = ap.parse_args()

    rendered = build_document()
    current = OUTPUT.read_text() if OUTPUT.exists() else ""

    if args.check:
        if rendered == current:
            print(f"{OUTPUT.relative_to(REPO_ROOT)} is up to date")
            return 0
        print(
            f"{OUTPUT.relative_to(REPO_ROOT)} is stale — a prompt changed without "
            f"regenerating it.\nRun: make dump-prompts",
            file=sys.stderr,
        )
        return 1

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(rendered)
    print(f"wrote {OUTPUT.relative_to(REPO_ROOT)} ({len(rendered):,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
