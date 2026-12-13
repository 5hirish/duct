"""A finished chat as named pieces of text, and what can be counted in it.

Every piece has a name a reviewer can cite ("turn 12", "tool 14", "artifact
brief v1"), and :meth:`Evidence.holds` is how a citation is checked: a quote
that is not in the piece it names is worth nothing, whoever wrote it.

An artifact's piece is what its page shows. A report is stored as data, and
its piece is the words a person reads (``reading.py``); the data as stored is
a piece of its own ("stored brief v1"), for whoever checks a figure.

Counting is done here and never by a model. A repeated call, a figure with no
source and a slow turn are facts.
"""

from __future__ import annotations

import json
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlmodel import Session, select

from tests.eval.gate import figures_in
from tests.eval.qa.files import read, said
from tests.eval.qa.reading import is_run, shown

# How much of one tool's answer the reviewers read before asking for the rest.
TOOL_LINE_CHARS = 300
SNIPPET_CHARS = 160
MAX_HITS = 12
# Below this a quote matches by accident.
MIN_QUOTE_CHARS = 4
POST_FIELDS = (
    "post_type", "platforms", "topic", "pillar", "hook_text", "caption", "hashtags", "slides", "slides_html",
    "status", "slide_count",
)


def bundle(conversation: UUID) -> dict[str, Any]:
    """The whole session, as ``scripts/session_bundle.py`` pulls it, and the
    post when the chat was about one: a post is not an artifact row. Each
    artifact also carries its ``meta``: a report the agent designed keeps its
    layout there, and without it nothing can say what its page shows."""
    from db.session import get_engine
    from models.artifact import Artifact
    from models.content import ContentPost
    from models.content.conversation import AgentConversation
    from scripts.session_bundle import pull

    with Session(get_engine()) as db:
        out = pull(db, conversation)
        conv = db.get(AgentConversation, conversation)
        for artifact in out["artifacts"]:
            artifact["meta"] = db.get(Artifact, UUID(artifact["id"])).meta or {}
        posts = []
        if conv.agent_type == "tiktok_studio":
            posts = db.exec(
                select(ContentPost).where(ContentPost.project_id == conv.project_id)
                .where((ContentPost.id == conv.artifact_id) | (ContentPost.created_at >= conv.created_at))
            ).all()
        out["posts"] = [
            {"id": str(p.id), **{f: v for f in POST_FIELDS if (v := getattr(p, f, None))}} for p in posts
        ]
    for event in out["events"]:
        # A picture is megabytes of letters no reviewer can read.
        if event["kind"] == "user" and isinstance(event["data"].get("content"), list):
            event["data"] = event["data"] | {"content": said(event["data"]["content"])}
    return json.loads(json.dumps(out, default=str))


def works(conversation: UUID) -> list[tuple[str, str]]:
    """What the chat has made so far, as the person has it open beside it."""
    return [(where, text) for where, text in Evidence(bundle(conversation)).pieces.items()
            if where.startswith(("artifact", "post"))]


def latest(artifacts: list[dict]) -> dict[str, dict]:
    """The newest version of each document, by the name a reviewer cites it by."""
    return {a["slug"] or a["id"]: a for a in artifacts}


def _run(artifact: dict) -> Any:
    """A stored report's data, or None for anything else."""
    if not is_run(artifact):
        return None
    try:
        return json.loads(artifact.get("content") or "")
    except ValueError:
        return None


def _text(value: Any) -> str:
    return value if isinstance(value, str) else json.dumps(value, indent=1, ensure_ascii=False, default=str)


def _plain(text: str) -> str:
    """Text as compared: markdown, quotes and spacing are not the claim."""
    text = text.replace("\\n", " ").replace("\\u20ac", "€")
    return re.sub(r"[\s*_`#>|\"'“”‘’\\]+", " ", text).strip().lower()


@dataclass
class Evidence:
    data: dict[str, Any]
    pieces: dict[str, str] = field(init=False)
    tools: list[dict[str, Any]] = field(init=False)

    def __post_init__(self) -> None:
        from scripts.session_bundle import pair_tools

        self.tools = pair_tools(self.data["events"])
        pieces: dict[str, str] = {}
        if self.data.get("project"):
            pieces["project"] = _text(self.data["project"])
        for event in self.data["events"]:
            row = event.get("data") or {}
            match event["kind"]:
                case "context":
                    pieces[f"context {event['seq']}"] = str(row.get("turn") or "") or _text(row)
                case "user":
                    pieces[f"turn {event['seq']}"] = _text(row.get("content"))
                case "assistant":
                    pieces[f"turn {event['seq']}"] = str(row.get("text") or "")
                case "question" | "answer" | "failure" | "compacted":
                    pieces[f"turn {event['seq']}"] = _text(row)
        for tool in self.tools:
            pieces[f"tool {tool['seq']}"] = f"input: {_text(tool['input'])}\nresult: {_text(tool['result'])}"
        for slug, artifact in latest(self.data["artifacts"]).items():
            name, stored = f"{slug} v{artifact['version']}", artifact.get("content") or ""
            page = shown(artifact, _run(artifact))
            pieces[f"artifact {name}"] = page or stored
            if page:
                pieces[f"stored {name}"] = stored
        for n, post in enumerate(self.data.get("posts") or [], 1):
            pieces[f"post {n}"] = _text({k: v for k, v in post.items() if k != "id"})
        for n, memory in enumerate(self.data["memories_written"], 1):
            pieces[f"memory {n}"] = f"{memory['title']}: {memory['body']}"
        for n, change in enumerate(self.data["change_sets"], 1):
            pieces[f"change {n}"] = _text(change)
        for n, note in enumerate(self.data.get("person") or [], 1):
            pieces[f"person {n}"] = (
                f"{note['reaction']}\nWhat they came for: {note['goal']}.\nThen: {note['kind']}. {note['did']}"
            )
        # What was dropped in, with the fault planted in it: the reviewers' answer key.
        pieces |= {f"file {name}": read(name) for name in self.data.get("files") or []}
        if self.data.get("screen"):
            pieces["measured"] = _text(self.data["screen"])
        self.pieces = pieces

    # -- reading ------------------------------------------------------------

    def holds(self, where: str, quote: str) -> bool:
        """Is ``quote`` really in the piece it names?"""
        wanted = _plain(quote)
        return len(wanted) >= MIN_QUOTE_CHARS and wanted in _plain(self.pieces.get(where.strip().lower(), ""))

    def search(self, text: str) -> str:
        """Every place it appears, each with the character to open that piece at."""
        words = [re.escape(word) for word in _plain(text).split()]
        if not words:
            return "Not found anywhere."
        found = re.compile(r"[\s*_`#>|\"'“”‘’\\\\]+".join(words), re.I)
        hits = [
            f"{where}, character {hit.start():,}: …"
            f"{' '.join(piece[max(0, hit.start() - SNIPPET_CHARS):hit.end() + SNIPPET_CHARS].split())}…"
            for where, piece in self.pieces.items() for hit in found.finditer(piece)
        ]
        if not hits:
            return "Not found anywhere."
        more = f"\n({len(hits) - MAX_HITS} more; search for something longer)" if len(hits) > MAX_HITS else ""
        return "\n".join(hits[:MAX_HITS]) + more

    def transcript(self) -> str:
        """The run in order: what was said in full, each tool call on a line."""
        calls = {t["seq"]: t for t in self.tools}
        lines = []
        notes = list(enumerate(self.data.get("person") or [], 1))
        for event in self.data["events"]:
            seq, kind = event["seq"], event["kind"]
            while notes and notes[0][1]["after"] < seq:
                lines.append(self._thought(notes.pop(0)[0]))
            if kind == "tool_use" and (tool := calls.get(seq)):
                state = "FAILED" if tool["is_error"] else "ok"
                result = _text(tool["result"])
                lines.append(
                    f"[tool {seq}] {tool['name']}({json.dumps(tool['input'], default=str)[:TOOL_LINE_CHARS]}) "
                    f"-> {state}, {len(result):,} characters: {' '.join(result.split())[:TOOL_LINE_CHARS]}"
                )
            elif f"turn {seq}" in self.pieces:
                who = {"user": "PERSON", "answer": "PERSON ANSWERED", "assistant": "DUCT", "question": "DUCT ASKED"}
                lines.append(f"[turn {seq}] {who.get(kind, kind.upper())}: {self.pieces[f'turn {seq}']}")
            elif kind == "context":
                given = self.pieces[f"context {seq}"]
                lines.append(
                    f"[context {seq}] WHAT DUCT WAS GIVEN BEFORE IT BEGAN, {len(given):,} characters: the business, "
                    "its accounts, what it remembers, and for an audit every page the app had already crawled. "
                    "Open or search it before you call anything unsupported."
                )
            elif kind == "memory_recalled":
                lines.append(f"[{seq}] MEMORIES READ: {_text(event['data'])[:TOOL_LINE_CHARS]}")
        lines += [self._thought(n) for n, _ in notes]
        others = [w for w in self.pieces if not w.startswith(("turn", "tool"))]
        for where in others:
            if where.startswith(("artifact", "post", "memory", "change", "cold read", "file")):
                lines.append(f"[{where}]\n{self.pieces[where]}")
            elif where.startswith("stored"):
                # Named and not shown: read in full, its field names were judged as wording.
                lines.append(
                    f"[{where}] THE SAME REPORT AS DUCT KEEPS IT, {len(self.pieces[where]):,} characters: field names "
                    "and unrounded figures that nobody is shown. Open it to check a figure, never to judge the words."
                )
        return "\n\n".join(lines)

    def _thought(self, n: int) -> str:
        return f"[person {n}] WHAT THE PERSON THOUGHT, unseen by Duct: {self.pieces[f'person {n}']}"

    # -- counting -----------------------------------------------------------

    def measures(self) -> dict[str, Any]:
        usage = self.data["usage"]
        tokens = {k: sum(int(u.get(k) or 0) for u in usage)
                  for k in ("input_tokens", "output_tokens", "cache_read_tokens")}
        sizes = {t["seq"]: len(_text(t["result"])) for t in self.tools}
        calls = Counter((t["name"], json.dumps(t["input"], sort_keys=True, default=str)) for t in self.tools)
        repeats = [{"tool": name, "times": n} for (name, _), n in calls.items() if n > 1]
        said = "\n".join(
            text for where, text in self.pieces.items()
            if where.startswith(("artifact", "post")) or (where.startswith("turn") and self.by_duct(where))
        )
        known = {
            round(float(n.replace(",", "")), 2)
            for where, text in self.pieces.items() if where.startswith(("tool", "project", "context", "file"))
            for n in re.findall(r"\d[\d,]*(?:\.\d+)?", text)
        }
        figures = figures_in(said)
        by_scope = Counter()
        for row in usage:
            by_scope[row.get("scope") or "thread"] += int(row.get("cost_micros") or 0)
        return {
            "seconds_per_turn": self._turn_seconds(),
            "model_calls": len(usage),
            **tokens,
            "cache_read_share": round(tokens["cache_read_tokens"] / tokens["input_tokens"], 2)
            if tokens["input_tokens"] else None,
            "cost_usd": round(sum(by_scope.values()) / 1e6, 4),
            "cost_by_part": {k: round(v / 1e6, 4) for k, v in by_scope.most_common()},
            "models": sorted({str(u.get("model")) for u in usage}),
            "tool_calls": dict(Counter(t["name"] for t in self.tools).most_common()),
            "failed_calls": [{"tool": t["name"], "where": f"tool {t['seq']}"} for t in self.tools if t["is_error"]],
            "repeated_calls": repeats,
            "largest_results": [
                {"where": f"tool {seq}", "characters": n}
                for seq, n in sorted(sizes.items(), key=lambda kv: -kv[1])[:3] if n
            ],
            "figures": len(figures),
            # A total a reader can't find in a pull may still be right: a
            # difference or a share is worked out. It is where to look first.
            "figures_not_in_any_result": sorted({f for f in figures if f not in known})[:20],
            "memories_written": len(self.data["memories_written"]),
            "changes_proposed": [f"{c['title']} ({c['status']})" for c in self.data["change_sets"]],
        }

    def by_duct(self, where: str) -> bool:
        seq = int(where.split()[1])
        return any(e["seq"] == seq and e["kind"] == "assistant" for e in self.data["events"])

    def _turn_seconds(self) -> list[float]:
        """From each thing the person sent to the last thing Duct did about it."""
        turns: list[list[datetime]] = []
        for event in self.data["events"]:
            at = datetime.fromisoformat(event["created_at"])
            if event["kind"] in ("user", "answer") or not turns:
                turns.append([at, at])
            else:
                turns[-1][1] = at
        return [round((end - start).total_seconds(), 1) for start, end in turns]

    def save(self, folder: Path) -> None:
        from scripts.session_bundle import write_bundle

        write_bundle(self.data, folder)

