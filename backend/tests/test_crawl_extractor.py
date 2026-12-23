"""The page extractor reads a page the way a search engine does.

It parses whatever HTML a crawled site sends, on selectolax's Lexbor backend
(Modest, the default, is no longer maintained upstream). The two disagree in
ways that change an audit: Modest matched every attribute value ignoring case,
Lexbor only the few the selectors spec names (`rel`, `type`, ...), so a
selector reading a value search engines treat case-insensitively carries the
`i` flag. These pin that, and where Lexbor now reads a page like a browser.
"""

from __future__ import annotations

import pytest

from service.crawl.extractor import extract_signals

URL = "https://example.com/pricing"


def test_uppercase_meta_names_are_still_read():
    """`<meta NAME="ROBOTS">` is common on older sites. Matched case-sensitively,
    its noindex went unseen and the description read as missing."""
    signals = extract_signals(
        '<head><meta NAME="ROBOTS" content="NOINDEX">'
        '<meta name="Description" content="Plans and prices">'
        '<meta PROPERTY="og:Title" content="Pricing">'
        '<meta name="Twitter:Card" content="summary"></head>',
        URL,
    )
    assert signals.is_noindex
    assert signals.meta_description == "Plans and prices"
    assert signals.og_title == "Pricing"
    assert signals.twitter_card == "summary"


def test_template_content_is_not_part_of_the_page():
    """A <template> is inert until script clones it: a browser renders none of
    it, so its headings and links are not the page's. Modest counted them."""
    signals = extract_signals(
        '<body><template><h1>Draft</h1><a href="/draft">d</a></template><h1>Pricing</h1></body>', URL
    )
    assert signals.h1s == ["Pricing"]
    assert signals.internal_links == []


def test_decoration_is_not_a_missing_alt():
    """`alt=""` is how HTML marks an icon beside its label. Counted as missing,
    it was the first priority of an audit of a page with nothing to fix."""
    signals = extract_signals(
        '<body><img src="icon.svg" alt=""><img src="chart.png"><img src="logo.png" alt="Logo">'
        '<img src="dot.png" aria-hidden="true"><a href="/x"><img src="i.svg" alt=""> Pricing</a></body>',
        URL,
    )
    assert (signals.image_count, signals.images_missing_alt) == (5, 1)


def test_an_empty_alt_is_missing_where_the_image_is_the_whole_link():
    signals = extract_signals('<body><a href="/cart"><img src="cart.svg" alt=""></a></body>', URL)
    assert signals.images_missing_alt == 1


@pytest.mark.parametrize(("body", "name", "visible"), [
    ('<script type="application/ld+json">{"@type":"BlogPosting","author":{"@type":"Person","name":"Ana Ruiz"}}</script>'
     '<p>Nov 16 · By Ana Ruiz</p>', "Ana Ruiz", True),
    ('<script type="application/ld+json">{"@graph":[{"@type":"Article","author":[{"name":"Ana Ruiz"}]}]}</script>'
     '<p>No one signs this.</p>', "Ana Ruiz", False),
    ('<p class="post-byline">Ana</p>', "", True),
    ('<p>Written by Ana Ruiz</p>', "", True),
    ('<p>Plans and prices.</p>', "", False),
])
def test_the_author_is_read_off_the_whole_page(body, name, visible):
    signals = extract_signals(f"<body>{body}</body>", URL)
    assert (signals.author_name, signals.author_visible) == (name, visible)


@pytest.mark.parametrize(("body", "found"), [
    ("".join(f"<h2>Part {n}</h2>" for n in range(12)) + "<h2>Frequently asked questions</h2>", True),
    ("<h3>What is it?</h3><p>a</p><h3>Who is it for?</h3>", True),
    ("<h2>よくある質問</h2>", True),
    ("<h2>Is it worth it?</h2><h2>Prices</h2>", False),
])
def test_a_questions_section_is_found_wherever_it_sits(body, found):
    """It sits at the end, past the headings the signals keep."""
    assert extract_signals(f"<body>{body}</body>", URL).has_qa_section is found


@pytest.mark.parametrize(("heading", "read"), [
    ("Building lean and delightful products<br>at scale.", "Building lean and delightful products at scale."),
    ("<div>Book more shoots</div><div>with less admin</div>", "Book more shoots with less admin"),
    ("Stop <em>paying</em> for it", "Stop paying for it"),
    ("<span>Stop</span> <span>paying</span>", "Stop paying"),
    ("Re<b>book</b>ing made   easy\n for you", "Rebooking made easy for you"),
])
def test_a_heading_is_read_as_a_person_reads_it(heading, read):
    """A line break is a space and an inline tag is not: the free check quotes
    the heading back to the site's owner, and "productsat scale." was theirs."""
    signals = extract_signals(f"<head><title>Solo  Budget\n</title></head><body><h1>{heading}</h1></body>", URL)
    assert signals.h1s == [read]
    assert signals.title == "Solo Budget"
