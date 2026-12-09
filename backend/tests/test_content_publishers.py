"""Schedulers are connectors (service/publishers/): PostBridge and Zernio.

Nothing publishes by default; a project publishes through the scheduler its
owner connected, and each linked account says which one holds it. Zernio runs
for real against a faked transport (tests/fakes.ZernioQueue), so the request
that would have gone over the wire is what gets asserted.
"""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlmodel import Session

import agents.content.tools as content_tools
import routes.content as content_routes
import service.auth as auth_service
from agents.content.publishing import publish_blockers
from agents.content.schema import TEXT_POST_TYPE
from agents.content.v1.runner import make_session
from db.session import get_session as get_session_dep
from models.auth import User
from models.content import ContentPost, ContentSocialLink
from models.membership import ProjectMember
from models.project import Project
from service.content_metrics import metric_value
from service.membership import ROLE_OWNER
from service.post_bridge.publisher import POSTBRIDGE
from service.publishers import MediaRef, Outgoing, Target
from service.publishers.registry import NO_SCHEDULER
from service.zernio.publisher import ZERNIO
from tests.conftest import make_sqlite_engine
from tests.fakes import Approver, ZernioQueue, connect_scheduler, post_bridge_on

WHEN = datetime(2026, 11, 3, 9, 30, tzinfo=timezone.utc)


@pytest.fixture
def engine():
    return make_sqlite_engine()


@pytest.fixture
def db(engine):
    with Session(engine) as session:
        yield session


@pytest.fixture
def owner(db):
    row = User(email="founder@example.com")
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
def zernio(monkeypatch, db, owner) -> ZernioQueue:
    q = ZernioQueue()
    connect_scheduler(monkeypatch, db, owner.id, q.publisher, publisher_id=ZERNIO.id)
    return q


def _api(db, user) -> TestClient:
    app = FastAPI()
    app.include_router(content_routes.router, prefix="/api")
    app.dependency_overrides[get_session_dep] = lambda: db
    app.dependency_overrides[auth_service.get_current_user] = lambda: user
    return TestClient(app, raise_server_exceptions=False)


def _post(db, project, *, platforms=("linkedin",), replies=(), caption="We shipped the eval gate.", **fields) -> ContentPost:
    row = ContentPost(
        project_id=project.id, post_dir_slug="2026-11-03-001", post_type=TEXT_POST_TYPE,
        caption=caption, replies=list(replies), platforms=list(platforms), status="draft", **fields,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def _link(db, project, *, publisher, account_id, platform, username="kestrel"):
    db.add(ContentSocialLink(
        project_id=project.id, publisher=publisher, external_account_id=account_id,
        platform=platform, username=username,
    ))
    db.commit()


def _tools(project, engine, monkeypatch, channel="twitter"):
    monkeypatch.setattr(content_tools, "_open_db", lambda: Session(engine))
    session = make_session("pub-1", project.id, "draft_post")
    session.channel = channel
    tools = content_tools.build_content_tools_lc(project.id, lambda e: asyncio.sleep(0), session, pause=Approver())
    return {t.name: t for t in tools}


# --- nothing is a default -------------------------------------------------------


def test_nothing_publishes_until_a_scheduler_is_connected(db, project, owner):
    post = _post(db, project)
    c = _api(db, owner)

    res = c.post(f"/api/content/posts/{post.id}/publish", json={"social_account_ids": ["acc_li"]})

    assert res.status_code == 400 and res.json()["detail"] == NO_SCHEDULER
    listed = c.get("/api/content/publishers", params={"project_id": str(project.id)}).json()
    assert [(p["id"], p["connected"]) for p in listed] == [("post_bridge", False), ("zernio", False)]
    db.refresh(post)
    assert post.status == "draft" and post.publisher == ""


def test_the_accounts_of_every_connected_scheduler_are_listed_with_theirs(db, project, owner, zernio, monkeypatch):
    def post_bridge(req: httpx.Request) -> httpx.Response:
        assert req.url.path == "/v1/social-accounts"
        return httpx.Response(200, json={"data": [{"id": 101, "platform": "tiktok", "username": "kestrel.tt"}]})

    connect_scheduler(monkeypatch, db, owner.id, post_bridge_on(post_bridge))

    accounts = _api(db, owner).get("/api/content/social-accounts", params={"project_id": str(project.id)}).json()

    by_id = {a["id"]: a for a in accounts}
    assert (by_id["101"]["publisher"], by_id["101"]["platform"]) == ("post_bridge", "tiktok")
    assert (by_id["acc_li"]["publisher"], by_id["acc_li"]["avatar_url"]) == ("zernio", "https://media.zernio.test/li.png")
    assert by_id["acc_x"]["needs_reconnect"] is True


# --- a post goes through the scheduler holding its account ------------------------


def test_a_linkedin_post_goes_out_through_zernio_with_its_first_comment(db, project, owner, zernio):
    _link(db, project, publisher="zernio", account_id="acc_li", platform="linkedin")
    post = _post(db, project, replies=["The write-up: https://getduct.ai/blog/evals"])

    res = _api(db, owner).post(
        f"/api/content/posts/{post.id}/publish",
        json={"social_account_ids": ["acc_li"], "scheduled_at": WHEN.isoformat()},
    )

    assert res.status_code == 200, res.text
    assert zernio.created()["platforms"] == [{
        "platform": "linkedin", "accountId": "acc_li",
        "platformSpecificData": {"firstComment": "The write-up: https://getduct.ai/blog/evals"},
    }]
    assert zernio.created()["scheduledFor"] == WHEN.isoformat() and "publishNow" not in zernio.created()
    body = res.json()
    assert (body["publisher"], body["publisher_post_id"], body["status"]) == ("zernio", ZernioQueue.POST_ID, "scheduled")
    assert body["channel"]["publishable_replies"] == 1 and body["channel"]["synced_metrics"] is True


def test_an_x_thread_goes_out_whole_on_zernio_and_keeps_its_link(db, engine, project, zernio, monkeypatch):
    _link(db, project, publisher="zernio", account_id="acc_x", platform="twitter", username="kestrelhq")
    post = _post(
        db, project, platforms=("twitter",), caption="Our docs moved to getduct.ai/docs today.",
        replies=["Why: one page per job.", "What broke: nothing."],
    )
    # PostBridge strips the link from an X post, so there it is a problem;
    # Zernio sends it, so there it is not.
    assert any("link" in p for p in publish_blockers(post, POSTBRIDGE))
    assert publish_blockers(post, ZERNIO) == []

    result = json.loads(asyncio.run(_tools(project, engine, monkeypatch)["publish_post"].ainvoke({"post_id": str(post.id)})))

    assert result.get("status") != "error", result
    (target,) = zernio.created()["platforms"]
    assert [item["content"] for item in target["platformSpecificData"]["threadItems"]] == [
        "Our docs moved to getduct.ai/docs today.", "Why: one page per job.", "What broke: nothing.",
    ]
    assert zernio.created()["publishNow"] is True
    assert result["publisher"] == "zernio" and result["replies_to_post_by_hand"] == 0


def test_a_post_zernio_failed_is_reported_and_not_recorded(db, project, owner, zernio):
    zernio.create_status = "failed"
    _link(db, project, publisher="zernio", account_id="acc_li", platform="linkedin")
    post = _post(db, project)

    res = _api(db, owner).post(f"/api/content/posts/{post.id}/publish", json={"social_account_ids": ["acc_li"]})

    assert res.status_code == 502 and "The account needs reconnecting." in res.json()["detail"]
    db.refresh(post)
    assert post.status == "draft" and post.publisher_post_id == ""


def test_pictures_go_up_through_the_presigned_url_and_ride_as_media_items(zernio):
    async def go():
        async with zernio.publisher() as pub:
            ref = await pub.upload(b"\x89PNG", name="slide-01.png", mime_type="image/png")
            return ref, await pub.create_post(Outgoing(
                caption="Before and after.", targets=(Target("acc_li"),), media=(ref,), scheduled_at=WHEN,
            ))

    ref, remote = asyncio.run(go())

    assert zernio.uploads[0]["bytes"] == b"\x89PNG" and zernio.uploads[0]["content_type"] == "image/png"
    assert ref == MediaRef(id=f"https://{ZernioQueue.MEDIA_HOST}/1-slide-01.png", mime_type="image/png")
    assert zernio.created()["mediaItems"] == [{"url": ref.id, "type": "image"}]
    # The account's platform was looked up, because Zernio needs it and the caller had only the id.
    assert zernio.created()["platforms"][0]["platform"] == "linkedin"
    assert remote.status == "scheduled"


# --- a queued post, kept in step ---------------------------------------------------


def _queued(db, project) -> ContentPost:
    post = _post(
        db, project, publisher="zernio", publisher_post_id=ZernioQueue.POST_ID, published_via="duct",
        replies=["Sources in the comments."],
    )
    post.status = "scheduled"
    db.add(post)
    db.commit()
    return post


def _hold(zernio, status="scheduled"):
    zernio.posts[ZernioQueue.POST_ID] = {
        "_id": ZernioQueue.POST_ID, "content": "We shipped the eval gate.", "status": status,
        "scheduledFor": WHEN.isoformat(), "platforms": [{"platform": "linkedin", "accountId": "acc_li", "status": "pending"}],
    }


def test_an_edit_to_a_queued_zernio_post_reaches_it_with_its_time(db, project, owner, zernio):
    _hold(zernio)
    post = _queued(db, project)

    res = _api(db, owner).patch(f"/api/content/posts/{post.id}", json={"caption": "We shipped the eval gate today."})

    assert res.status_code == 200, res.text
    ((_, _, put),) = [r for r in zernio.requests if r[0] == "PUT"]
    assert put["content"] == "We shipped the eval gate today." and put["scheduledFor"] == WHEN.isoformat()
    assert put["platforms"][0]["platformSpecificData"] == {"firstComment": "Sources in the comments."}


def test_deleting_a_post_zernio_already_published_keeps_the_row(db, project, owner, zernio):
    _hold(zernio, status="published")
    post = _queued(db, project)

    res = _api(db, owner).delete(f"/api/content/posts/{post.id}")

    assert res.status_code == 409
    assert not [r for r in zernio.requests if r[0] == "DELETE"]   # asked first, never deleted
    db.refresh(post)
    assert post.status == "posted"


# --- its numbers -------------------------------------------------------------------


def test_zernio_numbers_land_in_perf_and_an_unreported_zero_stays_unknown(db, project, owner, zernio):
    post = _post(db, project, platforms=("instagram",), publisher="zernio", publisher_post_id="zp_9", published_via="duct")
    post.status = "posted"
    db.add(post)
    db.commit()
    zernio.analytics["zp_9"] = {
        "postId": "zp_9", "platform": "instagram", "platformPostUrl": "https://instagram.com/p/abc",
        "analytics": {"views": 900, "likes": 40, "comments": 3, "shares": 2, "saves": 0, "reach": 0,
                      "igReelsAvgWatchTime": 4500, "completionRate": 0.31, "lastUpdated": "2026-11-03T08:00:00Z"},
    }
    zernio.timeline["zp_9"] = [{"date": "2026-11-02", "platform": "instagram", "views": 700, "likes": 30}]

    res = _api(db, owner).post(f"/api/content/posts/{post.id}/sync-metrics")

    assert res.status_code == 200, res.text
    perf = res.json()["perf"]
    assert (metric_value(perf, "views"), metric_value(perf, "likes")) == (900, 40)
    assert metric_value(perf, "saves") is None and metric_value(perf, "reach") is None
    assert (metric_value(perf, "avg_watch_time"), metric_value(perf, "completion_rate")) == (4.5, 31.0)
    assert res.json()["daily_perf"] == [
        {"snapshot_date": "2026-11-02", "view_count": 700, "like_count": 30, "comment_count": 0, "share_count": 0},
    ]


def test_a_tiktok_videos_hold_at_three_seconds_lands_in_perf(db, project, owner, zernio):
    post = _post(db, project, platforms=("tiktok",), publisher="zernio", publisher_post_id="zp_v", published_via="duct")
    post.status = "posted"
    db.add(post)
    db.commit()
    # As Zernio sends it: the share still watching, keyed by the second.
    zernio.analytics["zp_v"] = {
        "postId": "zp_v", "platform": "tiktok",
        "analytics": {"views": 223, "likes": 4, "completionRate": 0.0172,
                      "retentionCurve": {"0": 1, "1": 0.75, "2": 0.49, "3": 0.4, "4": 0.34}},
    }

    res = _api(db, owner).post(f"/api/content/posts/{post.id}/sync-metrics")

    assert res.status_code == 200, res.text
    assert metric_value(res.json()["perf"], "hold_3s") == 40.0


def test_a_video_shorter_than_three_seconds_has_no_hold_rather_than_zero(db, project, owner, zernio):
    post = _post(db, project, platforms=("tiktok",), publisher="zernio", publisher_post_id="zp_s", published_via="duct")
    post.status = "posted"
    db.add(post)
    db.commit()
    zernio.analytics["zp_s"] = {
        "postId": "zp_s", "platform": "tiktok",
        "analytics": {"views": 50, "retentionCurve": [1, 0.6, 0.3]},
    }

    res = _api(db, owner).post(f"/api/content/posts/{post.id}/sync-metrics")

    assert res.status_code == 200, res.text
    assert metric_value(res.json()["perf"], "hold_3s") is None


@pytest.mark.parametrize(("views", "share"), [(500, 0), (500, 1.4), (500, -0.2), (60, 0.4)])
def test_a_hold_that_is_no_reading_is_not_stored(views, share):
    from service.zernio.publisher import _hold

    assert _hold(share, views) is None


def test_a_hold_on_enough_views_is_a_percent():
    from service.zernio.publisher import _hold

    assert _hold(0.4, 223) == 40.0 and _hold(1, 100) == 100.0


def test_x_numbers_not_synced_yet_say_they_are_opt_in_on_zernio(db, project, owner, zernio):
    post = _post(db, project, platforms=("twitter",), publisher="zernio", publisher_post_id="zp_x", published_via="duct")
    post.status = "posted"
    db.add(post)
    db.commit()

    res = _api(db, owner).post(f"/api/content/posts/{post.id}/sync-metrics")

    assert res.status_code == 409 and "turn them on" in res.json()["detail"]


# --- TikTok's AI-generated label ---------------------------------------------------


def test_a_take_saved_with_words_is_labelled_only_when_its_clip_was_generated():
    # The app's "Save with the words on it" stores source="export" and copies
    # the source take's model: the person's own footage stays unlabelled.
    from agents.content.video import made_by_model
    from models.content import ContentAsset

    def take(source, model=""):
        return ContentAsset(url="u", mime_type="video/mp4", asset_type="generated", source=source, model=model)

    assert made_by_model(take("seedance", "bytedance/seedance-2")) is True
    assert made_by_model(take("export", "bytedance/seedance-2")) is True
    assert made_by_model(take("export")) is False
    assert made_by_model(take("upload")) is False


def test_zernio_labels_a_generated_tiktok_video_and_never_a_photo_post():
    from service.zernio.publisher import _platform_data

    video = [{"url": "https://cdn.test/clip.mp4", "type": "video"}]
    photos = [{"url": "https://cdn.test/1.png", "type": "image"}]

    assert _platform_data("tiktok", "c", (), video, tiktok_draft=False, made_with_ai=True) == {"videoMadeWithAi": True}
    # Zernio refuses a photo post that sends the label: it is set in the app.
    assert _platform_data("tiktok", "c", (), photos, tiktok_draft=False, made_with_ai=True) == {}
    assert _platform_data("tiktok", "c", (), video, tiktok_draft=False, made_with_ai=False) == {}
    assert _platform_data("instagram", "c", (), video, tiktok_draft=False, made_with_ai=True) == {}


# --- one set of slides, each platform its own frame -------------------------------
#
# A carousel drawn by the template is rendered at 9:16 and at 4:5. Instagram's
# feed shows a carousel at 4:5 and cuts a 9:16 slide to it, so on Zernio, which
# takes media per platform, Instagram gets the 4:5 set in the same post.

CDN = "https://media.duct.test/p1"


@pytest.fixture
def r2(monkeypatch) -> dict[str, bytes]:
    bucket: dict[str, bytes] = {}

    def get(url, **_kwargs):
        if url not in bucket:
            return httpx.Response(404, request=httpx.Request("GET", url))
        return httpx.Response(200, content=bucket[url], request=httpx.Request("GET", url))

    monkeypatch.setattr(httpx, "get", get)
    return bucket


def _carousel(db, project, r2, *, renders) -> ContentPost:
    """A two-slide carousel with a render of each (slide, size) in ``renders``,
    or (slide, size, drawing): a slide's frames from one drawing share its name."""
    from datetime import timedelta

    from agents.content.publishing import SLIDE_RENDER
    from models.content import ContentAsset

    post = ContentPost(
        project_id=project.id, post_dir_slug="2026-12-02-001", post_type="slideshow", caption="Three fixes",
        platforms=["tiktok", "instagram"], status="draft",
        slides=[{"slide_id": "slide-01", "kind": "photo"}, {"slide_id": "slide-02", "kind": "text", "headline": "Daylight"}],
    )
    db.add(post)
    db.commit()
    db.refresh(post)
    for at, (slide_id, size, *drawing) in enumerate(renders):
        width, height = (int(n) for n in size.split("x"))
        drawn = drawing[0] if drawing else f"draw-{slide_id}"
        url = f"{CDN}/renders/{slide_id}-{drawn}-{size}.png"
        r2[url] = f"{slide_id} at {size}".encode()
        db.add(ContentAsset(
            project_id=project.id, post_id=post.id, url=url, filename=f"{slide_id}-{size}.png", mime_type="image/png",
            asset_type=SLIDE_RENDER, source="render", params={"slide_id": slide_id, "width": width, "height": height, "render_id": drawn},
            created_at=WHEN + timedelta(seconds=at),
        ))
    db.commit()
    return post


BOTH_FRAMES = [("slide-01", "1080x1920"), ("slide-02", "1080x1920"), ("slide-01", "1080x1350"), ("slide-02", "1080x1350")]


def _on_zernio(db, project, zernio, *platforms):
    for platform in platforms:
        zernio.accounts.append({"_id": f"acc_{platform}", "platform": platform, "username": "kestrel", "isActive": True})
        _link(db, project, publisher="zernio", account_id=f"acc_{platform}", platform=platform)


def test_one_post_sends_tiktok_the_9_16_slides_and_instagram_the_4_5(db, project, owner, zernio, r2):
    _on_zernio(db, project, zernio, "tiktok", "instagram")
    post = _carousel(db, project, r2, renders=BOTH_FRAMES)

    res = _api(db, owner).post(f"/api/content/posts/{post.id}/publish", json={"social_account_ids": ["acc_tiktok", "acc_instagram"]})

    assert res.status_code == 200, res.text
    assert [u["bytes"] for u in zernio.uploads] == [
        b"slide-01 at 1080x1920", b"slide-02 at 1080x1920", b"slide-01 at 1080x1350", b"slide-02 at 1080x1350",
    ]
    sent = zernio.created()
    assert [m["url"].rsplit("-", 1)[-1] for m in sent["mediaItems"]] == ["1080x1920.png", "1080x1920.png"]
    by_platform = {p["platform"]: p for p in sent["platforms"]}
    assert "customMedia" not in by_platform["tiktok"]
    assert [m["url"].rsplit("-", 1)[-1] for m in by_platform["instagram"]["customMedia"]] == ["1080x1350.png", "1080x1350.png"]


def test_a_post_only_for_tiktok_uploads_no_4_5_slides(db, project, owner, zernio, r2):
    _on_zernio(db, project, zernio, "tiktok", "instagram")
    post = _carousel(db, project, r2, renders=BOTH_FRAMES)

    res = _api(db, owner).post(f"/api/content/posts/{post.id}/publish", json={"social_account_ids": ["acc_tiktok"]})

    assert res.status_code == 200, res.text
    assert len(zernio.uploads) == 2
    assert all("customMedia" not in p for p in zernio.created()["platforms"])


def test_instagram_gets_the_9_16_slides_when_the_4_5_set_is_not_whole(db, project, owner, zernio, r2):
    # Some slides at 4:5 and the rest at 9:16 would be cut unevenly in the feed.
    _on_zernio(db, project, zernio, "instagram")
    post = _carousel(db, project, r2, renders=BOTH_FRAMES[:3])

    res = _api(db, owner).post(f"/api/content/posts/{post.id}/publish", json={"social_account_ids": ["acc_instagram"]})

    assert res.status_code == 200, res.text
    assert len(zernio.uploads) == 2
    assert all("customMedia" not in p for p in zernio.created()["platforms"])


def test_instagram_gets_the_9_16_slides_when_a_slide_was_redrawn_at_9_16_alone(db, project, owner, zernio, r2):
    # The 4:5 render of slide-01 is of the slide as it was before the redraw.
    _on_zernio(db, project, zernio, "instagram")
    post = _carousel(db, project, r2, renders=[*BOTH_FRAMES, ("slide-01", "1080x1920", "redraw")])

    res = _api(db, owner).post(f"/api/content/posts/{post.id}/publish", json={"social_account_ids": ["acc_instagram"]})

    assert res.status_code == 200, res.text
    assert len(zernio.uploads) == 2
    assert all("customMedia" not in p for p in zernio.created()["platforms"])


def test_a_scheduler_that_takes_one_set_of_media_sends_every_platform_the_9_16(db, project):
    from agents.content.publishing import sizes_wanted

    _link(db, project, publisher="post_bridge", account_id="101", platform="instagram")
    assert POSTBRIDGE.media_per_platform is False and ZERNIO.media_per_platform is True
    assert sizes_wanted(db, project.id, ["101"], POSTBRIDGE) == []
    assert sizes_wanted(db, project.id, ["101"], ZERNIO) == ["1080x1350"]
    # An account the project never linked has no platform known here.
    assert sizes_wanted(db, project.id, ["999"], ZERNIO) == []
