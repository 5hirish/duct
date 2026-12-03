"""The desktop freeze carries the files Duct's own code reads from disk.

PyInstaller freezes Python modules. ``collect_submodules("agents")`` in
``duct_sidecar.spec`` is modules only, so a file read from beside one
(``Path(__file__).parent / "gsc.md"``) reaches the bundle through the spec's
``datas`` or not at all. The connector notes in ``agents/knowledge/`` were
missing for exactly that reason: the loader answers "" for an absent pack, so
a frozen sidecar ran with ``ReadConnectorNotes`` returning ``no_notes`` for
every connector, and the hosted backend, whose image holds the whole folder,
never showed it.

The spec is read here, not run: running it means PyInstaller walking every
dependency, which is minutes and not offline. Only literal ``datas`` entries
count, which is all of Duct's own; the third-party ones come from
``collect_all`` and are PyInstaller's to get right.
"""

from __future__ import annotations

import ast
import glob
import tomllib
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
SPEC = BACKEND / "duct_sidecar.spec"

# Files that sit beside the code for a reader and that nothing opens at runtime.
NOT_RUNTIME_DATA = frozenset({"AGENTS.md", "CLAUDE.md", "README.md"})


def _own_packages() -> list[str]:
    pyproject = tomllib.loads((BACKEND / "pyproject.toml").read_text(encoding="utf-8"))
    return [package["include"] for package in pyproject["tool"]["poetry"]["packages"]]


def _literal_datas() -> list[tuple[str, str]]:
    """Every ``(source, destination)`` the spec adds to ``datas`` as a literal."""
    entries: list[tuple[str, str]] = []
    for node in ast.walk(ast.parse(SPEC.read_text(encoding="utf-8"))):
        if not isinstance(node, ast.AugAssign) or getattr(node.target, "id", None) != "datas":
            continue
        try:
            entries += ast.literal_eval(node.value)
        except ValueError:
            continue  # datas += pkg_datas, from collect_all
    return entries


def _frozen_paths() -> set[str]:
    """Where each literal entry's files land, relative to the bundle root.

    PyInstaller's rule: a file goes to ``destination/<its name>``, a directory
    is copied whole under ``destination``, and the source may be a glob.
    """
    landed: set[str] = set()
    for source, destination in _literal_datas():
        for match in map(Path, glob.glob(str(BACKEND / source))):
            files = [p for p in match.rglob("*") if p.is_file()] if match.is_dir() else [match]
            base = match if match.is_dir() else match.parent
            landed |= {(Path(destination) / f.relative_to(base)).as_posix() for f in files}
    return landed


def _data_files() -> list[str]:
    """Every non-Python file in Duct's packages, relative to ``backend/``."""
    found = []
    for package in _own_packages():
        for path in (BACKEND / package).rglob("*"):
            relative = path.relative_to(BACKEND)
            if not path.is_file() or path.suffix in {".py", ".pyc"} or path.name in NOT_RUNTIME_DATA:
                continue
            if any(part.startswith(".") or part == "__pycache__" for part in relative.parts):
                continue
            found.append(relative.as_posix())
    return sorted(found)


def test_every_data_file_beside_the_code_is_frozen_where_the_code_looks():
    """Code finds these through ``__file__``, so each must land on its own path."""
    missing = sorted(set(_data_files()) - _frozen_paths())
    assert not missing, (
        f"{missing} would be absent from the desktop sidecar: add them to `datas` in "
        "duct_sidecar.spec with their own directory as the destination, or to "
        "NOT_RUNTIME_DATA here if nothing reads them at runtime."
    )


def test_the_connector_notes_are_among_them():
    """Guards the guard: an empty walk or an unparsed spec would pass the test above."""
    from agents.insights.data_tools import KNOWLEDGE_INDEX

    frozen = _frozen_paths()
    assert {f"agents/knowledge/{name}.md" for name in KNOWLEDGE_INDEX} <= frozen
    assert "alembic.ini" in frozen
