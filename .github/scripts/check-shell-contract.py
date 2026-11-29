#!/usr/bin/env python3
"""Guard the two facts the desktop shell's version number is supposed to carry.

The web app never sniffs the shell version — it asks `get_shell_info` what the
shell can do. That is the right design, and it has one failure mode: when a
capability changes without the version changing, two different builds share a
version and disagree about what they support. The version then tells nobody
anything, and identifying an affected install means reading strings out of the
binary. That is not hypothetical — `browserAuth` shipped inside 0.2.0 exactly
that way, and an install predating it looked like a routing bug for a day.

So this checks:

0. Every `#[tauri::command]` is registered in all three places it has to be:
   `generate_handler!`, `AppManifest::commands` in `build.rs`, and at least one
   capability file. Miss one and the command is simply absent from the shipped
   binary; `invoke` rejects it, `getShellInfo()` swallows the rejection and
   returns null, and the web app silently takes its "old shell" path. An
   installed build has been found in exactly that state — carrying the string
   literals from inside `get_shell_info` while the command name appeared
   nowhere in the bundle.

1. `tauri.conf.json` and `Cargo.toml` agree on the version. `get_shell_info`
   reports the Cargo value while the bundle is named after the Tauri one, and
   nothing else fails when they drift apart.

2. If the capability set in `get_shell_info` changed against the base branch,
   the version changed too. Per `desktop/AGENTS.md`, a new capability flag is a
   MINOR bump; removing one is MAJOR (MINOR while pre-1.0).

3. The strings that identify a user's saved credentials never change by
   accident. macOS stores each keychain item with an ACL naming the app that
   wrote it, matched by code-signing *designated requirement* — for a Developer
   ID build that is the bundle identifier plus the team OU. Both are stable
   across versions, which is exactly why an update or a reinstall keeps a user
   signed in. Change the bundle identifier and every installed copy stops
   matching: saved provider keys and the ChatGPT sign-in become unreadable, on
   every machine, with no migration path and no error the user can act on.
   Rename a keychain service and the same thing happens one service at a time.
   The sidecar's data directory is the same bargain for the local database.

   None of these can be checked by compiling. They are four string literals in
   three languages that must agree, so they are pinned here — a deliberate edit
   means updating this list and saying why in the PR.

4. Every Tauri config that declares `app.windows` gives `main` the same five
   settings. Tauri *replaces* the array when it merges a `--config` overlay, so
   a setting made only in the base config silently vanishes from dev, local
   and self-host builds (`local` once lacked `visible: false` and opened a
   blank window beside the splash). See WINDOW_SETTINGS for why each matters.

5. The capability files grant identical permission lists, so no build shape is
   ever the one that reaches further than the others.

6. `desktop/src/salve.webp` is byte-identical to the app's copy. It is
   duplicated only because `frontendDist` bundles `desktop/src/` alone.

Usage: check-shell-contract.py [base-ref]   # base-ref defaults to origin/main
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
TAURI_CONF = "desktop/src-tauri/tauri.conf.json"
CARGO_TOML = "desktop/src-tauri/Cargo.toml"
LIB_RS = "desktop/src-tauri/src/lib.rs"
SRC_TAURI = REPO_ROOT / "desktop/src-tauri"
BUILD_RS = SRC_TAURI / "build.rs"
CAPABILITIES = SRC_TAURI / "capabilities"

APPDIRS_PY = "backend/utils/appdirs.py"
CHATGPT_RS = "desktop/src-tauri/src/chatgpt.rs"

# Identity of a user's stored credentials. See point 3 above before touching.
BUNDLE_IDENTIFIER = "ai.getduct.desktop"
CREDENTIAL_STORES = {
    # where                      what it must say
    (LIB_RS, "KEYCHAIN_SERVICE"): "ai.getduct.desktop.provider-keys",
    (LIB_RS, "KEYCHAIN_SIDECAR_SERVICE"): "ai.getduct.desktop.sidecar",
    (CHATGPT_RS, "KEYCHAIN_SERVICE"): "ai.getduct.desktop.chatgpt",
    (APPDIRS_PY, "APP_IDENTIFIER"): "ai.getduct.desktop",
}

# What every config's `main` window must say, and why. See point 4 above.
WINDOW_SETTINGS = {
    "create": (
        False,
        "the shell builds `main` itself (open_main_window) so it can attach the\n"
        "    navigation guard, which Tauri only allows while a window is being built",
    ),
    "visible": (
        False,
        "`main` starts hidden behind the splash; on_page_load (or SPLASH_DEADLINE)\n"
        "    reveals it. Visible, it opens as a blank frame beside the splash",
    ),
    "dragDropEnabled": (
        False,
        "Tauri's native file-drop handler answers every drag itself on macOS, so\n"
        "    WKWebView never sees dragenter or drop and file drops do nothing in the app",
    ),
    "center": (True, "at 1200x800 the window otherwise runs under the taskbar on small screens"),
    "preventOverflow": (True, "same reason as center: the window must fit the screen it opens on"),
}
SALVE_COPIES = ("desktop/src/salve.webp", "app/public/art/mosaic/salve.webp")


def read_base(ref: str, path: str) -> str | None:
    """File contents at `ref`, or None when it did not exist there."""
    out = subprocess.run(
        ["git", "show", f"{ref}:{path}"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
    )
    return out.stdout if out.returncode == 0 else None


def tauri_version(text: str) -> str:
    return str(json.loads(text).get("version", ""))


def cargo_version(text: str) -> str:
    # Scoped to [package] — a dependency's `version =` would otherwise match first.
    body = text.split("[package]", 1)[-1] if "[package]" in text else text
    body = re.split(r"^\[", body, maxsplit=1, flags=re.M)[0]
    m = re.search(r'^version\s*=\s*"([^"]+)"', body, re.M)
    return m.group(1) if m else ""


def capabilities(text: str) -> set[str]:
    """Capability flag names declared inside `get_shell_info`."""
    fn = re.search(r"fn get_shell_info\b.*?\n}\n", text, re.S)
    if not fn:
        return set()
    block = re.search(r'"capabilities"\s*:\s*\{(.*?)\n\s*\}', fn.group(0), re.S)
    if not block:
        return set()
    body = re.sub(r"//[^\n]*", "", block.group(1))  # comments quote flag names
    return set(re.findall(r'"([A-Za-z0-9_]+)"\s*:', body))


def command_registrations() -> list[str]:
    """Commands missing any of the three edits a `#[tauri::command]` needs."""
    problems: list[str] = []
    commands: set[str] = set()
    for rs in sorted(SRC_TAURI.rglob("*.rs")):
        if "target" in rs.parts:
            continue
        text = rs.read_text(encoding="utf-8", errors="replace")
        # `#[tauri::command(async)]` is the same command on a worker thread,
        # and the keychain commands are spelled that way.
        commands.update(
            re.findall(
                r"#\[tauri::command(?:\([^)]*\))?\][^\n]*\n(?:\s*(?:pub\s+)?(?:async\s+)?fn\s+(\w+))",
                text,
            )
        )
    if not commands:
        return ["found no #[tauri::command] functions — has the layout changed?"]

    lib = (REPO_ROOT / LIB_RS).read_text(encoding="utf-8")
    handler = re.search(r"generate_handler!\s*\[(.*?)\]", lib, re.S)
    handler_body = handler.group(1) if handler else ""
    build = BUILD_RS.read_text(encoding="utf-8") if BUILD_RS.exists() else ""
    caps = {p.name: p.read_text(encoding="utf-8") for p in CAPABILITIES.glob("*.json")}

    for name in sorted(commands):
        missing = []
        if not re.search(rf"\b{re.escape(name)}\b", handler_body):
            missing.append("generate_handler! in src/lib.rs")
        if f'"{name}"' not in build:
            missing.append("AppManifest::commands in build.rs")
        allow = "allow-" + name.replace("_", "-")
        if not any(allow in text for text in caps.values()):
            missing.append(f"`{allow}` in any capabilities/*.json")
        if missing:
            problems.append(
                f"command `{name}` is not registered in: " + "; ".join(missing) + ".\n"
                "    All three are required. Without them the command is unreachable from\n"
                "    the webview at runtime and the JS side degrades silently."
            )
    return problems


def credential_identity() -> list[str]:
    """Every string a user's saved credentials are filed under, still itself."""
    problems: list[str] = []

    identifier = str(json.loads((REPO_ROOT / TAURI_CONF).read_text()).get("identifier", ""))
    if identifier != BUNDLE_IDENTIFIER:
        problems.append(
            f"{TAURI_CONF} identifier is {identifier!r}, expected {BUNDLE_IDENTIFIER!r}.\n"
            "    The keychain ACL on every installed copy is bound to this string. Changing\n"
            "    it signs out every existing user with no way back. If that is genuinely\n"
            "    intended, update BUNDLE_IDENTIFIER here and ship a migration first."
        )

    for (path, name), expected in sorted(CREDENTIAL_STORES.items()):
        text = (REPO_ROOT / path).read_text(encoding="utf-8")
        # `const NAME: &str = "..."` (Rust) or `NAME = "..."` (Python).
        found = re.search(rf'\b{re.escape(name)}\b[^=\n]*=\s*"([^"]+)"', text)
        if not found:
            problems.append(f"could not find {name} in {path} — has it been renamed?")
        elif found.group(1) != expected:
            problems.append(
                f"{path}: {name} is {found.group(1)!r}, expected {expected!r}.\n"
                "    Users' existing credentials are filed under the old name and will not\n"
                "    be found under the new one. Update the pin here only alongside a\n"
                "    migration that reads the old name and rewrites it."
            )
    return problems


def window_configs() -> list[str]:
    """`main` carries WINDOW_SETTINGS in every config that declares windows."""
    problems: list[str] = []
    configs = sorted(SRC_TAURI.glob("tauri*.json"))
    if not any(c.name == "tauri.conf.json" for c in configs):
        return [f"{TAURI_CONF} not found"]
    for conf in configs:
        windows = json.loads(conf.read_text(encoding="utf-8")).get("app", {}).get("windows")
        if windows is None:
            if conf.name == "tauri.conf.json":
                problems.append(f"{TAURI_CONF} declares no app.windows")
            continue  # an overlay without windows inherits the base's
        main = next((w for w in windows if w.get("label") == "main"), None)
        if main is None:
            problems.append(f"desktop/src-tauri/{conf.name}: app.windows has no `main` entry")
            continue
        for key, (expected, why) in WINDOW_SETTINGS.items():
            if main.get(key) is not expected:
                problems.append(
                    f"desktop/src-tauri/{conf.name}: main.{key} is {main.get(key)!r},"
                    f" expected {json.dumps(expected)}.\n    Why: {why}."
                )
    return problems


def capability_parity() -> list[str]:
    """Every capability file grants the same permissions."""
    lists = {
        p.name: sorted(json.loads(p.read_text(encoding="utf-8")).get("permissions", []), key=str)
        for p in sorted(CAPABILITIES.glob("*.json"))
    }
    if len(set(map(json.dumps, lists.values()))) <= 1:
        return []
    union = set().union(*(set(map(str, v)) for v in lists.values()))
    diffs = [
        f"{name} lacks {sorted(union - set(map(str, perms)))}"
        for name, perms in lists.items()
        if union - set(map(str, perms))
    ]
    return [
        "capabilities/*.json grant different permission lists: " + "; ".join(diffs) + ".\n"
        "    They must match exactly, so no build shape reaches further than another."
    ]


def salve_copy() -> list[str]:
    """The splash's first-run panel is the app's panel, byte for byte."""
    paths = [REPO_ROOT / p for p in SALVE_COPIES]
    missing = [str(p.relative_to(REPO_ROOT)) for p in paths if not p.exists()]
    if missing:
        return [f"missing {', '.join(missing)}"]
    if paths[0].read_bytes() != paths[1].read_bytes():
        return [
            f"{SALVE_COPIES[0]} differs from {SALVE_COPIES[1]}.\n"
            f"    The panel was regenerated: copy it over (frontendDist bundles desktop/src/ alone)."
        ]
    return []


def main() -> int:
    base = sys.argv[1] if len(sys.argv) > 1 else "origin/main"
    errors: list[str] = (
        command_registrations()
        + credential_identity()
        + window_configs()
        + capability_parity()
        + salve_copy()
    )

    head_conf = (REPO_ROOT / TAURI_CONF).read_text(encoding="utf-8")
    head_cargo = (REPO_ROOT / CARGO_TOML).read_text(encoding="utf-8")
    head_lib = (REPO_ROOT / LIB_RS).read_text(encoding="utf-8")

    v_tauri, v_cargo = tauri_version(head_conf), cargo_version(head_cargo)
    if not v_tauri or not v_cargo:
        errors.append(f"could not read a version from {TAURI_CONF} and {CARGO_TOML}")
    elif v_tauri != v_cargo:
        errors.append(
            f"version mismatch: {TAURI_CONF} says {v_tauri}, {CARGO_TOML} says {v_cargo}.\n"
            f"    They must always match — get_shell_info reports the Cargo value and the\n"
            f"    bundle is named after the Tauri one. Refresh Cargo.lock after editing."
        )

    base_conf = read_base(base, TAURI_CONF)
    base_lib = read_base(base, LIB_RS)
    if base_conf is None or base_lib is None:
        print(f"shell contract: no baseline at {base}; version-bump check skipped")
    else:
        head_caps, base_caps = capabilities(head_lib), capabilities(base_lib)
        if not head_caps:
            errors.append(f"could not parse any capability flags out of {LIB_RS}")
        elif head_caps != base_caps:
            added = sorted(head_caps - base_caps)
            removed = sorted(base_caps - head_caps)
            if v_tauri == tauri_version(base_conf):
                change = ", ".join(
                    [f"+{c}" for c in added] + [f"-{c}" for c in removed]
                )
                errors.append(
                    f"capabilities changed ({change}) but the shell version is still"
                    f" {v_tauri}.\n"
                    f"    The web app gates behaviour on these flags, so two builds sharing\n"
                    f"    a version while disagreeing about them cannot be told apart from\n"
                    f"    the outside. Bump MINOR in {TAURI_CONF} and {CARGO_TOML}\n"
                    f"    (see desktop/AGENTS.md, Versioning)."
                )

    if errors:
        print("shell contract check failed:\n")
        for e in errors:
            print(f"  ✗ {e}\n")
        return 1

    print(f"shell contract: version {v_tauri} consistent; capabilities in step with {base}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
