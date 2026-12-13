"""Editor Studio's vocabulary is the same on both sides of the wire.

``app/src/lib/editorEnums.js`` mirrors a video's statuses, a cut's reasons and
levels, where a publish stands, and the reasons a step is refused with. The
page draws from them: a reason the app has never heard of is a cut with no name on screen, and a
refusal it cannot match is a 409 shown as "something went wrong". The file is
a set of frozen object literals, so it is read with a regex, the way
``test_app_event_contract.py`` reads the agent events.

Exact both ways: nothing here is deployed ahead of the other side yet, so
there is no legacy value for the app to keep.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from agents.tools.video.cut_list import CutLevel, CutReason
from models.editor import EditorStatus, PublishState
from routes.editor import _CONFLICTS

SOURCE = (Path(__file__).resolve().parents[2] / "app" / "src" / "lib" / "editorEnums.js").read_text()
_MEMBER = re.compile(r'^\s*([A-Z][A-Z0-9_]*)\s*:\s*"([^"]+)"', re.M)


def _frozen_object(name: str) -> set[str]:
    match = re.search(rf"export const {name} = Object\.freeze\(\{{(.*?)\n\}}\);", SOURCE, re.S)
    assert match, f"{name} not found as a frozen object literal"
    return {value for _key, value in _MEMBER.findall(match.group(1))}


@pytest.mark.parametrize(
    ("name", "backend"),
    [
        ("EditorStatus", {member.value for member in EditorStatus}),
        ("CutReason", {member.value for member in CutReason}),
        ("CutLevel", {member.value for member in CutLevel}),
        ("EditorRefusal", set(_CONFLICTS)),
        ("PublishState", {member.value for member in PublishState}),
    ],
)
def test_the_app_mirror_matches_the_backend(name, backend):
    app = _frozen_object(name)
    assert app == backend, f"{name}: only in the backend {sorted(backend - app)}, only in the app {sorted(app - backend)}"
