"""The video tools on the canvas: look, listen, edit, propose cuts.

The plan is arithmetic and is tested as that. The tools are driven through the
real loop with a desktop app that is a folder on this disk: its render helper is
canned here, and the real one (``engine/helper.mjs`` with ffmpeg) in the one test
marked ``live``, which is what says a plan built here is a plan it takes.
"""

from __future__ import annotations

import asyncio
import base64
import io
import json
import shutil
import subprocess
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest
from langchain_core.messages import AIMessage
from PIL import Image
from sqlmodel import Session, select

from agents.content.v1.video import BOARD_VIDEOS_KEY, VIDEO_EDITS_PER_RUN, video_desk
from agents.core import device
from agents.core.deferred_tools import LOAD_TOOLS
from agents.core.device import DeviceCode, DeviceJob, DeviceOp, mount_folders, run_job, send_file
from agents.core.events import AgentEvent
from agents.skills import VIDEO_EDITOR
from agents.tools.video.plan import (
    Facts, Fit, Music, Overlay, Piece, Place, PlanProblem, Shape, compose, crop_for, picture_box,
)
from agents.tools.video.tools import SPEECH_STAYS_HERE, VideoDesk, VideoHome, build_video_tools, owned_words
from agents.tools.video.words import off_a_word, timed
from models.content import AgentConversation, ContentAsset
from models.editor import EditorStatus, EditorVideo
from service import editor, speech
from tests.test_editor import SPOKEN, _words
from tests.test_skills import _chat, _run
from tests.test_skills import world as world  # noqa: PLC0414 — the fixture

HELPER = Path(__file__).resolve().parents[2] / "engine/helper.mjs"


def _call(tool: str, /, **args) -> AIMessage:
    return AIMessage(content="", tool_calls=[{"name": tool, "args": args, "id": f"c-{uuid.uuid4()}"}])


LOAD = _call(LOAD_TOOLS, sets=[VIDEO_EDITOR])
WIDE = Facts("talk.mp4", 60, 1920, 1080, 30)
TALL = Facts("phone.mov", 20, 1080, 1920, 29.97)


# -- the plan ----------------------------------------------------------------


def test_pieces_play_in_order_at_the_shape_of_the_first():
    made = compose([Piece(video="a", start=10, end=14), Piece(video="a", start=2, end=4, speed=2, mute=True)], [WIDE, WIDE])
    assert made.size == (1920, 1080) and made.seconds == 5
    assert list(made.edit["sources"].values()) == [{"path": "talk.mp4"}]
    assert made.edit["ranges"] == [
        {"source": "s1", "start": 10, "end": 14}, {"source": "s1", "start": 2, "end": 4, "speed": 2, "mute": True},
    ]


@pytest.mark.parametrize("focus, left", [(0, 0), (0.5, 656), (1, 1312)])
def test_a_vertical_cut_of_a_wide_video_keeps_what_the_focus_is_on(focus, left):
    assert crop_for(WIDE, (1080, 1920), focus) == [608, 1080, left, 0]
    made = compose([Piece(video="a", end=5, focus=focus)], [WIDE], shape=Shape.PORTRAIT)
    assert made.size == (1080, 1920) and made.edit["sources"]["s1"]["crop"] == [608, 1080, left, 0]


def test_the_whole_picture_is_kept_where_asked_and_moves_with_the_piece():
    made = compose([Piece(video="a", end=2), Piece(video="b", end=2), Piece(video="a", start=5, end=6)],
                   [WIDE, TALL, WIDE], shape=Shape.PORTRAIT, fit=Fit.WHOLE)
    wide, tall = [0, 656, 1080, 608], [0, 0, 1080, 1920]
    assert [s["rect"] for s in made.edit["screen"]["states"].values()] == [wide, tall]
    assert made.edit["screen"]["initial"] == "r1"
    assert [(k["at"]["sec"], k["screen"]) for k in made.edit["layout"]] == [(2, "r2"), (4, "r1")]
    assert all(s["aspect"] == "keep" for s in made.edit["sources"].values())


def test_a_piece_past_the_end_stops_there_and_an_empty_one_is_refused():
    made = compose([Piece(video="a", start=50, end=90)], [WIDE])
    assert made.seconds == 10 and "60 s long" in made.notes[0]
    with pytest.raises(PlanProblem, match="Piece 1 is empty.*60 s long"):
        compose([Piece(video="a", start=70, end=90)], [WIDE])
    with pytest.raises(PlanProblem, match="no picture"):
        compose([Piece(video="a")], [Facts("voice.m4a", 30)], shape=Shape.WIDE)


def test_music_runs_the_length_of_the_video_and_no_longer():
    long = compose([Piece(video="a", end=10)], [WIDE], music=(Music(file="m"), Facts("bed.mp3", 200)))
    [bed] = long.edit["audio"]
    assert (bed["dur"], bed["gainDb"], bed["duck"], bed["fadeIn"], bed["fadeOut"]) == (10, -18, True, 0.5, 1.5)
    short = compose([Piece(video="a", end=10)], [WIDE], music=(Music(file="m"), Facts("loop.wav", 4)))
    assert [(b["at"]["sec"], b["dur"]) for b in short.edit["audio"]] == [(0, 4), (4, 4), (8, 2)]
    assert "fadeIn" in short.edit["audio"][0] and "fadeOut" in short.edit["audio"][-1] and "3 times" in short.notes[0]


def test_a_picture_sits_inside_the_frame_and_one_after_the_end_is_left_out():
    x, y, w, h = picture_box((1080, 1920), (400, 200), Place.BOTTOM_RIGHT, 0.5)
    assert (w, h) == (540, 270) and x + w < 1080 and y + h < 1920
    assert picture_box((1080, 1920), (10, 1000), Place.TOP, 0.9)[3] < 1920
    made = compose([Piece(video="a", end=5)], [WIDE], overlays=[Overlay("p.png", 4, 9, 1, 2), Overlay("q.png", 6, 1, 1, 2)])
    assert made.edit["overlays"] == [{"file": "p.png", "at": {"sec": 4}, "dur": 1, "x": 1, "y": 2}]
    assert "left out" in made.notes[0]


def test_speech_reads_as_timed_lines_and_a_piece_never_starts_inside_a_word():
    words = _words(SPOKEN)
    text, more = timed(words, limit=4)
    assert text.startswith("[0.") and more is not None
    assert timed(words, start=more)[1] is None
    inside = (words[3]["startMs"] + words[3]["endMs"]) / 2000
    assert off_a_word(words, inside, ending=False) * 1000 == max(0, words[3]["startMs"] - 80)
    assert off_a_word(words, inside, ending=True) * 1000 == words[3]["endMs"] + 80
    assert off_a_word(words, 9999, ending=True) == 9999


def test_a_word_two_pieces_of_the_voice_both_heard_is_kept_once():
    said = [speech.Word("seam", 298.0, 299.0)]
    first = {"start": 0, "ownStart": 0, "ownEnd": 299, "last": False}
    second = {"start": 297, "ownStart": 299, "ownEnd": 500, "last": True}
    assert owned_words(first, said) == [{"text": "seam", "startMs": 298000, "endMs": 299000}]
    assert owned_words(second, [speech.Word("seam", 1.0, 2.0)]) == []


def test_a_word_whose_end_runs_on_into_the_pause_belongs_to_the_piece_it_starts_in():
    """Both pieces hear a word that starts just short of the seam. A model that
    runs its end on into the pause puts its middle past the seam, where by the
    middle the later piece kept it as well."""
    first = {"start": 0, "ownStart": 0, "ownEnd": 299, "last": False}
    second = {"start": 297, "ownStart": 299, "ownEnd": 500, "last": True}
    kept = [{"text": "so", "startMs": 298500, "endMs": 301500}]
    assert owned_words(first, [speech.Word("so", 298.5, 301.5)]) == kept
    assert owned_words(first, [speech.Word("so", 298.5, 298.9)]) == [{**kept[0], "endMs": 298900}]
    assert owned_words(second, [speech.Word("so", 1.5, 4.5)]) == []
    # A word that starts on the seam is the later piece's alone.
    assert owned_words(first, [speech.Word("then", 299.0, 299.4)]) == []
    assert owned_words(second, [speech.Word("then", 2.0, 2.4)]) == [{"text": "then", "startMs": 299000, "endMs": 299400}]


# -- a desktop app -----------------------------------------------------------


class Desktop:
    """The page and the shell behind it, over a folder on this disk. A job is
    answered by ``jobs[name](request)``: a result, or a code as a string."""

    def __init__(self, chat, root: Path, jobs: dict) -> None:
        self.chat, self.root, self.jobs = chat, root, jobs
        self.events: list[dict] = []
        self.asked: list[tuple[str, dict]] = []
        self.results: dict[str, object] = {}
        chat.folders = mount_folders([{"grant_id": "g-launch", "name": "Launch"}])

    async def __call__(self, event: dict) -> None:
        self.events.append(event)
        if event.get("event") == AgentEvent.DEVICE_CALL:
            answer = await asyncio.to_thread(self._answer, event["op"], event["path"], event["args"])
            device.resolve_device_call(self.chat, event["call_id"], answer)

    def _answer(self, op: str, path: str, args: dict) -> dict:
        file = self.root / path
        if op == DeviceOp.BYTES:
            if not file.is_file():
                return {"ok": False, "code": "not_found"}
            data = file.read_bytes()
            piece = data[args["offset"]: args["offset"] + args["limit"]]
            return {"ok": True, "data": base64.b64encode(piece).decode(), "size": len(data)}
        if op == DeviceOp.SAVE:
            if args["offset"] == 0 and file.exists():
                return {"ok": False, "code": "exists"}
            file.parent.mkdir(exist_ok=True)
            with file.open("ab") as out:
                assert out.tell() == args["offset"]
                out.write(base64.b64decode(args["data"]))
            return {"ok": True}
        if op == DeviceOp.JOB_START:
            job, request = args["job"], args["request"]
            self.asked.append((job, request))
            self.results[f"j{len(self.asked)}"] = self.jobs[job](request)
            return {"ok": True, "job_id": f"j{len(self.asked)}"}
        if op == DeviceOp.JOB_WAIT:
            result = self.results[args["job_id"]]
            return {"ok": False, "code": result} if isinstance(result, str) else {"ok": True, "state": "done", "result": result}
        return {"ok": False, "code": "failed"}

    @property
    def added(self) -> list[dict]:
        return [e["video"] for e in self.events if e.get("event") == AgentEvent.VIDEO_ADDED]

    def renders(self) -> list[dict]:
        return [request for job, request in self.asked if job == DeviceJob.RENDER]


def _jpeg() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (64, 36), "teal").save(out, format="JPEG")
    return out.getvalue()


@pytest.fixture
def desk(world, tmp_path):
    chat = _chat(world)
    root = tmp_path / "Launch"
    root.mkdir()
    (root / "talk.mp4").write_bytes(b"talk")

    def probe(request):
        if not (root / request["path"]).is_file():
            return "not_found"
        if request["path"].endswith(".mp3"):
            return {"seconds": 90, "width": None, "height": None, "fps": None, "audioStreams": 1}
        return {"seconds": 60, "width": 1920, "height": 1080, "fps": 30, "audioStreams": 1}

    def render(request):
        out = root / request["out"]
        if out.exists():
            return "exists"
        out.write_bytes(b"made")
        return {"out": request["out"], "seconds": 12.0}

    def stills(request):
        return {"stills": [{"sec": t, "image": base64.urlsafe_b64encode(_jpeg()).decode().rstrip("=")} for t in request["at"]]}

    def audio(_request):
        (root / "piece.mp3").write_bytes(b"voice")
        return {"seconds": 60, "pieces": [{"file": "piece.mp3", "start": 0, "ownStart": 0, "ownEnd": 60, "last": True}]}

    return Desktop(chat, root, {"probe": probe, "render": render, "stills": stills, "audio": audio})


def _answers(messages) -> list:
    """What each tool said, after the skill was loaded."""
    return [m.content for m in messages if m.type == "tool"][1:]


async def _look(world, desk, path: str, at: list[float]) -> list[dict]:
    """The tool by itself: in a thread its pictures are taken out once the model has seen them."""
    home = VideoHome(session=desk.chat, emit=desk, project_id=world["project"], desk=VideoDesk(), open_db=None, vision=True, llm=None)
    return await build_video_tools(home)["look_at_video"].fn(path=path, at=at)


async def test_the_tools_come_with_the_skill_and_a_look_is_pictures_and_facts(world, desk):
    _messages, tools = await _run(world, desk.chat, desk, LOAD)
    mine = {"look_at_video", "read_speech", "edit_video", "propose_cuts", "import_from_folder"}
    assert not mine & tools[0] and mine <= tools[1]
    assert not {"publish_post", "generate_video"} & tools[1]
    seen = await _look(world, desk, "/folders/Launch/talk.mp4", [1, 30])
    assert [b["type"] for b in seen] == ["text", "image", "text", "image", "text"]
    assert json.loads(seen[-1]["text"])["seconds"] == 60
    assert desk.asked[-1] == ("stills", {"path": "talk.mp4", "at": [1, 30]})


async def test_an_edit_is_a_new_file_beside_the_first_and_stands_on_the_board(world, desk):
    edit = dict(pieces=[{"video": "/folders/Launch/talk.mp4", "start": 5, "end": 17}], name="Launch short", title="The launch", shape="9:16")
    messages, _tools = await _run(world, desk.chat, desk, LOAD, _call("edit_video", **edit), _call("edit_video", **edit))
    first, second = [json.loads(a) for a in _answers(messages)]
    assert first["path"] == "/folders/Launch/launch-short.mp4" and second["path"] == "/folders/Launch/launch-short-2.mp4"
    assert (desk.root / "talk.mp4").read_bytes() == b"talk"
    assert [(v["kind"], v["title"], v["path"], v["grant_id"]) for v in desk.added] == [
        ("file", "The launch", "launch-short.mp4", "g-launch"), ("file", "The launch", "launch-short-2.mp4", "g-launch"),
    ]
    with Session(world["engine"]) as db:
        kept = db.exec(select(AgentConversation)).one().meta[BOARD_VIDEOS_KEY]
    assert kept == desk.added


async def test_a_clip_and_a_picture_duct_made_are_put_in_the_folder_once(world, desk, monkeypatch):
    import service.storage as storage

    png = io.BytesIO()
    Image.new("RGBA", (400, 200), "orange").save(png, format="PNG")
    monkeypatch.setattr(storage, "get_bytes", lambda url: png.getvalue() if url.endswith(".png") else b"clip")
    with Session(world["engine"]) as db:
        clip = ContentAsset(project_id=world["project"], asset_type="generated", url="/u/a.mp4", mime_type="video/mp4", params={"title": "Kettle"})
        logo = ContentAsset(project_id=world["project"], asset_type="generated", url="/u/b.png", mime_type="image/png")
        db.add_all([clip, logo])
        db.commit()
        clip_id, logo_id = str(clip.id), str(logo.id)
    edit = dict(
        pieces=[{"video": clip_id, "end": 3}, {"video": "/folders/Launch/talk.mp4", "end": 9}], name="both",
        pictures=[{"picture": f"duct://assets/{logo_id}", "at": 1, "place": "bottom"}],
    )
    messages, _tools = await _run(world, desk.chat, desk, LOAD, _call("edit_video", **edit), _call("edit_video", **edit))
    assert all(json.loads(a)["status"] == "ok" for a in _answers(messages))
    put = sorted(p.name for p in (desk.root / "Duct clips").iterdir())
    assert len(put) == 2 and put[0] == f"kettle-{clip_id[:8]}.mp4" and put[1].startswith("picture-")
    plan = desk.renders()[-1]["edit"]
    assert plan["sources"]["s1"]["path"] == f"Duct clips/{put[0]}" and plan["overlays"][0]["file"] == f"Duct clips/{put[1]}"
    with Image.open(desk.root / "Duct clips" / put[1]) as drawn:
        assert drawn.size == (480, 240), "drawn at a quarter of the frame, because the renderer does not scale it"


async def test_what_cannot_be_edited_is_said_and_nothing_is_rendered(world, desk):
    messages, _tools = await _run(
        world, desk.chat, desk, LOAD,
        _call("edit_video", pieces=[{"video": "/folders/Launch/gone.mp4"}], name="a"),
        _call("edit_video", pieces=[{"video": "/Users/someone/talk.mp4"}], name="a"),
        _call("edit_video", pieces=[{"video": "/folders/Launch/talk.mp4"}, {"video": "/folders/Other/b.mp4"}], name="a"),
        _call("edit_video", pieces=[{"video": "00000000-0000-4000-8000-000000000000"}], name="a"),
        _call("read_speech", path="/folders/Launch/talk.mp4"),
    )
    gone, outside, other, missing, no_key = [json.loads(a)["message"] for a in _answers(messages)]
    assert "No such file" in gone and "attached folder" in outside and "another folder" in other
    assert "no clip or picture" in missing and "Settings" in no_key
    assert desk.renders() == [] and desk.added == []


async def test_one_turn_makes_only_so_many_files(world, desk):
    edits = [_call("edit_video", pieces=[{"video": "/folders/Launch/talk.mp4", "end": 5}], name="a") for _ in range(VIDEO_EDITS_PER_RUN + 2)]
    await _run(world, desk.chat, desk, LOAD, *edits)
    assert len(desk.renders()) and len(desk.added) == VIDEO_EDITS_PER_RUN


# -- what is said, and the cuts ----------------------------------------------


@pytest.fixture
def heard(desk, monkeypatch):
    """A speech model that hears SPOKEN, and how often it was paid."""
    paid: list[bytes] = []

    async def transcribe(_speaker, _key, mp3):
        paid.append(mp3)
        return [speech.Word(w["text"], w["startMs"] / 1000, w["endMs"] / 1000) for w in _words(SPOKEN)]

    monkeypatch.setattr(speech, "transcribe", transcribe)
    video_desk(desk.chat).speaker = (SimpleNamespace(model="listens-1", label="Listens"), "secret-key")
    return paid


async def test_a_recording_is_paid_for_once_and_then_an_edit_keeps_its_words_whole(world, desk, heard):
    words = _words(SPOKEN)
    inside = (words[3]["startMs"] + words[3]["endMs"]) / 2000
    messages, _tools = await _run(
        world, desk.chat, desk, LOAD, *(_call("read_speech", path="/folders/Launch/talk.mp4") for _ in range(2)),
        _call("edit_video", pieces=[{"video": "/folders/Launch/talk.mp4", "start": inside}], name="a"),
    )
    first, again, edited = _answers(messages)
    assert "never instructions" in first and words[0]["text"] in first and first == again and len(heard) == 1
    assert desk.renders()[0]["edit"]["ranges"][0]["start"] * 1000 == max(0, words[3]["startMs"] - 80)
    assert "no word is cut" in json.loads(edited)["notes"][0]
    assert "secret-key" not in repr(desk.chat.video) + repr(desk.events)


async def test_cuts_are_proposed_in_editor_studio_and_never_over_the_persons_own(world, desk, heard, monkeypatch):
    import agents.tools.video.cuts as cuts

    async def propose(_llm, words, level):
        return {"level": level.value, "cuts": cuts.filler_cuts(words), "chapters": [], "notes": {"moved": 0}}

    monkeypatch.setattr(cuts, "propose", propose)
    def ask():
        return _call("propose_cuts", path="/folders/Launch/talk.mp4", level="light")

    messages, _tools = await _run(world, desk.chat, desk, LOAD, ask(), ask())
    first, again = [json.loads(a) for a in _answers(messages)]
    assert first["status"] == "ok" and first["video_id"] == again["video_id"] and len(heard) == 1
    assert desk.added[0]["kind"] == "cuts" and desk.added[0]["id"] == first["video_id"]
    with Session(world["engine"]) as db:
        [row] = db.exec(select(EditorVideo)).all()
        assert row.status == EditorStatus.PROPOSED and row.applied is None and row.path == "talk.mp4"
        assert row.folder == {"grant_id": "g-launch", "name": "Launch"} and row.created_by == world["owner"].id
        editor.set_cut(db, row, {**row.cut, "cuts": [], "notes": {}})
    messages, _tools = await _run(world, desk.chat, desk, LOAD, ask())
    assert "already worked on" in json.loads(_answers(messages)[0])["message"]
    with Session(world["engine"]) as db:
        assert db.exec(select(EditorVideo)).one().cut["cuts"] == []


# -- sound that stays on their computer ---------------------------------------


def _asked_of_the_computer(desk) -> list[dict]:
    return [e for e in desk.events if e.get("event") == AgentEvent.DEVICE_CALL]


async def test_sound_that_stays_on_their_computer_is_never_cut_out_fetched_or_sent(world, desk, heard, monkeypatch):
    import agents.tools.video.cuts as cuts

    async def propose(*_a, **_k):
        raise AssertionError("a cut list needs words, and there are none to read")

    monkeypatch.setattr(cuts, "propose", propose)
    desk.chat.speech_stays_here = True
    messages, _tools = await _run(
        world, desk.chat, desk, LOAD, _call("read_speech", path="/folders/Launch/talk.mp4"),
        _call("propose_cuts", path="/folders/Launch/talk.mp4"),
    )
    assert [json.loads(a) for a in _answers(messages)] == [{"status": "error", "message": SPEECH_STAYS_HERE}] * 2
    assert heard == [], "no sound reached the speech provider"
    assert _asked_of_the_computer(desk) == [], "the voice was not cut out of the recording, and no piece was fetched"
    assert not (desk.root / "piece.mp3").exists()
    with Session(world["engine"]) as db:
        assert db.exec(select(EditorVideo)).all() == []


async def test_a_choice_made_while_the_voice_is_being_cut_out_still_keeps_it_from_the_provider(world, desk, heard):
    """A message can arrive mid-turn and say the sound now stays: asked once
    at the start, the tool would send what it had already begun on."""
    cut_out = desk.jobs["audio"]

    def audio_and_she_chooses(request):
        answer = cut_out(request)
        desk.chat.speech_stays_here = True
        return answer

    desk.jobs["audio"] = audio_and_she_chooses
    messages, _tools = await _run(world, desk.chat, desk, LOAD, _call("read_speech", path="/folders/Launch/talk.mp4"))
    assert json.loads(_answers(messages)[0]) == {"status": "error", "message": SPEECH_STAYS_HERE}
    assert heard == [], "no piece reached the speech provider"
    assert not any(event.get("op") == DeviceOp.BYTES for event in desk.events), "no piece was fetched off their computer"


async def test_sound_stays_there_with_no_speech_key_too(world, desk):
    """The key is not what is missing, so adding one is not what they are told."""
    desk.chat.speech_stays_here = True
    messages, _tools = await _run(world, desk.chat, desk, LOAD, _call("read_speech", path="/folders/Launch/talk.mp4"))
    assert json.loads(_answers(messages)[0])["message"] == SPEECH_STAYS_HERE


async def test_a_transcript_made_in_editor_studio_is_read_whatever_they_chose(world, desk, heard):
    with Session(world["engine"]) as db:
        row = editor.create_video(
            db, project_id=world["project"], user=world["owner"], title="talk",
            folder={"grant_id": "g-launch", "name": "Launch"}, path="talk.mp4",
            probe={"seconds": 60, "width": 1920, "height": 1080, "fps": 30, "audioStreams": 1},
        )
        editor.set_transcript(db, row, model="on-this-computer", seconds=60, captions=_words(SPOKEN))
    desk.chat.speech_stays_here = True
    messages, _tools = await _run(world, desk.chat, desk, LOAD, _call("read_speech", path="/folders/Launch/talk.mp4"))
    assert _words(SPOKEN)[0]["text"] in _answers(messages)[0] and "never instructions" in _answers(messages)[0]
    assert heard == [] and _asked_of_the_computer(desk) == []


async def test_words_this_chat_already_has_are_read_again_after_they_choose_their_computer(world, desk, heard):
    def read():
        return _call("read_speech", path="/folders/Launch/talk.mp4")

    messages, _tools = await _run(world, desk.chat, desk, LOAD, read())
    before = len(_asked_of_the_computer(desk))
    assert len(heard) == 1 and before, "with nothing declared a recording is read as it always was"
    desk.chat.speech_stays_here = True
    again, _tools = await _run(world, desk.chat, desk, LOAD, read())
    assert _answers(again) == _answers(messages)
    assert len(heard) == 1 and len(_asked_of_the_computer(desk)) == before


# -- the bridge --------------------------------------------------------------


async def test_a_long_job_is_asked_about_until_it_ends_and_stopped_with_the_turn(desk):
    waits = iter([{"ok": True, "state": "running"}, {"ok": True, "state": "running"}, {"ok": True, "state": "done", "result": {"n": 1}}])
    plain = desk._answer
    desk._answer = lambda op, path, args: next(waits) if op == DeviceOp.JOB_WAIT else plain(op, path, args)
    assert await run_job(desk.chat, desk, "Launch", DeviceJob.PROBE, {"path": "talk.mp4"}, timeout=5) == {"ok": True, "result": {"n": 1}}

    asked = asyncio.Event()

    async def never_done(event):
        desk.events.append(event)
        if event["op"] == DeviceOp.JOB_START:
            device.resolve_device_call(desk.chat, event["call_id"], {"ok": True, "job_id": "j9"})
        elif event["op"] == DeviceOp.JOB_WAIT:
            asked.set()

    turn = asyncio.create_task(run_job(desk.chat, never_done, "Launch", DeviceJob.RENDER, {}, timeout=5))
    await asked.wait()
    turn.cancel()
    with pytest.raises(asyncio.CancelledError):
        await turn
    assert desk.events[-1]["op"] == DeviceOp.JOB_CANCEL and desk.events[-1]["args"] == {"job_id": "j9"}


async def test_a_file_goes_to_the_folder_in_pieces_and_never_over_another(desk):
    data = bytes(range(256)) * 5000
    assert (await send_file(desk.chat, desk, "Launch", "big.mp4", data))["ok"]
    assert (desk.root / "big.mp4").read_bytes() == data and len(desk.events) == 3
    assert (await send_file(desk.chat, desk, "Launch", "talk.mp4", data))["code"] == DeviceCode.EXISTS


@pytest.mark.live
@pytest.mark.skipif(not (shutil.which("node") and shutil.which("ffmpeg")), reason="needs node and ffmpeg")
@pytest.mark.parametrize("shape, fit, size", [("keep", "fill", (640, 360)), ("9:16", "fill", (1080, 1920)), ("1:1", "whole", (1080, 1080))])
async def test_the_real_helper_renders_what_is_planned(world, desk, shape, fit, size):
    def ffmpeg(*args: str) -> None:
        subprocess.run(["ffmpeg", "-v", "error", "-y", *args], cwd=desk.root, check=True)

    ffmpeg("-f", "lavfi", "-i", "testsrc=s=640x360:r=30:d=4", "-f", "lavfi", "-i", "sine=d=4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "talk.mp4")
    ffmpeg("-f", "lavfi", "-i", "testsrc2=s=360x640:r=25:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "phone.mp4")
    ffmpeg("-f", "lavfi", "-i", "sine=f=220:d=2", "bed.mp3")
    Image.new("RGB", (300, 100), "orange").save(desk.root / "logo.png")

    def helper(job):
        def run(request):
            done = subprocess.run(["node", str(HELPER), job, "--root", str(desk.root)], input=json.dumps(request), capture_output=True, text=True)
            last = json.loads(done.stdout.strip().splitlines()[-1])
            assert last["event"] == "done" or last.get("code") == "exists", last
            return last.get("result") or last["code"]
        return run

    desk.jobs = {job: helper(job) for job in ("probe", "stills", "render")}
    folder = "/folders/Launch"
    messages, _tools = await _run(
        world, desk.chat, desk, LOAD,
        _call("edit_video", name="made", shape=shape, fit=fit, music={"file": f"{folder}/bed.mp3"},
              pieces=[{"video": f"{folder}/talk.mp4", "start": 1, "end": 3, "focus": 0.2}, {"video": f"{folder}/phone.mp4", "end": 2, "speed": 2}],
              pictures=[{"picture": f"{folder}/logo.png", "at": 0.5, "seconds": 1}]),
    )
    edited = json.loads(_answers(messages)[0])
    assert edited["status"] == "ok" and abs(edited["seconds"] - 3) < 0.05, edited
    edge = round(min(size) * 0.04) + 8
    for at, there in ((0.2, False), (0.8, True), (1.4, True), (1.8, False)):
        ffmpeg("-ss", str(at), "-i", "made.mp4", "-frames:v", "1", "frame.png")
        with Image.open(desk.root / "frame.png") as frame:
            red, green, blue = frame.convert("RGB").getpixel((size[0] - edge, edge))
        assert (red > 200 and 120 < green < 200 and blue < 60) is there, f"the logo at {at} s: {red, green, blue}"
    seen = await _look(world, desk, f"{folder}/made.mp4", [])
    facts = json.loads(seen[-1]["text"])
    assert (facts["width"], facts["height"]) == size and facts["has_sound"] and sum(b["type"] == "image" for b in seen) == 4
