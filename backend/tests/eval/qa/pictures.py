"""Pictures of what a run left on the board, drawn by the app itself.

Without a window the reviewers judged a report by the data it is stored as,
and the designer judged "the structure and the words". After a conversation
this module has the real app draw each report and brief (the ``/preview``
scene ``qa-artifact``, photographed by ``scripts/shots/board.mjs``) at a
phone, a tablet and a laptop, light, and the laptop again in dark. The
pictures go where the desktop suite's go (``<run>/shots/work-*.png`` with a
``measured.json``), so the same reviewers read them and nothing here judges.

It needs three things a machine may not have: ``app/node_modules``,
Playwright (``site/node_modules``) and a dev server of the app. When one is
missing :func:`board` returns no pictures and the reason, the run goes on, and
the review says the board was not seen.

``DUCT_QA_APP`` names an app that is already up. Otherwise a dev server is
started on a free port and stopped again; when this checkout's own dev server
is already running Next refuses a second and names the first, which is then
the one photographed and is left alone.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import signal
import socket
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from tests.eval.qa.evidence import latest
from tests.eval.qa.reading import is_run

REPO = Path(__file__).resolve().parents[4]
APP = REPO / "app"
CAMERA = REPO / "scripts" / "shots" / "board.mjs"
# A cold dev server compiles the whole preview route before it answers for it.
SERVER_SECONDS = 180
CAMERA_SECONDS = 600
# What the camera opens (scripts/shots/board.mjs), and so what a server must serve.
SCENE = "/preview/frame?scene=qa-artifact"
# What the two children are given: where programs are, and where Playwright
# is. Never the model keys this process holds; one of them draws a page a
# model wrote.
PASSED_ON = ("PATH", "HOME", "TMPDIR", "LANG", "PLAYWRIGHT_FROM", "PLAYWRIGHT_BROWSERS_PATH", "CHROMIUM")
# work-<order>-<document>-<width>-<theme>.png, as board.mjs names them.
SHOT = re.compile(r"^work-(?P<rank>\d+)-(?P<name>.+)-(?P<width>\d+)-(?P<theme>light|dark)\.png$")
# fold-<document>-<width>-<theme>.png: a report's first screen, nothing scrolled.
FOLD = re.compile(r"^fold-(?P<name>.+)-(?P<width>\d+)-(?P<theme>light|dark)\.png$")
DEVICE = ((600, "a phone"), (1024, "a tablet"))

log = logging.getLogger(__name__)


class NoPictures(Exception):
    """Why the board could not be photographed, in words for the review."""


def name_of(artifact: dict) -> str:
    """A document's name in a file name: its slug and version."""
    slug = re.sub(r"[^a-z0-9]+", "-", str(artifact.get("slug") or artifact["id"]).lower()).strip("-")
    return f"{slug[:48]}-v{artifact['version']}"


def rows(artifacts: list[dict]) -> list[dict]:
    """The newest version of each document, as the row the app draws it from.
    Only what the pane can draw: a report, an HTML brief, a Markdown brief."""
    out = []
    for artifact in latest(artifacts).values():
        kind = str(artifact.get("content_type") or "").lower()
        content = artifact.get("content") or ""
        if not content or not (is_run(artifact) or "html" in kind or "markdown" in kind):
            continue
        row = {k: artifact.get(k) for k in ("id", "group_id", "title", "version", "content_type")}
        row |= {"name": name_of(artifact), "meta": artifact.get("meta") or {}, "content": "", "structured_json": {}}
        try:
            row |= {"structured_json": json.loads(content)} if is_run(artifact) else {"content": content}
        except ValueError:
            continue
        out.append(row)
    return out


def caption(shot: Path, titles: dict[str, str]) -> str:
    """What one picture is of, for someone shown nothing else. "" for a
    picture of the whole window, which the desktop suite takes."""
    if fold := FOLD.match(shot.name):
        title = titles.get(fold["name"]) or fold["name"]
        return f"the first screen of the document “{title}” as it opens, nothing scrolled, {fold['width']} pixels wide"
    found = SHOT.match(shot.name)
    if not found:
        return ""
    width = int(found["width"])
    device = next((name for under, name in DEVICE if width < under), "a laptop")
    title = titles.get(found["name"]) or found["name"]
    return f"the document “{title}” alone, in a window {width} pixels wide ({device}), {found['theme']} theme"


def first_looks(shots: list[Path]) -> list[Path]:
    """The pictures someone opening the work would see first: each document
    once, on a laptop, when the board was photographed; else every picture of
    the work."""
    work = [s for s in shots if s.name.startswith("work")]
    board = [s for s in work if (found := SHOT.match(s.name)) and int(found["rank"]) == 0]
    return board or work


def folds(shots: list[Path]) -> list[Path]:
    """The first screens the camera kept beside the pictures of the work: the
    story reader and the storyteller see these. None from the desktop suite."""
    beside = {s.parent for s in shots}
    return sorted(f for folder in beside for f in folder.glob("fold-*.png") if FOLD.match(f.name))


def titles(artifacts: list[dict]) -> dict[str, str]:
    return {name_of(a): a.get("title") or "" for a in artifacts}


def board(data: dict, folder: Path, widths: tuple[int, ...] = ()) -> tuple[list[Path], str]:
    """Photograph every document in a run's bundle into ``folder``, at the
    camera's four sizes or only ``widths``.

    Returns the pictures and, when the board (or part of it) was not seen, the
    reason. Each report photographed also gets the words its page showed
    (``shown``), which the reviewers then read in place of its stored data.
    """
    # The camera runs from the repository's root: a relative folder would be another one there.
    folder = folder.resolve()
    artifacts = data.get("artifacts") or []
    wanted = rows(artifacts)
    if not wanted:
        made = artifacts or data.get("posts")
        return [], "nothing on it is a report or a brief, which is all this camera draws" if made else ""
    try:
        taken = _photograph(wanted, folder, *((widths,) if widths else ()))
    except NoPictures as exc:
        log.warning("qa: the board was not photographed: %s", exc)
        return [], str(exc)
    for artifact in artifacts:
        page = folder / f"{name_of(artifact)}.txt"
        if is_run(artifact) and page.exists():
            artifact["shown"] = page.read_text(encoding="utf-8").strip()
    shots = sorted(folder / name for name in taken["shots"])
    missed = sorted({f"{s['at']} ({s['why']})" for s in taken["skipped"]})
    return shots, f"not drawn: {'; '.join(missed)}" if missed else ""


def _photograph(wanted: list[dict], folder: Path, widths: tuple[int, ...] = ()) -> dict:
    node = shutil.which("node")
    if not node:
        raise NoPictures("node is not installed")
    if not (APP / "node_modules" / "next").exists():
        raise NoPictures("app/node_modules is missing (npm ci in app/)")
    folder.mkdir(parents=True, exist_ok=True)
    env = {k: os.environ[k] for k in PASSED_ON if k in os.environ}
    with tempfile.TemporaryDirectory(prefix="duct-qa-board-") as scratch, _app(node, env) as app:
        given = Path(scratch) / "rows.json"
        given.write_text(json.dumps(wanted, default=str), encoding="utf-8")
        try:
            ran = subprocess.run(
                [node, str(CAMERA), "--app", app, "--rows", str(given), "--out", str(folder),
                 *(["--sizes", ",".join(map(str, widths))] if widths else [])],
                cwd=REPO, env=env, capture_output=True, text=True, timeout=CAMERA_SECONDS, check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise NoPictures(f"the camera took over {CAMERA_SECONDS} seconds") from exc
    said = ran.stdout.strip().splitlines()
    try:
        taken = json.loads(said[-1]) if ran.returncode == 0 and said else None
    except ValueError:
        taken = None
    if not taken or not taken["shots"]:
        raise NoPictures(_last_line(ran.stderr) or "the camera took no pictures")
    return taken


@contextmanager
def _app(node: str, env: dict[str, str]) -> Iterator[str]:
    """The address of an app that draws this checkout's code."""
    if given := os.environ.get("DUCT_QA_APP"):
        yield given.rstrip("/")
        return
    port = _free_port()
    with tempfile.TemporaryFile() as said:
        server = subprocess.Popen(
            [node, "node_modules/next/dist/bin/next", "dev", "-p", str(port)],
            cwd=APP, env=env | {"NO_COLOR": "1", "NEXT_TELEMETRY_DISABLED": "1"},
            stdout=said, stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            yield _address(server, port, said)
        finally:
            if server.poll() is None:
                # Its own group: `next dev` is a parent of the process that serves.
                os.killpg(server.pid, signal.SIGTERM)
                try:
                    server.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    os.killpg(server.pid, signal.SIGKILL)


def _free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def _address(server: subprocess.Popen, port: int, said) -> str:
    """Where the dev server answers for the scene, once it does. A port that
    is open proves nothing: a second server in one folder opens its port and
    then leaves."""
    url, until = f"http://localhost:{port}", time.monotonic() + SERVER_SECONDS
    while time.monotonic() < until:
        if server.poll() is not None:
            said.seek(0)
            words = said.read().decode("utf-8", errors="replace")
            # Next allows one dev server a folder and names the one that is up.
            running = re.search(r"Local:\s+(http://\S+)", words) if "already running" in words else None
            if running:
                return running[1].rstrip("/")
            raise NoPictures(f"the app's dev server would not start: {_last_line(words) or 'it said nothing'}")
        try:
            urllib.request.urlopen(url + SCENE, timeout=max(1.0, until - time.monotonic())).close()
            return url
        except urllib.error.HTTPError as exc:
            raise NoPictures(f"the app answered {exc.code} for {SCENE}") from exc
        except OSError:
            time.sleep(0.25)
    raise NoPictures(f"the app's dev server did not answer in {SERVER_SECONDS} seconds")


def _last_line(text: str) -> str:
    """The line that says what went wrong: the last that names an error, else the last."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    named = [line for line in lines if re.search(r"error|fatal|unable|cannot|not found", line, re.I)]
    return (named or lines or [""])[-1][:240]
