#!/usr/bin/env python3
"""Print the hash of what the eval gate's cases would send a model. Free, offline.

    poetry run python scripts/eval_fingerprint.py

``agent-eval.yml`` runs it on a pull request and on the commit it branched
from, and pays for an eval only when the two differ. It exits non-zero when it
cannot tell, and the workflow then runs the eval. What the hash covers, and
what it cannot: ``tests/eval/fingerprint.py``.
"""

from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path

# Before any import that reads the settings: no real database, no env file.
_SCRATCH = Path(tempfile.mkdtemp(prefix="duct-fingerprint-"))
os.environ["DATABASE_URL"] = f"sqlite:///{_SCRATCH / 'eval.db'}"
os.environ["DUCT_ENV_FILE"] = os.devnull

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def main() -> int:
    from db.session import init_db
    import models  # noqa: F401 — registers every table for init_db

    init_db()

    from agents.models import Provider
    from scripts.agent_eval import DEFAULT_MODEL, DEFAULT_PROVIDER
    from tests.eval.cases import cases_for
    from tests.eval.fingerprint import fingerprint

    print(fingerprint(cases_for(), provider=Provider(DEFAULT_PROVIDER), model=DEFAULT_MODEL))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
