"""The artifacts Duct ships, as the agents that fill them see them.

An artifact is one folder: a layout the app draws, a data schema, a sample
run, its tests, and the skills that say how to fill it. The folders live in
``app/src/artifacts/`` because the app draws them; the format is
``docs/engineering/artifact-format.md``. An agent never draws one. It returns
a **run**, the data that fills the layout, and this module is what holds that
run to the artifact's own schema before it is stored.

Why a generated module and not the folders themselves
----------------------------------------------------
``_bundle.py`` is written by ``app/scripts/build-artifacts.mjs`` (and
``npm run check:artifacts`` fails a PR where it is stale). The backend cannot
read the folders where it runs: Railway's image is ``backend/`` alone and
redeploys on ``backend/**/*.py``, and the desktop sidecar's freeze carries a
file beside a module only when ``duct_sidecar.spec`` lists it. A Python
module is the one shape all three carry with nothing to remember, so that is
the shape the copy takes.
``tests/test_artifact_runs.py`` holds it to the folders it came from.

One schema, two validators
--------------------------
The app checks a run with the small validator in ``lib/artifactFormat.js``
and this module with ``jsonschema``. They agree because an artifact's schema
may only use keywords the app's validator enforces (the build refuses any
other), and because both sides run the same fixture runs: each folder's
``tests/checks.json`` says which runs are valid, and the backend's tests
read those files and expect the same verdict.

Framework-free.
"""

from __future__ import annotations

import copy
from typing import Any

from jsonschema import Draft202012Validator

from agents.artifacts._bundle import ARTIFACTS, SKILLS

#: How many problems go back to the model in a repair turn. More than this
#: and the list is a second prompt; the first dozen are enough to rewrite from.
MAX_PROBLEMS = 12


def artifact(artifact_id: str) -> dict[str, Any] | None:
    """One artifact Duct ships: ``manifest``, ``schema`` and ``sample``."""
    return ARTIFACTS.get((artifact_id or "").strip())


def _pointer(path: Any) -> str:
    return "".join(f"/{part}" for part in path) or "/"


def _resolve(schema: dict, root: dict) -> dict:
    ref = schema.get("$ref")
    if not isinstance(ref, str) or not ref.startswith("#/"):
        return schema
    node: Any = root
    for part in ref[2:].split("/"):
        node = node.get(part, {}) if isinstance(node, dict) else {}
    return node if isinstance(node, dict) else {}


def _fit(value: Any, schema: dict, root: dict, where: str, notes: list[str]) -> Any:
    schema = _resolve(schema, root)
    if isinstance(value, dict):
        props = schema.get("properties")
        if isinstance(props, dict):
            if schema.get("additionalProperties") is False:
                for key in [k for k in value if k not in props]:
                    del value[key]
                    notes.append(f"{where}/{key}: not a field of this report, left out")
            for key, sub in props.items():
                if key in value and isinstance(sub, dict):
                    value[key] = _fit(value[key], sub, root, f"{where}/{key}", notes)
    elif isinstance(value, list):
        limit = schema.get("maxItems")
        if isinstance(limit, int) and len(value) > limit:
            notes.append(f"{where or '/'}: {len(value)} items, the first {limit} kept")
            del value[limit:]
        items = schema.get("items")
        if isinstance(items, dict):
            for i, item in enumerate(value):
                value[i] = _fit(item, items, root, f"{where}/{i}", notes)
    return value


def fit_run(schema: dict, run: dict) -> tuple[dict, list[str]]:
    """A run with what the layout could never draw taken out, and a note for
    each thing taken: a field the schema does not name, and the items of a
    list past its limit.

    These two are not sent back to the model. A repair turn has it write the
    whole run again, and the result would be this same run without the extra
    field or the twenty-sixth row. What the old report did silently
    (``GrowthReport`` ignores extras and clamps counts) is done here on the
    record: the notes are stored with the run (``meta.adjusted``). Everything
    else that is wrong (a required field missing, a word where a number goes)
    is a problem ``check_run`` reports, and that does go back.
    """
    notes: list[str] = []
    fitted = _fit(copy.deepcopy(run), schema, schema, "", notes)
    return fitted, notes


def check_run(schema: dict, run: Any) -> list[str]:
    """Every way ``run`` breaks ``schema``, as ``/path: what is wrong`` lines
    a model can act on. Empty when it fits."""
    errors = sorted(Draft202012Validator(schema).iter_errors(run), key=lambda e: list(e.absolute_path))
    return [f"{_pointer(e.absolute_path)}: {e.message[:200]}" for e in errors[:MAX_PROBLEMS]]


# ---------------------------------------------------------------------------
# Skills
# ---------------------------------------------------------------------------

def skill(name: str) -> dict[str, Any] | None:
    """One skill by its name: ``artifact``, ``description`` and ``files``."""
    return SKILLS.get((name or "").strip().lower())


def skill_names() -> list[str]:
    return sorted(SKILLS)


def skill_for(artifact_id: str) -> str:
    """The name of the skill that says how to fill this artifact, or ""."""
    return next((name for name in skill_names() if SKILLS[name]["artifact"] == artifact_id), "")


def skill_index_block() -> str:
    """One line per skill, for a cached system prompt: the name and what it
    is for. The body is read on demand (``ReadSkill``)."""
    return "\n".join(f"- `{name}`: {SKILLS[name]['description']}" for name in skill_names())


__all__ = [
    "ARTIFACTS",
    "MAX_PROBLEMS",
    "SKILLS",
    "artifact",
    "check_run",
    "fit_run",
    "skill",
    "skill_for",
    "skill_index_block",
    "skill_names",
]
