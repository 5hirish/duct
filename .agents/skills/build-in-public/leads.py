#!/usr/bin/env python3
"""What the maintainer typed in recent Claude Code sessions on this repo, as
leads for build-in-public posts.

    python3 .agents/skills/build-in-public/leads.py [days, default 7]

A session is where the corrections live ("no, real memes, not generated
ones"), and a correction is usually the lesson. This prints only the typed
messages, trimmed: a transcript is tens of megabytes of tool output, and the
tool output is exactly the part that may hold a client's data or a secret.

A lead says where to look, nothing more. The skill's rule (SKILL.md, "Leads
from sessions") is that every fact in a post is proven again from the public
repo, so nothing printed here is quoted anywhere.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path

MESSAGE_CHARS = 280          # enough to read the intent, too little to carry a paste
MESSAGES_PER_SESSION = 30
# A typed line that opens with a tag or a bracketed notice is the harness
# talking (a command echo, a reminder, an interrupt), and a bare slash command
# (this skill's own daily run among them) says nothing worth a post.
HARNESS_TEXT = re.compile(r"^\s*(<|\[Request interrupted|/[a-z][\w:-]*(\s|$))")


def project_dir() -> Path:
    """Claude Code files a session under its start folder's path with every
    non-alphanumeric character as a dash. Worktrees share the main checkout's
    folder, so ask git for that one."""
    common = subprocess.run(
        ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"],
        capture_output=True, text=True, check=True,
    ).stdout.strip()
    root = str(Path(common).parent)
    return Path.home() / ".claude" / "projects" / re.sub(r"[^A-Za-z0-9]", "-", root)


def typed_text(row: dict) -> str:
    if row.get("isMeta") or "toolUseResult" in row or row.get("isSidechain"):
        return ""
    origin = row.get("origin")
    if isinstance(origin, dict) and origin.get("kind") != "human":
        return ""
    content = (row.get("message") or {}).get("content")
    if isinstance(content, list):
        content = " ".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    if not isinstance(content, str) or HARNESS_TEXT.match(content):
        return ""
    return " ".join(content.split())


def read_session(path: Path) -> tuple[str, list[tuple[str, str]]]:
    title, messages = "", []
    with path.open(errors="replace") as lines:
        for line in lines:
            # Cheap test first: most lines are megabytes of tool output.
            if '"type":"user"' not in line and '"type":"ai-title"' not in line:
                continue
            try:
                row = json.loads(line)
            except ValueError:
                continue
            if row.get("type") == "ai-title":
                title = row.get("aiTitle") or title
            elif row.get("type") == "user" and (text := typed_text(row)):
                messages.append((str(row.get("timestamp", ""))[:10], text[:MESSAGE_CHARS]))
    return title, messages


def main() -> int:
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 7
    since = time.time() - days * 86400
    folder = project_dir()
    sessions = sorted(
        (p for p in folder.glob("*.jsonl") if p.stat().st_mtime >= since),
        key=lambda p: p.stat().st_mtime,
    )
    if not sessions:
        print(f"no sessions in the last {days} days under {folder}")
        return 0
    for path in sessions:
        title, messages = read_session(path)
        if not messages:
            continue
        print(f"\n## {title or '(untitled)'} · {path.stem[:8]} · {len(messages)} typed")
        for day, text in messages[-MESSAGES_PER_SESSION:]:
            print(f"- {day} {text}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
