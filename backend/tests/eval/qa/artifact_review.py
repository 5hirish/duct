"""Review one piece of work without a conversation: a stored report or brief,
a local page, or a picture. What a coding agent asks while it builds a screen.

Every finding says what backs it. What the browser measured (contrast, size,
width, text cut off, the page's length, charts, repeated figures) is a fact
and can fail the work; what a vision model saw in a picture is a lead, and
counts only when a measurement agrees (``review.backs``), because vision
models flag clean screens.

    stored row   drawn by the app (the camera, ``pictures.board``), measured,
                 held to the story and readability rules, then looked at
    local page   opened in Chromium (``scripts/shots/drive.mjs``), measured,
                 held to readability, then looked at; only this machine's pages
    a picture    looked at; nothing can be measured, so nothing it finds fails
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any
from urllib.parse import urlparse
from uuid import UUID

from tests.eval.qa import story
from tests.eval.qa.model import Model
from tests.eval.qa.target import DRIVER, PASSED_ON, REPO

WIDTHS = (390, 820, 1440)
LOCAL = {"localhost", "127.0.0.1", "::1"}


def stored(artifact_id: str) -> dict:
    """A stored document, as the run bundle carries it (``scripts/session_bundle.py``)."""
    from sqlmodel import Session

    from db.session import get_engine
    from models.artifact import Artifact
    from scripts.session_bundle import ARTIFACT_FIELDS, _row, artifact_content

    with Session(get_engine()) as db:
        row = db.get(Artifact, UUID(artifact_id))
        if row is None:
            raise LookupError(f"no artifact {artifact_id}")
        text, _ = artifact_content(row)
        return json.loads(json.dumps({**_row(row, ARTIFACT_FIELDS), "content": text, "meta": row.meta or {}}, default=str))


def page_shots(url: str, folder: Path, widths: tuple[int, ...]) -> tuple[list[Path], dict, dict]:
    """A local page at each width: pictures, measurements and how it reads."""
    host = urlparse(url).hostname or ""
    if urlparse(url).scheme not in ("http", "https") or host not in LOCAL:
        raise ValueError("only a page on this machine (http://localhost:...) can be reviewed")
    node = shutil.which("node")
    if not node:
        raise RuntimeError("node is not installed")
    folder.mkdir(parents=True, exist_ok=True)
    env = {k: os.environ[k] for k in PASSED_ON if k in os.environ}
    driver = subprocess.Popen([node, str(DRIVER)], cwd=REPO, env=env, text=True,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)

    def do(verb: str, **args: Any) -> dict:
        driver.stdin.write(json.dumps({"do": verb, **args}) + "\n")
        driver.stdin.flush()
        said = json.loads(driver.stdout.readline() or '{"ok": false, "error": "no answer"}')
        if not said.get("ok"):
            raise RuntimeError(f"the browser could not {verb}: {said.get('error')}")
        return said

    shots, measured, read = [], {}, {}
    try:
        for width in widths:
            do("visit", url=url, width=width)
            shot = folder / f"page-{width}-light.png"
            do("shot", path=str(shot), width=width, full=True)
            shots.append(shot)
            measured[str(width)] = do("measure", whole=True)["measured"] or {}
            read[str(width)] = do("read")["story"] or {}
        do("close")
    finally:
        try:
            driver.wait(timeout=20)
        except subprocess.TimeoutExpired:
            driver.kill()
    return shots, measured, read


def _merged(by_width: dict[str, dict]) -> dict:
    """One measured.json out of several widths, each item saying where."""
    out: dict[str, Any] = {"faint_text": [], "tiny_text": {}, "small_targets": [], "wider_than_the_pane": []}
    for width, found in by_width.items():
        out["faint_text"] += [t | {"where": f"at {width}"} for t in found.get("faint_text", [])]
        out["tiny_text"] |= found.get("tiny_text", {})
        out["small_targets"] += [f"{t} at {width}" for t in found.get("small_targets", [])]
        out["wider_than_the_pane"] += [f"{w} at {width}" for w in found.get("wider_than_the_pane", [])]
    return out


def review_artifact(
    model: Model, *, artifact: str = "", url: str = "", pngs: tuple[str, ...] = (), widths: tuple[int, ...] = WIDTHS,
    folder: Path,
) -> dict:
    """Findings for one piece of work. Exactly one of ``artifact`` (a stored
    row's id), ``url`` (a local page) or ``pngs`` (pictures)."""
    from tests.eval.qa.pictures import board, caption, titles
    from tests.eval.qa.review import MIN_CONTRAST, backs, look

    if sum(map(bool, (artifact, url, pngs))) != 1:
        raise ValueError("give one of: an artifact id, a local page's address, or pictures")
    screen: dict = {}
    measures: list[story.Measure] = []
    names: dict[str, str] = {}
    unseen = ""
    if artifact:
        row = stored(artifact)
        names = titles([row])
        shots, unseen = board({"artifacts": [row]}, folder / "shots", widths)
        found = folder / "shots" / "measured.json"
        screen = json.loads(found.read_text(encoding="utf-8")) if found.exists() else {}
        measures = story.measure({"artifacts": [row], "screen": screen})
        what = row.get("title") or artifact
    elif url:
        shots, by_width, read = page_shots(url, folder / "shots", widths)
        screen = _merged(by_width)
        measures = story.readability(url, read)
        what = url
    else:
        shots = [Path(p) for p in pngs]
        missing = [str(p) for p in shots if not p.exists()]
        if missing:
            raise FileNotFoundError(f"no picture at {', '.join(missing)}")
        what = ", ".join(p.name for p in shots)

    def seen(shot: Path):
        page = shot.stem.split("-")
        about = caption(shot, names) or (f"a web page alone, {page[1]} pixels wide" if page[0] == "page" else "")
        try:
            return look(model, shot, about)
        except Exception as exc:  # noqa: BLE001 — a picture nobody looked at is said, never a crash
            return exc

    with ThreadPoolExecutor(max_workers=max(1, min(len(shots), 6))) as pool:
        looks = list(pool.map(seen, shots))
    findings = []
    for shot, found in zip(shots, looks):
        if isinstance(found, Exception):
            findings.append({"picture": shot.name, "what": f"nobody looked at it: {str(found)[:120]}", "counts": "not seen"})
            continue
        for defect in found.defects:
            said = f"{defect.where}: {defect.what}"
            backed = backs(said, screen)
            findings.append({
                "picture": shot.name, "what": said, "blocks_reading": defect.blocks_reading, "backed_by": backed,
                "counts": "fails" if backed and defect.blocks_reading else "a lead: nothing measured backs it",
            })
    findings += [{"measured": f"“{t['text']}” has a contrast of {t['contrast']}:1 ({t.get('where', '')})", "counts": "fails"}
                 for t in screen.get("faint_text", []) if t["contrast"] < MIN_CONTRAST]
    broken = story.broken(measures)
    fails = bool(broken) or any(f["counts"] == "fails" for f in findings)
    return {
        "reviewed": what, "verdict": "FAIL" if fails else "PASS" if shots else "UNSURE",
        "broken_rules": broken, "findings": findings,
        "measures": [m for m in story.as_dicts(measures) if m["ok"] is not True],
        "at_a_glance": {s.name: f.point for s, f in zip(shots, looks) if not isinstance(f, Exception)},
        "not_seen": unseen, "pictures": [str(s) for s in shots], "qa_cost_usd": round(model.cost_usd, 4),
        "note": "A finding that only a model saw is a lead: check it before you change anything for it.",
    }
