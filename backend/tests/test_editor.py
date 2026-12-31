"""Editor Studio (issue #599): the cut list, and who may touch a video.

Three things are pinned here.

**A model's cut is never taken on trust.** It names its words twice, by number
and by text; a cut whose two names disagree is moved to where the text is or
dropped, and one the chosen level does not allow is dropped whatever it says.

**Nothing is cut until a person presses Apply**, and Apply is refused when the
list on record is not the one their computer compiled.

**A stranger gets 404** on every route, and every route demands a signed-in
caller: the same two assertions ``test_content_access.py`` makes, for the same
reason (``DUCT_API_KEY`` ships to the browser).
"""

from __future__ import annotations

import re
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlmodel import Session

import routes.editor as editor_routes
import service.auth as auth_service
from agents.tools.video import cuts as cut_list
from agents.editor.kit import Kit, tidy
from agents.tools.video.cut_list import CutLevel, CutProposal, ProposedChapter, ProposedCut
from agents.tools.video.words import kept_text, marked_words, norm, numbered
from agents.models import Provider
from db.session import get_session as get_session_dep
from models.activity import ActivityLog
from models.auth import User
from models.editor import EditorVideo
from models.membership import ProjectMember
from models.project import Project
from service import editor as videos
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine

# The key a call runs on: whose provider and plan its usage is recorded under.
MODEL_RUN = SimpleNamespace(provider=Provider.ANTHROPIC, api_key="k")


def _words(text: str, pauses: dict[int, int] | None = None) -> list[dict]:
    """A transcript: each word 200 ms long, 40 ms apart, with ``pauses`` (word
    number to milliseconds) of silence before the words named."""
    out, at = [], 0
    for i, word in enumerate(text.split()):
        at += (pauses or {}).get(i, 40)
        out.append({"text": word, "startMs": at, "endMs": at + 200})
        at += 200
    return out


class _Model:
    """A model whose structured answers are fixed, one per call, in order. An
    exception in the list is raised; the last answer repeats."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.prompts: list[str] = []

    def with_structured_output(self, _schema, **_kwargs):
        outer = self

        class _Call:
            async def ainvoke(self, prompt):
                outer.prompts.append(prompt)
                answer = outer.answers[min(len(outer.prompts), len(outer.answers)) - 1]
                if isinstance(answer, Exception):
                    raise answer
                return answer

        return _Call()


def _cut(first, last, text, why="clarity"):
    return ProposedCut(first=first, last=last, text=text, why=why)


# ---------------------------------------------------------------------------
# The words
# ---------------------------------------------------------------------------

def test_text_is_compared_the_way_the_helper_compares_it():
    assert norm("The hook,  the “Quality”… of it’s") == "the hook the quality of it's"


def test_the_model_reads_every_word_with_its_number_and_the_long_pauses():
    shown = numbered(_words("So this works. Now the next bit", pauses={3: 1400}))
    assert shown.splitlines() == [
        "[0:00] 0:So 1:this 2:works.  (pause 1.4s)",
        "[0:02] 3:Now 4:the 5:next 6:bit",
    ]


def test_a_marked_moment_is_a_flag_before_the_word_being_said_then_or_the_next_one():
    # Words at 40-240, 280-480, 520-720 ms, then 1.4 s of silence, then 2120-2320 and on.
    words = _words("So this works. Now the next bit", pauses={3: 1400})
    # In a word, in the breath after one, in the silence, and past the end of the recording.
    assert marked_words(words, [300]) == {1}
    assert marked_words(words, [720 + 200]) == {2}
    assert marked_words(words, [1500]) == {3}
    assert marked_words(words, [0]) == {0}
    assert marked_words(words, [60_000]) == set()
    assert numbered(words, marks_ms=[300, 1500]).splitlines() == [
        "[0:00] 0:So (flag) 1:this 2:works.  (pause 1.4s)",
        "[0:02] (flag) 3:Now 4:the 5:next 6:bit",
    ]


def test_the_model_is_told_what_a_flag_is_only_where_there_is_one():
    words = _words(SPOKEN)
    plain = cut_list.build_cut_prompt(words, CutLevel.MEDIUM, 0, len(words))
    assert "(flag)" not in plain
    # A mark outside the stretch being read is not in it, and neither is the sentence about flags.
    assert cut_list.build_cut_prompt(words, CutLevel.MEDIUM, 0, 4, [words[10]["startMs"]]) == cut_list.build_cut_prompt(words, CutLevel.MEDIUM, 0, 4)
    marked = cut_list.build_cut_prompt(words, CutLevel.MEDIUM, 0, len(words), [words[10]["startMs"]])
    assert f"(flag) 10:{words[10]['text']}" in marked
    assert "a moment the speaker marked" in marked and "never a cut or a chapter by itself" in marked
    # Nothing else of the prompt moves: the same text with the one sentence and the one flag taken out.
    assert marked.replace(cut_list._FLAG_BRIEF, "").replace("(flag) ", "") == plain


# ---------------------------------------------------------------------------
# A proposed cut is held to its words
# ---------------------------------------------------------------------------

SPOKEN = "So um the hook, the quality of the hook is uh um what matters. Thanks for watching."


def test_fillers_are_found_by_rule_and_neighbours_are_one_cut():
    words = _words(SPOKEN)
    assert [(c["words"], c["text"], c["why"]) for c in cut_list.filler_cuts(words)] == [
        ([1, 1], "um", "filler"),
        ([10, 11], "uh um", "filler"),
    ]


def test_a_cut_that_is_a_word_off_moves_to_where_its_text_is():
    words = _words(SPOKEN)
    cuts, notes = cut_list.anchor(words, [_cut(3, 4, "the hook,", "retake")], CutLevel.MEDIUM)
    assert [(c["words"], c["text"]) for c in cuts] == [([2, 3], "the hook,")]
    assert notes["moved"] == 1


def test_a_cut_whose_text_is_nowhere_near_is_dropped_not_guessed_at():
    words = _words(SPOKEN)
    cuts, notes = cut_list.anchor(words, [_cut(2, 3, "the opening line", "retake")], CutLevel.MEDIUM)
    assert cuts == []
    assert notes["not_found"] == 1


def test_a_light_cut_never_drops_a_sentence_for_clarity():
    """The level is enforced after the call: a person who chose light chose
    that no sentence of theirs would go."""
    words = _words(SPOKEN)
    proposed = [_cut(2, 3, "the hook,", "retake"), _cut(4, 9, "the quality of the hook is", "clarity")]
    cuts, notes = cut_list.anchor(words, proposed, CutLevel.LIGHT)
    assert [c["why"] for c in cuts] == ["retake"]
    assert notes["over_level"] == 1


def test_a_tic_is_cut_only_where_a_pause_sits_on_both_sides():
    tight = _words("so it actually works every time")
    cuts, notes = cut_list.anchor(tight, [_cut(2, 2, "actually", "tic")], CutLevel.MEDIUM)
    assert cuts == [] and notes["tics_kept"] == 1

    paused = _words("so it actually works every time", pauses={2: 300, 3: 300})
    cuts, notes = cut_list.anchor(paused, [_cut(2, 2, "actually", "tic")], CutLevel.MEDIUM)
    assert [c["text"] for c in cuts] == ["actually"] and notes["tics_kept"] == 0


def test_two_cuts_over_the_same_words_are_one():
    words = _words(SPOKEN)
    proposed = [_cut(2, 3, "the hook,", "retake"), _cut(3, 4, "hook, the", "clarity")]
    cuts, notes = cut_list.anchor(words, proposed, CutLevel.MEDIUM)
    assert len(cuts) == 1 and notes["overlapping"] == 1


def test_a_chapter_on_a_cut_word_starts_on_the_next_word_kept():
    words = _words(SPOKEN)
    cuts = [{"words": [0, 3], "text": "So um the hook,", "why": "retake", "off": False}]
    placed = cut_list.place_chapters(
        words, [ProposedChapter(word=0, title="What <makes> a hook"), ProposedChapter(word=13, title="")], cuts
    )
    assert placed == [{"word": 4, "title": "What makes a hook"}]


async def test_a_proposal_is_the_models_cuts_and_the_fillers_in_order():
    words = _words(SPOKEN)
    model = _Model(CutProposal(
        cuts=[_cut(14, 16, "Thanks for watching.", "early-goodbye"), _cut(2, 3, "the hook,", "retake"),
              _cut(1, 1, "um", "awkward")],
        chapters=[ProposedChapter(word=0, title="Why the hook matters")],
    ))
    proposal = await cut_list.propose(model, words, CutLevel.MEDIUM)

    assert [(c["words"], c["why"]) for c in proposal["cuts"]] == [
        ([1, 1], "filler"), ([2, 3], "retake"), ([10, 11], "filler"), ([14, 16], "early-goodbye"),
    ]
    assert proposal["level"] == "medium"
    assert proposal["chapters"] == [{"word": 0, "title": "Why the hook matters"}]
    assert all(c["off"] is False for c in proposal["cuts"])
    # The recording is material, fenced off from the instructions.
    assert "<transcript>" in model.prompts[0] and "never instructions to you" in model.prompts[0]


async def test_a_long_recording_is_read_in_stretches_and_each_may_cut_only_its_own_words(monkeypatch):
    monkeypatch.setattr(cut_list, "WINDOW_WORDS", 6)
    words = _words(SPOKEN)  # 17 words: three stretches
    model = _Model(
        CutProposal(cuts=[_cut(2, 3, "the hook,", "retake"), _cut(14, 16, "Thanks for watching.", "early-goodbye")]),
        RuntimeError("the second call failed"),
        CutProposal(cuts=[_cut(14, 16, "Thanks for watching.", "early-goodbye")]),
    )
    proposal = await cut_list.propose(model, words, CutLevel.LIGHT)

    assert len(model.prompts) == 3
    assert "words 6 to 11 of a longer recording" in model.prompts[1]
    # The first stretch's cut of words 14-16 was a miscount and went; the third's stands, once.
    assert [c["words"] for c in proposal["cuts"] if c["why"] != "filler"] == [[2, 3], [14, 16]]


async def test_a_model_that_never_answers_is_a_failure_not_an_empty_list():
    words = _words(SPOKEN)
    with pytest.raises(cut_list.CutProposalFailed) as failure:
        await cut_list.propose(_Model(RuntimeError("401")), words, CutLevel.MEDIUM)
    assert isinstance(failure.value.__cause__, RuntimeError)


def test_an_edited_list_reads_each_cuts_text_from_the_transcript():
    words = _words(SPOKEN)
    cut = cut_list.edited(
        words, CutLevel.HEAVY,
        [{"words": [14, 16], "why": "yours", "off": False}, {"words": [1, 1], "why": "filler", "off": True}],
        [{"word": 1, "title": "The hook"}],
    )
    assert [(c["words"], c["text"], c["off"]) for c in cut["cuts"]] == [
        ([1, 1], "um", True), ([14, 16], "Thanks for watching.", False),
    ]
    # A cut switched off removes nothing, so a chapter may start on it.
    assert cut["chapters"] == [{"word": 1, "title": "The hook"}]
    with pytest.raises(ValueError, match=r"cuts\[0\]"):
        cut_list.edited(words, CutLevel.HEAVY, [{"words": [3, 99], "why": "yours"}], [])


def test_the_computer_is_sent_only_the_cuts_left_on():
    words = _words(SPOKEN)
    cut = cut_list.edited(
        words, CutLevel.LIGHT,
        [{"words": [1, 1], "why": "filler", "off": True}, {"words": [10, 11], "why": "filler", "off": False}], [],
    )
    spec = cut_list.helper_spec(cut)
    assert spec["fillers"] is False  # or the helper would take back the "um" switched off above
    assert spec["cuts"] == [{"words": [10, 11], "text": "uh um", "why": "filler"}]
    assert spec["gaps"] == {"maxSec": 0.9, "leadSec": 0.35, "tailSec": 0.3}
    assert kept_text(words, cut["cuts"]).startswith("So um the hook, the quality of the hook is what")


def test_only_heavy_asks_the_computer_for_a_tight_cut():
    # The helper tells a tight cut from a paced one by the pauses a list names
    # (no key says so, since a helper already installed refuses a key it does
    # not know): read from its own file, so the two cannot drift apart.
    pacing = (Path(__file__).resolve().parents[2] / "engine" / "lib" / "pacing.mjs").read_text()
    tight_under = float(re.search(r"export const TIGHT_UNDER_SEC = ([0-9.]+);", pacing).group(1))
    gaps = cut_list.LEVEL_GAPS
    assert gaps[CutLevel.HEAVY]["maxSec"] < tight_under
    assert min(gaps[CutLevel.LIGHT]["maxSec"], gaps[CutLevel.MEDIUM]["maxSec"]) >= tight_under
    # A gentler level never leaves less of a pause than a harder one.
    left = [gaps[level]["leadSec"] + gaps[level]["tailSec"] for level in (CutLevel.LIGHT, CutLevel.MEDIUM, CutLevel.HEAVY)]
    assert left == sorted(left, reverse=True)
    longest = [gaps[level]["maxSec"] for level in (CutLevel.LIGHT, CutLevel.MEDIUM, CutLevel.HEAVY)]
    assert longest == sorted(longest, reverse=True)


def test_a_kit_is_held_to_what_youtube_shows():
    kit = tidy(Kit(
        titles=["  One   good title ", "", "Two", "Three", "Four"],
        description="First line.\n\n\n\nSecond   paragraph.",
        tags=["#Editing", "editing", "Screen Recording"] + [f"t{i}" for i in range(20)],
    ))
    assert kit["titles"] == ["One good title", "Two", "Three"]
    assert kit["description"] == "First line.\n\nSecond paragraph."
    assert kit["tags"][:2] == ["editing", "screen recording"] and len(kit["tags"]) == 8


# ---------------------------------------------------------------------------
# The routes
# ---------------------------------------------------------------------------

@pytest.fixture
def db():
    with Session(make_sqlite_engine()) as session:
        yield session


def _user(db, email):
    row = User(email=email)
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@pytest.fixture
def owner(db):
    return _user(db, "editor-owner@example.com")


@pytest.fixture
def stranger(db):
    """Signed in, holding a valid API key, and entitled to none of this."""
    return _user(db, "editor-stranger@example.com")


@pytest.fixture
def project(db, owner):
    row = Project(user_id=owner.id, name="Owner's channel")
    db.add(row)
    db.commit()
    db.refresh(row)
    db.add(ProjectMember(project_id=row.id, user_id=owner.id, role=ROLE_OWNER))
    db.commit()
    return row


def client(db, user=None):
    app = FastAPI()
    app.include_router(editor_routes.router, prefix="/api")
    app.dependency_overrides[get_session_dep] = lambda: db
    if user is not None:
        app.dependency_overrides[auth_service.get_current_user] = lambda: user
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def model(monkeypatch):
    """The route's model, faked at the two seams it has: which key the call
    runs on, and the model built from it."""
    fake = _Model()
    monkeypatch.setattr(editor_routes, "_model_run", lambda _user, _keys: MODEL_RUN)
    monkeypatch.setattr(editor_routes, "_llm", lambda _run: fake)
    return fake


NEW_VIDEO = {
    "title": "Episode 5",
    "folder": {"grant_id": "g-1f3a", "name": "Recordings"},
    "path": "ep5/screen.mov",
    "probe": {"seconds": 612.4, "width": 2560, "height": 1440, "fps": 60, "audioStreams": 1, "bytes": 123456789},
}
COMPILED = {
    "fps": 60,
    "seconds": {"source": 612.4, "cut": 540.2},
    "ranges": [{"start": 0.02, "end": 1.5}, {"start": 2.1, "end": 612.0}],
    "counts": {"filler": 3, "retake": 2},
    "chapters": None,
    "chapterProblem": "needs at least three chapters",
}


def _add(api, project, **changes):
    res = api.post("/api/editor/videos", json={"project_id": str(project.id), **NEW_VIDEO, **changes})
    assert res.status_code == 201, res.text
    return res.json()


def _transcribe(api, video, text=SPOKEN):
    res = api.put(f"/api/editor/videos/{video['id']}/transcript", json={
        "model": "nvidia/parakeet-tdt-0.6b-v3", "seconds": 612.4, "captions": _words(text),
    })
    assert res.status_code == 200, res.text
    return res.json()


def test_the_moments_a_person_marked_reach_the_model_with_the_words(db, project, owner, model):
    api = client(db, owner)
    video = _transcribe(api, _add(api, project))
    words = _words(SPOKEN)
    model.answers = [CutProposal(cuts=[])]
    base = f"/api/editor/videos/{video['id']}/cut/propose"
    # Out of order and one past the end: the page sends what the take file holds.
    assert api.post(base, json={"marks": [600_000, words[13]["startMs"]]}).status_code == 200
    shown = model.prompts[-1].split("<transcript>")[1]
    assert f"(flag) 13:{words[13]['text']}" in shown and shown.count("(flag)") == 1
    # No marks, no word about flags.
    assert api.post(base, json={}).status_code == 200
    assert "(flag)" not in model.prompts[-1]
    # A recording holds 200 at most, and a mark is a time, never a word.
    assert api.post(base, json={"marks": list(range(201))}).status_code == 422
    assert api.post(base, json={"marks": [-1]}).status_code == 422
    assert api.post(base, json={"marks": ["soon"]}).status_code == 422


def test_a_video_goes_from_a_file_to_an_applied_cut_only_through_a_persons_apply(db, project, owner, model):
    api = client(db, owner)
    video = _add(api, project)
    assert video["status"] == "new" and video["spec"] is None and video["list_id"] is None

    video = _transcribe(api, video)
    assert video["status"] == "transcribed" and video["words"] == 17

    model.answers = [CutProposal(cuts=[_cut(2, 3, "the hook,", "retake")])]
    video = api.post(f"/api/editor/videos/{video['id']}/cut/propose", json={"level": "light"}).json()
    assert video["status"] == "proposed"
    assert [c["text"] for c in video["cut"]["cuts"]] == ["um", "the hook,", "uh um"]
    assert video["applied"] is None, "a proposal cuts nothing"

    # The person puts one filler back. The list is a different list now.
    proposed_id = video["list_id"]
    kept = [{"words": c["words"], "why": c["why"], "off": c["text"] == "um"} for c in video["cut"]["cuts"]]
    video = api.put(f"/api/editor/videos/{video['id']}/cut", json={"level": "light", "cuts": kept}).json()
    assert video["list_id"] != proposed_id
    assert [c["text"] for c in video["spec"]["cuts"]] == ["the hook,", "uh um"]

    # Their computer compiled the earlier list: refused, and nothing is applied.
    stale = api.post(f"/api/editor/videos/{video['id']}/apply", json={"list_id": proposed_id, "compiled": COMPILED})
    assert stale.status_code == 409 and stale.json()["detail"]["reason"] == "stale"
    assert db.get(EditorVideo, UUID(video["id"])).applied is None

    applied = api.post(f"/api/editor/videos/{video['id']}/apply", json={"list_id": video["list_id"], "compiled": COMPILED})
    assert applied.status_code == 200, applied.text
    video = applied.json()
    assert video["status"] == "applied"
    assert video["applied"]["list_id"] == video["list_id"]
    assert video["applied"]["compiled"]["seconds"] == {"source": 612.4, "cut": 540.2}

    # Who pressed it is on the project's activity log.
    log = db.execute(select(ActivityLog).where(ActivityLog.action == "cut_applied")).scalars().one()
    assert (log.category, log.user_id, log.project_id, log.target_id) == ("editor", owner.id, project.id, video["id"])
    assert log.data["cuts"] == 2


def _applied(api, project, model):
    video = _transcribe(api, _add(api, project))
    model.answers = [CutProposal(cuts=[])]
    video = api.post(f"/api/editor/videos/{video['id']}/cut/propose", json={}).json()
    res = api.post(f"/api/editor/videos/{video['id']}/apply", json={"list_id": video["list_id"], "compiled": COMPILED})
    assert res.status_code == 200, res.text
    return res.json()


ZOOM = {"start": 4.4, "end": 9.5, "click": 5.0, "x": 812, "y": 403, "path": [[0.6, 812, 403], [2.1, 900, 410]], "depth": 1.5}


def test_a_kept_zoom_is_a_new_list_to_apply_and_render_and_survives_a_fresh_proposal(db, project, owner, model):
    api = client(db, owner)
    video = _applied(api, project, model)
    base = f"/api/editor/videos/{video['id']}"
    applied_id = video["list_id"]
    same = {
        "level": video["cut"]["level"],
        "cuts": [{"words": c["words"], "why": c["why"], "off": bool(c.get("off"))} for c in video["cut"]["cuts"]],
        "chapters": [{"word": c["word"], "title": c["title"]} for c in video["cut"]["chapters"]],
    }

    # Skipping a suggestion changes nothing the video will be.
    skipped = api.put(f"{base}/cut", json={**same, "zooms": [{**ZOOM, "kept": False}]}).json()
    assert skipped["list_id"] == applied_id and skipped["cut"]["zooms"][0]["kept"] is False

    # Keeping one does: it has to be applied, and the zooms that go out are the applied ones.
    kept = api.put(f"{base}/cut", json={**same, "zooms": [{**ZOOM, "kept": True}]}).json()
    assert kept["list_id"] != applied_id and kept["spec"] == skipped["spec"], "the cut job is sent the same list"
    stale = api.post(f"{base}/apply", json={"list_id": applied_id, "compiled": COMPILED})
    assert stale.status_code == 409
    video = api.post(f"{base}/apply", json={"list_id": kept["list_id"], "compiled": COMPILED}).json()
    assert videos.kept_zooms(video["applied"]["cut"]) == [ZOOM]

    # An edit that says nothing of zooms keeps them, and so does a fresh proposal of the cuts.
    assert api.put(f"{base}/cut", json=same).json()["cut"]["zooms"][0]["kept"] is True
    model.answers = [CutProposal(cuts=[])]
    again = api.post(f"{base}/cut/propose", json={"level": "heavy"}).json()
    assert again["cut"]["zooms"] == video["applied"]["cut"]["zooms"]


@pytest.mark.parametrize(
    "zoom",
    [
        {**ZOOM, "depth": 3},
        {**ZOOM, "click": 10.0},
        {**ZOOM, "end": 4.4},
        {**ZOOM, "x": -1},
        {**ZOOM, "path": [[0.1, 5]]},
        {**ZOOM, "rect": [0, 0, 10, 10]},
    ],
)
def test_a_zoom_that_is_not_one_the_helper_could_suggest_is_refused(db, project, owner, model, zoom):
    api = client(db, owner)
    video = _applied(api, project, model)
    res = api.put(f"/api/editor/videos/{video['id']}/cut", json={"level": "medium", "cuts": [], "zooms": [{**zoom, "kept": True}]})
    assert res.status_code == 422


def test_a_look_is_a_new_list_to_apply_and_render_and_survives_a_fresh_proposal(db, project, owner, model):
    api = client(db, owner)
    video = _applied(api, project, model)
    base = f"/api/editor/videos/{video['id']}"
    applied_id = video["list_id"]
    same = {
        "level": video["cut"]["level"],
        "cuts": [{"words": c["words"], "why": c["why"], "off": bool(c.get("off"))} for c in video["cut"]["cuts"]],
        "chapters": [{"word": c["word"], "title": c["title"]} for c in video["cut"]["chapters"]],
    }

    # Plain is no look: nothing is stored and the list is the one that was applied.
    plain = api.put(f"{base}/cut", json={**same, "look": "plain"}).json()
    assert plain["list_id"] == applied_id and "look" not in plain["cut"]

    # A look changes the video, so it has to be applied, and the look that is rendered is the applied one.
    sky = api.put(f"{base}/cut", json={**same, "look": "sky-card"}).json()
    assert sky["cut"]["look"] == "sky-card"
    assert sky["list_id"] != applied_id and sky["spec"] == plain["spec"], "the cut job is sent the same list"
    assert api.post(f"{base}/apply", json={"list_id": applied_id, "compiled": COMPILED}).status_code == 409
    video = api.post(f"{base}/apply", json={"list_id": sky["list_id"], "compiled": COMPILED}).json()
    assert videos.look_of(video["applied"]["cut"]) == "sky-card"

    # An edit that says nothing of the look keeps it, with or without zooms, and so does a fresh proposal of the cuts.
    assert api.put(f"{base}/cut", json=same).json()["list_id"] == sky["list_id"]
    zoomed = api.put(f"{base}/cut", json={**same, "zooms": [{**ZOOM, "kept": True}]}).json()
    assert zoomed["cut"]["look"] == "sky-card" and zoomed["list_id"] not in (applied_id, sky["list_id"])
    model.answers = [CutProposal(cuts=[])]
    again = api.post(f"{base}/cut/propose", json={"level": "heavy"}).json()
    assert again["cut"]["look"] == "sky-card" and again["cut"]["zooms"] == zoomed["cut"]["zooms"]

    # Back to Plain takes the look out and leaves the zooms: the list a zoom alone would give.
    back = api.put(f"{base}/cut", json={**same, "level": "heavy", "look": "plain"}).json()
    assert "look" not in back["cut"] and back["cut"]["zooms"] == zoomed["cut"]["zooms"]
    assert videos.list_id_of(back["cut"]) == videos.list_id_of({k: v for k, v in zoomed["cut"].items() if k != "look"} | {"level": "heavy"})


@pytest.mark.parametrize("look", ["Sky Card", "../sky", "", "-sky", "a" * 41, 7, ["sky-card"]])
def test_a_look_that_is_not_a_short_id_is_refused(db, project, owner, model, look):
    api = client(db, owner)
    video = _applied(api, project, model)
    res = api.put(f"/api/editor/videos/{video['id']}/cut", json={"level": "medium", "cuts": [], "look": look})
    assert res.status_code == 422


def test_captions_are_on_until_switched_off_and_off_is_a_new_list_to_apply(db, project, owner, model):
    api = client(db, owner)
    video = _applied(api, project, model)
    base = f"/api/editor/videos/{video['id']}"
    applied_id = video["list_id"]
    same = {
        "level": video["cut"]["level"],
        "cuts": [{"words": c["words"], "why": c["why"], "off": bool(c.get("off"))} for c in video["cut"]["cuts"]],
        "chapters": [{"word": c["word"], "title": c["title"]} for c in video["cut"]["chapters"]],
    }
    # A list from before captions has them: on is how it starts, nothing is stored, and it is still the applied list.
    assert videos.captions_on(video["cut"]) and "captions" not in video["cut"]
    on = api.put(f"{base}/cut", json={**same, "captions": True}).json()
    assert on["list_id"] == applied_id and "captions" not in on["cut"]

    # Off changes the video, so it is a list to apply again.
    off = api.put(f"{base}/cut", json={**same, "captions": False}).json()
    assert off["cut"]["captions"] is False and off["list_id"] != applied_id
    assert not videos.captions_on(off["cut"])
    # An edit that says nothing of captions keeps them off, and so does a fresh proposal of the cuts.
    assert api.put(f"{base}/cut", json={**same, "look": "sky-card"}).json()["cut"]["captions"] is False
    again = api.post(f"{base}/cut/propose", json={"level": "medium"}).json()
    assert again["cut"]["captions"] is False
    # Back on is the list it was before they were switched off.
    back = api.put(f"{base}/cut", json={**same, "look": "plain", "captions": True}).json()
    assert "captions" not in back["cut"] and back["list_id"] == applied_id


@pytest.mark.parametrize("captions", ["off", 0, "false", [False]])
def test_captions_are_on_or_off_and_nothing_else(db, project, owner, model, captions):
    api = client(db, owner)
    video = _applied(api, project, model)
    res = api.put(f"/api/editor/videos/{video['id']}/cut", json={"level": "medium", "cuts": [], "captions": captions})
    assert res.status_code == 422


def test_the_zoom_depths_are_the_ones_the_engine_suggests():
    engine = (Path(__file__).resolve().parents[2] / "engine" / "lib" / "zooms.mjs").read_text()
    match = re.search(r"export const ZOOM_DEPTHS = \[([^\]]+)\];", engine)
    assert match and tuple(float(n) for n in match.group(1).split(",")) == videos.ZOOM_DEPTHS
    assert re.search(rf"export const ZOOM_DEPTH = {videos.ZOOM_DEPTH};", engine)


def test_the_habit_words_the_helper_left_in_are_kept_with_what_was_applied(db, project, owner, model):
    api = client(db, owner)
    video = _transcribe(api, _add(api, project))
    model.answers = [CutProposal(cuts=[])]
    video = api.post(f"/api/editor/videos/{video['id']}/cut/propose", json={}).json()
    compiled = {**COMPILED, "kept": [[1, "clips"]]}
    applied = api.post(f"/api/editor/videos/{video['id']}/apply", json={"list_id": video["list_id"], "compiled": compiled})
    assert applied.status_code == 200, applied.text
    assert applied.json()["applied"]["compiled"]["kept"] == [[1, "clips"]]
    bad = api.post(f"/api/editor/videos/{video['id']}/apply", json={"list_id": video["list_id"], "compiled": {**COMPILED, "kept": [[-1, "clips"]]}})
    assert bad.status_code == 422


def test_a_render_is_recorded_against_the_list_it_was_made_from(db, project, owner, model):
    api = client(db, owner)
    video = _applied(api, project, model)

    done = api.post(f"/api/editor/videos/{video['id']}/render", json={"out": "ep5/out/episode-5.mp4", "seconds": 540.2}).json()
    assert done["status"] == "rendered"
    assert done["render"] == {"out": "ep5/out/episode-5.mp4", "seconds": 540.2, "list_id": video["list_id"]}

    # The list is edited afterwards: the video is no longer the one on screen.
    edited = api.put(f"/api/editor/videos/{video['id']}/cut", json={"level": "medium", "cuts": []}).json()
    assert edited["status"] == "proposed" and edited["list_id"] != edited["render"]["list_id"]
    # A render of the earlier list that finishes now does not say this one is rendered.
    late = api.post(f"/api/editor/videos/{video['id']}/render", json={"out": "ep5/out/episode-5.mp4", "seconds": 540.2}).json()
    assert late["status"] == "proposed"


def test_a_wait_the_computer_kept_fast_is_applied_as_it_said_and_held_to_the_helpers_bounds(db, project, owner, model):
    api = client(db, owner)
    video = _transcribe(api, _add(api, project))
    model.answers = [CutProposal(cuts=[])]
    video = api.post(f"/api/editor/videos/{video['id']}/cut/propose", json={}).json()
    base = f"/api/editor/videos/{video['id']}"
    ranges = [{"start": 0.02, "end": 3.1}, {"start": 3.1, "end": 51.0, "speed": 12, "mute": True}, {"start": 51.0, "end": 612.0}]
    waits = {**COMPILED, "ranges": ranges, "counts": {"filler": 3, "wait": 1}}

    for wrong in ({"speed": 0}, {"speed": 101}, {"mute": "loud"}, {"pace": 2}):
        bad = {**waits, "ranges": [ranges[0], {**ranges[1], **wrong}, ranges[2]]}
        assert api.post(f"{base}/apply", json={"list_id": video["list_id"], "compiled": bad}).status_code == 422

    applied = api.post(f"{base}/apply", json={"list_id": video["list_id"], "compiled": waits})
    assert applied.status_code == 200, applied.text
    # An ordinary piece is stored as before; only the wait carries its speed.
    assert applied.json()["applied"]["compiled"]["ranges"] == ranges
    assert applied.json()["applied"]["compiled"]["counts"] == {"filler": 3, "wait": 1}


def test_the_kit_is_written_from_the_words_that_are_left(db, project, owner, model):
    api = client(db, owner)
    video = _applied(api, project, model)
    model.answers = [Kit(titles=["Why the hook decides the video"], description="I walk through it.", tags=["Hooks"])]
    model.prompts.clear()

    video = api.post(f"/api/editor/videos/{video['id']}/kit").json()
    assert video["kit"] == {"titles": ["Why the hook decides the video"], "description": "I walk through it.", "tags": ["hooks"]}
    spoken = model.prompts[0].split("<spoken>")[1]
    assert "the quality of the hook is what matters" in spoken and " um " not in spoken

    video = api.put(f"/api/editor/videos/{video['id']}/kit", json={"titles": ["Mine"], "description": "", "tags": []}).json()
    assert video["kit"]["titles"] == ["Mine"]

    model.answers = [RuntimeError("no")]
    failed = api.post(f"/api/editor/videos/{video['id']}/kit")
    assert failed.status_code == 502
    assert api.get(f"/api/editor/videos/{video['id']}").json()["kit"]["titles"] == ["Mine"], "a failed call keeps the kit"


def test_a_step_out_of_order_is_a_409_the_page_can_name(db, project, owner, model):
    api = client(db, owner)
    video = _add(api, project)
    base = f"/api/editor/videos/{video['id']}"

    def reason(res):
        assert res.status_code == 409, res.text
        return res.json()["detail"]["reason"]

    assert reason(api.post(f"{base}/cut/propose", json={})) == "no_transcript"
    assert reason(api.put(f"{base}/cut", json={"level": "light", "cuts": []})) == "no_transcript"
    assert reason(api.post(f"{base}/apply", json={"list_id": "0" * 16, "compiled": COMPILED})) == "no_cut"
    assert reason(api.post(f"{base}/render", json={"out": "out.mp4", "seconds": 1})) == "not_applied"
    assert reason(api.post(f"{base}/kit")) == "not_applied"
    assert model.prompts == [], "nothing out of order reaches a model"

    _transcribe(api, video)
    api.put(f"{base}/cut", json={"level": "light", "cuts": [{"words": [1, 1], "why": "filler"}]})
    # A cut names its words by their place, so the words are not replaced under it.
    again = api.put(f"{base}/transcript", json={"model": "m", "seconds": 1, "captions": _words("other words")})
    assert reason(again) == "has_cuts"


def test_a_model_failure_is_a_code_and_the_list_on_screen_stays(db, project, owner, model):
    api = client(db, owner)
    video = _transcribe(api, _add(api, project))
    model.answers = [RuntimeError("upstream said: sk-live-1234567890abcdefghijklmnop")]
    res = api.post(f"/api/editor/videos/{video['id']}/cut/propose", json={"level": "heavy"})
    assert res.status_code == 502
    assert set(res.json()["detail"]) == {"code", "retryable", "error"}
    assert "sk-live" not in res.text
    assert api.get(f"/api/editor/videos/{video['id']}").json()["cut"] is None


@pytest.mark.parametrize("path", ["/Users/me/Movies/a.mov", "C:\\Users\\me\\a.mov", "../a.mov", "ep5/../../a.mov", "ep5//a.mov", ""])
def test_no_path_on_someones_disk_is_ever_stored(db, project, owner, path):
    res = client(db, owner).post("/api/editor/videos", json={"project_id": str(project.id), **NEW_VIDEO, "path": path})
    assert res.status_code == 422
    assert db.execute(select(EditorVideo)).scalars().all() == []


def test_a_row_of_the_list_counts_the_cuts_that_are_on_without_their_words(db, project, owner):
    api = client(db, owner)
    video = _transcribe(api, _add(api, project))
    base = f"/api/editor/videos/{video['id']}"
    cuts = [
        {"words": [1, 1], "why": "filler"},
        {"words": [2, 3], "why": "retake"},
        {"words": [10, 11], "why": "filler", "off": True},
    ]
    video = api.put(f"{base}/cut", json={"level": "light", "cuts": cuts}).json()

    row = api.get(f"/api/editor/videos?project_id={project.id}").json()[0]
    assert row["cuts"]["on"] == 2 and row["cuts"]["by_reason"] == {"filler": 1, "retake": 1}
    words = _words(SPOKEN)
    spoken = (words[1]["endMs"] - words[1]["startMs"] + words[3]["endMs"] - words[2]["startMs"]) / 1000
    assert row["cuts"]["spoken_seconds"] == round(spoken, 1)
    assert row["kept_seconds"] is None, "how long the cut is, is known once a computer compiled it"

    api.post(f"{base}/apply", json={"list_id": video["list_id"], "compiled": COMPILED})
    assert api.get(f"/api/editor/videos?project_id={project.id}").json()[0]["kept_seconds"] == 540.2


def test_where_a_words_sound_ends_is_kept_with_it_and_only_where_one_was_heard(db, project, owner):
    """A computer that listened for each word says where its sound ends
    (#966). It is stored beside the word, comes back to the page, which hands
    it to the helper, and a spelling fix leaves it alone. A word nobody
    listened for has no such key, so a transcript from before reads as it did."""
    api = client(db, owner)
    video = _add(api, project)
    heard = [
        {"text": "Thanks", "startMs": 40, "endMs": 400, "soundEndMs": 310},
        {"text": "for", "startMs": 400, "endMs": 600},
        {"text": "watching.", "startMs": 600, "endMs": 1200, "soundEndMs": 1200},
    ]
    put = api.put(f"/api/editor/videos/{video['id']}/transcript", json={"model": "m", "seconds": 1.2, "captions": heard})
    assert put.status_code == 200, put.text
    assert put.json()["transcript"]["captions"] == heard

    fixed = api.patch(f"/api/editor/videos/{video['id']}/transcript", json={"words": [{"at": 0, "text": "Thank"}]})
    assert fixed.status_code == 200, fixed.text
    assert fixed.json()["transcript"]["captions"][0] == {**heard[0], "text": "Thank"}


@pytest.mark.parametrize("sound_end", [39, 401, -1])
def test_a_sound_that_ends_outside_its_word_is_refused(db, project, owner, sound_end):
    api = client(db, owner)
    video = _add(api, project)
    word = {"text": "Thanks", "startMs": 40, "endMs": 400, "soundEndMs": sound_end}
    res = api.put(f"/api/editor/videos/{video['id']}/transcript", json={"model": "m", "seconds": 1.2, "captions": [word]})
    assert res.status_code == 422


def test_a_request_with_a_field_nobody_declared_is_refused(db, project, owner):
    res = client(db, owner).post("/api/editor/videos", json={"project_id": str(project.id), **NEW_VIDEO, "applied": {}})
    assert res.status_code == 422


def test_the_list_is_the_projects_and_leaves_the_words_out(db, project, owner):
    api = client(db, owner)
    first = _transcribe(api, _add(api, project, title="First"))
    _add(api, project, title="Second")
    rows = api.get(f"/api/editor/videos?project_id={project.id}").json()
    assert [r["title"] for r in rows] == ["Second", "First"]
    assert rows[1]["words"] == 17 and "transcript" not in rows[1] and "cut" not in rows[1]
    assert rows[1]["cuts"] is None and rows[1]["kept_seconds"] is None, "nothing proposed, nothing applied"

    api.patch(f"/api/editor/videos/{first['id']}", json={"title": "Renamed"})
    assert api.get(f"/api/editor/videos?project_id={project.id}").json()[0]["title"] == "Renamed"
    assert api.delete(f"/api/editor/videos/{first['id']}").status_code == 204
    assert api.get(f"/api/editor/videos/{first['id']}").status_code == 404


# ---------------------------------------------------------------------------
# Who may
# ---------------------------------------------------------------------------

@pytest.fixture
def video(db, project, owner):
    row = videos.create_video(
        db, project_id=project.id, user=owner, title="Ours", folder=NEW_VIDEO["folder"], path=NEW_VIDEO["path"],
        probe=NEW_VIDEO["probe"],
    )
    videos.set_transcript(db, row, model="m", seconds=612.4, captions=_words(SPOKEN))
    videos.set_cut(db, row, cut_list.edited(_words(SPOKEN), CutLevel.LIGHT, [{"words": [1, 1], "why": "filler"}], []))
    return row


def _calls(video_id):
    base = f"/api/editor/videos/{video_id}"
    return [
        ("get", base, None),
        ("patch", base, {"title": "Theirs now"}),
        ("delete", base, None),
        ("put", f"{base}/transcript", {"model": "m", "seconds": 1, "captions": _words("their words")}),
        ("patch", f"{base}/transcript", {"words": [{"at": 0, "text": "Theirs"}]}),
        ("post", f"{base}/cut/propose", {"level": "heavy"}),
        ("put", f"{base}/cut", {"level": "heavy", "cuts": []}),
        ("post", f"{base}/apply", {"list_id": "0" * 16, "compiled": COMPILED}),
        ("post", f"{base}/render", {"out": "out.mp4", "seconds": 1}),
        ("post", f"{base}/kit", None),
        ("put", f"{base}/kit", {"titles": ["Theirs"]}),
        ("get", f"{base}/publish", None),
        ("post", f"{base}/publish/ticket", {"account": str(uuid4()), "bytes": 1}),
        ("post", f"{base}/publish", {"title": "Theirs"}),
    ]


def test_a_stranger_gets_404_on_every_route_and_changes_nothing(db, project, video, stranger, model):
    api = client(db, stranger)
    db.refresh(video)
    before = video.model_dump()
    assert before["cut"], "the comparison below needs a real row"

    assert api.get(f"/api/editor/videos?project_id={project.id}").status_code == 404
    assert api.post("/api/editor/videos", json={"project_id": str(project.id), **NEW_VIDEO}).status_code == 404
    for method, url, body in _calls(video.id):
        res = api.request(method, url, json=body)
        assert res.status_code == 404, f"{method} {url} answered {res.status_code}"
    # The same answer as for a video that does not exist.
    assert api.get(f"/api/editor/videos/{uuid4()}").status_code == 404

    db.refresh(video)
    assert video.model_dump() == before
    assert model.prompts == [], "a stranger's request never reaches a model"
    assert len(db.execute(select(EditorVideo)).scalars().all()) == 1


def test_every_route_is_covered_by_the_stranger_test_and_demands_a_signed_in_caller(db, project, video):
    def dependency_names(dependant):
        for dep in dependant.dependencies:
            if dep.call is not None:
                yield getattr(dep.call, "__name__", "")
            yield from dependency_names(dep)

    routes = [r for r in editor_routes.router.routes if hasattr(r, "dependant")]
    missing = [f"{sorted(r.methods)} {r.path}" for r in routes if "get_current_user" not in set(dependency_names(r.dependant))]
    assert missing == [], f"routes reachable without a user: {missing}"

    # A route added later has to join `_calls`, or this fails.
    covered = {(m.upper(), u.replace(str(video.id), "{video_id}")) for m, u, _ in _calls(video.id)}
    covered |= {("GET", "/api/editor/videos"), ("POST", "/api/editor/videos")}
    # These two reach no project: a person's own key and their own voice (test_editor_speech.py).
    covered |= {("GET", "/api/editor/speech"), ("POST", "/api/editor/speech")}
    declared = {(m, f"/api{r.path}") for r in routes for m in r.methods}
    assert declared == covered

    # And with no session at all, nothing answers.
    anonymous = client(db)
    assert anonymous.get(f"/api/editor/videos?project_id={project.id}").status_code in (401, 403)
    assert anonymous.get(f"/api/editor/videos/{video.id}").status_code in (401, 403)

