#!/usr/bin/env python3
"""Check a backend env file's shape before it reaches a server. Names only: no value is ever printed.

Every backend setting has a default, so a wrong value does not stop a deploy:
the feature behind it goes quiet. Production ran for weeks with analytics off
because ``POSTHOG_API_KEY`` held a personal key (``phx_``) where the project
token (``phc_``) belongs; the SDK said so once in the boot log and carried on.
This is the check that would have refused that file.

  python3 scripts/check_env.py backend/.env.prod       # a file bound for a server
  python3 scripts/check_env.py --local backend/.env.local

``push_env_to_railway.py`` runs the same check and stops on a problem.

Two kinds of finding:

* a **problem** is a value that cannot work (wrong kind of key, half a storage
  config, a loopback address on a server). Exit code 1, and a push stops.
* a **note** is something worth a look that may be fine: a setting this file
  does not hold (it may be set on the server) or a name nothing reads (a typo,
  or one a tool other than the backend uses).
"""

from __future__ import annotations

import argparse
import ast
import base64
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = Path(__file__).resolve().parent
sys.path.insert(0, str(SCRIPTS))

from envfile import parse_dotenv_file  # noqa: E402

ENV_EXAMPLE = ROOT / "backend" / ".env.example"
CONFIG = ROOT / "backend" / "config.py"

# PostHog's two key kinds. The project token is public by design and is what
# an SDK sends events with; a personal key drives PostHog's own API, and the
# SDK turns itself off when handed one.
POSTHOG_PROJECT_PREFIX = "phc_"
POSTHOG_PERSONAL_PREFIX = "phx_"

# service/storage.py picks R2 only when all five are set, and falls back to
# the container's disk otherwise, which a deploy wipes.
R2_SETTINGS = ("R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_BASE_URL")

# Addresses a browser or a vendor's OAuth callback has to reach.
PUBLIC_URLS = ("API_PUBLIC_URL", "FRONTEND_ORIGIN", "MCP_PUBLIC_URL")
LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1", "0.0.0.0"}

JWT_SECRET_MIN_CHARS = 32
FERNET_KEY_BYTES = 32
TRUTHY = {"1", "true", "yes", "on"}

# What a server needs and this file may leave to the server's own settings.
WORTH_HAVING = {
    "CREDENTIALS_ENCRYPTION_KEY": "without it no connector can be saved",
    "POSTHOG_API_KEY": "without it the backend sends no analytics or error reports",
}

# Read from the environment by something other than Configs.
NOT_CONFIG_FIELDS = {"PORT", "GOOGLE_API_KEY"}

_KEY_LINE = re.compile(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=")
_ENV_NAME = re.compile(r"^[A-Z][A-Z0-9_]+$")


def is_fernet_key(value: str) -> bool:
    """32 bytes in URL-safe base64, what ``service/credentials.py`` hands to Fernet."""
    try:
        return len(base64.b64decode(value, altchars=b"-_", validate=True)) == FERNET_KEY_BYTES
    except ValueError:
        return False


def repeated_keys(path: Path) -> list[str]:
    """Names set more than once. The parser keeps the last, so an earlier line is dead and looks live."""
    seen: set[str] = set()
    repeated: list[str] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        match = _KEY_LINE.match(line)
        if not match:
            continue
        key = match.group(1)
        if key in seen and key not in repeated:
            repeated.append(key)
        seen.add(key)
    return repeated


def known_names() -> set[str]:
    """Every name the backend reads: the template's, and each ``Configs`` field with its aliases.

    The template lists only the settings someone has to be told about
    (``tests/test_env_example.py``), so the fields come from ``config.py``
    itself, read as syntax: importing it would need the backend's virtualenv.
    """
    names = set(NOT_CONFIG_FIELDS)
    if ENV_EXAMPLE.is_file():
        names |= {key.upper() for key in parse_dotenv_file(ENV_EXAMPLE)}
    if CONFIG.is_file():
        for node in ast.walk(ast.parse(CONFIG.read_text(encoding="utf-8"))):
            if not isinstance(node, ast.ClassDef) or node.name != "Configs":
                continue
            for child in ast.walk(node):
                if isinstance(child, ast.AnnAssign) and isinstance(child.target, ast.Name):
                    names.add(child.target.id.upper())
                elif isinstance(child, ast.Constant) and isinstance(child.value, str) and _ENV_NAME.match(child.value):
                    names.add(child.value)  # a validation alias
    return names


def find_problems(values: dict[str, str], *, hosted: bool = True) -> list[str]:
    """What cannot work as written. Each line names the setting and the fix, never the value."""
    out: list[str] = []
    set_values = {key: value.strip() for key, value in values.items() if value.strip()}

    posthog = set_values.get("POSTHOG_API_KEY", "")
    if posthog.startswith(POSTHOG_PERSONAL_PREFIX):
        out.append(
            "POSTHOG_API_KEY holds a personal API key (phx_...). The backend turns analytics off when it sees one. "
            "Use the project token (phc_...), the same one the app ships."
        )
    elif posthog and not posthog.startswith(POSTHOG_PROJECT_PREFIX):
        out.append("POSTHOG_API_KEY is not a project token: one starts with phc_.")

    encryption = set_values.get("CREDENTIALS_ENCRYPTION_KEY", "")
    if encryption and not is_fernet_key(encryption):
        out.append(
            "CREDENTIALS_ENCRYPTION_KEY is not a Fernet key (32 random bytes in URL-safe base64), so saving any "
            "connector would fail. backend/.env.example says how to make one."
        )

    jwt_secret = set_values.get("DUCT_JWT_SECRET", "")
    if jwt_secret and len(jwt_secret) < JWT_SECRET_MIN_CHARS:
        out.append(f"DUCT_JWT_SECRET is shorter than {JWT_SECRET_MIN_CHARS} characters: sessions signed with it are guessable.")

    r2_set = [name for name in R2_SETTINGS if name in set_values]
    if r2_set and len(r2_set) < len(R2_SETTINGS):
        missing = ", ".join(name for name in R2_SETTINGS if name not in set_values)
        out.append(
            f"R2 is half configured: {missing} missing. Storage needs all five, and with any one absent it "
            "writes to the container's disk, which every deploy wipes."
        )

    if hosted:
        for name in PUBLIC_URLS:
            value = set_values.get(name, "")
            if not value:
                continue
            parsed = urlparse(value)
            if parsed.hostname in LOOPBACK_HOSTS:
                out.append(f"{name} points at this machine. On a server it has to be the public address.")
            elif parsed.scheme != "https":
                out.append(f"{name} is not an https address.")
        if set_values.get("POSTHOG_ENABLE_LOCALHOST", "").lower() in TRUTHY:
            out.append("POSTHOG_ENABLE_LOCALHOST is for checking the wiring on a laptop: leave it out of a server's file.")
    return out


def find_notes(values: dict[str, str], *, hosted: bool = True, known: set[str] | None = None) -> list[str]:
    """What may be fine and is worth a look."""
    out: list[str] = []
    set_names = {key for key, value in values.items() if value.strip()}
    if hosted:
        for name, why in WORTH_HAVING.items():
            if name not in set_names:
                out.append(f"{name} is not in this file ({why}). Fine if the server already has it.")
        if not any(name in set_names for name in R2_SETTINGS):
            out.append("No R2 settings in this file: uploads go to the container's disk unless the server has them.")
    known = known_names() if known is None else known
    unknown = sorted(name for name in values if name.upper() not in known)
    if unknown:
        out.append(f"Nothing in the backend reads: {', '.join(unknown)}. A typo, or a setting for another tool.")
    return out


def check_file(path: Path, *, hosted: bool = True) -> tuple[list[str], list[str]]:
    """(problems, notes) for one env file."""
    values = parse_dotenv_file(path)
    problems = [f"{name} is set more than once: only the last line counts." for name in repeated_keys(path)]
    problems += find_problems(values, hosted=hosted)
    return problems, find_notes(values, hosted=hosted)


def report(path: Path, problems: list[str], notes: list[str]) -> None:
    for line in notes:
        print(f"note: {line}", file=sys.stderr)
    for line in problems:
        print(f"problem: {line}", file=sys.stderr)
    if not problems:
        print(f"{path.name}: nothing that would break ({len(notes)} to look at).", file=sys.stderr)


def main() -> int:
    parser = argparse.ArgumentParser(description="Check a backend env file's shape. Prints names, never values.")
    parser.add_argument("file", type=Path, help="the env file to check")
    parser.add_argument("--local", action="store_true", help="a file for this machine: skip the server-only rules")
    args = parser.parse_args()
    path = args.file.resolve()
    if not path.is_file():
        print(f"error: missing {path}", file=sys.stderr)
        return 1
    problems, notes = check_file(path, hosted=not args.local)
    report(path, problems, notes)
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
