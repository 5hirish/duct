"""Which pages of a site the audit reads."""

from __future__ import annotations

import pytest

import service.crawl.sitemap as sitemap

ROOT = "https://acme.test"


@pytest.fixture
def plan_for(monkeypatch):
    def _plan(*paths: str, **kwargs):
        xml = "".join(f"<url><loc>{ROOT}{p}</loc></url>" for p in paths)
        body = f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{xml}</urlset>'

        async def text(_client, url):
            return (body, 200) if url.endswith("/sitemap.xml") else ("", 404)

        monkeypatch.setattr(sitemap, "fetch_text", text)
        monkeypatch.setattr(sitemap, "validate_public_url", lambda _url: None)
        return sitemap.fetch_crawl_plan(None, ROOT, **kwargs)
    return _plan


async def test_translations_are_read_only_after_the_pages_they_translate(plan_for, monkeypatch):
    """30 of the 35 pages read on getduct.ai were five pages in six languages."""
    monkeypatch.setattr(sitemap, "MAX_LANDING_PAGES", 4)
    plan = await plan_for("/", "/es/", "/pt-br/", "/pricing", "/es/pricing", "/about", "/it/", "/it/laptops")
    paths = [u.removeprefix(ROOT) for u in plan.landing_pages]
    assert paths == ["", "/pricing", "/about", "/it/laptops"], "a section named /it/ with no twin is a page of its own"


async def test_the_list_of_posts_is_not_a_post(plan_for):
    plan = await plan_for("/", "/blog/", "/blog/first-post")
    assert plan.blog_posts == [f"{ROOT}/blog/first-post"]
    assert f"{ROOT}/blog" in plan.landing_pages
