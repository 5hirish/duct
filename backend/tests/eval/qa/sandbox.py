"""A throwaway Duct for a made-up customer: a new, empty database, and the
doors out of it shut. Before anything reads the settings, or after, by
clearing what was cached (``reset``), which is how the pytest fixture uses it.

``.env.local`` names a real database, and holds the developer's own scheduler
keys, which a made-up customer's "publish" would post through
(``tests/eval/sealed_env.json`` blanks them). The model keys stay.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[3]


def throwaway() -> dict[str, str]:
    """Point this process at a new, empty database. Returns what was set."""
    scratch = Path(tempfile.mkdtemp(prefix="duct-qa-"))
    changed = json.loads((BACKEND / "tests/eval/sealed_env.json").read_text(encoding="utf-8")) | {
        "DATABASE_URL": f"sqlite:///{scratch / 'qa.db'}", "DUCT_DATA_DIR": str(scratch), "UPLOADS_DIR": str(scratch / "uploads"),
    }
    os.environ |= changed
    # Only a local install builds its own tables, and the server should run as
    # it does for anyone else, so they are built by a process of their own.
    subprocess.run(
        [sys.executable, "-c", "from db.migrate import ensure_schema; ensure_schema()"],
        cwd=BACKEND, env={**os.environ, "DUCT_LOCAL": "1"}, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    return changed


def reset() -> None:
    """Forget the settings and the database this process had already read."""
    from config import get_configs
    from db.session import get_engine

    get_configs.cache_clear()
    get_engine.cache_clear()
