"""The Railway deploy files keep the two lines that once took production down.

JSON has no comments, so the reasons live here.

* **Runtime commands name the venv binary, never ``poetry run``.**
  ``startCommand`` and ``preDeployCommand`` run in the deploy image, where
  ``poetry`` is a mise shim onto a virtualenv built with the *builder* image's
  system Python. The runtime base carries no system Python, so that
  interpreter is a dangling symlink and the container dies with ``Could not
  find platform independent libraries`` before poetry prints a line. The app's
  own ``/app/.venv`` was built by the mise CPython that *is* copied, so
  ``/app/.venv/bin/uvicorn`` and ``/app/.venv/bin/python`` work. It surfaced
  when Railpack's Debian base moved to trixie (2026-08-16), and production
  served a June image for three months, because a failed deploy leaves the old
  one running and the build itself succeeds: read the *deploy* logs
  (``railway logs --deployment <id>``), and check the deployment is not
  ``SKIPPED`` (``build.watchPatterns`` gates whether a push builds at all).
* **``railpack.json``'s apt list starts with ``"..."``.** Railpack builds with
  a mise CPython that links ``libexpat.so.1``, and nothing in the dependency
  graph implies it, so ``deploy.aptPackages`` adds ``libexpat1`` or the
  container dies on its first line. Railpack arrays *replace* the inferred
  value; ``"..."`` is its spread syntax, so ``["libexpat1"]`` alone would drop
  ``libpq5`` (from psycopg) and everything else it worked out.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
RAILWAY_TS = BACKEND.parent / ".railway" / "railway.ts"


def _load(name: str) -> dict:
    return json.loads((BACKEND / name).read_text())


def _ts_command(field: str) -> str:
    """The string a `field: "..."` line sets in .railway/railway.ts."""
    found = re.findall(rf'^\s*{field}: "([^"]+)"', RAILWAY_TS.read_text(), flags=re.MULTILINE)
    assert len(found) == 1, f"expected one {field} in {RAILWAY_TS.name}, found {len(found)}"
    return found[0]


def test_the_iac_file_names_the_venv_binary_too():
    """railway.ts replaces railway.json (Railway stops reading it on
    2027-01-01), so the rule above has to hold there as well."""
    for field in ("start", "preDeploy"):
        command = _ts_command(field)
        assert "poetry" not in command, f"{field} runs poetry, which is a dangling shim in the deploy image"
        assert command.startswith("/app/.venv/bin/"), f"{field} should name the venv binary: {command!r}"


def test_both_files_say_the_same_until_railway_json_goes():
    """While both exist, railway.json still overrides what railway.ts applied.
    Two different commands would mean production runs one and the file the
    next maintainer reads says another."""
    if not (BACKEND / "railway.json").exists():
        return
    deploy = _load("railway.json")["deploy"]
    assert _ts_command("start") == deploy["startCommand"]
    assert _ts_command("preDeploy") == deploy["preDeployCommand"]
    assert _ts_command("healthcheck") == deploy["healthcheckPath"]


def test_runtime_commands_never_go_through_poetry():
    deploy = _load("railway.json")["deploy"]
    commands = {key: deploy[key] for key in ("startCommand", "preDeployCommand") if key in deploy}
    assert "startCommand" in commands
    for key, command in commands.items():
        assert "poetry" not in command, f"{key} runs poetry, which is a dangling shim in the deploy image"
        assert command.startswith("/app/.venv/bin/"), f"{key} should name the venv binary: {command!r}"


def test_railpack_extends_the_inferred_apt_packages():
    packages = _load("railpack.json")["deploy"]["aptPackages"]
    assert packages[0] == "...", "without the spread, Railpack drops the packages it inferred (libpq5)"
    assert "libexpat1" in packages


def test_a_change_to_either_file_triggers_a_build():
    watched = _load("railway.json")["build"]["watchPatterns"]
    assert "backend/railway.json" in watched
    assert "backend/railpack.json" in watched


def test_a_change_to_a_file_the_agents_read_triggers_a_build():
    """The connector notes and the skills are Markdown: an edit to one that
    builds nothing is a fix that never reaches anybody."""
    assert "backend/agents/**/*.md" in _load("railway.json")["build"]["watchPatterns"]
