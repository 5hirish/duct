"""Does a designed report tell a story? Measured in code, never asked.

On 2026-12-12 the panel passed a report nobody would read past its first
line: a 46-word verdict over three lines, six equal number cards, one table,
one chart with nothing marked on it, then seven findings and seven actions in
text. Its faults were a designer's notes, and nothing could fail it. These
rules can. Each comes from the report-design research behind
``docs/engineering/2026-12-12-story-reports-and-qa-agent-plan.md``
(Knaflic, Minto, NN/g on how little people read, the FT and Datawrapper on
chart titles):

=====================  ======================================================
headline_words         the verdict in 12 words or fewer (the agent's own limit)
headline_lines         and in two lines or fewer, at 390 and at 1440 (the page)
first_visual           the first section after the summary is a picture that
                       proves the verdict, not cards or text
findings_shown         three findings on show at most, the rest folded
actions_shown          three actions on show at most
visual_per_finding     a picture for each finding on show (below)
chart_claims           a chart's title states its point, and its highlight is
                       the mark that title names, where the block has one
words_above_fold       150 words on the first screen at 1440; at 390 a note
                       of 120 (our numbers)
numbers_compared       note: each number in the verdict and finding titles has
                       something to compare it with (a heuristic)
nothing_clipped        no text cut or spilling: a box holding more than it
                       shows, words past the page's or their box's edge, a
                       chart label outside its chart (at 390 and at 1440)
page_length            the whole page at 1440 is 2.5 screens of 900 px or less
chart_count            three charts at most, and no one form three times
figures_repeated       no figure written three times or more on the page
=====================  ======================================================

**Readability holds for any page.** The last five rules (and the first
screen's words) are read off the drawn page alone, so they hold a brief, a
report the agent wrote as its own page and Duct's blocks alike
(:func:`readability`). They came from a report that passed every rule above
and was unreadable: 2,300 px tall at 1440, six bar charts (one repeating a
comparison five times), labels cut at the right edge.

**A picture per finding, not per two text sections.** A finding is a claim
the reader must believe, and the plan's story shape is "three findings, each
with its picture". Two text sections per picture would let seven findings
and seven actions pass with one table. Only a report with no findings falls
back to one picture per two text sections.

The rules that decide fail the run (``review.py`` lists them as broken
rules). The two notes are reported, and fail the run only beside a
storyteller who would not ship it (``decide``), because their thresholds are
ours and the comparison test is a regex.

**Two inputs: the layout and the page.** The camera reads the drawn page
(``story`` in ``scripts/shots/board.mjs``, kept in ``measured.json``): the
verdict's lines, the words and pictures on the first screen, the findings
and actions on show and each chart's title and marked point, inside the
report's own frames too. The layout settles a rule when every section is a
block named below; a section that is the report's own page (``src``), or a
block this file has never heard of, leaves the rule to the page. With no
page, those rules say "not measured" and decide nothing: the board was not
seen. A page that marks its parts (``data-role="verdict|finding|action"``,
``data-highlight``) is read exactly; one that does not is read by headings
and sizes, as ``board.mjs`` says.

**Blocks by what they do.** A block this file has never heard of is neither
a picture nor text: it never crashes a rule, and a rule that turns on it says
so instead of guessing.
"""

from __future__ import annotations

import json
import math
import re
from dataclasses import asdict, dataclass
from typing import Any

from agents.artifacts.runtime import VERDICT_MAX_WORDS
from tests.eval.qa.evidence import latest
from tests.eval.qa.reading import is_run

#: Blocks that show the point: HeroStat, Progress and Compare are coming
#: (the plan's step 2) and count the day they land.
VISUAL = frozenset({"HeroStat", "Progress", "Compare", "Chart", "BarList", "Media"})
TEXT = frozenset({"SignalList", "ActionList", "Table"})
NUMBERS = frozenset({"KpiStrip"})
#: Blocks with a title that must state a claim, and that can mark one point.
CHARTS = frozenset({"Chart", "BarList", "Compare"})
FINDINGS, ACTIONS = "SignalList", "ActionList"
FINDING_KINDS = frozenset({"win", "risk", "watch"})
#: Every report has these two around its sections; neither is one.
FRAME = frozenset({"Summary", "Sources", "Column"})

# One limit for the verdict: the one Duct holds a new design to (agents/artifacts/runtime.py).
HEADLINE_WORDS = VERDICT_MAX_WORDS
HEADLINE_LINES = 2
ON_SHOW = 3
#: Words in the document above the fold, by window width. Ours, provisional:
#: about a minute of skimming on a phone and on a laptop.
FOLD_WORDS = {"390": 120, "1440": 150}
# The width whose first-screen words decide; the phone's is a note.
FOLD_DECIDES = "1440"
SCREEN_PX = 900
MAX_SCREENS = 2.5
MAX_CHARTS = 3
# A form drawn this many times is one chart repeated, and a figure written
# this many times is one point said again.
REPEATS = 3
WIDTHS = ("390", "1440")

STORY = "story"

# A title states a claim when it has a verb. No tagger: the verbs report
# titles use, their -s forms, and regular past tenses.
_VERBS = {
    "is", "are", "was", "were", "be", "been", "has", "have", "had", "does", "do", "did", "will", "can", "could",
    "would", "should", "won't", "can't", "isn't", "aren't", "wasn't", "doesn't", "didn't",
    *(stem + end for stem in (
        "rise", "fall", "drop", "grow", "climb", "lead", "lag", "beat", "trail", "convert", "bring", "get", "take",
        "make", "send", "cost", "lose", "gain", "win", "double", "halve", "outperform", "account", "come", "go",
        "stay", "stall", "slip", "jump", "overtake", "match", "miss", "exceed", "reach", "hold", "sit", "start",
        "stop", "spend", "earn", "return", "pay", "drive", "carry", "own", "need", "show", "leave", "land",
        "fail", "work", "sell", "buy", "waste", "dominate", "outsell", "overtook", "keep", "beat", "shrink",
        "triple", "peak", "dip", "sink", "soar", "slump", "recover", "bounce", "flatten", "level", "plateau",
        "ends", "end", "open", "close", "move", "shift", "split", "trail", "tops", "top", "fall", "lift",
        "see", "ask", "want", "save", "compete", "steal", "outrank", "overlap", "cover", "explain", "block",
    ) for end in ("", "s", "es")),
    "fell", "rose", "grew", "lost", "won", "led", "brought", "took", "made", "sent", "came", "went", "kept",
    "held", "sat", "spent", "paid", "drove", "left", "sold", "bought", "shrank", "sank", "overtook", "beats",
}
#: Words that are as often nouns ("Clicks by week"): a verb only inside a
#: title and not before a preposition ("Google Ads counts 2.3x the ...").
_EITHER = {stem + end for stem in ("count", "visit", "click", "read", "use", "rank", "search", "cut", "add", "bid",
                                   "leak", "break", "spend", "return", "cost", "drop", "fall", "rise", "win", "lead",
                                   "start", "close", "move", "shift", "split", "peak", "dip", "work", "show")
           for end in ("s", "es")}
_PREPOSITIONS = {"by", "per", "over", "for", "from", "in", "on", "of", "to", "and", "vs", "versus", "with", "at"}
_NOT_VERBS = {"hundred", "speed", "seed", "feed", "red", "bed", "embed", "shed", "breed", "based", "need"}
_WORD = re.compile(r"[A-Za-z][A-Za-z'’-]*")

# A number in the words, and what puts it beside another.
_NUMBER = re.compile(r"(?<![\w.])[€$£]?\d[\d,]*(?:\.\d+)?(?:\s?(?:%|×|x\b|k\b|m\b))?")
_COMPARED = re.compile(
    r"\b(?:vs\.?|versus|from|of|against|target|than|compared|before|out of|in every|1 in|one in|times|to|"
    r"up|down|but|while|instead|only)\b|%|×", re.I)
_MONTH = re.compile(r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b", re.I)
WINDOW_WORDS = 5


@dataclass(frozen=True)
class Measure:
    rule: str
    document: str
    #: True kept, False broken, None not measured.
    ok: bool | None
    why: str
    decides: bool = True

    @property
    def mark(self) -> str:
        return {True: "ok", False: "BROKEN" if self.decides else "flagged", None: "not measured"}[self.ok]


# -- the report as sections --------------------------------------------------------


def _run(artifact: dict) -> dict | None:
    try:
        run = json.loads(artifact.get("content") or "")
    except ValueError:
        return None
    return run if isinstance(run, dict) else None


def sections(artifact: dict, run: dict) -> list[dict]:
    """The sections a reader scrolls through, in order: block, title, the
    section as declared and its data. One with no data is not drawn and is
    left out, as the layout's ``when`` leaves it out."""
    meta = artifact.get("meta") or {}
    declared = meta.get("sections")
    layout = meta.get("layout") or {}
    parts = {c.get("id"): c for c in layout.get("components") or [] if isinstance(c, dict)}
    if not isinstance(declared, list):
        # Older rows keep only the layout: its root's children are the sections.
        root = parts.get("root") or {}
        declared = [
            {"id": key, "block": parts[key].get("component"), "title": parts[key].get("title") or ""}
            for key in root.get("children") or [] if key in parts
        ]
    out = []
    for s in declared:
        if not isinstance(s, dict) or s.get("block") in FRAME:
            continue
        data = run.get(s.get("id"))
        if data in (None, {}, []):
            continue
        out.append({"id": s.get("id"), "block": str(s.get("block") or ""), "title": str(s.get("title") or ""),
                    "spec": s, "layout": parts.get(s.get("id")) or {},
                    "data": data if isinstance(data, dict) else {"items": data}})
    return out


def on_show(section: dict) -> list:
    """The items a reader sees before "See N more": all of them, unless the
    layout folds the list (``fold``, from the plan's step 2)."""
    items = _items(section)
    fold = section["layout"].get("fold", section["spec"].get("fold"))
    return items[:fold] if isinstance(fold, int) and not isinstance(fold, bool) and fold > 0 else items


def is_finding(section: dict) -> bool:
    """A section that is a finding in its own right: a picture or a table
    whose title is the claim and whose data says what kind it is."""
    return section["block"] != FINDINGS and section["data"].get("kind") in FINDING_KINDS


def is_own(section: dict) -> bool:
    """A section that is the report's own page, drawn in a frame: its layout
    names a page (``src``) instead of a catalogue block."""
    return bool(section["layout"].get("src") or section["spec"].get("src"))


def kind(block: str) -> str:
    if block in VISUAL:
        return "visual"
    if block in TEXT:
        return "text"
    return "numbers" if block in NUMBERS else "unknown"


def _items(section: dict) -> list:
    items = section["data"].get("items")
    return items if isinstance(items, list) else []


def words(text: str) -> int:
    return len(re.findall(r"\S+", text or ""))


# -- each rule ------------------------------------------------------------------------


def states_a_claim(title: str) -> bool:
    """A title with a verb says something; "Organic clicks" names a topic."""
    found = [w.lower().strip("'’-") for w in _WORD.findall(title)]
    if len(found) < 3:
        return False
    def verb(n: int, w: str) -> bool:
        if w in _EITHER:
            return 0 < n < len(found) - 1 and found[n + 1] not in _PREPOSITIONS
        return w in _VERBS or (len(w) > 4 and w.endswith("ed") and w not in _NOT_VERBS)

    return any(verb(n, w) for n, w in enumerate(found))


def can_highlight(block: str) -> bool:
    """Whether Duct's catalogue lets this block mark one point. Read from the
    catalogue, so the rule starts the day the field ships."""
    from agents.artifacts.runtime import CATALOGUE

    return "highlight" in str((CATALOGUE.get(block) or {}).get("shape", ""))


def _highlights(section: dict) -> list[str]:
    """What a section marks, as words to look for in its title."""
    found = section["data"].get("highlight", section["spec"].get("highlight"))
    out = []
    for item in found if isinstance(found, list) else [found] if found else []:
        if isinstance(item, dict):
            item = next((item[k] for k in ("label", "name", "date", "x", "at") if item.get(k)), "")
        if item not in (None, ""):
            out.append(str(item))
    return out


def names(title: str, mark: str) -> bool:
    """Does the title name the marked point? A date may be written any way."""
    title = title.lower()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", mark):
        from datetime import date

        d = date.fromisoformat(mark)
        return any(form in title for form in (
            f"{d.day} {d:%B}".lower(), f"{d.day} {d:%b}".lower(), f"{d:%B} {d.day}".lower(), f"{d:%b} {d.day}".lower()))
    if mark.lower() in title:
        return True
    wanted = [w for w in _WORD.findall(mark.lower()) if len(w) > 2]
    return bool(wanted) and all(w in title for w in wanted)


#: How a title names a chart's newest point without its date.
_RECENT = re.compile(r"\b(?:now|today|latest|this (?:week|month)|last (?:week|month)|lately|recently)\b", re.I)


def _names_last(section: dict) -> bool:
    """A Chart may mark ``"last"``: its newest point. Its title names that by
    the point's date or by a word for now."""
    points = [p for p in section["data"].get("points") or [] if isinstance(p, dict) and p.get("date")]
    return bool(_RECENT.search(section["title"])) or bool(points and names(section["title"], str(points[-1]["date"])[:10]))


def bare_numbers(text: str) -> list[str]:
    """Numbers with nothing beside them to compare against: a heuristic. A
    share, a multiple and a number near "vs", "from", "of", "target" or the
    like has its comparison; a year or a day of a month is not a figure."""
    bare = []
    for hit in _NUMBER.finditer(text or ""):
        number = hit.group().strip()
        if re.fullmatch(r"(?:19|20)\d\d", number) or re.search(r"[%×x]$", number):
            continue
        before, after = text[:hit.start()].split()[-WINDOW_WORDS:], text[hit.end():].split()[:WINDOW_WORDS]
        if _MONTH.search(" ".join(before[-1:] + after[:1])):
            continue
        if not _COMPARED.search(" ".join([*before, number, *after])):
            bare.append(number)
    return bare


def _page_says(page: dict) -> dict:
    """The laptop's reading of the page, where the counts are taken."""
    return page.get("1440") or {}


def measure_report(title: str, run: dict, parts: list[dict], page: dict | None = None) -> list[Measure]:
    """Every rule, for one report. ``parts`` are its sections as the layout
    declares them; ``page`` is what the camera read off the drawn page, by
    width (``story`` in ``scripts/shots/board.mjs``).

    The layout settles a rule when every section is a block this file knows.
    A section that is the report's own page (a frame) or a block it has never
    heard of leaves the rule to the page, and with no page it is not measured.
    """
    page = page or {}
    seen = _page_says(page)
    out: list[Measure] = []

    def add(rule: str, ok: bool | None, why: str, decides: bool = True) -> None:
        out.append(Measure(rule, title, ok, why, decides))

    known = bool(parts) and all(kind(s["block"]) != "unknown" and not is_own(s) for s in parts)

    verdict = str(run.get("verdict") or "") or str(seen.get("headline_text") or "")
    if verdict:
        n = words(verdict)
        add("headline_words", n <= HEADLINE_WORDS, f"the verdict is {n} words; {HEADLINE_WORDS} at most")
    else:
        add("headline_words", None, "not measured: no verdict in the data, and no headline found on the page")

    lines = {w: (page.get(w) or {}).get("headline_lines") for w in WIDTHS}
    if any(v is None for v in lines.values()):
        add("headline_lines", None, "not measured: the page was not drawn, or its verdict was not found on it")
    else:
        said = " and ".join(f"{lines[w]} line{'s' * (lines[w] != 1)} at {w}" for w in WIDTHS)
        add("headline_lines", all(v <= HEADLINE_LINES for v in lines.values()),
            f"the verdict runs {said}; {HEADLINE_LINES} at most")

    first = parts[0] if parts else None
    if first and kind(first["block"]) != "unknown" and not is_own(first):
        role = kind(first["block"])
        add("first_visual", role == "visual",
            f"the first section after the summary is a {first['block']} (“{first['title']}”), "
            + ("a picture" if role == "visual" else f"{role}, not a picture that proves the verdict"))
    elif "visual_on_first_screen" in seen:
        add("first_visual", bool(seen["visual_on_first_screen"]),
            "on the page, a picture is on the first screen at 1440" if seen["visual_on_first_screen"]
            else "on the page, nothing on the first screen at 1440 is a picture (no chart, bars or image)")
    elif not parts:
        add("first_visual", False, "nothing follows the summary: no picture proves the verdict")
    else:
        add("first_visual", None, f"the first section is {'its own page' if is_own(first) else 'a ' + first['block']}, "
                                  "and the page was not drawn to look")

    def count(n_shown: int, n_all: int, what: str) -> str:
        folded = f" ({n_all - n_shown} more folded)" if n_all > n_shown else ""
        return f"{n_shown} {what} on show{folded}; {ON_SHOW} at most"

    if known:
        listed = [i for s in parts if s["block"] == FINDINGS for i in _items(s)]
        pictured = [s for s in parts if is_finding(s)]
        findings = [i for s in parts if s["block"] == FINDINGS for i in on_show(s)] + [{"title": s["title"]} for s in pictured]
        titles = [str(i.get("title") or "") for i in findings if isinstance(i, dict)]
        actions = [i for s in parts if s["block"] == ACTIONS for i in _items(s)]
        acts = [i for s in parts if s["block"] == ACTIONS for i in on_show(s)]
        add("findings_shown", len(findings) <= ON_SHOW, count(len(findings), len(listed) + len(pictured), "findings"))
        add("actions_shown", len(acts) <= ON_SHOW, count(len(acts), len(actions), "actions"))
        n_findings: int | None = len(findings)
    else:
        n_findings, titles = None, []
        for rule, key in (("findings_shown", "findings"), ("actions_shown", "actions")):
            found = seen.get(key)
            if not found:
                add(rule, None, f"not measured: no {key} marked or under a heading that names them, on a page drawn")
                continue
            add(rule, found["shown"] <= ON_SHOW, f"{count(found['shown'], found['shown'], key)} (on the page)")
            if key == "findings":
                n_findings, titles = found["shown"], list(found.get("titles") or [])[:ON_SHOW]

    if known:
        visuals = [s for s in parts if kind(s["block"]) == "visual"]
        text = [s for s in parts if kind(s["block"]) == "text"]
        named = ", ".join(s["block"] for s in visuals) or "none"
        if n_findings:
            need = min(n_findings, ON_SHOW)
            add("visual_per_finding", len(visuals) >= need,
                f"{len(visuals)} picture{'s' * (len(visuals) != 1)} ({named}) for {need} findings on show; one each")
        elif text:
            need = math.ceil(len(text) / 2)
            add("visual_per_finding", len(visuals) >= need,
                f"no findings, so a picture per two text sections: {len(visuals)} ({named}) for {len(text)}")
        else:
            add("visual_per_finding", True, "nothing in text to illustrate")
    elif n_findings is not None and "visuals" in seen:
        need = min(n_findings, ON_SHOW)
        add("visual_per_finding", seen["visuals"] >= need,
            f"{seen['visuals']} picture(s) on the page for {need} findings on show; one each")
    else:
        add("visual_per_finding", None, "not measured: the findings or the pictures could not be counted")

    faults, unmarked, checked = [], [], 0
    for s in (s for s in parts if s["block"] in CHARTS):
        checked += 1
        if not states_a_claim(s["title"]):
            faults.append(f"“{s['title']}” names a topic, not its point")
        if not can_highlight(s["block"]):
            unmarked.append(s["block"])
            continue
        marks = _highlights(s)
        if not marks:
            faults.append(f"“{s['title']}” marks no point")
        elif not any(names(s["title"], m) or (m == "last" and _names_last(s)) for m in marks):
            faults.append(f"“{s['title']}” marks {', '.join(marks)}, which its title does not name")
    if not known:
        # A chart on the page is held to its title; to its mark only when the page marks one.
        for chart in seen.get("charts") or []:
            checked += 1
            if not states_a_claim(chart.get("title") or ""):
                faults.append(f"“{chart.get('title')}” (on the page) names a topic, not its point")
            elif chart.get("highlight") and not names(chart["title"], chart["highlight"]):
                faults.append(f"“{chart['title']}” (on the page) marks {chart['highlight']}, which its title does not name")
    if not checked:
        add("chart_claims", True, "no charts")
    else:
        later = f" ({', '.join(sorted(set(unmarked)))} cannot mark a point yet, so no highlight was asked for)" if unmarked else ""
        add("chart_claims", not faults, ("; ".join(faults) or f"{checked} chart title(s) state their point") + later)

    out += readability(title, page)

    lines_read = [("the verdict", verdict), *((f"the finding “{t}”", t) for t in titles)]
    bare = [f"{where}: {', '.join(found)}" for where, line in lines_read if (found := bare_numbers(line))]
    add("numbers_compared", not bare,
        ("numbers with nothing to compare them with, in " + "; ".join(bare)) if bare
        else "every number in the verdict and finding titles has a comparison beside it", decides=False)
    return out


def readability(title: str, page: dict | None) -> list[Measure]:
    """The rules any drawn page is held to, report or brief: what the camera
    measured, each fault with its measurement. Nothing here asks a model."""
    page = page or {}
    out: list[Measure] = []

    def add(rule: str, ok: bool | None, why: str, decides: bool = True) -> None:
        out.append(Measure(rule, title, ok, why, decides))

    for w in WIDTHS:
        shown_words = (page.get(w) or {}).get("words_above_fold")
        decides = w == FOLD_DECIDES
        if shown_words is None:
            add("words_above_fold", None, f"not measured at {w}: the page was not drawn", decides=decides)
        else:
            add("words_above_fold", shown_words <= FOLD_WORDS[w],
                f"{shown_words} words on the first screen at {w}; {FOLD_WORDS[w]} at most", decides=decides)

    read = {w: page.get(w) or {} for w in WIDTHS}
    if any("clipped" in read[w] for w in WIDTHS):
        cut = [f"{c} (at {w})" for w in WIDTHS for c in read[w].get("clipped") or []]
        add("nothing_clipped", not cut, "; ".join(cut[:6]) + (f"; and {len(cut) - 6} more" if len(cut) > 6 else "")
            if cut else "no text cut off or spilling at 390 or 1440")
    else:
        add("nothing_clipped", None, "not measured: the page was not drawn")

    wide = page.get(FOLD_DECIDES) or {}
    if height := wide.get("page_height"):
        screens = height / SCREEN_PX
        add("page_length", screens <= MAX_SCREENS,
            f"the page is {height:,} px tall at 1440, {screens:.1f} screens of {SCREEN_PX}; {MAX_SCREENS} at most")
    else:
        add("page_length", None, "not measured: the page was not drawn")

    if "chart_forms" in wide:
        forms = list(wide.get("chart_forms") or [])
        again = {form: n for form in forms if (n := forms.count(form)) >= REPEATS}
        faults = ([f"{len(forms)} charts; {MAX_CHARTS} at most"] if len(forms) > MAX_CHARTS else []) + [
            f"{form} drawn {n} times" for form, n in again.items()]
        add("chart_count", not faults, "; ".join(faults) if faults else f"{len(forms)} chart(s), no form repeated {REPEATS} times")
    else:
        add("chart_count", None, "not measured: the page was not drawn")

    if "repeated_figures" in wide:
        repeated = list(wide.get("repeated_figures") or [])
        add("figures_repeated", not repeated,
            "; ".join(f"{r['figure']} written {r['times']} times" for r in repeated) if repeated
            else f"no figure written {REPEATS} times or more")
    else:
        add("figures_repeated", None, "not measured: the page was not drawn")
    return out


# -- over a run --------------------------------------------------------------------------


def is_piece(artifact: dict) -> bool:
    """A landing page, a deck or an app's screens (``meta.artboard``): it has
    no verdict, findings or reading budget to be held to."""
    return bool((artifact.get("meta") or {}).get("artboard"))


def designed(artifact: dict) -> bool:
    """A report the agent designed: sections, its own page, or both. A
    report Duct ships keeps its layout in the app, and is not held to these."""
    from agents.artifacts.runtime import RUNTIME_ARTIFACT_ID

    meta = artifact.get("meta") or {}
    if is_piece(artifact):
        return False
    return bool(meta.get("layout") or meta.get("page")) or meta.get("artifact_id") == RUNTIME_ARTIFACT_ID


def reports(data: dict) -> list[tuple[dict, dict, list[dict]]]:
    """Each designed report the run left, newest version, with its data and sections."""
    found = []
    for artifact in latest(data.get("artifacts") or []).values():
        if not is_run(artifact) or not designed(artifact):
            continue
        if (run := _run(artifact)) is not None:
            found.append((artifact, run, sections(artifact, run)))
    return found


def measure(data: dict) -> list[Measure]:
    """Every rule for every designed report in a run's bundle. What the camera
    measured is in ``data["screen"]["story"]``, by document name."""
    from tests.eval.qa.pictures import name_of

    page = (data.get("screen") or {}).get("story") or {}
    found = reports(data)
    out = [
        m for artifact, run, parts in found
        for m in measure_report(artifact.get("title") or run.get("title") or "the report", run, parts,
                                page.get(name_of(artifact)))
    ]
    # Every other page the camera drew, a brief or a report Duct ships, is
    # held to readability alone.
    held = {name_of(artifact) for artifact, _, _ in found}
    for artifact in latest(data.get("artifacts") or []).values():
        name = name_of(artifact)
        if name not in held and page.get(name):
            read = readability(artifact.get("title") or "the page", page[name])
            # Text cut off is wrong on anything; the rest are a report's rules.
            out += [m for m in read if m.rule == "nothing_clipped"] if is_piece(artifact) else read
    return out


def broken(measures: list[Measure]) -> list[str]:
    """The rules that fail the run, as the review's first lines say them."""
    return [f"the report “{m.document}”: {m.why}" for m in measures if m.decides and m.ok is False]


def off(measures: list[Measure]) -> bool:
    """Is any measure broken or flagged? Lets a storyteller's no fail the run."""
    return any(m.ok is False for m in measures)


def as_text(measures: list[Measure], verdicts: dict[str, str]) -> str:
    """The piece the storyteller cites: each report's own verdict, then each
    measure on a line of its own."""
    lines = []
    for document in dict.fromkeys(m.document for m in measures):
        lines += [f"The report “{document}”", f"Its own verdict: {verdicts.get(document, '')}"]
        lines += [f"- {m.rule} ({m.mark}): {m.why}" for m in measures if m.document == document]
    return "\n".join(lines)


def verdicts(data: dict) -> dict[str, str]:
    return {(a.get("title") or run.get("title") or "the report"): str(run.get("verdict") or "")
            for a, run, _ in reports(data)}


def as_dicts(measures: list[Measure]) -> list[dict[str, Any]]:
    return [asdict(m) for m in measures]
