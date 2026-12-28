"""The Prompts check runs on every pull request that can move a prompt.

``docs/engineering/agent-prompts.md`` is generated, and
``.github/workflows/prompts.yml`` fails when it is stale. That workflow is
filtered by ``paths``, so a file that feeds the document and is missing from
the list is a hole: the pull request passes, and ``main`` goes red after the
merge.

That happened on 2026-12-28. A connector catalog's audit date is printed into
every prompt that lists what a project can read; a pull request moved the
GitHub catalog's date, the workflow did not run on it, and ``main`` failed.
Railway waits for ``main``'s checks, so the API did not deploy while the web
app did, and the fix that followed touched no Python, so Railway's watch
patterns skipped it too. The list is held here so the next folder that starts
feeding the document is added to the workflow in the same change.
"""

from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent.parent
WORKFLOW = REPO / ".github" / "workflows" / "prompts.yml"

# Folders and files whose contents are printed into the prompt document, as
# the globs the workflow must carry. Add one here and in the workflow when the
# dump starts reading something new.
FEEDS_THE_DOCUMENT = (
    "backend/agents/**/prompts.py",
    "backend/agents/**/prompts/**",
    "backend/agents/insights/catalog/**",
    "backend/agents/registry.py",
    "backend/scripts/dump_prompts.py",
    "docs/engineering/agent-prompts.md",
)


def _pull_request_paths() -> list[str]:
    """The globs under ``pull_request: paths:``, read as text: the file is
    ours and small, and the suite takes on no YAML parser for it."""
    text = WORKFLOW.read_text()
    block = text[text.index("pull_request:"): text.index("\n  push:")]
    return re.findall(r"^\s+- '([^']+)'\s*$", block[block.index("paths:"):], flags=re.M)


def test_the_prompts_check_runs_when_what_it_prints_changes():
    paths = _pull_request_paths()
    missing = [glob for glob in FEEDS_THE_DOCUMENT if glob not in paths]
    assert not missing, f"prompts.yml does not run on a pull request that changes: {missing}"


def test_the_prompts_check_still_runs_on_main():
    text = WORKFLOW.read_text()
    assert re.search(r"\n  push:\n\s+branches:\n\s+- main\b", text), "the Prompts check no longer runs on main"
