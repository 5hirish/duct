"""A run of an artifact: what the insights agent returns when the report's
layout already exists (#645).

A growth report (``agents/insights/report.py``) is blocks and their rows,
written together on every run, so the model re-invents the layout each time
and two runs cannot be compared field for field. A run is the other half
alone: the numbers and the sentences, in the shape one artifact's data schema
fixes (``agents/artifacts``). The app draws the artifact's own layout from it.

What happens to a payload, in order:

1. It must be one JSON object (``parse_run``). Not JSON is a problem.
2. What the layout could never draw is taken out and noted
   (``agents.artifacts.fit_run``): a field the schema does not name, items
   past a list's limit. Not a failure, and not silent.
3. What is left is checked against the schema. Anything wrong comes back as
   ``/path: what is wrong`` lines for the runner's one repair turn. A run
   that still fails is not stored, and the report the person already has
   stays where it is (``routes/content_reports.py``).

Framework-free.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass, field
from typing import Any

from agents.artifacts import artifact, check_run, fit_run
from agents.insights.brief import _front_matter
from agents.insights.report import _TAGS, _strip_code_fence
from service.artifact_store import ARTIFACT_RUN_JSON, ArtifactVersion
from utils.strings import slugify

logger = logging.getLogger(__name__)

#: The ``format:`` a run's front matter declares, beside markdown, html and report.
RUN_FORMAT = "run"


@dataclass(frozen=True)
class ParsedRun:
    """A run the model wrote, or the reasons it could not be read."""

    run: dict | None
    title: str = ""
    problems: list[str] = field(default_factory=list)
    #: What was taken out so the run fits, one line each. Stored with it.
    adjusted: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return self.run is not None


def parse_run(raw: str, artifact_id: str) -> ParsedRun:
    """Read one ``<duct_artifact>`` payload as a run of ``artifact_id``. Never raises."""
    spec = artifact(artifact_id)
    if spec is None:
        return ParsedRun(None, "", [f"no artifact named {artifact_id!r}"])
    fields, body = _front_matter(_TAGS.sub("", raw or ""))
    title = (fields.get("title") or "").strip()
    text = _strip_code_fence(body.strip())
    if not text:
        return ParsedRun(None, title, ["the payload is empty"])
    try:
        data = json.loads(text)
    except ValueError as exc:
        return ParsedRun(None, title, [f"not valid JSON: {exc.msg} at character {exc.pos}"])
    if not isinstance(data, dict):
        return ParsedRun(None, title, ["the payload must be a JSON object"])
    if title and not data.get("title"):
        data["title"] = title
    run, adjusted = fit_run(spec["schema"], data)
    problems = check_run(spec["schema"], run)
    if problems:
        return ParsedRun(None, title, problems, adjusted)
    return ParsedRun(run, str(run.get("title") or title), [], adjusted)


def _lines(items: Any, render) -> list[str]:
    return [render(i) for i in items if isinstance(i, dict)] if isinstance(items, list) else []


def run_source_text(run: dict) -> str:
    """What the summariser and the finding extractor read: the words, each
    number beside its claim, never the rows. Reads the fields growth
    artifacts share and skips any a given artifact does not have."""
    window = run.get("window") if isinstance(run.get("window"), dict) else {}
    out = [str(run.get("title") or ""), f"WINDOW: {window.get('from', '')} to {window.get('to', '')}", "", str(run.get("verdict") or "")]
    if run.get("summary"):
        out.append(str(run["summary"]))
    if run.get("takeaway"):
        out.append(f"Takeaway: {run['takeaway']}")
    out += _lines(run.get("headline"), lambda k: f"- {k.get('label', '')}: {k.get('value', '')}" + (f" ({k['delta']})" if k.get("delta") else ""))
    out += _lines(
        run.get("signals"),
        lambda s: f"- [{s.get('kind', 'watch')}] {s.get('title', '')}. {s.get('impact', '')}" + (f" Action: {s['action']}" if s.get("action") else ""),
    )
    out += _lines(run.get("actions"), lambda a: "- " + " ".join(str(a[k]) for k in ("title", "detail", "size", "effort") if a.get(k)))
    gaps = [str(g) for g in run.get("could_not_check") or [] if str(g).strip()]
    if gaps:
        out += ["", "## What could not be checked", *[f"- {g}" for g in gaps]]
    if run.get("method_note"):
        out += ["", f"Method: {run['method_note']}"]
    return "\n".join(out)


def run_artifact_version(body: dict) -> ArtifactVersion:
    """ARTIFACT_VERSION adapter for a run (``service/artifact_store.py``).

    The runner emits the run it already validated, with the artifact it fills;
    this checks it once more, because a row whose ``meta.artifact_id`` names a
    schema its data does not fit is a report the app will refuse to draw.
    """
    payload = body.get("payload") or {}
    artifact_id = str(payload.get("artifact_id") or "")
    spec = artifact(artifact_id)
    run = payload.get("run")
    if spec is None or not isinstance(run, dict):
        raise ValueError(f"not a run of an artifact Duct ships: {artifact_id!r}")
    problems = check_run(spec["schema"], run)
    if problems:
        raise ValueError(f"the run does not fit {artifact_id}: {problems[0]}")
    version = int(body.get("version_id") or 1)
    template = str(payload.get("template") or "")
    window = run.get("window") if isinstance(run.get("window"), dict) else {}
    title = str(run.get("title") or spec["manifest"]["title"])
    # The stem a growth report of this template already has, so a refresh
    # after the change is the next version of the same file.
    stem = slugify(f"growth-report-{template}" if template else title) or "growth-report"
    return ArtifactVersion(
        content_type=ARTIFACT_RUN_JSON,
        title=title,
        slug_stem=stem,
        file_stem=stem,
        data=None,
        structured_json=run,
        meta={
            "label": str(body.get("label") or f"Version {version}"),
            "template": template,
            "artifact_id": artifact_id,
            "artifact_version": str(spec["manifest"]["version"]),
            "date_from": str(window.get("from") or ""),
            "date_to": str(window.get("to") or ""),
            "sources": [s for s in run.get("sources") or [] if isinstance(s, dict)],
            "adjusted": [str(a) for a in payload.get("adjusted") or []],
        },
        source_text=run_source_text(run),
        noun="growth report",
        summary_focus=(
            "the verdict and the headline numbers with their windows, the signals that "
            "moved, the actions it recommends, and what it says could not be checked"
        ),
    )


__all__ = ["ParsedRun", "RUN_FORMAT", "parse_run", "run_artifact_version", "run_source_text"]
