#!/usr/bin/env python3
"""Hold the agent instruction files to what the agents can actually load.

Three rules, each one a way these files have failed before:

  budget    Codex concatenates every AGENTS.md from the repository root down
            to the directory it starts in and stops reading at 32 KiB
            (`project_doc_max_bytes`), so the tail of a long area file is
            silently dropped: in December 2026 the harness-boundary rule at
            the end of backend/AGENTS.md was never seen. Every chain, root
            first, fits the budget. Claude Code's guidance is the same
            pressure from the other side: under 200 lines a file, because
            long files lower adherence.
  symlink   Claude Code reads CLAUDE.md, and reads AGENTS.md only when no
            CLAUDE.md sits above it, which the root's always does. So every
            AGENTS.md has a CLAUDE.md symlink to it beside it. Artifact
            folders (they hold an artifact.json) are exempt: every file in
            one ships in the artifact's bundle, so the pointer to their
            AGENTS.md is the path-scoped rule in .agents/rules/app-artifacts.md.
  rules     Every .agents/rules/<name>.md opens with frontmatter naming its
            `trigger` (Antigravity silently drops a rule without one; the
            first rule here went unread that way), a glob rule carries both
            `globs` (Antigravity) and `paths` (Claude Code), and
            .claude/rules/<name>.md is a symlink to it. A rule loads whole, so
            it stays under RULE_BUDGET: past that it is a junk drawer again.
  links     Every skill and rule symlink a harness reads resolves.

When the budget fails, move material out rather than squeezing words: a
module's own detail into its docstring, a topic into docs/engineering/, a
rule only some files need into .agents/rules/ with a `paths:` line
(docs/engineering/agent-setup.md).

    python3 scripts/check_agents_md.py      # make check-docs; docs.yml in CI
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
#: Codex's default `project_doc_max_bytes`.
BUDGET = 32 * 1024
#: Codex joins the files with a blank line.
JOINER = 2
LINK_DIRS = (".claude/skills", ".claude/rules", ".cursor/skills")
RULES = ROOT / ".agents" / "rules"
RULE_BUDGET = 12_000
TRIGGERS = frozenset({"always_on", "glob", "model_decision", "manual"})


def tracked_agents_files() -> list[Path]:
    out = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "*AGENTS.md"],
        cwd=ROOT, capture_output=True, text=True, check=True,
    ).stdout
    return sorted(ROOT / p for p in out.split() if Path(p).name == "AGENTS.md")


def chain(path: Path) -> list[Path]:
    """The AGENTS.md files Codex loads when it starts in `path`'s folder."""
    found = []
    folder = path.parent
    while True:
        candidate = folder / "AGENTS.md"
        if candidate.is_file():
            found.append(candidate)
        if folder == ROOT:
            break
        folder = folder.parent
    return list(reversed(found))


def frontmatter(text: str) -> dict[str, str]:
    """Top-level keys of a leading YAML block; enough for these files."""
    if not text.startswith("---\n"):
        return {}
    end = text.find("\n---", 4)
    if end < 0:
        return {}
    keys = {}
    for line in text[4:end].splitlines():
        if line and not line.startswith((" ", "-")) and ":" in line:
            key, _, value = line.partition(":")
            keys[key.strip()] = value.strip()
    return keys


def rule_problems() -> list[str]:
    out = []
    for rule in sorted(RULES.glob("*.md")):
        rel = rule.relative_to(ROOT).as_posix()
        meta = frontmatter(rule.read_text())
        trigger = meta.get("trigger")
        if trigger not in TRIGGERS:
            out.append(f"{rel}: frontmatter needs `trigger:` (one of {', '.join(sorted(TRIGGERS))})")
        if trigger == "glob" and not ("globs" in meta and "paths" in meta):
            out.append(f"{rel}: a glob rule needs both `globs:` (Antigravity) and `paths:` (Claude Code)")
        if rule.stat().st_size > RULE_BUDGET:
            out.append(f"{rel}: {rule.stat().st_size:,} bytes, over {RULE_BUDGET:,}; split it by the paths it serves")
        link = ROOT / ".claude" / "rules" / rule.name
        if not (link.is_symlink() and link.resolve() == rule.resolve()):
            out.append(f"{rel}: needs .claude/rules/{rule.name} as a symlink to it")
    return out


def problems() -> list[str]:
    out = []
    for path in tracked_agents_files():
        rel = path.relative_to(ROOT).as_posix()
        files = chain(path)
        size = sum(f.stat().st_size for f in files) + JOINER * (len(files) - 1)
        if size > BUDGET:
            names = " + ".join(f"{f.relative_to(ROOT).as_posix()} ({f.stat().st_size:,})" for f in files)
            out.append(
                f"{rel}: {size:,} bytes with its parents, over Codex's {BUDGET:,}; "
                f"everything past the limit is never read ({names})"
            )
        if (path.parent / "artifact.json").is_file():
            continue
        claude = path.parent / "CLAUDE.md"
        if not (claude.is_symlink() and claude.readlink().as_posix() == "AGENTS.md"):
            out.append(f"{rel}: needs a CLAUDE.md beside it that is a symlink to AGENTS.md")
    out.extend(rule_problems())
    for folder in LINK_DIRS:
        for link in sorted((ROOT / folder).glob("*")):
            if link.is_symlink() and not link.exists():
                out.append(f"{link.relative_to(ROOT).as_posix()}: symlink points at nothing")
    return out


def main() -> int:
    found = problems()
    for line in found:
        print(line)
    if found:
        print(f"\n{len(found)} problem(s). Why each rule holds: scripts/check_agents_md.py.", file=sys.stderr)
        return 1
    print("agents: every instruction chain fits Codex's budget and every link resolves.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
