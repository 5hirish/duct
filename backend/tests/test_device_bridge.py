"""Attached folders: the agent's file tools on the person's own computer (#603).

Three things are held here. Paths: a path the agent writes can name nothing
outside an attached folder, and the cloud never sees or sends a path on the
person's disk, only a mount name and the shell's grant id. The round trip: a
file operation is one ``device_call`` event answered over the session's route,
inside the turn, and a desktop app that never answers is a sentence the agent
relays, not a hung turn. The harness: deepagents' own file tools reach the
folders through ``CompositeBackend`` at ``/folders/``, with no delete and no
shell, while every other path stays the scratch space.

The desktop app is a fake that answers from a dict; the shell's own checks
(symlinks, the real directory) are tested in desktop/.
"""

from __future__ import annotations

import asyncio
import base64
import io
import uuid
import zipfile
from dataclasses import dataclass, field

import pytest
from deepagents.backends import CompositeBackend, FilesystemBackend, StateBackend
from fastapi import FastAPI
from langchain_core.messages import AIMessage
from fastapi.testclient import TestClient

import routes.agents as agent_routes
import service.auth as auth_service
from agents.audit.crawl import create_audit_session
from agents.insights.schema import create_insights_session
from agents.core import device
from agents.core.device import (
    AttachedFolder,
    DeviceCode,
    DeviceOp,
    DevicePathError,
    call_device,
    folders_note,
    mount_folders,
    mount_name,
    split_path,
)
from agents.core.device_backend import DOCUMENT_WORDS, DeviceBackend
from service.documents import Unreadable
from agents.core.events import AgentEvent
from agents.core.session import close_session, get_session
from models.auth import User
from service.ratelimit import RateLimit


# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("path, expected", [
    ("/", ("", "")),
    ("", ("", "")),
    ("/Exports", ("Exports", "")),
    ("/Exports/", ("Exports", "")),
    ("/Exports/q3/signups.csv", ("Exports", "q3/signups.csv")),
    ("/Exports//q3/./signups.csv", ("Exports", "q3/signups.csv")),
])
def test_a_path_splits_into_its_folder_and_a_clean_path_inside_it(path, expected):
    assert split_path(path) == expected


@pytest.mark.parametrize("path", [
    "/Exports/../secrets",
    "/../etc/passwd",
    "/Exports/q3/../../other",
    "/Exports/a\\b",            # a Windows separator the shell would honour
    "/C:/Windows",              # a drive
    "/Exports/name\x00.csv",
])
def test_a_path_that_could_leave_its_folder_is_refused(path):
    with pytest.raises(DevicePathError) as err:
        split_path(path)
    assert err.value.code == DeviceCode.OUTSIDE_FOLDER


def test_mount_names_are_readable_safe_and_unique():
    assert mount_name("Exports") == "Exports"
    assert mount_name("Q3/../Exports:*?") == "Q3 .. Exports"
    assert mount_name("") == "Folder"
    assert mount_name("exports", {"Exports"}) == "exports 2"


def test_the_folders_of_a_chat_are_capped_and_a_grant_is_mounted_once():
    folders = [{"grant_id": f"g{i}", "name": "Recordings"} for i in range(12)]
    folders.insert(1, {"grant_id": "g0", "name": "Again"})
    mounts = mount_folders(folders)
    assert len(mounts) == device.MAX_FOLDERS
    assert list(mounts)[:3] == ["Recordings", "Recordings 2", "Recordings 3"]
    assert [f.grant_id for f in mounts.values()][:2] == ["g0", "g1"]


def test_the_agent_is_told_mount_names_and_never_a_path_on_disk():
    note = folders_note({"Exports": AttachedFolder(grant_id="grant-1", name="Exports")})
    assert "/folders/Exports/" in note
    assert "grant-1" not in note


# ---------------------------------------------------------------------------
# The round trip
# ---------------------------------------------------------------------------

@dataclass
class FakeSession:
    session_id: str = "s1"
    folders: dict = field(default_factory=dict)
    device_calls: dict = field(default_factory=dict)


class FakeDesktop:
    """The desktop page: answers each device_call from a dict of files.

    ``mine`` is the files this agent made, which is what the shell lets it
    edit unasked; a write over an existing name is refused, as the shell
    refuses it. ``trashed`` is what went to the Trash.
    """

    def __init__(self, session, files=None, *, answer=True, reply=None):
        self.session = session
        self.files = dict(files or {})
        self.mine: set[str] = set()
        self.trashed: list[str] = []
        self.answer = answer
        self.reply = reply
        self.events: list[dict] = []

    async def emit(self, event: dict) -> None:
        self.events.append(event)
        if not self.answer:
            return
        result = self.reply if self.reply is not None else self._do(event)
        device.resolve_device_call(self.session, event["call_id"], result)

    def _key(self, event):
        return f"{event['grant_id']}:{event['path']}"

    def _do(self, event):
        op, args, key = event["op"], event["args"], self._key(event)
        prefix = f"{event['grant_id']}:"
        if op == DeviceOp.LS:
            base = event["path"].rstrip("/")
            names = {
                k[len(prefix):][len(base) + 1 if base else 0:].split("/")[0]
                for k in self.files if k.startswith(prefix + (base + "/" if base else ""))
            }
            return {"ok": True, "entries": [{"path": f"{base}/{n}".strip("/"), "is_dir": False} for n in sorted(names)]}
        if op == DeviceOp.READ:
            if key not in self.files:
                return {"ok": False, "code": "not_found", "message": "/Users/maya/Exports/x: No such file"}
            lines = self.files[key].split("\n")
            window = lines[args["offset"]: args["offset"] + args["limit"]]
            start = args["offset"] + 1
            return {"ok": True, "content": "\n".join(window), "start_line": start,
                    "end_line": start + len(window) - 1, "total_lines": len(lines)}
        if op == DeviceOp.BYTES:
            if key not in self.files:
                return {"ok": False, "code": "not_found"}
            data = self.files[key]
            window = data[args["offset"]: args["offset"] + args["limit"]]
            return {"ok": True, "data": base64.b64encode(window).decode(), "size": len(data)}
        if op == DeviceOp.WRITE:
            if key in self.files:
                return {"ok": False, "code": "exists"}
            self.files[key] = args["content"]
            self.mine.add(key)
            return {"ok": True}
        if op == DeviceOp.EDIT:
            # As the shell: the text is matched first, then whose file it is.
            text = self.files[key]
            if text.count(args["old_string"]) != 1:
                return {"ok": False, "code": "no_match"}
            if key not in self.mine and not args.get("approved"):
                return {"ok": False, "code": "not_yours"}
            self.files[key] = text.replace(args["old_string"], args["new_string"])
            return {"ok": True, "occurrences": 1}
        if op == DeviceOp.TRASH:
            if key not in self.files:
                return {"ok": False, "code": "not_found"}
            del self.files[key]
            self.trashed.append(key)
            return {"ok": True}
        if op == DeviceOp.GLOB:
            ext = args["pattern"].lstrip("*")
            return {"ok": True, "matches": [{"path": k[len(prefix):]} for k in sorted(self.files) if k.startswith(prefix) and k.endswith(ext)]}
        if op == DeviceOp.GREP:
            out = []
            for k, text in sorted(self.files.items()):
                if not k.startswith(prefix):
                    continue
                for i, line in enumerate(text.split("\n"), start=1):
                    if args["pattern"] in line:
                        out.append({"path": k[len(prefix):], "line": i, "text": line})
            return {"ok": True, "matches": out}
        return {"ok": False, "code": "failed"}


def _session_with(*names):
    s = FakeSession()
    s.folders = mount_folders([{"grant_id": f"grant-{n.lower()}", "name": n} for n in names])
    return s


def test_one_file_operation_is_one_device_call_naming_the_grant_not_a_path():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:signups.csv": "week,signups\n36,812"})
        result = await call_device(s, desk.emit, DeviceOp.READ, mount="Exports", path="signups.csv", offset=0, limit=10)
        return s, desk, result

    s, desk, result = asyncio.run(run())
    assert result["ok"] is True and "812" in result["content"]
    [event] = desk.events
    assert event["event"] == AgentEvent.DEVICE_CALL
    assert event["grant_id"] == "grant-exports" and event["path"] == "signups.csv"
    assert s.device_calls == {}, "an answered call leaves nothing waiting"


def test_a_failure_keeps_its_code_and_drops_the_shells_own_words():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s)
        return await call_device(s, desk.emit, DeviceOp.READ, mount="Exports", path="missing.csv", offset=0, limit=10)

    result = asyncio.run(run())
    assert result["ok"] is False and result["code"] == "not_found"
    assert "/Users/" not in result["message"], "a local path never reaches the model"


def test_no_desktop_app_is_an_answer_not_a_hung_turn():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, answer=False)
        result = await call_device(s, desk.emit, DeviceOp.LS, mount="Exports", timeout=0.05)
        return s, result

    s, result = asyncio.run(run())
    assert result["code"] == DeviceCode.TIMEOUT
    assert s.device_calls == {}


def test_a_folder_the_chat_does_not_have_is_refused_without_asking_the_computer():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s)
        return desk, await call_device(s, desk.emit, DeviceOp.LS, mount="Recordings")

    desk, result = asyncio.run(run())
    assert result["code"] == DeviceCode.NOT_ATTACHED
    assert desk.events == []


def test_an_unknown_code_from_the_shell_reads_as_a_plain_failure():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, reply={"ok": False, "code": "EACCES: permission denied, open '/Users/maya'"})
        return await call_device(s, desk.emit, DeviceOp.LS, mount="Exports")

    result = asyncio.run(run())
    assert result["code"] == DeviceCode.FAILED
    assert "/Users/" not in result["message"]


def test_a_files_bytes_come_whole_and_in_order_and_a_large_one_costs_one_call():
    s = _session_with("Launch")
    clip = bytes(range(256)) * 5000        # three pieces
    desk = FakeDesktop(s, {"grant-launch:q4/demo.mp4": clip})

    got = asyncio.run(device.fetch_file(s, desk.emit, "/folders/Launch/q4/demo.mp4", max_bytes=len(clip)))
    assert got == {"ok": True, "data": clip, "name": "demo.mp4"}
    assert [e["args"]["offset"] for e in desk.events] == [0, device.FETCH_CHUNK_BYTES, 2 * device.FETCH_CHUNK_BYTES]

    desk.events.clear()
    got = asyncio.run(device.fetch_file(s, desk.emit, "/folders/Launch/q4/demo.mp4", max_bytes=len(clip) - 1))
    assert got["code"] == DeviceCode.TOO_LARGE and got["size"] == len(clip) and len(desk.events) == 1


def test_a_file_that_changes_on_the_way_is_refused_not_stitched():
    s = _session_with("Launch")
    desk = FakeDesktop(s, {"grant-launch:demo.mp4": b"a" * (device.FETCH_CHUNK_BYTES + 10)})
    real = desk._do

    def shrinks(event):
        out = real(event)
        desk.files["grant-launch:demo.mp4"] = b"b" * (device.FETCH_CHUNK_BYTES + 5)
        return out

    desk._do = shrinks
    got = asyncio.run(device.fetch_file(s, desk.emit, "/folders/Launch/demo.mp4", max_bytes=10**9))
    assert not got["ok"] and got["code"] == DeviceCode.FAILED


@pytest.mark.parametrize("path, code", [
    ("/folders/Launch/../other/x.png", DeviceCode.OUTSIDE_FOLDER),
    ("/folders/Launch", DeviceCode.IS_DIRECTORY),
    ("/folders/Nope/x.png", DeviceCode.NOT_ATTACHED),
    ("/folders/Launch/gone.png", DeviceCode.NOT_FOUND),
])
def test_a_file_that_cannot_be_fetched_says_which_way(path, code):
    s = _session_with("Launch")
    got = asyncio.run(device.fetch_file(s, FakeDesktop(s).emit, path, max_bytes=10))
    assert not got["ok"] and got["code"] == code


# ---------------------------------------------------------------------------
# The harness: deepagents' file tools at /folders/
# ---------------------------------------------------------------------------

def _backend(s, desk, pause=None):
    return CompositeBackend(default=StateBackend(), routes={device.FOLDERS_ROOT: DeviceBackend(s, desk.emit, pause=pause)})


class FakePerson:
    """The approval card: records what it was shown and answers yes or no."""

    def __init__(self, yes: bool):
        self.yes = yes
        self.cards: list[tuple[str, dict]] = []

    async def __call__(self, event, payload, *, timeout=None):
        self.cards.append((event, payload))
        return {"approved": self.yes}


def test_the_harness_lists_attached_folders_and_reads_a_file_in_one():
    async def run():
        s = _session_with("Exports", "Recordings")
        desk = FakeDesktop(s, {"grant-exports:q3/signups.csv": "a\nb\nc"})
        backend = _backend(s, desk)
        root = await backend.als("/folders/")
        inside = await backend.als("/folders/Exports/q3")
        read = await backend.aread("/folders/Exports/q3/signups.csv", offset=1, limit=1)
        return root, inside, read

    root, inside, read = asyncio.run(run())
    assert [e["path"] for e in root.entries] == ["/folders/Exports/", "/folders/Recordings/"]
    assert [e["path"] for e in inside.entries] == ["/folders/Exports/q3/signups.csv"]
    assert read.file_data["content"] == "b"
    assert (read.start_line, read.end_line, read.total_lines, read.next_offset) == (2, 2, 3, 2)


def test_writing_makes_a_new_file_and_never_overwrites_one():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:theirs.csv": "keep"})
        backend = _backend(s, desk)
        made = await backend.awrite("/folders/Exports/chart.svg", "<svg/>")
        over = await backend.awrite("/folders/Exports/theirs.csv", "gone")
        return desk, made, over

    desk, made, over = asyncio.run(run())
    assert made.error is None and made.path == "/folders/Exports/chart.svg"
    assert desk.files["grant-exports:chart.svg"] == "<svg/>"
    assert over.error and desk.files["grant-exports:theirs.csv"] == "keep"


def test_an_edit_changes_a_file_the_agent_made_and_not_one_it_did_not():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:theirs.md": "hello"})
        backend = _backend(s, desk)
        await backend.awrite("/folders/Exports/notes.md", "draft one")
        mine = await backend.aedit("/folders/Exports/notes.md", "one", "two")
        theirs = await backend.aedit("/folders/Exports/theirs.md", "hello", "bye")
        return desk, mine, theirs

    desk, mine, theirs = asyncio.run(run())
    assert mine.error is None and desk.files["grant-exports:notes.md"] == "draft two"
    assert theirs.error and desk.files["grant-exports:theirs.md"] == "hello"


def test_search_and_glob_span_every_attached_folder():
    async def run():
        s = _session_with("Exports", "Notes")
        desk = FakeDesktop(s, {
            "grant-exports:signups.csv": "week,signups\n36,812",
            "grant-notes:plan.md": "signups target 900",
        })
        backend = _backend(s, desk)
        found = await backend.agrep("signups", path="/folders/")
        csvs = await backend.aglob("*.csv", path="/folders/")
        return found, csvs

    found, csvs = asyncio.run(run())
    assert {(m["path"], m["line"]) for m in found.matches} == {
        ("/folders/Exports/signups.csv", 1), ("/folders/Notes/plan.md", 1),
    }
    assert [m["path"] for m in csvs.matches] == ["/folders/Exports/signups.csv"]


def test_there_is_no_delete_for_good_and_a_path_out_of_the_folder_never_reaches_the_computer():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:a.csv": "x"})
        backend = _backend(s, desk)
        gone = await backend.adelete("/folders/Exports/a.csv")
        escape = await backend.aread("/folders/Exports/../../etc/passwd")
        return desk, gone, escape

    desk, gone, escape = asyncio.run(run())
    assert gone.error and desk.files == {"grant-exports:a.csv": "x"}
    assert escape.error and desk.events == []


def test_the_scratch_space_is_untouched_by_the_folders_mount(tmp_path):
    # StateBackend reads graph state and only runs inside a graph, so a
    # directory stands in for the scratch space: what matters is which
    # backend a path reaches.
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s)
        backend = CompositeBackend(
            default=FilesystemBackend(root_dir=str(tmp_path), virtual_mode=True),
            routes={device.FOLDERS_ROOT: DeviceBackend(s, desk.emit)},
        )
        await backend.awrite("/draft.md", "scratch")
        return desk, await backend.aread("/draft.md")

    desk, read = asyncio.run(run())
    assert "scratch" in read.file_data["content"]
    assert desk.events == [], "a path outside /folders/ is graph state, never the computer"


# ---------------------------------------------------------------------------
# The routes
# ---------------------------------------------------------------------------

AGENT = "insights"


def _client(user):
    app = FastAPI()
    app.include_router(agent_routes.router, prefix="/api/agents")
    app.dependency_overrides[auth_service.get_current_user_optional] = lambda: user
    return TestClient(app, raise_server_exceptions=False)


def _user(email="owner@example.com"):
    return User(id=uuid.uuid4(), email=email)


def test_the_composer_sets_the_folders_a_chat_may_reach():
    owner = _user()
    sid = None
    try:
        sid = str(uuid.uuid4())
        create_insights_session(sid, AGENT).user_id = owner.id
        res = _client(owner).put(f"/api/agents/{AGENT}/sessions/{sid}/folders", json={"folders": [
            {"grant_id": "g1", "name": "Exports"}, {"grant_id": "g2", "name": "Exports"},
        ]})
        assert res.status_code == 200
        assert [f["mount"] for f in res.json()["folders"]] == ["Exports", "Exports 2"]
        assert list(get_session(sid).folders) == ["Exports", "Exports 2"]
    finally:
        if sid:
            close_session(sid)


def test_a_path_is_not_accepted_where_a_grant_id_is_expected():
    owner = _user()
    sid = str(uuid.uuid4())
    try:
        create_insights_session(sid, AGENT).user_id = owner.id
        res = _client(owner).put(f"/api/agents/{AGENT}/sessions/{sid}/folders", json={"folders": [
            {"grant_id": "g1", "name": "Exports", "path": "/Users/maya/Exports"},
        ]})
        assert res.status_code == 422, "the cloud never stores where a folder is"
    finally:
        close_session(sid)


def test_the_desktop_answer_reaches_the_waiting_call_once():
    owner = _user()
    sid = str(uuid.uuid4())
    loop = asyncio.new_event_loop()
    try:
        s = create_insights_session(sid, AGENT)
        s.user_id = owner.id
        fut = loop.create_future()
        s.device_calls["c1"] = fut
        url = f"/api/agents/{AGENT}/sessions/{sid}/device-calls/c1"
        first = _client(owner).post(url, json={"ok": True, "entries": [{"path": "a.csv"}]})
        again = _client(owner).post(url, json={"ok": True})
        assert first.status_code == 200
        assert fut.result()["entries"] == [{"path": "a.csv"}]
        assert again.status_code == 409
    finally:
        loop.close()
        close_session(sid)


def test_a_stranger_cannot_answer_or_attach_on_someone_elses_chat():
    owner, stranger = _user(), _user("stranger@example.com")
    sid = str(uuid.uuid4())
    loop = asyncio.new_event_loop()
    try:
        s = create_insights_session(sid, AGENT)
        s.user_id = owner.id
        fut = loop.create_future()
        s.device_calls["c1"] = fut
        c = _client(stranger)
        assert c.post(f"/api/agents/{AGENT}/sessions/{sid}/device-calls/c1", json={"ok": True}).status_code == 404
        assert c.put(f"/api/agents/{AGENT}/sessions/{sid}/folders", json={"folders": []}).status_code == 404
        assert not fut.done()
    finally:
        loop.close()
        close_session(sid)


def test_an_agent_that_cannot_reach_folders_is_not_told_about_any():
    owner = _user()
    sid = str(uuid.uuid4())
    try:
        create_audit_session(sid, "audit_seo").user_id = owner.id
        res = _client(owner).put(f"/api/agents/audit_seo/sessions/{sid}/folders", json={"folders": [
            {"grant_id": "g1", "name": "Exports"},
        ]})
        assert res.status_code == 422
        assert get_session(sid).folders == {}
    finally:
        close_session(sid)


def test_the_agent_hears_about_a_change_of_folders_once():
    s = FakeSession()
    s.folders_announced = ()
    s.folders = mount_folders([{"grant_id": "g1", "name": "Exports"}])
    first = agent_routes._refresh_folders(s, "what's in my export?")
    second = agent_routes._refresh_folders(s, "and the week before?")
    s.folders = {}
    removed = agent_routes._refresh_folders(s, "thanks")
    assert "/folders/Exports/" in str(first)
    assert second == "and the week before?"
    assert "No folders are attached" in str(removed)


# What the app declares about its own computer: whether a recording's sound
# must stay there. The tools that act on it: tests/test_video_tools.py.

@pytest.mark.parametrize("declared, kept", [(True, True), (False, False), (None, False), ("yes", False)])
def test_a_chat_opens_knowing_whether_sound_stays_on_the_persons_computer(monkeypatch, declared, kept):
    """The field is taken off the body before an agent's own schema reads it:
    each refuses a field it does not know, so left in it would fail the start."""
    started: list[dict] = []

    async def no_pipeline(_agent, _sid, body, *_a, **_k):
        started.append(body)

    monkeypatch.setattr(agent_routes, "_dispatch_start", no_pipeline)
    for limit in ("_SESSION_STARTS_PER_USER", "_SESSION_STARTS_PER_ADDRESS"):
        monkeypatch.setattr(agent_routes, limit, RateLimit(limit=10, window_seconds=600.0))
    body = {"prompt": "cut the ums out of my talk", "screen": "canvas"}
    if declared is not None:
        body["speech_stays_here"] = declared
    sid = None
    try:
        res = _client(_user()).post(f"/api/agents/{AGENT}/sessions", json=body)
        assert res.status_code == 200, res.text
        sid = res.json()["session_id"]
        assert get_session(sid).speech_stays_here is kept
        assert started == [{"prompt": "cut the ums out of my talk", "screen": "canvas"}]
    finally:
        if sid:
            close_session(sid)


def test_each_message_says_it_again_and_an_older_app_changes_nothing():
    owner = _user()
    sid = str(uuid.uuid4())
    try:
        session = create_insights_session(sid, AGENT)
        session.user_id = owner.id
        client = _client(owner)

        def send(**declared):
            # A resolved comment reaches no model and no database: the
            # declaration is read off every kind of message alike.
            res = client.post(
                f"/api/agents/{AGENT}/sessions/{sid}/messages",
                json={"type": "resolve", "pin": {"thread_id": "t1", "artifact_id": "brief", "block": "headline"}, **declared},
            )
            assert res.status_code == 200, res.text
            return session.speech_stays_here

        assert send() is False, "an app that says nothing runs as it always did"
        assert send(speech_stays_here=True) is True
        assert send() is True, "silence is not a change of mind"
        assert send(speech_stays_here=False) is False
    finally:
        close_session(sid)


# ---------------------------------------------------------------------------
# The person's decisions: a card first, the computer only after a yes
# ---------------------------------------------------------------------------

@pytest.mark.parametrize("yes", [True, False])
def test_editing_a_file_duct_did_not_make_waits_for_the_persons_yes(yes):
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:plan.md": "signups target 900"})
        person = FakePerson(yes)
        result = await _backend(s, desk, pause=person).aedit("/folders/Exports/plan.md", "900", "1000")
        return desk, person, result

    desk, person, result = asyncio.run(run())
    [(event, card)] = person.cards
    assert event == AgentEvent.TOOL_APPROVAL_REQUIRED
    assert card["why"] == "edits_their_file" and card["server_name"] == "Exports" and card["tool"] == "plan.md"
    assert "900" in card["arguments"] and "1000" in card["arguments"], "the card shows the change itself"
    if yes:
        assert result.error is None and desk.files["grant-exports:plan.md"] == "signups target 1000"
    else:
        assert result.error == device.CODE_WORDS[DeviceCode.DECLINED]
        assert desk.files["grant-exports:plan.md"] == "signups target 900"


def test_an_edit_that_cannot_apply_or_cannot_be_shown_never_reaches_the_card():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:plan.md": "short " + "x" * 5000})
        person = FakePerson(True)
        backend = _backend(s, desk, pause=person)
        missing = await backend.aedit("/folders/Exports/plan.md", "absent", "y")
        huge = await backend.aedit("/folders/Exports/plan.md", "x" * 5000, "y")
        return person, missing, huge

    person, missing, huge = asyncio.run(run())
    assert missing.error and huge.error and person.cards == []


def test_with_nobody_to_ask_a_file_duct_did_not_make_stays_as_it_is():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:plan.md": "900"})
        return desk, await _backend(s, desk).aedit("/folders/Exports/plan.md", "900", "1")

    desk, result = asyncio.run(run())
    assert result.error and desk.files["grant-exports:plan.md"] == "900"


@pytest.mark.parametrize("yes", [True, False])
def test_a_file_goes_to_the_trash_only_after_the_person_says_yes(yes):
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:old/q2.csv": "x", "grant-exports:keep.csv": "y"})
        person = FakePerson(yes)
        said = await DeviceBackend(s, desk.emit, pause=person).atrash("/folders/Exports/old/q2.csv", "Superseded by the Q3 export.")
        return desk, person, said

    desk, person, said = asyncio.run(run())
    [(event, card)] = person.cards
    assert event == AgentEvent.TOOL_APPROVAL_REQUIRED
    assert card["why"] == "trashes_file" and card["tool"] == "old/q2.csv" and card["tool_title"] == "q2.csv"
    assert card["reason"] == "Superseded by the Q3 export."
    if yes:
        assert desk.trashed == ["grant-exports:old/q2.csv"] and "Trash" in said
    else:
        assert desk.trashed == [] and said == device.CODE_WORDS[DeviceCode.DECLINED]
    assert "grant-exports:keep.csv" in desk.files


def test_the_trash_asks_only_about_a_file_that_is_there_in_an_attached_folder():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:a.csv": "x"})
        person = FakePerson(True)
        backend = DeviceBackend(s, desk.emit, pause=person)
        said = [
            await backend.atrash("/folders/Exports/missing.csv"),
            await backend.atrash("/folders/Recordings/a.csv"),
            await backend.atrash("/folders/Exports/../../etc/passwd"),
            await backend.atrash("/notes.md"),
        ]
        alone = await DeviceBackend(s, desk.emit).atrash("/folders/Exports/a.csv")
        return desk, person, said, alone

    desk, person, said, alone = asyncio.run(run())
    assert person.cards == [] and desk.trashed == []
    assert all(said) and alone and desk.files == {"grant-exports:a.csv": "x"}


def _pptx(slides: list[str]) -> bytes:
    a = "http://schemas.openxmlformats.org/drawingml/2006/main"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as archive:
        for n, text in enumerate(slides, start=1):
            archive.writestr(f"ppt/slides/slide{n}.xml", f'<p:sld xmlns:p="p" xmlns:a="{a}"><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:sld>')
    return buf.getvalue()


def test_a_deck_in_the_folder_reads_as_text_through_the_documents_readers():
    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {
            "grant-exports:pitch.pptx": _pptx(["Acme", "Problem", "Ask"]),
            "grant-exports:broken.pdf": b"not a pdf",
        })
        backend = _backend(s, desk)
        deck = await backend.aread("/folders/Exports/pitch.pptx")
        window = await backend.aread("/folders/Exports/pitch.pptx", offset=2, limit=1)
        broken = await backend.aread("/folders/Exports/broken.pdf")
        return desk, deck, window, broken

    desk, deck, window, broken = asyncio.run(run())
    assert {e["op"] for e in desk.events} == {DeviceOp.BYTES}
    assert "Acme" in deck.file_data["content"] and "Ask" in deck.file_data["content"]
    assert window.file_data["content"] == "Problem" and window.start_line == 3
    assert broken.error and "damaged" in broken.error


def test_a_document_past_the_readers_cap_is_refused_after_one_piece():
    from service import documents

    async def run():
        s = _session_with("Exports")
        desk = FakeDesktop(s, {"grant-exports:scan.pdf": b"x" * (documents.MAX_BYTES + 1)})
        return desk, await _backend(s, desk).aread("/folders/Exports/scan.pdf")

    desk, got = asyncio.run(run())
    assert len(desk.events) == 1, "the first piece names the size; nothing more is fetched"
    assert got.error == DOCUMENT_WORDS[Unreadable.TOO_LARGE]


def test_the_shell_and_the_backend_name_failures_the_same_way():
    """desktop/src-tauri/src/folders/mod.rs answers with these strings; a code
    only one side knows would reach the model as a plain failure."""
    import re
    from pathlib import Path

    rust = (Path(__file__).resolve().parents[2] / "desktop/src-tauri/src/folders/mod.rs").read_text()
    shell_codes = set(re.findall(r'Code::\w+ => "(\w+)"', rust))
    assert shell_codes, "the shell's code table moved; update this test"
    assert shell_codes <= {c.value for c in DeviceCode}


def test_the_page_starts_the_jobs_an_agent_may_have_and_the_shell_knows_each():
    """Three lists of one thing. A job only the backend knows is refused by the
    page; one the page allows and the backend never asks for is a door left open."""
    import re
    from pathlib import Path

    from agents.core.device import DeviceJob

    root = Path(__file__).resolve().parents[2]
    page = (root / "app/src/lib/deviceJobs.js").read_text()
    allowed = {name.lower() for name in re.findall(r"EditorJob\.(\w+)", re.search(r"AGENT_JOBS = .*?\]", page, re.S)[0])}
    assert allowed == {job.value for job in DeviceJob}
    ops = set(re.findall(r'"(job_\w+)"', page))
    assert ops == {op.value for op in DeviceOp if op.value.startswith("job_")}
    shell = re.search(r"const JOBS: .*?= \[(.*?)\]", (root / "desktop/src-tauri/src/editor/jobs.rs").read_text(), re.S)[1]
    assert allowed <= set(re.findall(r'"(\w+)"', shell)) and not allowed & {"transcribe", "upload"}


# ---------------------------------------------------------------------------
# A chat keeps its folders: saved on the conversation, back when it reopens
# ---------------------------------------------------------------------------

def test_stored_folders_are_mounted_again_and_anything_malformed_is_skipped():
    assert device.folders_from_meta(None) == {}
    assert device.folders_from_meta({"folders": "Exports"}) == {}
    mounts = device.folders_from_meta({"folders": [
        1, {"name": "No grant"}, {"grant_id": "g1", "name": "Exports"},
    ]})
    assert list(mounts) == ["Exports"]
    assert device.folders_to_meta(mounts) == [{"grant_id": "g1", "name": "Exports"}]


@pytest.fixture
def stored(monkeypatch):
    """A project and one insights conversation in a throwaway database the
    routes read through ``db_session``."""
    from sqlmodel import Session as DbSession

    from models.content.conversation import AgentConversation
    from models.project import Project
    from tests.conftest import make_sqlite_engine

    eng = make_sqlite_engine()
    monkeypatch.setattr(agent_routes, "db_session", lambda: iter([DbSession(eng)]))
    with DbSession(eng) as db:
        owner = User(email="folders-owner@example.com")
        db.add(owner)
        db.commit()
        db.refresh(owner)
        project = Project(user_id=owner.id, name="Folders")
        db.add(project)
        db.commit()
        db.refresh(project)
        conv = AgentConversation(agent_type=AGENT, project_id=project.id, mode="insights")
        db.add(conv)
        db.commit()
        db.refresh(conv)
        ids = {"user": User(id=owner.id, email=owner.email), "project_id": project.id,
               "conversation_id": conv.id}

    def meta():
        with DbSession(eng) as db:
            return db.get(AgentConversation, ids["conversation_id"]).meta

    ids["meta"] = meta
    return ids


def test_a_chats_folders_are_kept_on_its_conversation_by_name_and_grant(stored):
    sid = str(uuid.uuid4())
    try:
        s = create_insights_session(sid, AGENT)
        s.user_id = stored["user"].id
        s.conversation_id = stored["conversation_id"]
        res = _client(stored["user"]).put(f"/api/agents/{AGENT}/sessions/{sid}/folders", json={"folders": [
            {"grant_id": "g1", "name": "Exports"},
        ]})
        assert res.status_code == 200
        assert res.json()["saved"] is True
        assert stored["meta"]()["folders"] == [{"grant_id": "g1", "name": "Exports"}]

        _client(stored["user"]).put(f"/api/agents/{AGENT}/sessions/{sid}/folders", json={"folders": []})
        assert "folders" not in stored["meta"](), "removing the last folder leaves nothing behind"
    finally:
        close_session(sid)


def test_a_reopened_chat_comes_back_with_its_folders(stored):
    first, again = str(uuid.uuid4()), str(uuid.uuid4())
    try:
        s = create_insights_session(first, AGENT)
        s.user_id = stored["user"].id
        s.conversation_id = stored["conversation_id"]
        _client(stored["user"]).put(f"/api/agents/{AGENT}/sessions/{first}/folders", json={"folders": [
            {"grant_id": "g1", "name": "Exports"},
        ]})
        body = {"project_id": str(stored["project_id"]),
                "conversation_id": str(stored["conversation_id"]), "resume": True}
        reopened = agent_routes._create_insights_session_with_conversation(AGENT, again, body)
        assert reopened.conversation_id == stored["conversation_id"]
        assert {n: f.grant_id for n, f in reopened.folders.items()} == {"Exports": "g1"}

        fresh = agent_routes._create_insights_session_with_conversation(
            AGENT, str(uuid.uuid4()), {"project_id": str(stored["project_id"]), "start_fresh": True},
        )
        assert fresh.folders == {}, "a new chat starts with no folders"
        close_session(fresh.session_id)
    finally:
        close_session(first)
        close_session(again)


def test_a_reopened_content_chat_comes_back_with_its_folders(stored):
    """Content builds its session on its own path, so it is held on its own."""
    from sqlmodel import Session as DbSession

    from models.content.conversation import AgentConversation

    with next(agent_routes.db_session()) as db:
        assert isinstance(db, DbSession)
        conv = AgentConversation(
            agent_type="tiktok_studio", project_id=stored["project_id"], mode="draft_post",
            meta={"folders": [{"grant_id": "g1", "name": "Launch"}]},
        )
        db.add(conv)
        db.commit()
        conv_id = conv.id
    again = str(uuid.uuid4())
    try:
        reopened = agent_routes._create_session_for("tiktok_studio", again, {
            "mode": "draft_post", "project_id": str(stored["project_id"]),
            "conversation_id": str(conv_id), "resume": True,
        })
        assert {n: f.grant_id for n, f in reopened.folders.items()} == {"Launch": "g1"}
    finally:
        close_session(again)


async def test_the_opening_turn_names_the_folders_a_chat_already_has(emitted):
    from agents.insights.v1.runner import AutonomousInsightsRunner
    from tests.fakes import RecordingFake

    s = create_insights_session(str(uuid.uuid4()), AGENT)
    s.folders = mount_folders([{"grant_id": "g1", "name": "Exports"}])
    llm = RecordingFake(responses=[AIMessage(content="Reading it now.")])
    try:
        await AutonomousInsightsRunner(api_key="unused-no-network").run_session(
            s.session_id, emitted, llm=llm, session=s, prompt="what's in my export?",
            chat_idle_timeout=0.01,
        )
        opening = [m for m in llm.requests[0]["messages"] if m.type == "human"][-1]
        assert "/folders/Exports/" in str(opening.content)
        assert "what's in my export?" in str(opening.content)
        assert s.folders_announced == ("Exports",), "the first message does not repeat it"
    finally:
        close_session(s.session_id)


def test_a_save_that_fails_still_mounts_and_says_so(stored, monkeypatch):
    sid = str(uuid.uuid4())
    try:
        s = create_insights_session(sid, AGENT)
        s.user_id = stored["user"].id
        s.conversation_id = stored["conversation_id"]

        def broken():
            raise RuntimeError("database went away")
            yield  # pragma: no cover

        monkeypatch.setattr(agent_routes, "db_session", broken)
        res = _client(stored["user"]).put(f"/api/agents/{AGENT}/sessions/{sid}/folders", json={"folders": [
            {"grant_id": "g1", "name": "Exports"},
        ]})
        assert res.status_code == 200
        assert res.json()["saved"] is False, "the composer says a reopened chat will not have them"
        assert list(get_session(sid).folders) == ["Exports"], "the chat works in them now all the same"
    finally:
        close_session(sid)
