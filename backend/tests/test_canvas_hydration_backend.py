"""Backend checks for expanded asset uploads, member-only byte streaming, custom brand fonts, and Diagram blocks."""

from __future__ import annotations

import pytest
from sqlmodel import Session

from agents.artifacts.runtime import build_report
from agents.brand.fonts import font_problems, resolve_font_mime
from config import Configs
from models.content import ContentAsset
from models.project import Project
from service import storage
from tests.eval.qa.reading import read_report
from tests.test_skills import _client, world as world  # noqa: PLC0414

WOFF2 = b"wOF2" + b"\x00" * 32
GIF89 = b"GIF89a" + b"\x00" * 16
SVG_DOC = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'


@pytest.fixture
def local_uploads(world, tmp_path, monkeypatch):
    cfg = Configs(storage_backend="local", uploads_dir=str(tmp_path))
    monkeypatch.setattr(storage, "get_configs", lambda: cfg)
    return world


def test_font_magic_sniffing_and_css_family_validation():
    assert resolve_font_mime("application/octet-stream", "BrandSans.woff2", WOFF2) == "font/woff2"
    assert resolve_font_mime("font/ttf", "BrandSerif.ttf", b"\x00\x01\x00\x00" + b"\x00" * 16) == "font/ttf"
    assert resolve_font_mime("font/woff2", "evil.woff2", b"<script>alert(1)</script>") is None

    assert font_problems({"fonts": {"heading": {"asset_id": "11111111-1111-4111-8111-111111111111", "family": "Fraunces Display"}}}) == []
    bad = font_problems({"fonts": {"heading": {"asset_id": "11111111-1111-4111-8111-111111111111", "family": "x\"; body { color: red }"}}})
    assert bad and "family" in bad[0]
    assert font_problems({"fonts": {"extra": {"asset_id": "11111111-1111-4111-8111-111111111111", "family": "Inter"}}})


def test_upload_supports_gif_svg_audio_video_and_fonts_and_streams_bytes_to_members_only(local_uploads):
    owner = _client(local_uploads, local_uploads["owner"])
    stranger = _client(local_uploads, local_uploads["stranger"])
    pid = str(local_uploads["project"])

    for kind, fname, mime, payload in [
        ("media", "demo.gif", "image/gif", GIF89),
        ("logo", "mark.svg", "image/svg+xml", SVG_DOC),
        ("media", "voice.mp3", "audio/mpeg", b"ID3\x03\x00" + b"\x00" * 16),
        ("media", "clip.mp4", "video/mp4", b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 16),
        ("font", "heading.woff2", "application/octet-stream", WOFF2),
    ]:
        res = owner.post(
            "/api/content/uploads",
            data={"project_id": pid, "asset_type": kind},
            files={"file": (fname, payload, mime)},
        )
        assert res.status_code == 201, res.text
        asset = res.json()
        raw = owner.get(f"/api/content/assets/{asset['id']}/content")
        assert raw.status_code == 200
        assert raw.content == payload
        assert raw.headers.get("x-content-type-options") == "nosniff"
        assert "sandbox" in raw.headers.get("content-security-policy", "")
        assert stranger.get(f"/api/content/assets/{asset['id']}/content").status_code == 404

    bad_svg = owner.post(
        "/api/content/uploads",
        data={"project_id": pid, "asset_type": "logo"},
        files={"file": ("not.svg", b"<html>not an svg</html>", "image/svg+xml")},
    )
    assert bad_svg.status_code == 400

    bad_font = owner.post(
        "/api/content/uploads",
        data={"project_id": pid, "asset_type": "font"},
        files={"file": ("fake.woff2", GIF89, "font/woff2")},
    )
    assert bad_font.status_code == 400


def test_brand_fonts_require_project_font_asset(local_uploads):
    owner = _client(local_uploads, local_uploads["owner"])
    pid = str(local_uploads["project"])

    font_asset = owner.post(
        "/api/content/uploads",
        data={"project_id": pid, "asset_type": "font"},
        files={"file": ("brand.woff2", WOFF2, "font/woff2")},
    ).json()
    img_asset = owner.post(
        "/api/content/uploads",
        data={"project_id": pid, "asset_type": "logo"},
        files={"file": ("logo.gif", GIF89, "image/gif")},
    ).json()

    with Session(local_uploads["engine"]) as db:
        other_proj = Project(name="Other Project", slug=f"other-{pid[:8]}", user_id=local_uploads["owner"].id)
        db.add(other_proj)
        db.commit()
        db.refresh(other_proj)
        foreign_font = ContentAsset(
            project_id=other_proj.id,
            asset_type="font",
            url="/uploads/foreign.woff2",
            mime_type="font/woff2",
        )
        db.add(foreign_font)
        db.commit()
        db.refresh(foreign_font)
        foreign_id = str(foreign_font.id)

    ok = owner.put(
        f"/api/content/brand?project_id={pid}",
        json={"content_brand": {"fonts": {"heading": {"asset_id": font_asset["id"], "family": "Brand Sans"}}}},
    )
    assert ok.status_code == 200
    assert ok.json()["content_brand"]["fonts"]["heading"]["family"] == "Brand Sans"

    wrong_type = owner.put(
        f"/api/content/brand?project_id={pid}",
        json={"content_brand": {"fonts": {"heading": {"asset_id": img_asset["id"], "family": "Not a font"}}}},
    )
    assert wrong_type.status_code == 422

    cross_project = owner.put(
        f"/api/content/brand?project_id={pid}",
        json={"content_brand": {"fonts": {"body": {"asset_id": foreign_id, "family": "Foreign Font"}}}},
    )
    assert cross_project.status_code == 422


def test_diagram_block_builds_and_reads():
    built, problems = build_report(
        "Attribution flow",
        [{"id": "flow", "block": "Diagram", "title": "Traffic to signup flow"}],
        {
            "title": "Attribution flow",
            "window": {"from": "2026-11-01", "to": "2026-11-30"},
            "verdict": "Paid clicks exit on pricing.",
            "flow": {"chart": "flowchart LR\n  Ad --> Landing --> Pricing", "note": "Drop happens before trial.", "source": "GA4"},
        },
    )
    assert problems == [] and built is not None
    spoken = read_report(built["layout"], built["run"])
    assert "Traffic to signup flow" in spoken
    assert "flowchart LR" in spoken
