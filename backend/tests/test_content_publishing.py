"""What a post sends to PostBridge, from which account, and when.

The Publish button and the agent's ``publish_post`` used to choose media each
their own way: the button read only ``/uploads/`` files off local disk, so on
hosted Duct (pictures on R2) it found nothing, and elsewhere it sent every raw
image beside the composed slides. The agent could not publish at all without
account ids no tool would give it. And a scheduled time went out without its
zone. These run both publish paths against the real PostBridge client over a
faked transport, with storage serving R2-style absolute URLs.
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import Session

import agents.content.tools as content_tools
import routes.content as content_routes
import service.auth as auth_service
from agents.content.publishing import SLIDE_RENDER, WHY_PUBLISHES
from agents.content.schema import ContentStatus, make_session
from agents.core.events import AgentEvent
from db.session import get_session as get_session_dep
from models.auth import User
from models.content import ContentAsset, ContentPost, ContentSocialLink
from models.membership import ProjectMember
from models.project import Project
from service.membership import ROLE_OWNER
from tests.conftest import make_sqlite_engine
from tests.fakes import Approver, PostBridgeQueue, connect_scheduler

CDN = "https://media.duct.test/projects/p1"


# --- fixtures ------------------------------------------------------------------


@pytest.fixture
def engine():
    return make_sqlite_engine()


@pytest.fixture
def db(engine):
    with Session(engine) as session:
        yield session


@pytest.fixture
def owner(db):
    row = User(email="publisher@example.com")
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@pytest.fixture
def project(db, owner):
    row = Project(user_id=owner.id, name="Kestrel Studio", slug="kestrel")
    db.add(row)
    db.commit()
    db.refresh(row)
    db.add(ProjectMember(project_id=row.id, user_id=owner.id, role=ROLE_OWNER))
    db.commit()
    return row


@pytest.fixture
def queue(monkeypatch, db, owner) -> PostBridgeQueue:
    q = PostBridgeQueue()
    connect_scheduler(monkeypatch, db, owner.id, q.publisher)
    return q


@pytest.fixture
def r2(monkeypatch) -> dict[str, bytes]:
    """The bucket behind the CDN: an absolute URL is read over HTTP, which is
    the read the old route never made."""
    bucket: dict[str, bytes] = {}

    def get(url, **_kwargs):
        if url not in bucket:
            return httpx.Response(404, request=httpx.Request("GET", url))
        return httpx.Response(200, content=bucket[url], request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", get)
    return bucket


def _asset(db, post, r2, name, *, slide_id="", render=False, at=0) -> ContentAsset:
    url = f"{CDN}/{'renders' if render else 'generated'}/{name}"
    r2[url] = f"bytes of {name}".encode()
    row = ContentAsset(
        project_id=post.project_id, post_id=post.id, url=url, filename=name, mime_type="image/png",
        asset_type=SLIDE_RENDER if render else "generated", source="render" if render else "gemini",
        params={"slide_id": slide_id} if render else {},
        created_at=datetime(2026, 10, 1, tzinfo=timezone.utc) + timedelta(seconds=at),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


@pytest.fixture
def slideshow(db, project, r2) -> ContentPost:
    """Two photo slides, each with its raw image and its composed render."""
    post = ContentPost(project_id=project.id, post_dir_slug="2026-10-31-001", post_type="slideshow",
                       caption="Morning ritual", platforms=["tiktok"], status="draft")
    db.add(post)
    db.commit()
    db.refresh(post)
    raw1 = _asset(db, post, r2, "raw-1.png", at=0)
    raw2 = _asset(db, post, r2, "raw-2.png", at=1)
    _asset(db, post, r2, "slide-02.png", slide_id="slide-02", render=True, at=2)
    _asset(db, post, r2, "slide-01.png", slide_id="slide-01", render=True, at=3)
    post.slides = [
        {"slide_id": "slide-01", "kind": "photo", "image_url": raw1.url},
        {"slide_id": "slide-02", "kind": "photo", "image_url": raw2.url},
    ]
    db.add(post)
    db.commit()
    db.refresh(post)
    return post


def _link(db, project, account_id: int, platform: str, username: str) -> None:
    db.add(ContentSocialLink(project_id=project.id, publisher="post_bridge", external_account_id=str(account_id),
                             platform=platform, username=username))
    db.commit()


def _api(db, user) -> TestClient:
    app = FastAPI()
    app.include_router(content_routes.router, prefix="/api")
    app.dependency_overrides[get_session_dep] = lambda: db
    app.dependency_overrides[auth_service.get_current_user] = lambda: user
    return TestClient(app, raise_server_exceptions=False)


def _publish(db, owner, post, **body):
    return _api(db, owner).post(f"/api/content/posts/{post.id}/publish",
                                json={"social_account_ids": [101], **body})


_APPROVE = object()


def _agent_publish(engine, project, post, monkeypatch, *, pause=_APPROVE, **args) -> dict:
    """The agent's publish, with a person who says yes unless told otherwise."""
    monkeypatch.setattr(content_tools, "_open_db", lambda: Session(engine))
    session = make_session("publish-1", project.id, "draft_post")
    session.post_id = post.id

    async def emit(_event):
        return None

    approver = Approver() if pause is _APPROVE else pause
    tools = {t.name: t for t in content_tools.build_content_tools_lc(project.id, emit, session, pause=approver)}
    return json.loads(asyncio.run(tools["publish_post"].ainvoke({"post_id": str(post.id), **args})))


def _sent(queue) -> list[tuple[str, bytes]]:
    return [(u["name"], u["bytes"]) for u in queue.uploads]


# --- the media -----------------------------------------------------------------


def test_the_button_publishes_pictures_stored_on_r2(db, owner, slideshow, queue):
    res = _publish(db, owner, slideshow)

    assert res.status_code == 200, res.text
    assert res.json()["status"] == ContentStatus.SCHEDULED
    assert queue.created()["media"] == ["m1", "m2"]


def test_composed_slides_go_in_slide_order_and_the_raw_photos_stay_behind(db, owner, slideshow, queue):
    assert _publish(db, owner, slideshow).status_code == 200

    assert _sent(queue) == [("slide-01.png", b"bytes of slide-01.png"), ("slide-02.png", b"bytes of slide-02.png")]


def test_the_agent_sends_exactly_what_the_button_does(engine, db, project, slideshow, queue, monkeypatch):
    result = _agent_publish(engine, project, slideshow, monkeypatch, social_account_ids=[101])

    assert result.get("status") != "error", result
    assert result["media_count"] == 2
    assert [name for name, _ in _sent(queue)] == ["slide-01.png", "slide-02.png"]


def test_a_person_publishes_an_unrendered_photo_slide_as_its_photo_but_not_a_collage(db, owner, project, r2, queue):
    post = ContentPost(project_id=project.id, post_dir_slug="2026-10-31-002", post_type="slideshow",
                       caption="Two looks", platforms=["tiktok"], status="draft")
    db.add(post)
    db.commit()
    db.refresh(post)
    photo = _asset(db, post, r2, "photo.png")
    post.slides = [{"slide_id": "slide-01", "kind": "photo", "image_url": photo.url}]
    db.add(post)
    db.commit()

    assert _publish(db, owner, post).status_code == 200
    assert _sent(queue) == [("photo.png", b"bytes of photo.png")]

    queue.uploads.clear()
    post.status, post.publisher_post_id = "draft", ""
    post.slides = [*post.slides, {"slide_id": "slide-02", "kind": "collage",
                                  "items": [{"image_url": photo.url}, {"image_url": photo.url}]}]
    db.add(post)
    db.commit()

    res = _publish(db, owner, post)
    assert res.status_code == 400
    assert "slide-02" in res.json()["detail"]
    assert queue.uploads == []


def test_a_picture_storage_cannot_read_stops_the_publish_before_anything_uploads(db, owner, slideshow, queue, r2):
    r2.pop(f"{CDN}/renders/slide-02.png")

    res = _publish(db, owner, slideshow)

    assert res.status_code == 500
    assert queue.requests == []


# --- the account -----------------------------------------------------------------


# --- the person approves every send --------------------------------------------
#
# The agent reads web pages, search results and strangers' captions. A
# sentence in any of them could otherwise publish a post early, so every send
# waits for a yes on a card that says what goes out, where and when.


def test_the_agent_publishes_only_after_a_yes_on_a_card_saying_what_goes_out(
    engine, db, project, slideshow, queue, monkeypatch,
):
    approver = Approver()

    result = _agent_publish(engine, project, slideshow, monkeypatch, pause=approver,
                            social_account_ids=[101], scheduled_at="2026-11-02T09:00:00+01:00")

    assert result.get("status") != "error", result
    [(event, card)] = approver.asked
    assert event == AgentEvent.TOOL_APPROVAL_REQUIRED
    assert card["why"] == WHY_PUBLISHES and card["tool"] == "publish_post"
    shown = json.loads(card["arguments"])
    assert shown["accounts"] == ["101"] and shown["when"] == "2026-11-02T09:00:00+01:00"
    assert shown["caption"] == "Morning ritual" and shown["media"] == ["slide-01.png", "slide-02.png"]
    assert queue.created()["scheduled_at"] == "2026-11-02T08:00:00Z"


def test_the_card_shows_the_whole_caption_and_every_reply_that_goes_out(
    engine, db, project, slideshow, queue, monkeypatch,
):
    slideshow.caption = "word " * 300
    slideshow.replies = ["First reply, with the link", "Second reply"]
    db.add(slideshow)
    db.commit()
    approver = Approver(approved=False)

    _agent_publish(engine, project, slideshow, monkeypatch, pause=approver, social_account_ids=[101])

    shown = json.loads(approver.asked[0][1]["arguments"])
    assert shown["caption"] == "word " * 300
    published = shown["replies"]
    assert published == ["First reply, with the link", "Second reply"][: len(published)]
    assert len(published) + shown["replies_you_post_by_hand"] == 2


def test_a_yes_for_an_older_version_of_the_post_sends_nothing(
    engine, db, project, slideshow, queue, monkeypatch,
):
    # A resumed thread re-reads the post: an edit made after the card appeared
    # gives a different print than the one approved, and goes back to the person.
    result = _agent_publish(engine, project, slideshow, monkeypatch,
                            pause=Approver(fingerprint="the card before the edit"), social_account_ids=[101])

    assert result["status"] == "error" and "changed" in result["message"]
    assert queue.requests == [] and queue.uploads == []


def test_the_print_moves_with_every_word_that_goes_out(slideshow):
    from agents.content.publishing import publish_card
    from service.publishers.registry import spec_for

    spec = spec_for("post_bridge")
    before = publish_card(slideshow, spec, ["101"], None, tiktok_draft=False, files=[])["fingerprint"]
    slideshow.caption = "Morning ritual, now with a link"

    assert publish_card(slideshow, spec, ["101"], None, tiktok_draft=False, files=[])["fingerprint"] != before


def _clip(generated: bool):
    from agents.content.publishing import MediaFile

    return [MediaFile(url="/uploads/clip.mp4", name="clip.mp4", mime_type="video/mp4", generated=generated)]


def test_a_tiktok_draft_card_says_the_caption_and_the_label_are_left_to_the_app(slideshow):
    from agents.content.publishing import publish_card
    from service.publishers.registry import spec_for

    shown = json.loads(publish_card(slideshow, spec_for("zernio"), ["a1"], None, tiktok_draft=True, files=_clip(True))["arguments"])

    assert shown["labelled_ai_generated"] is False
    assert [step.split(":")[0] for step in shown["left_for_you_in_tiktok"]] == [
        "Paste the caption", "Turn on the AI-generated label",
    ]


def test_a_direct_tiktok_post_is_labelled_only_where_the_scheduler_can_send_the_label(slideshow):
    from agents.content.publishing import publish_card
    from service.publishers.registry import spec_for

    zernio = json.loads(publish_card(slideshow, spec_for("zernio"), ["a1"], None, tiktok_draft=False, files=_clip(True))["arguments"])
    post_bridge = json.loads(
        publish_card(slideshow, spec_for("post_bridge"), ["101"], None, tiktok_draft=False, files=_clip(True))["arguments"]
    )
    uploaded = json.loads(publish_card(slideshow, spec_for("zernio"), ["a1"], None, tiktok_draft=False, files=_clip(False))["arguments"])

    assert zernio["labelled_ai_generated"] is True and "left_for_you_in_tiktok" not in zernio
    assert post_bridge["labelled_ai_generated"] is False
    assert "save it as a draft" in post_bridge["left_for_you_in_tiktok"][0]
    assert uploaded["labelled_ai_generated"] is False and "left_for_you_in_tiktok" not in uploaded


def test_only_a_tiktok_post_is_told_what_is_left_in_tiktok():
    from agents.content.publishing import left_for_tiktok
    from service.publishers.registry import spec_for

    spec = spec_for("post_bridge")  # cannot send TikTok's AI label
    assert left_for_tiktok(spec, "tiktok", tiktok_draft=False, files=_clip(True))
    for channel in ("instagram", "youtube", "facebook"):
        assert left_for_tiktok(spec, channel, tiktok_draft=False, files=_clip(True)) == []
        assert left_for_tiktok(spec, channel, tiktok_draft=True, files=_clip(True)) == []


def test_a_no_on_the_card_sends_nothing_and_leaves_the_post_a_draft(
    engine, db, project, slideshow, queue, monkeypatch,
):
    result = _agent_publish(engine, project, slideshow, monkeypatch, pause=Approver(approved=False),
                            social_account_ids=[101])

    assert result["status"] == "skipped"
    assert queue.requests == [] and queue.uploads == []
    db.refresh(slideshow)
    assert slideshow.status == "draft"


def test_with_nobody_to_ask_nothing_is_sent(engine, db, project, slideshow, queue, monkeypatch):
    result = _agent_publish(engine, project, slideshow, monkeypatch, pause=None, social_account_ids=[101])

    assert result["status"] == "needs_approval"
    assert queue.requests == []


def test_a_post_that_cannot_go_out_is_never_put_to_the_person(engine, db, project, queue, monkeypatch):
    unrendered = ContentPost(project_id=project.id, post_dir_slug="2026-10-31-009", post_type="slideshow",
                             caption="No renders", platforms=["tiktok"], status="draft",
                             slides=[{"slide_id": "s1", "kind": "collage"}])
    db.add(unrendered)
    db.commit()
    db.refresh(unrendered)
    approver = Approver()

    result = _agent_publish(engine, project, unrendered, monkeypatch, pause=approver, social_account_ids=[101])

    assert result["status"] == "error"
    assert approver.asked == []


def test_the_agent_posts_from_the_account_the_project_linked_for_the_platform(
    engine, db, project, slideshow, queue, monkeypatch,
):
    _link(db, project, 202, "linkedin", "kestrel-co")
    _link(db, project, 101, "tiktok", "kestrel.studio")

    result = _agent_publish(engine, project, slideshow, monkeypatch)

    assert result.get("status") != "error", result
    assert queue.created()["social_accounts"] == [101]


def test_two_linked_accounts_for_the_platform_are_named_not_guessed(
    engine, db, project, slideshow, queue, monkeypatch,
):
    _link(db, project, 101, "tiktok", "kestrel.studio")
    _link(db, project, 102, "tiktok", "kestrel.behind")

    result = _agent_publish(engine, project, slideshow, monkeypatch)

    assert result["status"] == "error"
    assert "@kestrel.studio" in result["message"] and "id 102" in result["message"]
    assert queue.requests == []


def test_no_linked_account_for_the_platform_says_where_to_link_one(
    engine, db, project, slideshow, queue, monkeypatch,
):
    _link(db, project, 202, "linkedin", "kestrel-co")

    result = _agent_publish(engine, project, slideshow, monkeypatch)

    assert result["status"] == "error"
    assert "TikTok" in result["message"] and "Content → Accounts" in result["message"]
    assert queue.requests == []


# --- the time ---------------------------------------------------------------------


@pytest.mark.parametrize("picked, due", [
    ("2026-11-02T09:00:00+01:00", "2026-11-02T08:00:00Z"),   # 9:00 in Madrid
    ("2026-11-02T09:00:00", "2026-11-02T09:00:00Z"),         # no zone: read as UTC
])
def test_a_scheduled_time_goes_out_as_the_instant_it_names(db, owner, slideshow, queue, picked, due):
    assert _publish(db, owner, slideshow, scheduled_at=picked).status_code == 200

    assert queue.created()["scheduled_at"] == due
    db.refresh(slideshow)
    assert slideshow.scheduled_at == datetime.fromisoformat(due)


def test_the_agents_scheduled_time_keeps_its_offset_too(engine, db, project, slideshow, queue, monkeypatch):
    result = _agent_publish(engine, project, slideshow, monkeypatch,
                            social_account_ids=[101], scheduled_at="2026-11-02T09:00:00+01:00")

    assert result.get("status") != "error", result
    assert queue.created()["scheduled_at"] == "2026-11-02T08:00:00Z"


def test_a_card_shows_what_the_post_publishes_first_not_its_oldest_picture(db, project, r2, slideshow):
    from agents.content.publishing import cover_urls

    # A picture made first and replaced since is still linked to the post.
    _asset(db, slideshow, r2, "replaced.png", at=-5)
    assert cover_urls(db, [slideshow])[slideshow.id].endswith("/renders/slide-01.png")

    # A design cover not rendered yet: the first picture a slide still shows.
    slideshow.slides = [{"slide_id": "slide-09", "kind": "design", "html": "<div></div>"}, *slideshow.slides]
    db.add(slideshow)
    db.commit()
    assert cover_urls(db, [slideshow])[slideshow.id].endswith("/generated/raw-1.png")


# --- posts drawn by the carousel template ----------------------------------------


def test_a_new_carousel_is_drawn_by_the_template_and_an_old_one_by_the_engine(db, project, slideshow):
    from agents.content.publishing import drawn_by_template
    from models.content.post import CAROUSEL_TEMPLATE

    # A post made now takes the template; the migration left every older one "".
    assert slideshow.carousel_template == CAROUSEL_TEMPLATE
    assert drawn_by_template(slideshow)
    slideshow.carousel_template = ""
    assert not drawn_by_template(slideshow)

    slideshow.carousel_template = CAROUSEL_TEMPLATE
    # A slide the agent laid out itself is one the template cannot draw.
    slideshow.slides = [*slideshow.slides, {"slide_id": "slide-03", "kind": "design", "html": "<div></div>"}]
    assert not drawn_by_template(slideshow)
    # Nor does it draw a post with no slides, a video or a text post.
    for post_type, slides in (("slideshow", []), ("video", slideshow.slides[:2]), ("text", slideshow.slides[:2])):
        slideshow.post_type, slideshow.slides = post_type, slides
        assert not drawn_by_template(slideshow), post_type


def test_a_card_shows_the_9_16_render_even_when_a_4_5_one_is_newer(db, project, r2, slideshow):
    from agents.content.publishing import cover_urls, render_size

    later = _asset(db, slideshow, r2, "slide-01-4x5.png", slide_id="slide-01", render=True, at=9)
    later.params = {"slide_id": "slide-01", "width": 1080, "height": 1350}
    db.add(later)
    db.commit()
    assert render_size(later) == "1080x1350"
    assert cover_urls(db, [slideshow])[slideshow.id].endswith("/renders/slide-01.png")


def test_a_slides_pictures_reach_the_template_only_from_files_the_project_holds(db, owner, project, r2, monkeypatch):
    held = f"{CDN}/generated/held.png"
    r2[held] = b"\x89PNG held"
    post = ContentPost(project_id=project.id, post_dir_slug="2026-12-02-002", post_type="slideshow", status="draft",
                       slides=[{"slide_id": "slide-01", "kind": "collage", "items": [
                           {"image_url": held},
                           # The agent writes image_url: none of these is a file of this project.
                           {"image_url": "http://169.254.169.254/latest/meta-data/"},
                           {"image_url": "/uploads/../../etc/passwd"},
                           {"image_url": f"{CDN}/generated/someone-elses.png"},
                       ]}])
    db.add(post)
    db.commit()
    db.refresh(post)
    db.add(ContentAsset(project_id=project.id, post_id=post.id, url=held, filename="held.png", mime_type="image/png",
                        asset_type="generated", source="gemini"))
    db.commit()
    fetched: list[str] = []
    import service.storage as storage

    real = storage.get_bytes
    monkeypatch.setattr(storage, "get_bytes", lambda url: fetched.append(url) or real(url))

    res = _api(db, owner).get(f"/api/content/posts/{post.id}/pictures", params={"slide_id": "slide-01"})

    assert res.status_code == 200, res.text
    assert fetched == [held]
    assert list(res.json()["pictures"]) == [held]
    assert res.json()["pictures"][held].startswith("data:image/png;base64,")
    # Another project's member gets nothing, and an unknown slide is a 404.
    stranger = User(email="stranger@example.com")
    db.add(stranger)
    db.commit()
    assert _api(db, stranger).get(f"/api/content/posts/{post.id}/pictures", params={"slide_id": "slide-01"}).status_code == 404
    assert _api(db, owner).get(f"/api/content/posts/{post.id}/pictures", params={"slide_id": "slide-09"}).status_code == 404
    # Asked for by url, as a preview of an earlier version asks: the same rule.
    fetched.clear()
    res = _api(db, owner).get(f"/api/content/posts/{post.id}/pictures", params={"url": [held, "http://169.254.169.254/latest/meta-data/"]})
    assert list(res.json()["pictures"]) == [held] and fetched == [held]
    assert _api(db, owner).get(f"/api/content/posts/{post.id}/pictures").status_code == 400


def test_a_reference_url_never_reaches_a_file_outside_the_library(tmp_path, monkeypatch):
    import service.content_references as refs

    library = tmp_path / "references"
    (library / "hair").mkdir(parents=True)
    (library / "hair" / "bob.png").write_bytes(b"png")
    (tmp_path / "secret.png").write_bytes(b"secret")
    (library / "hair" / "out.png").symlink_to(tmp_path / "secret.png")
    monkeypatch.setattr(refs, "_DISK_ROOT", library)

    assert refs.disk_path_for_public_url("/static/references/hair/bob.png") == library / "hair" / "bob.png"
    # ".." is dropped, so this names a file inside the library, which is not there.
    assert refs.disk_path_for_public_url("/static/references/../secret.png") == library / "secret.png"
    # A link inside the library that points out of it is refused.
    assert refs.disk_path_for_public_url("/static/references/hair/out.png") is None


def test_a_render_at_another_frame_is_kept_only_as_a_png_of_that_size():
    import base64
    from io import BytesIO

    from PIL import Image

    from agents.content.tools import _other_renders

    def png(width, height, fmt="PNG"):
        buf = BytesIO()
        Image.new("RGB", (width, height)).save(buf, format=fmt)
        return base64.b64encode(buf.getvalue()).decode()

    kept = _other_renders({
        "1080x1350": png(1080, 1350),
        "1080x1920": png(1080, 1920),      # the main render is not "another" frame
        "1200x1500": png(1200, 1500),      # a size Duct does not render at
    })
    assert [size for size, _ in kept] == ["1080x1350"]
    assert _other_renders({"1080x1350": png(1080, 1920)}) == []          # filed under the wrong size
    assert _other_renders({"1080x1350": png(1080, 1350, "JPEG")}) == []  # not a PNG
    assert _other_renders({"1080x1350": "not base64 at all"}) == []
    assert _other_renders("nope") == []


def test_render_slide_keeps_the_slide_at_both_frames_and_publish_finds_each(engine, db, project, slideshow, monkeypatch):
    """The browser draws a template's slide at 9:16 and 4:5 and sends both;
    each is filed under its size, and pick_media finds the 4:5 set whole."""
    import base64
    from io import BytesIO

    from PIL import Image
    from sqlmodel import select

    import agents.content.tools as tools_module
    from agents.content.publishing import pick_media, render_size
    from agents.content.events import ContentEvent

    def png(width, height):
        buf = BytesIO()
        Image.new("RGB", (width, height)).save(buf, format="PNG")
        return base64.b64encode(buf.getvalue()).decode()

    stored: dict[str, bytes] = {}
    monkeypatch.setattr(tools_module.storage, "put_image", lambda key, data, _type: stored.setdefault(f"{CDN}/{key}", data) and f"{CDN}/{key}")
    monkeypatch.setattr(content_tools, "_open_db", lambda: Session(engine))
    session = make_session("render-1", project.id, "draft_post")
    session.post_id = slideshow.id

    async def emit(event):
        # The browser: draws the slide and answers the request it was sent.
        if event.get("event") == ContentEvent.SLIDE_RENDER_REQUESTED:
            session.render_futures[event["render_id"]].set_result(
                {"image_base64": png(1080, 1920), "sizes": {"1080x1350": png(1080, 1350)}},
            )

    tools = {t.name: t for t in content_tools.build_content_tools_lc(project.id, emit, session)}
    for slide_id in ("slide-01", "slide-02"):
        out = asyncio.run(tools["render_slide"].ainvoke({"slide_id": slide_id}))
        assert "error" not in json.dumps(out).lower()[:200], out

    db.expire_all()
    renders = [a for a in db.exec(select(ContentAsset).where(ContentAsset.post_id == slideshow.id)).all()
               if a.asset_type == SLIDE_RENDER and a.source == "render" and a.url.startswith(f"{CDN}/projects/")]
    assert sorted(render_size(a) for a in renders) == ["1080x1350", "1080x1350", "1080x1920", "1080x1920"]
    pick = pick_media(db, db.get(ContentPost, slideshow.id), allow_uncomposed=False)
    assert pick.missing == [] and len(pick.files) == 2 and len(pick.sized["1080x1350"]) == 2


# --- a brand's version of the carousel template --------------------------------------


def test_a_carousel_look_is_stored_only_in_the_shape_a_template_can_take():
    from agents.content.carousel_brand import carousel_brand, carousel_problems

    good = {"carousel": {"template": "duct/artifacts/carousel@^1", "locked": "1.1.0",
                         "values": {"ground": "#8b1a4a", "ink": "#ffffff", "headline": "serif"}}}
    assert carousel_problems(good) == [] and carousel_brand(good) == good["carousel"]
    assert carousel_problems({}) == [] and carousel_brand({}) is None and carousel_brand(None) is None

    def bad(**patch):
        look = {**good["carousel"], **patch}
        assert carousel_problems({"carousel": look}), patch
        assert carousel_brand({"carousel": look}) is None, patch

    # A colour ends up in a stylesheet: nothing but six hex digits is one.
    for ground in ("url(https://x.example/a)", "#8b1a4a; background: red", "red", "#fff", 7, None):
        bad(values={"ground": ground})
    bad(values={"headline": "comic"})
    bad(values={"permissions": {"model": True}})
    bad(values="#8b1a4a")
    bad(template="https://x.example/template")
    bad(template=None)
    bad(locked="latest")
    bad(page="<script>")
    assert carousel_problems({"carousel": "serif"}) == ["The carousel look must be an object."]


def test_saving_a_brand_refuses_a_carousel_look_that_is_not_one(db, owner, project):
    look = {"template": "duct/artifacts/carousel@^1", "locked": "1.1.0", "values": {"ground": "#8b1a4a", "ink": "#ffffff"}}
    api = _api(db, owner)

    ok = api.put("/api/content/brand", params={"project_id": str(project.id)}, json={"content_brand": {"carousel": look}})
    assert ok.status_code == 200, ok.text
    assert ok.json()["content_brand"]["carousel"] == look

    res = api.put("/api/content/brand", params={"project_id": str(project.id)},
                  json={"content_brand": {"carousel": {**look, "values": {"ground": "url(https://x.example/a)"}}}})
    assert res.status_code == 422
    db.refresh(project)
    assert project.content_brand["carousel"] == look


def test_a_post_keeps_the_carousel_look_it_was_made_with(db, owner, project, monkeypatch):
    look = {"template": "duct/artifacts/carousel@^1", "locked": "1.1.0", "values": {"accent": "#c9a96e", "accentInk": "#000000"}}
    project.content_brand = {"carousel": look}
    db.add(project)
    db.commit()
    api = _api(db, owner)

    made = api.post("/api/content/posts", json={
        "project_id": str(project.id), "post_dir_slug": "2026-12-02-look", "slides_html": "<div></div>",
        "slides": [{"slide_id": "slide-01", "kind": "photo", "headline": "Daylight"}],
    })
    assert made.status_code == 201, made.text
    assert made.json()["carousel_look"] == look and made.json()["carousel_template"]

    # The brand changes; the post made before it does not.
    project.content_brand = {"carousel": {**look, "values": {"ground": "#123456", "ink": "#ffffff"}}}
    db.add(project)
    db.commit()
    session = make_session("run-1", project.id, "draft_post")
    monkeypatch.setattr(content_routes, "get_session", lambda sid: session if sid == session.session_id else None)

    res = api.get(f"/api/content/slide-run/{session.session_id}", params={"post_id": made.json()["id"], "slide_id": "slide-01"})

    assert res.status_code == 200, res.text
    assert res.json()["brand"] == look and res.json()["drawn_by_template"] is True
    # A post made before any look was saved keeps the template's own.
    post = db.get(ContentPost, UUID(made.json()["id"]))
    post.carousel_look = None
    db.add(post)
    db.commit()
    res = api.get(f"/api/content/slide-run/{session.session_id}", params={"post_id": str(post.id), "slide_id": "slide-01"})
    assert res.json()["brand"] is None


def test_the_draft_the_agent_shows_names_its_template_and_look(db, project, slideshow):
    from agents.content.tools import _build_post_payload

    look = {"template": "duct/artifacts/carousel@^1", "locked": "1.1.0", "values": {"headline": "serif"}}
    slideshow.carousel_look = look
    shown = _build_post_payload(slideshow, db)
    assert shown["carousel_template"] == slideshow.carousel_template != ""
    assert shown["carousel_look"] == look
    # A look stored out of shape is never handed on.
    slideshow.carousel_look = {**look, "values": {"ground": "red"}}
    assert _build_post_payload(slideshow, db)["carousel_look"] is None


# --- a take saved with the video's words on it ---------------------------------------


def _video_post(db, project, r2) -> tuple[ContentPost, ContentAsset]:
    post = ContentPost(project_id=project.id, post_dir_slug="2026-12-02-video", post_type="video", status="draft",
                       hook_text="Your product photos are costing you sales")
    db.add(post)
    db.commit()
    db.refresh(post)
    url = f"{CDN}/video/take-1.mp4"
    r2[url] = b"\x00\x00\x00\x18ftypmp42 the clip"
    take = ContentAsset(project_id=project.id, post_id=post.id, url=url, filename="take-1.mp4", mime_type="video/mp4",
                        asset_type="generated", source="veo", prompt="A candle on a shelf", model="veo-3",
                        params={"duration_seconds": 8, "aspect_ratio": "9:16", "cost_usd": 0.4})
    db.add(take)
    db.commit()
    db.refresh(take)
    return post, take


def test_a_posts_clip_is_read_only_through_the_post_it_belongs_to(db, owner, project, r2, slideshow):
    post, take = _video_post(db, project, r2)
    api = _api(db, owner)

    res = api.get(f"/api/content/posts/{post.id}/clip", params={"asset_id": str(take.id)})
    assert res.status_code == 200 and res.content == r2[take.url]
    assert res.headers["content-type"] == "video/mp4"
    # Another post's id never reaches this post's take, nor a picture as a clip.
    assert api.get(f"/api/content/posts/{slideshow.id}/clip", params={"asset_id": str(take.id)}).status_code == 404
    stranger = User(email="stranger2@example.com")
    db.add(stranger)
    db.commit()
    assert _api(db, stranger).get(f"/api/content/posts/{post.id}/clip", params={"asset_id": str(take.id)}).status_code == 404


def test_a_take_saved_with_its_words_becomes_the_cut_and_keeps_the_take_it_came_from(db, owner, project, r2, monkeypatch):
    post, take = _video_post(db, project, r2)
    stored: dict[str, bytes] = {}
    monkeypatch.setattr(content_routes.storage, "put_image", lambda key, data, _type: stored.setdefault(key, data) and f"{CDN}/{key}")
    mp4 = b"\x00\x00\x00\x18ftypmp42" + b"with words" * 10
    api = _api(db, owner)

    def save(body, **form):
        return api.post(f"/api/content/posts/{post.id}/video/takes",
                        data={"from_asset_id": str(take.id), "seconds": "8.1", **form},
                        files={"file": ("short.mp4", body, "video/mp4")})

    res = save(mp4)
    assert res.status_code == 201, res.text
    cut = res.json()["video"]
    assert cut["words_on_screen"] is True and cut["from_asset_id"] == str(take.id)
    # What it says of its source is the source's own, not the upload's.
    assert (cut["prompt"], cut["model"], cut["duration_seconds"]) == ("A candle on a shelf", "veo-3", 8.1)
    assert list(stored.values()) == [mp4]
    # The take it came from is still a take: the clip without words can be chosen again.
    db.expire_all()
    assert db.get(ContentAsset, take.id) is not None
    assert {t["asset_id"] for t in res.json()["video_takes"]} >= {str(take.id), cut["asset_id"]}

    # Not an MP4, whatever the header says; a length that is no length; another post's take.
    assert save(b"<html>not a film</html>").status_code == 400
    assert save(mp4, seconds="0").status_code == 400
    assert save(mp4, from_asset_id=str(uuid4())).status_code == 404
    assert len(stored) == 1
