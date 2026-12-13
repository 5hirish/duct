"""What a live Content chat is told and given that a scheduled run is not.

A Content session carries about forty tools and a fourteen-thousand-token
prompt, and every model call of every turn read all of it: "make the hook on
slide 3 shorter" paid for the video rules, the image gate, the publishing
rules and the calendar's schema, and then opened with a todo list. The
insights chat had the same problem and the same answer (2026-12-08); this is
that answer for Content, in three parts:

* **Size** (``SIZE_PROTOCOL``): the model decides whether a message is a
  change, a question or a piece of work before it starts, and a change is one
  call, not a project.
* **Tools on demand** (``toolsets_for``, ``toolset_guidance``): the sets most
  turns never touch (pictures, video, publishing, and the writers of the other
  mode) load through ``LoadTools`` (``agents/core/deferred_tools.py``). Each
  set's rules leave the prompt with it and come back when it is loaded.
* **Attached folders** (``_WORDING``): the file tools reach the folders the
  person attached, so the prompt stops saying they never do.

**The rules are moved, not rewritten.** Each set's guidance is cut out of
``ORCHESTRATOR_BASE_PROMPT`` by its own headings, so there is one copy of every
rule and the two cannot drift. **An unattended run reads the base untouched**
(``tests/test_content_chat.py``): the insights brief once fell from three in
four to one in six because a scheduled run shared the chat's new wording, and
nothing in the diff said which sentence did it. A cut or a swap whose text is
not in the prompt exactly once raises when the prompt is built, so an edit to
the base that orphans one is loud.

Domain code: no framework import. The runner hands the names here to
``deferred_tools`` with the tool objects it built.
"""

from __future__ import annotations

from agents.content.schema import ContentTool, RunMode
from agents.core.prompts import toolset_index

TOOLSET_PLAN = "plan"
TOOLSET_POST = "post"
TOOLSET_IMAGES = "images"
TOOLSET_VIDEO = "video"
TOOLSET_PUBLISH = "publish"

_PLAN_TOOLS = (ContentTool.SUBMIT_PLAN, ContentTool.REVISE_PLAN_DAYS)
_SLIDE_TOOLS = (ContentTool.EDIT_SLIDE, ContentTool.RESTORE_SLIDE, ContentTool.RENDER_SLIDE)
_IMAGE_TOOLS = (ContentTool.GENERATE_IMAGE, ContentTool.EDIT_IMAGE, ContentTool.FETCH_SLIDE_CONTEXT)
_VIDEO_TOOLS = (ContentTool.GENERATE_VIDEO, ContentTool.SEE_OPENING)
_PUBLISH_TOOLS = (ContentTool.PUBLISH_POST, ContentTool.MARK_POSTED, ContentTool.LOG_METRICS)


def toolsets_for(mode: RunMode, *, text: bool = False) -> dict[str, tuple[str, ...]]:
    """The sets a chat in this mode loads on request: name to tool names.

    What stays mounted is what the mode's own ordinary turn calls: the plan's
    writers in a plan, the post's in a draft, and in both the readers,
    research, the project's data, memory and the question tool. A tool that
    has to be loaded before its commonest use costs the round trip it saves.
    ``text`` is a draft for a text channel, whose post has no slides.
    """
    if mode == "plan_month":
        sets = {
            TOOLSET_POST: (ContentTool.SUBMIT_POST_DRAFT, *_SLIDE_TOOLS, ContentTool.SUBMIT_ASSESSMENT),
            TOOLSET_IMAGES: _IMAGE_TOOLS,
        }
    else:
        sets = {
            TOOLSET_PLAN: _PLAN_TOOLS,
            TOOLSET_IMAGES: (*_IMAGE_TOOLS, *_SLIDE_TOOLS) if text else _IMAGE_TOOLS,
        }
    sets |= {TOOLSET_VIDEO: _VIDEO_TOOLS, TOOLSET_PUBLISH: _PUBLISH_TOOLS}
    return {name: tuple(str(tool) for tool in tools) for name, tools in sets.items()}


# When to ask for each. Fixed strings: the sets differ by mode and by text or
# visual, which is three cached prefixes, never one per project.
_WHEN: dict[str, str] = {
    TOOLSET_PLAN: (
        "propose a plan, or change days of the one this post belongs to. For when the "
        "person asks about the calendar, not the post."
    ),
    TOOLSET_POST: (
        "write one post, change it, see its slides and have it reviewed. Load it when "
        "the person wants a day drafted, or a post changed, rather than the plan."
    ),
    TOOLSET_IMAGES: (
        "make and edit the pictures. Load it once the person is happy with the words, "
        "or when they ask about a picture."
    ),
    TOOLSET_VIDEO: "make a video post's clip and look at its first two seconds.",
    TOOLSET_PUBLISH: (
        "send a post out, mark one as posted by hand, or pull a post's numbers. Load it "
        "when the person asks to publish or says they posted; every send still waits for "
        "their yes."
    ),
}

_INDEX_FINISH = (
    "when the person asked for a picture, a clip or a post sent, the turn ends with "
    "it made or asked for, not with a sentence saying you will do it. In a long "
    "conversation, load a set again if its rules are no longer in view."
)


SIZE_PROTOCOL = """\
## SIZE THE WORK TO THE MESSAGE

Before you do anything, decide which of three jobs the message is.

A CHANGE says what should be different: "shorter hook on slide 3", "move
Thursday to Friday", "drop the last line", "make it less salesy". Make it with
the one call that makes it, then say in one line what changed. The post or the
plan as it stands is in the message (<working_post>, <working_plan>): work from
that. No todo list, no research, no sub-agent, no new review, no look back
through the libraries or the history, and nothing remembered unless they gave
you a rule to keep.

A QUESTION wants an answer, or options to choose from: "why this hook?", "which
day is weakest?", "give me three other captions". Answer in chat from what you
already have, with one read when the answer is not there. Change nothing.

A PIECE OF WORK is a new plan or a new post, a new angle for one, a batch, a
run of pictures, a clip, or a review they asked for. A session's opening
message is one. The loop below, its todo list, its research and its checks are
written for this job.

When the words fit two, do the smaller and offer the larger in one line. A
change made in ten seconds can be followed by "rethink the whole post"; five
minutes of research nobody asked for cannot be taken back.

"""

# Where the size protocol goes: ahead of the loop it governs, in both bases.
_BEFORE_LOOP = "## TODOS — make your workflow visible\n"

_NO_FILES = "never a way to reach the user's files"


def _files(indent: int) -> str:
    """What replaces ``_NO_FILES``: the same tools reach attached folders."""
    lines = (
        "and the folders the user attached,",
        "when an <attached_folders> block names them: read and",
        "search them under /folders/, save what they ask for there",
        "as new files, and bring a picture or a clip they name",
        "into the post with import_from_folder. None of Duct's own",
        "files are there: what a tool takes is in its description",
    )
    return ("\n" + " " * indent).join(lines)


# A to-do update sent as a response of its own is a model round trip spent
# ticking a box: four of them in one draft, up to fourteen seconds each
# (2026-12-10). What a chat reads instead says where the update rides.
_TICK_WITH_THE_WORK = (
    "An update rides in the response that does the next step or gives your reply,\n"
    "never in a response of its own."
)

# (the sentence the base has, what a chat reads instead). Visual, then text.
_VISUAL_WORDING: tuple[tuple[str, str], ...] = (
    (
        "mark each in_progress / completed as you go. Use the real steps you're doing.",
        f"mark each in_progress / completed as you go. {_TICK_WITH_THE_WORK}\n"
        "Use the real steps you're doing.",
    ),
    (
        "commit. Call fetch_post first to ground the edit on the live slides.",
        "commit. <working_post> in the message is the live post; call\n"
        "     fetch_post only when it is not there.",
    ),
    (f"and drafts; {_NO_FILES}", f"and drafts, {_files(19)}"),
)
_TEXT_WORDING: tuple[tuple[str, str], ...] = (
    (
        "source\", \"write the hook\", \"write the post\" — and mark each in_progress /\ncompleted as you go.",
        "source\", \"write the hook\", \"write the post\" — and mark each in_progress /\ncompleted as you go. "
        f"{_TICK_WITH_THE_WORK}",
    ),
    (
        "an edit, fetch_post first and change only what was asked.",
        "an edit, change only what was asked, starting from <working_post> in\n"
        "   the message (fetch_post only when it is not there).",
    ),
    (f"scratch space, {_NO_FILES}", f"scratch space, {_files(2)}"),
)

# (set, first line of the part, first line after it, what stays in its place).
_VISUAL_PARTS: tuple[tuple[str, str, str, str], ...] = (
    (
        TOOLSET_IMAGES,
        "## IMAGE GENERATION — gated",
        "## IMAGE PROMPT INTEGRITY",
        "## IMAGE GENERATION\n\n"
        "Pictures wait until the user says the writing is good, and are made one at a\n"
        "time with a look from the user between them. Load `images` then: its rules\n"
        "come with it.\n\n",
    ),
    (
        TOOLSET_VIDEO,
        "Making the clip:\n",
        "## SUB-AGENT DISPATCH POLICY",
        "Load `video` to make the clip: how to direct it comes with it.\n\n",
    ),
    (
        TOOLSET_PUBLISH,
        "Publishing:\n  publish_post, mark_posted, log_metrics\n",
        "Tools the person connected (when mounted):",
        "Publishing: load `publish`.\n\n",
    ),
)
# A plan's chat reads the design-slide rules with the post tools; a draft's
# keeps them in its prompt, because styling a slide is its ordinary work.
_DESIGN_PART = (TOOLSET_POST, "DESIGN SLIDES (kind \"design\")", "Writers (each emits an SSE event", "")
_TEXT_PARTS: tuple[tuple[str, str, str, str], ...] = (
    (
        TOOLSET_PUBLISH,
        "## PUBLISHING\n",
        "## SUB-AGENTS",
        "## PUBLISHING\n\n"
        "Never publish unless the user asks. Load `publish` when they do: what goes\n"
        "out, and what they post by hand, comes with it.\n\n",
    ),
)

# What a set says beyond the part cut for it. ``post`` and ``plan`` are the
# other mode's writers: their rules are already in the operating loop.
_LEAD: dict[str, str] = {
    TOOLSET_PLAN: (
        "The plan rules of the operating loop hold: submit_plan is a proposal the person "
        "accepts, changes or rejects, and revise_plan_days changes some days of the plan "
        "there is without re-sending it, each day's date and only the fields that change. "
        "A new plan for a period is better made in its own plan session, where the last "
        "period is reviewed first: say so when that is what they are after."
    ),
    TOOLSET_POST: (
        "The draft rules of the operating loop, the artifact contract and the draft check "
        "hold: write the copy as structured slides, save it with submit_post_draft, check a "
        "new draft before the person reads it. A change to one slide is edit_slide, never "
        "the whole post again; restore_slide puts a slide back as it was; render_slide "
        "shows you the composed slide."
    ),
}
_TEXT_IMAGES = (
    "This post publishes as words alone, so a picture is for the person to use or to turn "
    "it into a visual post: say which before you make one. Make one at a time, show it, and "
    "wait for their answer before the next."
)


def _between(text: str, start: str, end: str) -> str:
    """The part of ``text`` from ``start`` up to ``end``. Each marker must be
    there exactly once, in order."""
    for marker in (start, end):
        if text.count(marker) != 1:
            raise ValueError(f"content chat: expected one {marker[:48]!r} in the prompt, found {text.count(marker)}")
    a, b = text.index(start), text.index(end)
    if b <= a:
        raise ValueError(f"content chat: {end[:48]!r} comes before {start[:48]!r}")
    return text[a:b]


def _parts(mode: RunMode, *, text: bool) -> tuple[tuple[str, str, str, str], ...]:
    if text:
        return _TEXT_PARTS
    return (*_VISUAL_PARTS, _DESIGN_PART) if mode == "plan_month" else _VISUAL_PARTS


def toolset_guidance(base: str, mode: RunMode, *, text: bool = False, visual_base: str = "") -> dict[str, str]:
    """What LoadTools answers for each set: its lead, then the part of ``base``
    that was cut for it. ``visual_base`` is where a text draft's video rules
    come from; its own base has none."""
    cut = {name: _between(base, start, end).strip() for name, start, end, _left in _parts(mode, text=text)}
    if text:
        cut[TOOLSET_IMAGES] = _TEXT_IMAGES
        if visual_base:
            cut[TOOLSET_VIDEO] = next(
                _between(visual_base, start, end).strip()
                for name, start, end, _left in _VISUAL_PARTS if name == TOOLSET_VIDEO
            )
    return {
        name: "\n\n".join(part for part in (_LEAD.get(name, ""), cut.get(name, "")) if part)
        for name in toolsets_for(mode, text=text)
    }


def chat_base(base: str, mode: RunMode, *, text: bool = False) -> str:
    """``base`` as a live chat reads it: sized, with the deferred sets' rules
    out and their index in."""
    for _name, start, end, left in _parts(mode, text=text):
        base = base.replace(_between(base, start, end), left)
    for old, new in (
        (_BEFORE_LOOP, SIZE_PROTOCOL + _BEFORE_LOOP),
        *(_TEXT_WORDING if text else _VISUAL_WORDING),
    ):
        if base.count(old) != 1:
            raise ValueError(f"content chat: expected one {old[:48]!r} in the prompt, found {base.count(old)}")
        base = base.replace(old, new)
    index = toolset_index({name: _WHEN[name] for name in toolsets_for(mode, text=text)}, finish=_INDEX_FINISH)
    return f"{base.rstrip()}\n\n{index}\n"


__all__ = ["SIZE_PROTOCOL", "chat_base", "toolset_guidance", "toolsets_for"]
