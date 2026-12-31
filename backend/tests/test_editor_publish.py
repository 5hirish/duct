"""Editor Studio, the way out (issue #599): a finished video goes to a
scheduler from the person's computer, and is posted on their click.

Five things are pinned here.

**The file never passes through Duct.** The scheduler is asked where the
file goes and the answer is handed to the page; no test below sees the
video uploaded from this process. The uploads here are the picture the
person chose, a small JPEG, and the render's caption file, a few kilobytes
of text, each sent for that post only. A caption file the scheduler will
not take costs the captions, never the video.

**The page never names the file.** The scheduler's name for it is kept on the
row at the ticket and read from there at the post, so a page cannot post
something it did not send through this video.

**Publishing is a member's click**, recorded in ``activity_logs``, and it is
refused for a file that is no longer the cut on screen.

**No scheduler is named outside its adapter.** Which one can carry a video,
and set its picture, is data on its spec; a scheduler invented in a test is
offered with no change to the editor.

**Views come back on a read, not on every read.** A published video asks its
scheduler for its views when it is read and the count on record is an hour
old; an unknown count is absent, never zero.
"""

from __future__ import annotations

import asyncio
import base64
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlmodel import Session

import routes.editor as editor_routes
import service.auth as auth_service
import service.publishers.registry as registry
from agents.tools.video.cut_list import CutProposal
from db.session import get_session as get_session_dep
from models.activity import ActivityLog
from models.auth import User
from models.content.social_link import ContentSocialLink
from models.editor import EditorVideo
from models.membership import ProjectMember
from models.project import Project
from service import editor_publish as publishing
from service.membership import ROLE_OWNER
from service.post_bridge.publisher import POSTBRIDGE
from service.publishers.base import PublisherError, PublisherSpec, VideoLimit
from service.zernio.publisher import ZERNIO
from tests.conftest import make_sqlite_engine
from tests.fakes import PostBridgeQueue, ZernioQueue, connect_scheduler
from tests.test_editor import COMPILED, MODEL_RUN, NEW_VIDEO, _Model, _words
from utils.dates import utcnow

SPOKEN = "So um the hook is what matters. Thanks for watching."
# The start of a JPEG and a little after it: the routes check the start, not the picture.
FRAME = b"\xff\xd8\xff\xe0" + b"\x00" * 60 + b"\xff\xd9"
RENDER = {"out": "ep5/out/episode-5.mp4", "seconds": 540.2}
# What the helper writes beside a render: numbered captions on the cut's clock.
SRT = "1\n00:00:00,020 --> 00:00:02,400\nThe hook is what matters.\n\n2\n00:00:02,400 --> 00:00:03,900\nThanks for watching.\n"
CAPTIONS = {"text": SRT, "language": "en"}
SIZE = 412_000_000
CARD = {
    "title": "Why the hook decides the video",
    "description": "What we changed in the first ten seconds.\n\n0:00 The hook\n1:10 The fix\n4:02 What it did",
    "tags": ["retention", "hooks"],
    "visibility": "unlisted",
}


@pytest.fixture
def db():
    with Session(make_sqlite_engine()) as session:
        yield session


@pytest.fixture
def owner(db):
    row = User(email="editor-owner@example.com")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@pytest.fixture
def project(db, owner):
    row = Project(user_id=owner.id, name="Owner's channel")
    db.add(row)
    db.commit()
    db.refresh(row)
    db.add(ProjectMember(project_id=row.id, user_id=owner.id, role=ROLE_OWNER))
    db.commit()
    return row


@pytest.fixture
def api(db, owner, monkeypatch):
    fake = _Model(CutProposal(cuts=[]))
    monkeypatch.setattr(editor_routes, "_model_run", lambda _user, _keys: MODEL_RUN)
    monkeypatch.setattr(editor_routes, "_llm", lambda _run: fake)
    app = FastAPI()
    app.include_router(editor_routes.router, prefix="/api")
    app.dependency_overrides[get_session_dep] = lambda: db
    app.dependency_overrides[auth_service.get_current_user] = lambda: owner
    return TestClient(app, raise_server_exceptions=False)


@pytest.fixture
def zernio(monkeypatch, db, owner) -> ZernioQueue:
    q = ZernioQueue()
    connect_scheduler(monkeypatch, db, owner.id, q.publisher, publisher_id=ZERNIO.id)
    return q


def _link(db, project, *, publisher, account_id, platform, username="shipwithai") -> str:
    row = ContentSocialLink(
        project_id=project.id, publisher=publisher, external_account_id=account_id, platform=platform, username=username,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return str(row.id)


def _rendered(api, project, *, render=RENDER) -> dict:
    """A video taken to its finished file the way the page takes it."""
    video = api.post("/api/editor/videos", json={"project_id": str(project.id), **NEW_VIDEO}).json()
    base = f"/api/editor/videos/{video['id']}"
    api.put(f"{base}/transcript", json={"model": "m", "seconds": 612.4, "captions": _words(SPOKEN)})
    video = api.post(f"{base}/cut/propose", json={}).json()
    api.post(f"{base}/apply", json={"list_id": video["list_id"], "compiled": COMPILED})
    done = api.post(f"{base}/render", json=render)
    assert done.status_code == 200 and done.json()["status"] == "rendered", done.text
    return done.json()


def test_a_corrected_word_inside_a_cut_sends_nobody_back_to_render(db, project, owner, api):
    """The speech model heard "hook" as "hulk". Fixing the spelling moves no
    cut, and a word that was cut is not in the finished file, so the render is
    still of the list on screen, under its new id. What was written from the
    wrong word is put right too."""
    video = api.post("/api/editor/videos", json={"project_id": str(project.id), **NEW_VIDEO}).json()
    base = f"/api/editor/videos/{video['id']}"
    said = "So um the hulk is what matters. Is it the Hulk, or the hulk."
    api.put(f"{base}/transcript", json={"model": "m", "seconds": 612.4, "captions": _words(said)})
    # Words 2 to 6 go, the first "hulk" among them, and the pieces that stay leave them out.
    video = api.put(f"{base}/cut", json={"level": "medium", "cuts": [{"words": [2, 6]}]}).json()
    assert video["cut"]["cuts"][0]["text"] == "the hulk is what matters."
    compiled = {**COMPILED, "ranges": [{"start": 0.02, "end": 0.5}, {"start": 1.7, "end": 612.0}], "chapters": ["0:00 Why the hulk matters"]}
    api.post(f"{base}/apply", json={"list_id": video["list_id"], "compiled": compiled})
    api.put(f"{base}/kit", json={"titles": ["The hulk"], "description": "It is the hulk, not hulkish.", "tags": ["hulk"]})
    before = api.post(f"{base}/render", json=RENDER).json()

    # One of two: the other "hulk" may be meant, so nothing written from it is touched.
    one = api.patch(f"{base}/transcript", json={"words": [{"at": 3, "text": "hook"}]}).json()
    assert [w["text"] for w in one["transcript"]["captions"]][2:5] == ["the", "hook", "is"]
    assert one["transcript"]["captions"][3]["startMs"] == before["transcript"]["captions"][3]["startMs"]
    assert one["cut"]["cuts"][0]["text"] == "the hook is what matters."
    assert one["kit"]["titles"] == ["The hulk"]
    assert one["status"] == "rendered"
    assert one["list_id"] != before["list_id"], "the id names the words a cut removes"
    assert one["list_id"] == one["applied"]["list_id"] == one["render"]["list_id"]

    # The last one: that spelling is gone, so the chapter and the kit are corrected. "Hulk," is another word.
    both = api.patch(f"{base}/transcript", json={"words": [{"at": 13, "text": "hook."}]}).json()
    assert both["kit"] == {**one["kit"], "titles": ["The hook"], "description": "It is the hook, not hulkish.", "tags": ["hook"]}
    assert both["applied"]["compiled"]["chapters"] == ["0:00 Why the hook matters"]
    assert both["applied"]["compiled"]["ranges"] == before["applied"]["compiled"]["ranges"]
    assert both["list_id"] == both["applied"]["list_id"], "no cut moved: nothing is applied again"
    # That word was kept, so the file shows it as it was spelled: see the next test.
    assert both["status"] == "applied"

    for wrong in ([{"at": 99, "text": "x"}], [{"at": 0, "text": "  "}], [{"at": 0, "text": "a\nb"}], []):
        assert api.patch(f"{base}/transcript", json={"words": wrong}).status_code == 422


def test_a_corrected_word_the_video_shows_asks_for_a_new_render(db, project, api, zernio):
    """A kept word is drawn on the video and written in the caption files
    beside it (#965), so a spelling fixed after the render leaves that file,
    and a file already sent from it, showing the old one (#999)."""
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    base = f"/api/editor/videos/{video['id']}"
    _ticket(api, video, channel)
    row = db.execute(select(EditorVideo)).scalars().one()
    fix = lambda at, text: api.patch(f"{base}/transcript", json={"words": [{"at": at, "text": text}]}).json()  # noqa: E731

    # "hook" as it already reads, and "matters." in the gap between the pieces that stay: the file shows neither change.
    for at, text in ((3, "hook"), (6, "matters!")):
        same = fix(at, text)
        assert same["status"] == "rendered" and same["render"]["list_id"] == same["applied"]["list_id"]
    db.refresh(row)
    assert row.publish["list_id"] == row.render["list_id"]

    fixed = fix(3, "Hook")
    assert fixed["status"] == "applied"
    assert fixed["render"] == {**RENDER, "list_id": None}, "the file is still there, and is of no list"
    assert fixed["applied"]["list_id"] == fixed["list_id"] == video["list_id"], "no cut moved: nothing is applied again"
    db.refresh(row)
    assert row.publish["list_id"] is None
    # Neither the file in the folder nor the one already sent goes out with the old spelling.
    assert _ticket(api, video, channel).json()["detail"]["reason"] == "not_rendered"
    assert api.post(f"{base}/publish", json=CARD).json()["detail"]["reason"] == "not_rendered"

    again = api.post(f"{base}/render", json=RENDER).json()
    assert again["status"] == "rendered" and again["render"]["list_id"] == again["applied"]["list_id"]
    assert api.post(f"{base}/publish", json=CARD).json()["detail"]["reason"] == "stale", "the file sent before the fix stays unsent"
    assert [r for r in zernio.requests if r[1] == "/posts"] == []


def _ticket(api, video, account, size=SIZE):
    return api.post(f"/api/editor/videos/{video['id']}/publish/ticket", json={"account": account, "bytes": size})


def _activity(db, action="published") -> list[ActivityLog]:
    return list(db.execute(select(ActivityLog).where(ActivityLog.action == action)).scalars().all())


# ---------------------------------------------------------------------------
# Where it can go
# ---------------------------------------------------------------------------


def test_with_nothing_connected_the_card_names_who_could_carry_it(db, project, api):
    video = _rendered(api, project)
    got = api.get(f"/api/editor/videos/{video['id']}/publish").json()
    assert got == {"destinations": [], "carriers": ["Zernio"], "connected": [], "publish": None}


def test_only_an_account_whose_scheduler_carries_a_long_video_is_offered(db, project, owner, api, zernio, monkeypatch):
    pb = PostBridgeQueue()
    connect_scheduler(monkeypatch, db, owner.id, pb.publisher, publisher_id=POSTBRIDGE.id)
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    _link(db, project, publisher=ZERNIO.id, account_id="acc_li", platform="linkedin", username="kestrel")
    # The same platform, at a scheduler whose spec lists no video for it.
    _link(db, project, publisher=POSTBRIDGE.id, account_id="77", platform="youtube", username="other")

    got = api.get(f"/api/editor/videos/{_rendered(api, project)['id']}/publish").json()
    assert got["connected"] == ["Zernio"]
    assert got["destinations"] == [{
        "link_id": channel, "platform": "youtube", "platform_label": "YouTube", "username": "shipwithai",
        "publisher": "zernio", "publisher_label": "Zernio",
        "max_bytes": 5 * 1024**3, "max_seconds": 12 * 3600, "thumbnail": True, "captions": True,
    }]


# ---------------------------------------------------------------------------
# The file goes from the computer, and Duct only asks where
# ---------------------------------------------------------------------------


def test_the_computer_is_told_where_to_send_the_file_and_duct_sends_nothing(db, project, api, zernio):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)

    res = _ticket(api, video, channel)
    assert res.status_code == 200, res.text
    ticket = res.json()["ticket"]
    assert ticket == {
        "url": f"https://{zernio.UPLOAD_HOST}/1-episode-5.mp4",
        "headers": {"Content-Type": "video/mp4"},
        "host": zernio.UPLOAD_HOST,
    }
    assert ("POST", "/media/presign", {"filename": "episode-5.mp4", "contentType": "video/mp4", "size": SIZE}) in zernio.requests
    assert zernio.uploads == [], "the file is the computer's to send"

    shown = res.json()["video"]["publish"]
    assert shown["state"] == "uploading" and shown["platform"] == "youtube" and shown["bytes"] == SIZE
    assert "media" not in shown, "the page is never given the scheduler's name for the file"
    row = db.execute(select(EditorVideo)).scalars().one()
    assert row.publish["media"] == {"id": f"https://{zernio.MEDIA_HOST}/1-episode-5.mp4", "mime_type": "video/mp4"}


@pytest.mark.parametrize(("render", "size", "reason"), [
    ({**RENDER, "seconds": 12 * 3600 + 1}, SIZE, "too_long"),
    (RENDER, 5 * 1024**3 + 1, "too_large"),
    ({**RENDER, "out": "ep5/out/episode-5.mkv"}, SIZE, "unsupported"),
])
def test_a_video_the_scheduler_cannot_carry_is_refused_before_it_is_asked(db, project, api, zernio, render, size, reason):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    res = _ticket(api, _rendered(api, project, render=render), channel, size)
    assert res.status_code == 409 and res.json()["detail"]["reason"] == reason
    assert zernio.requests == []


def test_a_video_that_is_not_rendered_or_an_account_that_cannot_take_it_gets_no_ticket(db, project, api, zernio):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    other = _link(db, project, publisher=ZERNIO.id, account_id="acc_li", platform="linkedin")
    video = _rendered(api, project)

    assert _ticket(api, video, other).json()["detail"]["reason"] == "no_destination"
    assert _ticket(api, video, str(uuid4())).json()["detail"]["reason"] == "no_destination"
    # The list is edited: the file in the folder is an older cut.
    api.put(f"/api/editor/videos/{video['id']}/cut", json={"level": "medium", "cuts": []})
    assert _ticket(api, video, channel).json()["detail"]["reason"] == "not_rendered"
    assert zernio.requests == []


# ---------------------------------------------------------------------------
# The post is a person's click
# ---------------------------------------------------------------------------


def test_publish_posts_the_file_on_record_with_the_words_on_the_card(db, project, owner, api, zernio):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    zernio.create_status = "publishing"

    res = api.post(f"/api/editor/videos/{video['id']}/publish", json=CARD)
    assert res.status_code == 200, res.text
    assert zernio.created() == {
        "content": CARD["description"],
        "tags": CARD["tags"],
        "mediaItems": [{"url": f"https://{zernio.MEDIA_HOST}/1-episode-5.mp4", "type": "video"}],
        "platforms": [{
            "platform": "youtube", "accountId": "acc_yt",
            "platformSpecificData": {"title": CARD["title"], "visibility": "unlisted"},
        }],
        "publishNow": True,
    }
    shown = res.json()["publish"]
    assert shown["state"] == "publishing" and shown["post_id"] == zernio.POST_ID
    assert shown["title"] == CARD["title"] and shown["visibility"] == "unlisted"
    assert shown["captions"] == "", "none was sent, and the record says so"

    (log,) = _activity(db)
    assert log.user_id == owner.id and log.category == "editor"
    assert log.data == {"platform": "youtube", "publisher": "zernio", "visibility": "unlisted"}


def test_opening_the_tab_learns_that_the_video_landed(db, project, api, zernio):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    zernio.create_status = "publishing"
    api.post(f"/api/editor/videos/{video['id']}/publish", json=CARD)

    still = api.get(f"/api/editor/videos/{video['id']}/publish").json()["publish"]
    assert still["state"] == "publishing" and still["url"] == ""

    post = zernio.posts[zernio.POST_ID]
    post["status"] = "published"
    post["platforms"][0].update(status="published", platformPostUrl="https://youtu.be/abc123")
    landed = api.get(f"/api/editor/videos/{video['id']}/publish").json()["publish"]
    assert landed["state"] == "published" and landed["url"] == "https://youtu.be/abc123"

    asked = len(zernio.requests)
    api.get(f"/api/editor/videos/{video['id']}/publish")
    assert len(zernio.requests) == asked, "a video that is up is not asked about again"


def test_a_post_the_scheduler_fails_is_failed_in_its_words_and_nobody_published(db, project, api, zernio):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    zernio.create_status = "failed"

    shown = api.post(f"/api/editor/videos/{video['id']}/publish", json=CARD).json()["publish"]
    assert shown["state"] == "failed" and shown["reason"] == "The account needs reconnecting."
    assert _activity(db) == []


def test_nothing_is_posted_without_a_file_sent_for_the_cut_on_screen(db, project, api, zernio):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    base = f"/api/editor/videos/{video['id']}"

    assert api.post(f"{base}/publish", json=CARD).json()["detail"]["reason"] == "not_uploaded"

    _ticket(api, video, channel)
    # The list changes after the file went: what was sent is an older cut.
    api.put(f"{base}/cut", json={"level": "medium", "cuts": []})
    assert api.post(f"{base}/publish", json=CARD).json()["detail"]["reason"] == "not_rendered"
    # A page cannot name the file either: the body takes no such field.
    assert api.post(f"{base}/publish", json={**CARD, "media": {"id": "https://elsewhere.example/v.mp4"}}).status_code == 422
    assert [r for r in zernio.requests if r[1] == "/posts"] == []
    assert _activity(db) == []


def test_a_second_publish_of_the_same_file_is_refused(db, project, api, zernio):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    zernio.create_status = "publishing"
    base = f"/api/editor/videos/{video['id']}"
    assert api.post(f"{base}/publish", json=CARD).status_code == 200
    assert api.post(f"{base}/publish", json=CARD).json()["detail"]["reason"] == "not_uploaded"
    assert len(_activity(db)) == 1


# ---------------------------------------------------------------------------
# Its picture
# ---------------------------------------------------------------------------


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode()


def test_the_frame_the_person_picked_is_the_videos_picture(db, project, api, zernio):
    """The page sends the frame its computer took; Duct gives it to the
    scheduler for this post, and the post names it on the video."""
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    zernio.create_status = "publishing"

    res = api.post(f"/api/editor/videos/{video['id']}/publish", json={**CARD, "thumbnail": _b64(FRAME)})
    assert res.status_code == 200, res.text
    assert ("POST", "/media/presign", {"filename": "thumbnail.jpg", "contentType": "image/jpeg", "size": len(FRAME)}) in zernio.requests
    (sent,) = zernio.uploads
    assert sent["bytes"] == FRAME and sent["content_type"] == "image/jpeg", "the picture, and nothing else, went from here"
    assert zernio.created()["mediaItems"] == [{
        "url": f"https://{zernio.MEDIA_HOST}/1-episode-5.mp4", "type": "video",
        "thumbnail": f"https://{zernio.MEDIA_HOST}/1-thumbnail.jpg",
    }]


@pytest.mark.parametrize("picture", [
    "not a picture",
    _b64(b"GIF89a" + b"\x00" * 60),
    _b64(b"\xff\xd8\xff" + b"\x00" * (2 * 1024**2)),
])
def test_a_picture_that_is_not_a_jpeg_youtube_takes_is_refused_and_nothing_goes(db, project, api, zernio, picture):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)

    res = api.post(f"/api/editor/videos/{video['id']}/publish", json={**CARD, "thumbnail": picture})
    assert res.status_code == 422
    assert zernio.uploads == [] and [r for r in zernio.requests if r[1] == "/posts"] == []


# ---------------------------------------------------------------------------
# Its caption file
# ---------------------------------------------------------------------------


def test_a_render_says_where_its_caption_file_is_and_only_a_caption_file(db, project, api):
    video = _rendered(api, project, render={**RENDER, "srt": "ep5/out/episode-5.srt"})
    assert video["render"]["srt"] == "ep5/out/episode-5.srt"
    assert "srt" not in _rendered(api, project)["render"], "a render that wrote none names none"

    # Only the video's own name with .srt: whoever publishes reads this file off
    # their own computer, so a record may not point that read at another file.
    base = f"/api/editor/videos/{video['id']}/render"
    for elsewhere in (
        "ep5/out/episode-5.mp4", "/etc/episode-5.srt", "../episode-5.srt",
        "ep5/out/episode-6.srt", "ep5/notes/episode-5.srt", "clients/acme/call.srt", "ep5/out/episode-5.mp4.srt",
    ):
        assert api.post(base, json={**RENDER, "srt": elsewhere}).status_code == 422, elsewhere
    # A name with two dots loses only its last, as the helper cuts it.
    again = api.post(base, json={"out": "ep5/out/episode-5.edited.mov", "seconds": 540.2, "srt": "ep5/out/episode-5.edited.srt"})
    assert again.status_code == 200 and again.json()["render"]["srt"] == "ep5/out/episode-5.edited.srt"


def test_the_caption_file_goes_up_with_the_video_in_the_language_picked(db, project, api, zernio):
    """The page reads the file the render wrote and sends its text; Duct
    gives it to the scheduler for this post, and the post names it on the
    video with the language the person picked."""
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    zernio.create_status = "publishing"

    res = api.post(f"/api/editor/videos/{video['id']}/publish", json={**CARD, "captions": {"text": SRT, "language": "pt-BR"}})
    assert res.status_code == 200, res.text
    assert ("POST", "/media/presign", {"filename": "captions.srt", "contentType": "application/x-subrip", "size": len(SRT.encode())}) in zernio.requests
    (sent,) = zernio.uploads
    assert sent["bytes"] == SRT.encode() and sent["content_type"] == "application/x-subrip"
    assert zernio.created()["mediaItems"] == [{
        "url": f"https://{zernio.MEDIA_HOST}/1-episode-5.mp4", "type": "video",
        "subtitles": [{"url": f"https://{zernio.MEDIA_HOST}/1-captions.srt", "language": "pt-BR"}],
    }]
    assert res.json()["publish"]["captions"] == "pt-BR"


def test_a_caption_file_the_scheduler_refuses_costs_the_captions_not_the_video(db, project, api, zernio):
    """The video took minutes to send. A file the scheduler cannot read is
    no reason to lose that: the post is asked for again without it."""
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    zernio.create_status = "publishing"
    zernio.refuse_subtitles = True

    res = api.post(f"/api/editor/videos/{video['id']}/publish", json={**CARD, "thumbnail": _b64(FRAME), "captions": CAPTIONS})
    assert res.status_code == 200, res.text
    first, second = [b for m, p, b in zernio.requests if m == "POST" and p == "/posts"]
    assert "subtitles" in first["mediaItems"][0] and "subtitles" not in second["mediaItems"][0]
    assert second["mediaItems"][0]["thumbnail"] == first["mediaItems"][0]["thumbnail"], "the picture still goes"
    shown = res.json()["publish"]
    assert shown["state"] == "publishing" and shown["captions"] == ""


def test_a_post_refused_for_another_reason_is_not_tried_twice(db, project, api, zernio, monkeypatch):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    asked = []

    async def refuse(self, post):
        asked.append(post)
        raise PublisherError("The account needs reconnecting.", status_code=400, code="account_disconnected")

    monkeypatch.setattr(type(zernio.publisher()), "create_post", refuse)
    res = api.post(f"/api/editor/videos/{video['id']}/publish", json={**CARD, "captions": CAPTIONS})
    assert res.status_code == 502 and len(asked) == 1


@pytest.mark.parametrize("captions", [
    {"text": "The hook is what matters.", "language": "en"},
    {"text": SRT + "x" * 1024**2, "language": "en"},
    {"text": SRT, "language": "English"},
    {"text": SRT},
])
def test_a_caption_file_that_is_not_one_is_refused_and_nothing_goes(db, project, api, zernio, captions):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)

    res = api.post(f"/api/editor/videos/{video['id']}/publish", json={**CARD, "captions": captions})
    assert res.status_code == 422
    assert zernio.uploads == [] and [r for r in zernio.requests if r[1] == "/posts"] == []


# ---------------------------------------------------------------------------
# Its views
# ---------------------------------------------------------------------------


def _published(db, project, api, zernio) -> dict:
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    zernio.create_status = "published"
    shown = api.post(f"/api/editor/videos/{video['id']}/publish", json=CARD).json()
    assert shown["publish"]["state"] == "published"
    return shown


def _analytics_asked(zernio) -> int:
    return sum(1 for method, path, _ in zernio.requests if method == "GET" and path == "/analytics")


def test_a_published_video_reads_its_views_back_at_most_once_an_hour(db, project, api, zernio):
    video = _published(db, project, api, zernio)
    zernio.analytics[zernio.POST_ID] = {
        "postId": zernio.POST_ID, "platform": "youtube",
        "analytics": {"views": 1284, "likes": 31, "lastUpdated": "2026-12-23T08:00:00Z"},
    }
    base = f"/api/editor/videos/{video['id']}"

    shown = api.get(base).json()["publish"]
    assert shown["views"] == 1284 and shown["views_read_at"]
    asked = _analytics_asked(zernio)

    # Within the hour neither the video nor its card asks again, and the list carries the count.
    assert api.get(base).json()["publish"]["views"] == 1284
    assert api.get(f"{base}/publish").json()["publish"]["views"] == 1284
    assert api.get("/api/editor/videos", params={"project_id": str(project.id)}).json()[0]["publish"]["views"] == 1284
    assert _analytics_asked(zernio) == asked

    # An hour on, it is read again.
    row = db.execute(select(EditorVideo)).scalars().one()
    row.publish = {**row.publish, "views_read_at": (utcnow() - publishing.VIEWS_FRESH_FOR - timedelta(minutes=1)).isoformat()}
    db.add(row)
    db.commit()
    zernio.analytics[zernio.POST_ID]["analytics"]["views"] = 1502
    assert api.get(base).json()["publish"]["views"] == 1502
    assert _analytics_asked(zernio) == asked + 1


def test_views_the_scheduler_has_not_synced_are_unknown_and_reading_them_reorders_nothing(db, project, api, zernio):
    """Zernio answers 202 while it syncs from YouTube: no count is shown, the
    next read inside the hour does not ask again, and the list keeps its
    order, because nobody touched the video."""
    video = _published(db, project, api, zernio)
    base = f"/api/editor/videos/{video['id']}"
    touched = api.get(base).json()

    assert "views" not in touched["publish"] and touched["publish"]["views_read_at"]
    assert touched["updated_at"] == video["updated_at"]
    asked = _analytics_asked(zernio)
    api.get(base)
    assert _analytics_asked(zernio) == asked == 1


def test_a_video_still_going_up_has_no_views_to_ask_for(db, project, api, zernio):
    channel = _link(db, project, publisher=ZERNIO.id, account_id="acc_yt", platform="youtube")
    video = _rendered(api, project)
    _ticket(api, video, channel)
    zernio.create_status = "publishing"
    api.post(f"/api/editor/videos/{video['id']}/publish", json=CARD)

    assert "views" not in api.get(f"/api/editor/videos/{video['id']}").json()["publish"]
    assert _analytics_asked(zernio) == 0


# ---------------------------------------------------------------------------
# No scheduler is named outside its adapter
# ---------------------------------------------------------------------------


def test_a_scheduler_nobody_wrote_editor_code_for_is_offered_by_its_spec_alone(db, project, owner, api, zernio, monkeypatch):
    """Zernio's own adapter, registered a second time under another name
    with another limit: the editor offers it and sends through it without a
    line that knows either name."""
    carrier = PublisherSpec(
        id="carrier", label="Carrier", key=ZERNIO.key, dashboard_url="https://carrier.example",
        video={"youtube": VideoLimit(max_bytes=10**9, max_seconds=600)},
    )
    q = ZernioQueue()
    monkeypatch.setitem(registry._SPECS, "carrier", (carrier, type(q.publisher())))
    real = registry.open_publisher
    monkeypatch.setattr(registry, "open_publisher", lambda pid, key: q.publisher(key) if pid == "carrier" else real(pid, key))
    channel = _link(db, project, publisher="carrier", account_id="acc_c", platform="youtube", username="second")

    video = _rendered(api, project)
    got = api.get(f"/api/editor/videos/{video['id']}/publish").json()
    assert got["carriers"] == ["Zernio", "Carrier"]
    assert [(d["publisher_label"], d["max_seconds"], d["thumbnail"], d["captions"]) for d in got["destinations"]] == [("Carrier", 600, False, False)]
    assert _ticket(api, video, channel).status_code == 200
    assert [r[1] for r in q.requests] == ["/media/presign"] and zernio.requests == []
    # Its spec sets a picture nowhere and passes captions nowhere, so what the page sends of either goes no further.
    sent = api.post(f"/api/editor/videos/{video['id']}/publish", json={**CARD, "thumbnail": _b64(FRAME), "captions": CAPTIONS})
    assert sent.status_code == 200 and sent.json()["publish"]["captions"] == ""
    assert q.uploads == [] and q.created()["mediaItems"] == [{"url": f"https://{q.MEDIA_HOST}/1-episode-5.mp4", "type": "video"}]

    # Its own limit, not anybody else's: 540 s fits 600, ten minutes and a second does not.
    long = _rendered(api, project, render={**RENDER, "seconds": 601})
    assert _ticket(api, long, channel).json()["detail"]["reason"] == "too_long"


def test_a_ticket_is_asked_of_either_scheduler_and_neither_is_sent_a_byte(zernio):
    """The adapter's half of the contract, one layer below the routes: both
    answer with a URL to PUT to and their own name for the file."""
    pb = PostBridgeQueue()

    async def ask(make):
        async with make() as pub:
            return await pub.upload_ticket(name="episode-5.mp4", mime_type="video/mp4", size=SIZE)

    theirs = asyncio.run(ask(zernio.publisher))
    assert theirs.url == f"https://{zernio.UPLOAD_HOST}/1-episode-5.mp4"
    assert theirs.ref.id == f"https://{zernio.MEDIA_HOST}/1-episode-5.mp4" and theirs.headers == {"Content-Type": "video/mp4"}

    other = asyncio.run(ask(pb.publisher))
    assert other.url == f"https://{pb.UPLOAD_HOST}/m1" and other.ref.id == "m1"
    assert [r[1] for r in pb.requests] == ["/v1/media/create-upload-url"]
    assert "bytes" not in pb.uploads[0] and zernio.uploads == []


def test_a_scheduler_says_what_video_it_carries_on_its_spec():
    assert ZERNIO.video_limit("youtube") == VideoLimit(max_bytes=5 * 1024**3, max_seconds=12 * 3600)
    assert ZERNIO.video_limit("linkedin") is None
    assert ZERNIO.takes_subtitles("youtube") and not ZERNIO.takes_subtitles("tiktok")
    # Five minutes and 500 MB is a Short, not an episode, so it lists none.
    assert POSTBRIDGE.video == {}


def test_the_editor_names_no_scheduler():
    backend = Path(__file__).resolve().parents[1]
    for module in ("service/editor_publish.py", "service/editor.py", "routes/editor.py", "models/editor.py"):
        text = (backend / module).read_text().lower()
        for vendor in ("zernio", "post_bridge", "postbridge", "post bridge"):
            assert vendor not in text, f"{module} names {vendor}"


def test_a_long_wide_cut_goes_only_where_one_belongs():
    assert publishing.LONG_VIDEO_PLATFORMS == ("youtube",)
