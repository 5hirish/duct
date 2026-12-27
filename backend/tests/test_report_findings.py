"""A report leaves one small set of memories, whatever version it is at.

On 2026-12-11 one canvas chat that revised its report twice left 21: each
version was read as if it were the first, and the same fact was filed under
"ranking", "search ranking" and "search_ranking".
"""

from __future__ import annotations

from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlmodel import Session

import service.memory_consolidation as consolidation
from models.artifact import Artifact
from models.auth import User
from models.memory import ACTIVE_STATUSES, STATUS_CONFIRMED, ProjectMemory
from models.project import Project
from service.memory import remember, short_id
from service.memory_consolidation import MAX_FINDINGS, ArtifactFinding, ArtifactFindings, extract_artifact_findings
from tests.conftest import make_sqlite_engine


@pytest.fixture
def world(monkeypatch):
    """A project, its report, and a model that says what each test tells it."""
    engine = make_sqlite_engine()
    with Session(engine) as db:
        user = User(email="findings@example.com")
        db.add(user)
        db.commit()
        project = Project(user_id=user.id, name="Acme", slug="acme")
        db.add(project)
        db.commit()
        monkeypatch.setattr(consolidation, "db_session", lambda: iter([db]))
        yield _World(db, project.id, user.id, monkeypatch)


class _World:
    def __init__(self, db, project_id, user_id, monkeypatch) -> None:
        self.db, self.project_id, self.user_id = db, project_id, user_id
        self.group_id = uuid4()
        self.prompts: list[str] = []
        self.answer = ArtifactFindings()
        world = self

        class _Model:
            async def ainvoke(self, prompt):
                world.prompts.append(prompt)
                return world.answer

        monkeypatch.setattr(consolidation, "_build_findings_model", lambda *_a, **_k: _Model())

    def version(self, n: int) -> Artifact:
        row = Artifact(
            project_id=self.project_id, user_id=self.user_id, group_id=self.group_id, version=n,
            slug="traffic", title="Traffic", kind="brief", filename="t.html", content_type="text/html",
        )
        self.db.add(row)
        self.db.commit()
        self.db.refresh(row)
        return row

    async def read(self, n: int, *findings: ArtifactFinding, taken_back: tuple[str, ...] = ()) -> int:
        self.answer = ArtifactFindings(findings=list(findings), taken_back=list(taken_back))
        return await extract_artifact_findings(self.version(n), "the report", noun="brief")

    def live(self) -> list[ProjectMemory]:
        return list(self.db.execute(
            select(ProjectMemory).where(ProjectMemory.status.in_(ACTIVE_STATUSES)).order_by(ProjectMemory.title)
        ).scalars())


def _finding(title: str, **over) -> ArtifactFinding:
    return ArtifactFinding(**{"kind": "conclusion", "title": title, "entity_key": "page:/guide", "attribute": title, **over})


async def test_the_next_version_is_shown_what_the_last_one_left(world):
    await world.read(1, _finding("The guide lost its ranking"))
    [first] = world.live()
    assert await world.read(2) == 0
    assert f"{short_id(first.id)}: The guide lost its ranking" in world.prompts[1]
    assert [r.id for r in world.live()] == [first.id]


async def test_a_report_never_holds_more_than_its_share(world):
    """A model asked for fewer still sends more. The cap is over all versions."""
    await world.read(1, *[_finding(f"Fact {n}") for n in range(MAX_FINDINGS + 4)])
    await world.read(2, *[_finding(f"Other fact {n}") for n in range(4)])
    assert len(world.live()) == MAX_FINDINGS


async def test_a_correction_replaces_what_it_corrects(world):
    await world.read(1, _finding("Bing caused the drop"), _finding("Sign-ups held"))
    wrong = next(r for r in world.live() if "Bing" in r.title)
    await world.read(2, _finding("Google caused the drop"), taken_back=(short_id(wrong.id),))
    assert [r.title for r in world.live()] == ["Google caused the drop", "Sign-ups held"]


async def test_what_a_person_confirmed_is_not_taken_back(world):
    await world.read(1, _finding("Bing caused the drop"))
    [row] = world.live()
    row.status = STATUS_CONFIRMED
    world.db.commit()
    await world.read(2, taken_back=(short_id(row.id),))
    assert [r.title for r in world.live()] == ["Bing caused the drop"]


async def test_a_version_cannot_take_back_another_reports_memory(world):
    other = remember(world.db, kind="decision", title="No competitor bids", project_id=world.project_id)
    await world.read(1, taken_back=(short_id(other.id),))
    assert [r.id for r in world.live()] == [other.id]


async def test_a_version_already_replaced_is_not_read(world):
    old = world.version(1)
    world.version(2)
    assert await extract_artifact_findings(old, "the report", noun="brief") == 0
    assert world.prompts == []


async def test_a_chat_asked_not_to_be_remembered_leaves_no_findings(world):
    """The report is kept; what it found stays out of memory, as the chat's
    own words do. Whichever agent stored the version."""
    from models.content.conversation import AgentConversation

    chat = AgentConversation(
        project_id=world.project_id, user_id=world.user_id, agent_type="insights", meta={"memory_off": True},
    )
    world.db.add(chat)
    world.db.commit()
    row = world.version(1)
    row.conversation_id = chat.id
    world.db.add(row)
    world.db.commit()

    world.answer = ArtifactFindings(findings=[_finding("Pricing page has no title")])
    assert await extract_artifact_findings(row, "the report", noun="website audit report") == 0
    assert world.prompts == [] and world.live() == []


@pytest.mark.parametrize(("period", "kept"), [("2026-11-01..30", 1), ("2026-W49", 1), ("last 28 days", 0), ("", 0)])
async def test_a_figure_needs_the_dates_it_covers(world, period, kept):
    assert await world.read(1, _finding("CPA was $71", kind="metric", period=period)) == kept


def test_one_property_has_one_spelling(world):
    for spelling in ("search ranking", "Search-Ranking", "search_ranking"):
        remember(world.db, kind="status", title=f"Position, said {spelling}", project_id=world.project_id,
                 entity_key="page:/guide", attribute=spelling)
    assert [r.title for r in world.live()] == ["Position, said search_ranking"]


def test_a_row_stored_under_the_old_spelling_still_gives_way(world):
    old = remember(world.db, kind="status", title="Position 4", project_id=world.project_id,
                   entity_key="page:/guide", attribute="search_ranking")
    old.attribute, old.state_key = "search ranking", "page:/guide|search ranking|"
    world.db.commit()
    remember(world.db, kind="status", title="Position 9", project_id=world.project_id,
             entity_key="page:/guide", attribute="search ranking")
    assert [r.title for r in world.live()] == ["Position 9"]
