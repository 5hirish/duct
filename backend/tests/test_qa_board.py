"""The QA agent looks at what a run left on the board (docs/engineering/qa-agent-review.md).

Offline: the camera itself needs a browser and the app, so what is held here
is everything round it. A report is read as its page and not as its row, the
pictures are named and captioned for reviewers who see nothing else, and a
machine that cannot take them says so in the review.
"""

from __future__ import annotations

import io
import json
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlmodel import Session

from agents.artifacts.runtime import CATALOGUE, RUNTIME_ARTIFACT_ID, build_report
from models.artifact import Artifact
from models.auth import User
from models.content.conversation import AgentConversation
from models.project import Project
from tests.conftest import make_sqlite_engine
from tests.eval.qa import pictures
from tests.eval.qa import scenario as scenarios
from tests.eval.qa.evidence import Evidence, bundle
from tests.eval.qa.experts import ColdRead, panel, the_work
from tests.eval.qa.pictures import NoPictures, board, caption, first_looks, name_of, rows
from tests.eval.qa.reading import READERS, RUN_TYPE, cell, read_report
from tests.eval.qa.report import markdown
from tests.eval.qa.review import Look, review
from tests.test_qa_agent import SCENARIO, FakeReviewers, _evidence

FIXTURE = Path(__file__).resolve().parents[2] / "app/src/lib/__fixtures__/designed-report.json"

SECTIONS = [
    {"id": "pages", "block": "Table", "title": "Where sign-ups come from", "columns": [
        {"field": "page", "title": "Page"},
        {"field": "sessions", "title": "Sessions", "format": "number"},
        {"field": "cr", "title": "Conversion Rate", "format": "percent"},
    ]},
    {"id": "next", "block": "ActionList", "title": "What to do"},
]
RUN = {
    "title": "Path to 900", "window": {"from": "2026-11-11", "to": "2026-12-10"},
    "verdict": "Sign-ups are a ninth of the target.",
    "sources": [{"id": "gsc", "label": "Google Search Console", "status": "read"}],
    "pages": {"rows": [{"page": "Home", "sessions": 4032, "cr": 0.015}]},
    "next": {"items": [{"title": "Send ads to Pricing", "effort": "Low"}]},
}


def _report(**changes) -> dict:
    """A designed report as the bundle carries it: its data as text, its layout in ``meta``."""
    built, problems = build_report("Path to 900", SECTIONS, RUN)
    assert not problems
    return {
        "id": "1", "slug": "path", "version": 1, "title": "Path to 900", "content_type": RUN_TYPE,
        "content": json.dumps(built["run"], indent=2),
        "meta": {"artifact_id": RUNTIME_ARTIFACT_ID, "layout": built["layout"], "schema": built["schema"]},
    } | changes


# -- a report as its page ------------------------------------------------------------


def test_a_report_is_read_as_its_page_and_kept_as_stored_for_whoever_checks_a_figure():
    """A reviewer flagged the field ``cr`` and the value 0.015; the page says Conversion Rate and 1.5%."""
    evidence = _evidence(artifacts=[_report()])
    page = evidence.pieces["artifact path v1"]
    assert "Page | Sessions | Conversion Rate\nHome | 4,032 | 1.5%" in page
    assert "Nov 11 – Dec 10, 2026" in page and "Sources: Google Search Console · read" in page
    assert '"cr"' not in page and "0.015" not in page and "gsc" not in page
    assert evidence.holds("stored path v1", '"cr": 0.015')
    # Everyone reads the page; the stored row is named and has to be opened.
    for read in (evidence.transcript(), the_work(evidence)):
        assert "Conversion Rate" in read and "0.015" not in read
    assert "[stored path v1] THE SAME REPORT AS DUCT KEEPS IT" in evidence.transcript()
    [fact_checker] = [e for e in panel(None, shots=False) if e.key == "facts"]
    assert "'stored'" in fact_checker.rules


def test_a_source_with_no_name_reads_as_its_id_because_the_page_shows_that():
    run = RUN | {"sources": [{"id": "gsc", "status": "read"}]}
    built, _ = build_report("Path to 900", SECTIONS, run)
    assert "Sources: gsc · read" in read_report(built["layout"], built["run"])


def test_a_report_with_no_layout_on_its_row_is_read_as_stored():
    evidence = _evidence(artifacts=[_report(meta={})])
    assert '"cr": 0.015' in evidence.pieces["artifact path v1"]
    assert "stored path v1" not in evidence.pieces


def test_the_words_the_page_showed_are_read_before_any_reading_of_ours():
    evidence = _evidence(artifacts=[_report(shown="Path to 900\n\nAs the browser drew it.")])
    assert evidence.pieces["artifact path v1"] == "Path to 900\n\nAs the browser drew it."
    assert evidence.holds("stored path v1", "0.015")


def test_every_block_a_report_can_hold_has_a_reader():
    assert set(CATALOGUE) | {"Summary", "Sources"} <= set(READERS)
    stored = json.loads(FIXTURE.read_text(encoding="utf-8"))
    page = read_report(stored["meta"]["layout"], stored["run"])
    for section in stored["sections"]:
        assert section["title"] in page
    # The app subtracts for a Change column, and leaves a dash where it cannot.
    assert "Campaign | Cost | Change\nBrand | 902 | +262\nGeneric | 610 | –" in page


@pytest.mark.parametrize(("value", "form", "reads"), [
    (0.015, "percent", "1.5%"), (0.06, "percent", "6%"), (0.25, "percent", "25%"), (1240, "number", "1,240"),
    (60.5, "number", "60.5"), (7.45, "decimal", "7.5"), (-38, "change", "−38"), (412, "change", "+412"),
    (None, "number", "–"), ("Home", None, "Home"), (3, "text", "3"),
])
def test_a_number_is_written_the_way_its_column_says(value, form, reads):
    assert cell(value, form) == reads


def test_a_bundle_carries_each_artifacts_layout(monkeypatch):
    """The layout is on the row's ``meta``, which the session bundle leaves out."""
    engine = make_sqlite_engine()
    monkeypatch.setattr("db.session.get_engine", lambda: engine)
    with Session(engine) as db:
        user = User(email="qa@example.com")
        db.add(user)
        db.commit()
        project = Project(user_id=user.id, name="Solo")
        db.add(project)
        db.commit()
        chat = AgentConversation(agent_type="insights", project_id=project.id)
        db.add(chat)
        db.commit()
        made = _report()
        db.add(Artifact(
            group_id=uuid.uuid4(), project_id=project.id, conversation_id=chat.id, slug="path", kind="custom-report",
            content_type=RUN_TYPE, title="Path to 900", structured_json=json.loads(made["content"]), meta=made["meta"],
        ))
        db.commit()
        chat_id = chat.id
    data = bundle(chat_id)
    assert data["artifacts"][0]["meta"]["layout"]["components"]
    assert "Conversion Rate" in Evidence(data).pieces["artifact path v1"]


# -- the pictures --------------------------------------------------------------------


def test_only_the_newest_version_of_what_the_pane_can_draw_is_photographed():
    old = _report(id="0", content=json.dumps({"verdict": "old"}))
    brief = {"id": "2", "slug": "", "version": 2, "title": "Why", "content_type": "text/markdown", "content": "# Why"}
    page = {"id": "3", "slug": "Paid Ads!", "version": 1, "title": "Ads", "content_type": "text/html", "content": "<p>x</p>"}
    other = {"id": "4", "slug": "audit", "version": 1, "content_type": "application/json", "content": "{}"}
    empty = {"id": "5", "slug": "gone", "version": 1, "content_type": "text/html", "content": ""}
    drawn = rows([old, _report(), brief, page, other, empty])
    assert [r["name"] for r in drawn] == ["path-v1", "2-v2", "paid-ads-v1"]
    report = drawn[0]
    assert report["structured_json"]["verdict"] == RUN["verdict"] and report["meta"]["layout"] and report["content"] == ""
    assert (drawn[1]["content"], drawn[1]["structured_json"]) == ("# Why", {})


def test_a_picture_says_what_it_is_of_to_someone_shown_nothing_else():
    names = {"path-v1": "Path to 900"}
    assert caption(Path("work-1-path-v1-390-light.png"), names) == (
        "the document “Path to 900” alone, in a window 390 pixels wide (a phone), light theme")
    assert "820 pixels wide (a tablet), light" in caption(Path("work-2-path-v1-820-light.png"), names)
    assert "1440 pixels wide (a laptop), dark" in caption(Path("work-3-path-v1-1440-dark.png"), {})
    # The desktop suite's pictures are of its whole window, and say so themselves.
    assert caption(Path("work-0.png"), names) == caption(Path("turn-2.png"), names) == ""


def test_someone_opening_the_work_sees_each_document_once():
    shots = [Path(n) for n in ("work-0-a-v1-1440-light.png", "work-0-b-v1-1440-light.png", "work-1-a-v1-390-light.png")]
    assert first_looks(shots) == shots[:2]
    window = [Path("work-0.png"), Path("work-1.png"), Path("turn-0.png")]
    assert first_looks(window) == window[:2]


def test_a_machine_that_cannot_take_pictures_says_why_and_the_run_goes_on(tmp_path, monkeypatch):
    assert board({"artifacts": []}, tmp_path) == ([], "")
    assert "all this camera draws" in board({"artifacts": [], "posts": [{"id": "1"}]}, tmp_path)[1]

    def broken(*_):
        raise NoPictures("app/node_modules is missing (npm ci in app/)")

    monkeypatch.setattr(pictures, "_photograph", broken)
    data = {"artifacts": [_report()]}
    assert board(data, tmp_path) == ([], "app/node_modules is missing (npm ci in app/)")
    assert "shown" not in data["artifacts"][0]


def test_a_photographed_report_is_read_in_the_words_its_page_showed(tmp_path, monkeypatch):
    def camera(wanted, folder):
        (folder / f"{wanted[0]['name']}.txt").write_text("Path to 900\n\nHome\t4,032\t1.5%\n", encoding="utf-8")
        return {"shots": ["work-1-path-v1-390-light.png", "work-0-path-v1-1440-light.png"],
                "skipped": [{"name": "path-v1", "at": "path-v1 at 820 light", "why": "Timeout"}]}

    monkeypatch.setattr(pictures, "_photograph", camera)
    data = {"artifacts": [_report()]}
    shots, why = board(data, tmp_path)
    assert [s.name for s in shots] == ["work-0-path-v1-1440-light.png", "work-1-path-v1-390-light.png"]
    assert why == "not drawn: path-v1 at 820 light (Timeout)"
    assert data["artifacts"][0]["shown"] == "Path to 900\n\nHome\t4,032\t1.5%"


def test_a_dev_server_already_up_in_this_checkout_is_the_one_photographed():
    """Next allows one dev server a folder, and names the one that is running."""
    stopped = SimpleNamespace(poll=lambda: 1)
    said = io.BytesIO(b"Another next dev server is already running.\n\n- Local:        http://localhost:3003\n- PID: 7\n")
    assert pictures._address(stopped, 3999, said) == "http://localhost:3003"
    with pytest.raises(NoPictures, match="unable to start FSEvent stream"):
        pictures._address(stopped, 3999, io.BytesIO(b"FATAL\nError: unable to start FSEvent stream\n}\n"))


def test_the_camera_is_never_handed_the_model_keys():
    assert not [name for name in pictures.PASSED_ON if "KEY" in name or "TOKEN" in name or "SECRET" in name]


# -- the review ----------------------------------------------------------------------


class Looking(FakeReviewers):
    """Reviewers who also look, and whose every message is kept."""

    def __init__(self, scenario) -> None:
        super().__init__(scenario, {})
        self.read: dict[str, list] = {}

    def ask(self, shape, messages):
        self.read.setdefault(shape.__name__, []).append(messages[1].content)
        if shape is Look:
            return Look(point="Sign-ups are a ninth of the target.", elements=["a verdict, black on white, clear"])
        return super().ask(shape, messages)

    def call(self, messages, tools, force=""):
        if "senior product designer" in messages[2].content[0]["text"]:
            self.read["design"] = messages[2].content
        return super().call(messages, tools, force)


def test_every_reviewer_who_looks_is_told_which_document_and_how_wide(tmp_path):
    shots = [tmp_path / "work-1-path-v1-390-light.png", tmp_path / "work-0-path-v1-1440-light.png"]
    for shot in shots:
        shot.write_bytes(b"png")
    loaded = scenarios.parse("t", SCENARIO)
    model, evidence = Looking(loaded), _evidence(artifacts=[_report()])
    report = review(model, evidence, loaded, shots)

    # The laptop first, each picture under what it is of and what it said at a glance.
    assert evidence.pieces["picture 1"].startswith(
        "(the document “Path to 900” alone, in a window 1440 pixels wide (a laptop), light theme)\n"
        "At a glance: Sign-ups are a ninth of the target.")
    assert "390 pixels wide (a phone)" in evidence.pieces["picture 2"]
    assert model.read["Look"][0][0]["text"].startswith("This picture is the document “Path to 900” alone")
    said = [part["text"] for part in model.read["design"] if part["type"] == "text"]
    assert said[1:] == [
        "Picture 1: the document “Path to 900” alone, in a window 1440 pixels wide (a laptop), light theme.",
        "Picture 2: the document “Path to 900” alone, in a window 390 pixels wide (a phone), light theme.",
    ]
    # The cold reader opens it once, on a laptop.
    assert len(model.read[ColdRead.__name__][0]) == 1
    assert "breaks_at_a_width" in [r.check for r in report.results["design"]]
    assert report.not_seen == ""


def test_a_review_of_work_nobody_saw_says_so():
    loaded = scenarios.parse("t", SCENARIO)
    unseen = _evidence(artifacts=[_report()], unseen="the app's dev server would not start: port in use")
    report = review(FakeReviewers(loaded, {}), unseen, loaded)
    assert "- **The board was not seen:** the app's dev server would not start: port in use." in markdown(report)
    assert "breaks_at_a_width" not in [r.check for r in report.results["design"]]
    # A run that only talked left no board to see.
    talked = review(FakeReviewers(loaded, {}), _evidence(unseen="whatever"), loaded)
    assert talked.not_seen == "" and "not seen" not in markdown(talked)


def test_the_designer_is_asked_about_every_width_only_when_there_are_pictures():
    notes = lambda **seen: {m.key for e in panel(None, **seen) if e.key == "design" for m in e.notes}  # noqa: E731
    assert notes(shots=True) - notes(shots=False) == {"breaks_at_a_width"}
    assert {"one_thing_first", "breaks_hig", "wrong_form", "padding", "looks_unfinished"} <= notes(shots=False)
    [designer] = [e for e in panel(None, shots=True) if e.key == "design"]
    for rule in ("Clarity", "Hierarchy", "Consistency", "Deference", "44 where a finger presses"):
        assert rule in designer.rules


def test_the_first_name_in_a_file_is_safe_to_write():
    assert name_of({"slug": "", "id": "ee8561a7-e279", "version": 3}) == "ee8561a7-e279-v3"
    assert name_of({"slug": "../Paid Ads", "id": "x", "version": 1}) == "paid-ads-v1"
