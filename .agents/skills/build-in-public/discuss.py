#!/usr/bin/env python3
"""Publish the GitHub Discussions the maintainer ticked, and nothing else.

    python3 .agents/skills/build-in-public/discuss.py <social dir> [--dry-run]

``<social dir>`` holds one dated folder per batch, each with a ``posts.md``.
A Discussion entry in it looks like this (SKILL.md, Phase 5):

    ## 2 · <working title> · Discussion · stars
    - [ ] Approved to post
    Title: <the lesson, as a claim>
    Posted:

    <!-- discussion:start -->
    …the body…
    <!-- discussion:end -->

This script is the only thing that publishes in his name, which is why it is
code and not a paragraph: an entry goes out only with the box ticked and the
``Posted:`` line empty, the URL is written back so it can never go out twice,
and a body that names something private is refused. Run from the repository
the Discussion belongs to. It also prints how many ideas were drafted in the
last seven days, the number the daily run's cap reads.
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
from datetime import date, timedelta
from pathlib import Path

CATEGORY = "Show and tell"
WEEK_CAP = 3                 # ideas drafted in any seven days; more is noise, for him and for readers
MIN_WORDS = 120              # shorter than this is a post, not a write-up

ENTRY = re.compile(r"^## .*·\s*Discussion\b.*$", re.MULTILINE | re.IGNORECASE)
APPROVED = re.compile(r"^- \[[xX]\] Approved to post\s*$", re.MULTILINE)
POSTED = re.compile(r"^Posted:[ \t]*(\S*)[ \t]*$", re.MULTILINE)
TITLE = re.compile(r"^Title:[ \t]*(.+?)[ \t]*$", re.MULTILINE)
BODY_END = "<!-- discussion:end -->"
BODY = re.compile(r"<!-- discussion:start -->\n(.*?)\n" + BODY_END, re.DOTALL)
BATCH_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")

# A backstop behind the skill's own privacy rules, not a replacement for
# them: the things a draft built from local sessions is most likely to leak.
PRIVATE = {
    "a local address": re.compile(r"\b(localhost|127\.0\.0\.1|0\.0\.0\.0)\b"),
    "a home folder path": re.compile(r"/Users/|/home/[a-z]"),
    "a private repository": re.compile(r"duct-cloud", re.IGNORECASE),
    "a staging host": re.compile(r"\b[\w.-]*staging[\w.-]*\.[a-z]{2,}\b", re.IGNORECASE),
    "something shaped like a key": re.compile(r"\b(sk-|ghp_|github_pat_|AKIA)[A-Za-z0-9_-]{8,}"),
    "an email address": re.compile(r"\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b", re.IGNORECASE),
}


def sections(text: str) -> list[tuple[int, int]]:
    """(start, end) of every Discussion entry: its heading to the next ``## ``
    after its body. A write-up has ``## `` headings of its own, so the search
    for the next one starts at the entry's end marker, not at its heading (the
    first body with sections was refused as having no markers)."""
    heading = re.compile(r"^## ", re.MULTILINE)
    entries = list(ENTRY.finditer(text))
    spans = []
    for i, match in enumerate(entries):
        # Only this entry's own marker: one with no markers must not swallow the next.
        limit = entries[i + 1].start() if i + 1 < len(entries) else len(text)
        body_end = text.find(BODY_END, match.end(), limit)
        nxt = heading.search(text, body_end if body_end != -1 else match.end())
        spans.append((match.start(), nxt.start() if nxt else len(text)))
    return spans


def problems(title: str, body: str) -> list[str]:
    found = [f"names {what}" for what, pattern in PRIVATE.items() if pattern.search(f"{title}\n{body}")]
    if len(body.split()) < MIN_WORDS:
        found.append(f"is under {MIN_WORDS} words")
    return found


def gh(*args: str) -> dict:
    out = subprocess.run(["gh", *args], check=False, capture_output=True, text=True)
    if out.returncode:
        raise SystemExit(f"gh failed: {out.stderr.strip()}")
    return json.loads(out.stdout)


def publish(title: str, body: str) -> str:
    repo = gh("repo", "view", "--json", "id,owner,name")
    listed = gh(
        "api", "graphql",
        "-f", "query=query($o:String!,$n:String!){repository(owner:$o,name:$n)"
              "{discussionCategories(first:25){nodes{id name}}}}",
        "-f", f"o={repo['owner']['login']}", "-f", f"n={repo['name']}",
    )["data"]["repository"]["discussionCategories"]["nodes"]
    category = next((c["id"] for c in listed if c["name"] == CATEGORY), None)
    if category is None:
        raise SystemExit(f"no '{CATEGORY}' category in {repo['name']}")
    made = gh(
        "api", "graphql",
        "-f", "query=mutation($r:ID!,$c:ID!,$t:String!,$b:String!){createDiscussion("
              "input:{repositoryId:$r,categoryId:$c,title:$t,body:$b}){discussion{url}}}",
        "-f", f"r={repo['id']}", "-f", f"c={category}", "-f", f"t={title}", "-f", f"b={body}",
    )
    return made["data"]["createDiscussion"]["discussion"]["url"]


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dry = "--dry-run" in sys.argv
    if len(args) != 1:
        print(__doc__.split("\n\n")[1].strip(), file=sys.stderr)
        return 2
    social = Path(args[0])
    posted = waiting = refused = 0
    for batch in sorted(social.glob("*/posts.md")):
        text = batch.read_text(encoding="utf-8")
        # Last entry first, so writing a URL back never shifts a span still to be read.
        for start, end in reversed(sections(text)):
            entry = text[start:end]
            where = f"{batch.parent.name}: {entry.splitlines()[0][3:].strip()}"
            done = POSTED.search(entry)
            if done and done.group(1):
                continue
            if not APPROVED.search(entry):
                waiting += 1
                print(f"waits for his tick   {where}")
                continue
            title, body = TITLE.search(entry), BODY.search(entry)
            if not (done and title and body):
                refused += 1
                print(f"REFUSED (needs Title:, Posted: and the body markers)   {where}")
                continue
            wrong = problems(title.group(1), body.group(1))
            if wrong:
                refused += 1
                print(f"REFUSED ({'; '.join(wrong)})   {where}")
                continue
            if dry:
                print(f"would post   {where}")
                continue
            url = publish(title.group(1), body.group(1).strip())
            entry = POSTED.sub(f"Posted: {url}", entry, count=1)
            text = text[:start] + entry + text[end:]
            batch.write_text(text, encoding="utf-8")
            posted += 1
            print(f"posted   {url}   {where}")

    week_ago = date.today() - timedelta(days=7)
    recent = sum(
        1 for b in social.glob("*/posts.md")
        if BATCH_DAY.match(b.parent.name) and date.fromisoformat(b.parent.name) > week_ago
    )
    print(f"\nposted {posted} · waiting {waiting} · refused {refused}")
    print(f"ideas drafted in the last 7 days: {recent} of {WEEK_CAP}" + (" · cap reached, draft nothing" if recent >= WEEK_CAP else ""))
    return 1 if refused else 0


if __name__ == "__main__":
    sys.exit(main())
