"""After the conversation: photograph what it left, gather the evidence, and
let the panel sit. Every way in ends here: the CLI's ``run`` and ``review``,
the pytest fixture, the MCP server (through the CLI) and the desktop window
(through ``review``)."""

from __future__ import annotations

import json
import shutil
from pathlib import Path
from uuid import UUID

EXIT = {"PASS": 0, "FAIL": 1, "UNSURE": 2, "INVALID": 3}


def judge(
    model, conversation: UUID, scenario, *, shots: list[Path], notes: list[dict], out: str, quiet: bool = False,
    invalid: str = "", judge_model: str = "", window: dict | None = None, customer_usd: float = 0.0,
    stopped: str = "", emit: bool = True,
) -> tuple[int, dict]:
    """Photograph what the run left (unless a window already did), gather the
    evidence and let the panel sit. ``model`` is the QA model; the judges run
    on another family than the agent when ``loop.judges_for`` finds one."""
    from tests.eval.qa.evidence import Evidence, bundle
    from tests.eval.qa.loop import judges_for
    from tests.eval.qa.model import Model
    from tests.eval.qa.pictures import board
    from tests.eval.qa.report import findings, folder_for, record
    from tests.eval.qa.review import review

    data = bundle(conversation)
    folder = Path(out) if out else folder_for(scenario.name if scenario else str(conversation)[:8])
    kept, unseen = folder / "shots", ""
    if not any(s.name.startswith("work") for s in shots):
        # No window photographed the work: the app draws what the run left, and that is looked at.
        work, unseen = board(data, kept)
        shots = [*work, *shots]
        if not quiet:
            print(f"\nTHE BOARD: {len(work)} picture(s) in {kept}" + (f". Not seen: {unseen}" if unseen else ""), flush=True)
    measured = next((s.parent / "measured.json" for s in shots if (s.parent / "measured.json").exists()), None)
    screen = json.loads(measured.read_text(encoding="utf-8")) if measured else {}
    if window:
        # The real window's own measurements, beside the camera's.
        screen = screen | {"window": window, "faint_text": [
            *screen.get("faint_text", []), *({**t, "where": "the window"} for t in window.get("faint_text", []))]}
    evidence = Evidence(data | {
        "person": notes, "screen": screen, "files": list(scenario.files) if scenario else [], "unseen": unseen})
    evidence.save(folder)
    for shot in shots:
        if shot.parent != kept:
            kept.mkdir(parents=True, exist_ok=True)
            shutil.copy(shot, kept)
    if screen:
        kept.mkdir(parents=True, exist_ok=True)
        (kept / "measured.json").write_text(json.dumps(screen, indent=1, ensure_ascii=False), encoding="utf-8")
    agents_models = sorted({u["model"] for u in data.get("usage") or [] if u.get("model")})
    chosen, family = judges_for(agents_models, model.name, judge_model)
    judges = model if chosen == model.name else Model(chosen)
    report = review(judges, evidence, scenario, shots, invalid=invalid, same_family=family)
    report.qa_cost_usd = round(report.qa_cost_usd + customer_usd, 4)
    record(report, folder)
    found = findings(folder) | {"stopped": stopped, "judged_by": judges.name}
    page = (folder / "review.md").read_text(encoding="utf-8")
    if quiet and emit:
        print(json.dumps(found | {"headline": page.split("\n## ")[0]}))
    elif not quiet:
        print(f"\n{page}\n{folder}" + (f"\nThe conversation ended: {stopped}." if stopped else ""))
    return EXIT[report.verdict], found
