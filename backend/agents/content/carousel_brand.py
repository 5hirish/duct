"""A project's version of the carousel template: its colours and headline
typeface (issue #657, phase 2).

It lives in the project's ``content_brand`` JSON under ``carousel``: the
template it is a version of, by range, the version it was saved against, and
the values it sets. A post made while one is saved keeps a copy
(``ContentPost.carousel_look``), so posts already made keep their look. The app holds those values to the
template's own schema before it draws with them (app/src/lib/carouselBrand.js);
this module holds what is stored to the same shape, so a caller that skipped
the Brand tab cannot store words where a colour goes. A colour ends up in a
stylesheet, and a stylesheet takes more than colours.
"""

from __future__ import annotations

import re

BRAND_KEY = "carousel"

_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
_NAME = r"[a-z0-9][a-z0-9-]*"
_REF = re.compile(rf"^{_NAME}/artifacts/{_NAME}(@[\^~]?\d+(\.\d+){{0,2}})?$")
_VERSION = re.compile(r"^\d+\.\d+\.\d+$")
COLOURS = ("ground", "ink", "accent", "accentInk")
HEADLINES = ("sans", "serif")


def carousel_problems(content_brand: dict | None) -> list[str]:
    """What is wrong with a saved brand's carousel version, as sentences for
    a 422. Nothing saved is nothing wrong."""
    saved = (content_brand or {}).get(BRAND_KEY)
    if saved is None:
        return []
    if not isinstance(saved, dict):
        return ["The carousel look must be an object."]
    out: list[str] = []
    if not isinstance(saved.get("template"), str) or not _REF.match(saved["template"]):
        out.append("The carousel look must name the template it is a version of.")
    if "locked" in saved and not (isinstance(saved["locked"], str) and _VERSION.match(saved["locked"])):
        out.append("The carousel look's template version must look like 1.2.3.")
    values = saved.get("values", {})
    if not isinstance(values, dict):
        return [*out, "The carousel look's values must be an object."]
    for key, value in values.items():
        if key in COLOURS:
            if not (isinstance(value, str) and _HEX.match(value)):
                out.append(f"The carousel look's {key} must be a color like #8B1A4A.")
        elif key == "headline":
            if value not in HEADLINES:
                out.append("The carousel look's headline must be sans or serif.")
        else:
            out.append(f"The carousel look has no setting called {key}.")
    if set(saved) - {"template", "locked", "values"}:
        out.append("The carousel look holds only its template, its version and its values.")
    return out


def carousel_brand(content_brand: dict | None) -> dict | None:
    """The project's saved version, for the browser to draw with, or None:
    none saved, or one that is no longer in shape (never handed on)."""
    saved = (content_brand or {}).get(BRAND_KEY)
    if not isinstance(saved, dict) or carousel_problems(content_brand):
        return None
    return saved


def look_for_new_post(content_brand: dict | None, carousel_template: str) -> dict | None:
    """The look a post made now keeps (ContentPost.carousel_look): the
    project's version, when the post is drawn by a template and the version
    is in shape. A later change to the brand leaves the post as it was."""
    return carousel_brand(content_brand) if carousel_template else None


def post_look(post) -> dict | None:
    """A post's own look, for the browser to draw it with, or None (the
    template's own). Held to the same shape again: it was stored by an older
    build, perhaps."""
    look = getattr(post, "carousel_look", None)
    return carousel_brand({BRAND_KEY: look}) if look else None


__all__ = ["BRAND_KEY", "carousel_brand", "carousel_problems", "look_for_new_post", "post_look"]
