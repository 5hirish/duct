"""A file on the canvas shows on its board as itself.

Two ways in, one store (``service/artifact_store.store_file``, kind ``file``):

  * a file the person attaches to a canvas message is kept before the message
    is answered (``routes/agents._files_to_board``);
  * a table or picture the agent writes with ``write_file`` is kept when the
    turn ends and announced with an artifact card
    (``agents/insights/scratch_pages.py``, ``FILE_TYPES``).

The bytes are served only through the membership-checked artifact routes, as
a sandbox that runs nothing, and a stranger gets 404.
"""

from __future__ import annotations

import base64
import uuid
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage
from sqlmodel import Session

import routes.artifacts as artifacts_routes
import service.artifact_store as store
import service.auth as auth_service
import service.storage as storage
from agents.core.attachments import attached_files
from agents.core.events import AgentEvent
from agents.core.session import close_session
from agents.insights.schema import create_insights_session
from agents.insights.v1.runner import AutonomousInsightsRunner
from config import Configs
from db.session import get_session as get_session_dep
from models.auth import User
from models.membership import ProjectMember
from models.project import Project
from routes.agents import _files_to_board
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine
from tests.fakes import ToolCallingFake

CSV = "region,signups\nNorth,12\nSouth,30"
PDF = b"%PDF-1.4 a deck"


def _attached(name: str, media_type: str, text: str) -> dict:
    return {"type": "text", "text": f'<attachment name="{name}" type="{media_type}">\n{text}\n</attachment>'}


def _message() -> list[dict]:
    return [
        {"type": "text", "text": "what do these say?"},
        _attached("signups.csv", "text/csv", CSV),
        {"type": "file", "base64": base64.b64encode(PDF).decode(), "mime_type": "application/pdf", "filename": "deck.pdf"},
        {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": base64.b64encode(b"png").decode()}},
    ]


# -- reading a message --------------------------------------------------------


def test_a_message_gives_up_its_files_as_bytes():
    files = attached_files(_message())
    assert [(f.name, f.media_type) for f in files[:2]] == [("signups.csv", "text/csv"), ("deck.pdf", "application/pdf")]
    assert files[0].data == CSV.encode() and files[1].data == PDF
    # A picture has no name of its own: one from its bytes, so a second is a second frame.
    assert files[2].name.startswith("picture-") and files[2].name.endswith(".png")
    assert attached_files("just words") == []


def test_a_paste_or_a_block_that_will_not_decode_is_never_a_versioned_name():
    first = attached_files([_attached("pasted-1.txt", "text/plain", "one")])[0]
    second = attached_files([_attached("pasted-1.txt", "text/plain", "two")])[0]
    assert first.name != second.name and first.name.startswith("pasted-1-")
    assert attached_files([{"type": "image", "source": {"data": "not base64!"}}]) == []


# -- the store ----------------------------------------------------------------


@pytest.fixture
def engine():
    return make_sqlite_engine()


@pytest.fixture
def db(engine):
    with Session(engine) as session:
        yield session


@pytest.fixture
def stored(engine, tmp_path, monkeypatch):
    cfg = Configs(storage_backend="local", uploads_dir=str(tmp_path))
    monkeypatch.setattr(storage, "get_configs", lambda: cfg)

    def _fake_db():
        yield Session(engine)

    monkeypatch.setattr(store, "db_session", _fake_db)
    return engine


@pytest.fixture
def owner(db):
    user = User(email="board-files@example.com")
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def project(db, owner):
    row = Project(user_id=owner.id, name="Board files")
    db.add(row)
    db.commit()
    db.refresh(row)
    db.add(ProjectMember(project_id=row.id, user_id=owner.id, role=ROLE_OWNER))
    db.commit()
    return row


def _keep(project, owner, conversation, name="signups.csv", data=CSV.encode(), **kw):
    return store.store_file(
        project_id=project.id, user_id=owner.id, conversation_id=conversation, agent_type="insights",
        name=name, content_type=kw.get("content_type", "text/csv"), data=data, source=store.FILE_ATTACHED,
    )


def test_the_same_name_is_the_next_version_and_the_same_bytes_nothing(stored, project, owner):
    conversation = uuid4()
    first = _keep(project, owner, conversation)
    assert first.kind == store.FILE_KIND and first.version == 1 and first.filename == "signups.csv"
    assert _keep(project, owner, conversation) is None
    second = _keep(project, owner, conversation, data=b"region,signups\nNorth,13")
    assert second.group_id == first.group_id and second.version == 2
    other = _keep(project, owner, conversation, name="deck.pdf", data=PDF, content_type="application/pdf")
    assert other.group_id != first.group_id
    # Another chat's file of the same name is its own.
    assert _keep(project, owner, uuid4()).group_id != first.group_id


def test_an_empty_or_oversized_file_is_not_kept(stored, project, owner):
    assert _keep(project, owner, uuid4(), data=b"") is None
    assert _keep(project, owner, uuid4(), data=b"x" * (store.FILE_MAX_BYTES + 1)) is None


# -- the routes ---------------------------------------------------------------


def _client(db, user) -> TestClient:
    app = FastAPI()
    app.include_router(artifacts_routes.router, prefix="/api/user/artifacts")
    app.dependency_overrides[get_session_dep] = lambda: db
    app.dependency_overrides[auth_service.get_current_user] = lambda: user
    return TestClient(app)


def test_a_member_reads_the_file_as_a_sandbox_and_a_stranger_gets_404(stored, project, owner, db):
    row = _keep(project, owner, uuid4(), name="page.html", data=b"<script>alert(1)</script>", content_type="text/html")
    member = _client(db, owner)
    content = member.get(f"/api/user/artifacts/{row.id}/content")
    assert content.status_code == 200 and content.content == b"<script>alert(1)</script>"
    assert "sandbox" in content.headers["content-security-policy"]
    assert "default-src 'none'" in content.headers["content-security-policy"]
    listed = member.get(f"/api/user/artifacts?project_id={project.id}&conversation_id={row.conversation_id}").json()
    assert [(r["kind"], r["filename"]) for r in listed] == [("file", "page.html")]

    stranger = User(email="not-a-member@example.com")
    db.add(stranger)
    db.commit()
    db.refresh(stranger)
    outside = _client(db, stranger)
    for path in (f"/{row.id}", f"/{row.id}/content", f"/{row.id}/download", f"?project_id={project.id}"):
        assert outside.get(f"/api/user/artifacts{path}").status_code == 404


# -- a canvas message ---------------------------------------------------------


async def test_a_canvas_message_puts_its_files_on_the_board(stored, project, owner):
    conversation = uuid4()
    canvas = SimpleNamespace(reports_first=True, artifact_project_id=project.id, conversation_id=conversation)
    await _files_to_board(canvas, _message(), owner.id)
    with Session(stored) as db:
        kept = [r for r in store.artifacts_for_conversation(db, conversation) if r.kind == store.FILE_KIND]
    assert len(kept) == 3 and {"signups.csv", "deck.pdf"} <= {r.filename for r in kept}
    assert {r.content_type for r in kept} == {"text/csv", "application/pdf", "image/png"}
    assert all(r.meta["source"] == store.FILE_ATTACHED for r in kept)


async def test_an_insights_chat_keeps_no_files(stored, project, owner):
    conversation = uuid4()
    chat = SimpleNamespace(reports_first=False, artifact_project_id=project.id, conversation_id=conversation)
    await _files_to_board(chat, _message(), owner.id)
    with Session(stored) as db:
        assert store.artifacts_for_conversation(db, conversation) == []


# -- a file the agent writes --------------------------------------------------


def _write(path: str, text: str, call: str = "w1") -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": "write_file", "id": call, "args": {"file_path": path, "content": text}}])


@pytest.fixture
def kept(monkeypatch):
    rows: list[dict] = []

    def _store_file(**kw):
        rows.append(kw)
        return SimpleNamespace(id=uuid4(), group_id=uuid4(), slug="", kind=store.FILE_KIND, content_type=kw["content_type"],
                               title=kw["name"], version=1, meta={"label": "Initial version"})

    monkeypatch.setattr(store, "store_file", _store_file)
    return rows


async def _canvas_turn(emitted, *replies, canvas=True):
    session = create_insights_session(str(uuid.uuid4()))
    session.reports_first = canvas
    session.artifact_project_id = uuid4()
    session.conversation_id = uuid4()
    try:
        await AutonomousInsightsRunner(api_key="unused-no-network").run_session(
            session.session_id, emitted, llm=ToolCallingFake(responses=list(replies)), session=session,
            prompt="export the regions", remember=False, execute=False, chat_idle_timeout=0.01,
        )
    finally:
        close_session(session.session_id)
    return [e["artifact"] for e in emitted.events if e["event"] == AgentEvent.ARTIFACT_UPDATED]


async def test_a_table_the_agent_writes_lands_on_the_board(emitted, kept):
    cards = await _canvas_turn(
        emitted, _write("/exports/regions.csv", CSV), _write("/notes.md", "thinking", "w2"),
        AIMessage(content="The table is on the board."),
    )
    assert [(c["kind"], c["content_type"]) for c in cards] == [("file", "text/csv")]
    assert [k["name"] for k in kept] == ["/exports/regions.csv"]
    assert kept[0]["data"] == CSV.encode() and kept[0]["source"] == store.FILE_WRITTEN


async def test_off_the_canvas_a_written_table_stays_in_scratch(emitted, kept):
    assert await _canvas_turn(emitted, _write("/exports/regions.csv", CSV), AIMessage(content="Done."), canvas=False) == []
    assert kept == []
