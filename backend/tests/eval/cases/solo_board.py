"""Solo's board as a person left it: six frames from three weeks' work, for the
jobs that ask whether Duct builds on what is already there (#812).

Two frames rest on others and do not say so in their titles or their one line:
next month's budget rests on the cap, and the cap on the cost per sign-up, so
as the board draws under each (``artifact_store.board_links``). Two others (the blog, the invoice template)
rest on none of it.

Every figure is the world's own (``SoloWorld``), or a sum of them, so a frame
and a fresh pull agree. The links are stored as the agent's own would be.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import timedelta
from typing import Any
from uuid import UUID

from agents.artifacts.runtime import build_report

#: What the capped campaign may spend a day, in the decision frame and the budget.
CAP_EUR_A_DAY = 60
TARGET_EUR = 12

DATA, COST, CAP, BUDGET, BLOG, PLAN, INVOICE = "data", "cost", "cap", "budget", "blog", "plan", "invoice"


@dataclass(frozen=True)
class Frame:
    key: str
    title: str
    builds_on: tuple[str, ...] = ()


@dataclass(frozen=True)
class Board:
    """A board to start a job from: its frames in the order they arrived, and
    what each report says (its sections and run), off the world's figures."""

    frames: tuple[Frame, ...]
    reports: Callable[[Any], dict[str, tuple[list[dict], dict]]]


#: In the order they arrived. A frame is told apart by its title everywhere a
#: person or the judge reads it.
FRAMES = (
    Frame(DATA, "campaigns-last-30-days.csv"),
    Frame(COST, "What does a sign-up cost in each campaign?", (DATA,)),
    Frame(BLOG, "Why did the blog bring fewer visits?"),
    Frame(CAP, "Should we keep paying for Performance Max?", (COST,)),
    Frame(INVOICE, "Is the invoice template worth more work?"),
    Frame(BUDGET, "Next month's ad budget", (CAP,)),
    Frame(PLAN, "The plan for the next two weeks", (CAP, BLOG)),
)


def _rows(world: Any) -> dict:
    """The world's own figures the frames quote."""
    def days(start: int, end: int) -> tuple[str, str]:
        return (world.today - timedelta(days=start)).isoformat(), (world.today - timedelta(days=end)).isoformat()

    ads = {r["campaign_id"]: r for r in world.campaign_performance(*days(30, 1))["rows"]}
    pages = world.gsc("gsc_page_performance", "page")
    now, was = ({r["page"].split(".app", 1)[1]: r for r in pages(*days(*w))["rows"]} for w in ((14, 1), (28, 15)))
    return {
        "pmax": ads["20115"], "brand": ads["20114"], "window": dict(zip(("from", "to"), days(30, 1))),
        "guide": (was["/blog/freelance-tax-guide"], now["/blog/freelance-tax-guide"]),
        "invoice": now["/blog/invoice-template"], "weeks": dict(zip(("from", "to"), days(14, 1))),
    }


def budget_eur(world: Any) -> int:
    """Next month's ads as the budget frame says: brand as it is, and the cap."""
    return round(_rows(world)["brand"]["spend"]) + CAP_EUR_A_DAY * 30


def _reports(world: Any) -> dict[str, tuple[list[dict], dict]]:
    """Each report's sections and run, by frame."""
    w = _rows(world)
    pmax, brand, (was, now), invoice = w["pmax"], w["brand"], w["guide"], w["invoice"]
    ads, search = [{"id": "google_ads", "status": "read"}], [{"id": "gsc", "status": "read"}]
    cost = [{"campaign": "Performance Max", "spend": round(pmax["spend"]), "signups": round(pmax["conversions"]), "each": pmax["cost_per_conversion"]},
            {"campaign": "Brand search", "spend": round(brand["spend"]), "signups": round(brand["conversions"]), "each": brand["cost_per_conversion"]}]
    lost = was["clicks"] - now["clicks"]
    do = lambda *items: {"items": [{"title": t, "detail": d} for t, d in items]}  # noqa: E731
    actions = [{"id": "actions", "block": "ActionList", "title": "What to do"}]
    return {
        COST: (
            [{"id": "campaigns", "block": "Table", "title": "Cost of a sign-up", "columns": [
                {"field": "campaign", "title": "Campaign", "format": "text"}, {"field": "spend", "title": "Spend, €", "format": "number"},
                {"field": "signups", "title": "Sign-ups", "format": "number"}, {"field": "each", "title": "€ a sign-up", "format": "decimal"}]}],
            {"verdict": f"Performance Max costs €{pmax['cost_per_conversion']} a sign-up, brand search €{brand['cost_per_conversion']}.",
             "window": w["window"], "sources": ads, "campaigns": {"rows": cost}},
        ),
        BLOG: (
            [{"id": "guide", "block": "KpiStrip", "title": "The freelance tax guide"}, *actions],
            {"verdict": "The freelance tax guide slipped in Google; the rest held.", "window": w["weeks"], "sources": search,
             "guide": {"items": [
                 {"label": "Position", "value": f"{now['avg_position']}", "delta": f"was {was['avg_position']}", "tone": "bad"},
                 {"label": "Clicks in two weeks", "value": f"{now['clicks']:,}", "delta": f"{lost:,} fewer than the two before", "tone": "bad"}]},
             "actions": do(("Update the guide for the new tax year", "Its queries still get the same searches."))},
        ),
        CAP: (
            actions,
            {"verdict": f"Cap Performance Max at €{CAP_EUR_A_DAY} a day.", "window": w["window"], "sources": ads,
             "takeaway": f"At €{pmax['cost_per_conversion']} a sign-up it is over the €{TARGET_EUR} target; brand search is under it.",
             "actions": do((f"Set the daily budget to €{CAP_EUR_A_DAY}", f"It spends about €{pmax['spend'] / 30:.0f} a day now."),
                           ("Check the cost again in two weeks", f"Lift the cap if a sign-up costs €{TARGET_EUR} or less."))},
        ),
        INVOICE: (
            actions,
            {"verdict": "Leave the invoice template as it is.", "window": w["weeks"], "sources": search,
             "takeaway": f"It holds position {invoice['avg_position']} and its clicks are steady.",
             "actions": do(("Look again in January", "Nothing about it has moved."))},
        ),
        BUDGET: (
            [{"id": "lines", "block": "BarList", "title": "Where it goes"}],
            {"verdict": f"Plan €{budget_eur(world):,} for ads next month.", "window": w["window"], "sources": ads,
             "lines": {"unit": "€", "items": [{"label": "Performance Max", "value": CAP_EUR_A_DAY * 30}, {"label": "Brand search", "value": round(brand["spend"])}]}},
        ),
        PLAN: (
            actions,
            {"verdict": "Two things to do, the ads first.", "window": w["window"], "sources": [*ads, *search],
             "actions": do((f"Set Performance Max to €{CAP_EUR_A_DAY} a day", "Week one."), ("Update the freelance tax guide", "Week two: the new tax year's dates and thresholds."))},
        ),
    }


SMALL = Board(FRAMES, _reports)


def seed(world: Any, board: Board = SMALL, *, project_id: UUID, user_id: UUID, conversation_id: UUID) -> dict[str, str]:
    """Put the frames on the conversation's board, through the product's own
    store. Returns each frame's title by its artifact id."""
    from sqlmodel import Session

    from db.session import get_engine
    from service.artifact_store import FILE_ATTACHED, store_designed_report, store_file

    w, reports = _rows(world), board.reports(world)
    csv = "campaign,spend_eur,signups\n" + "".join(
        f"{name},{r['spend']},{r['conversions']}\n" for name, r in (("Performance Max", w["pmax"]), ("Brand search", w["brand"])))
    groups: dict[str, str] = {}
    titles: dict[str, str] = {}
    for frame in board.frames:
        if frame.key == DATA:
            row = store_file(project_id=project_id, user_id=user_id, conversation_id=conversation_id, agent_type="insights",
                             name=frame.title, content_type="text/csv", data=csv.encode(), source=FILE_ATTACHED)
        else:
            sections, run = reports[frame.key]
            built, problems = build_report(frame.title, sections, run, story=True)
            if problems:
                raise ValueError(f"{frame.key}: {problems}")
            with Session(get_engine()) as db:
                row = store_designed_report(
                    db, project_id=project_id, user_id=user_id, agent_type="insights", title=frame.title, built=built,
                    conversation_id=conversation_id, builds_on=[groups[k] for k in frame.builds_on])
        groups[frame.key] = str(row.group_id)
        # Its own id and its group's: the board and a link name the second.
        titles[str(row.id)] = titles[groups[frame.key]] = frame.title
    return titles


def for_the_judge(world: Any, board: Board = SMALL) -> str:
    """The board as it stood before the run, the same words in every arm: what
    each frame says and what it truly rests on."""
    reports = board.reports(world)
    titles = {f.key: f.title for f in board.frames}
    return "\n".join([
        "Already on the board before this request (not made by this run), and what each rests on:",
        *(f"- {f.title}. " + (f"It rests on: {'; '.join(titles[k] for k in f.builds_on)}." if f.builds_on else "It rests on no other frame.")
          + (f" It says: {_said(reports[f.key][1])}" if f.key in reports else " The rows the person attached.")
          for f in board.frames),
    ])


def named_in(answer: str, titles: dict[str, str], wanted: Sequence[str]) -> list[str]:
    """Which of the ``wanted`` frames an answer names: by title, or by a link
    to it. ``titles`` is what ``seed`` returned."""
    said = answer.lower()
    return [t for t in wanted if t.lower() in said or any(i in said for i, title in titles.items() if title == t)]


def _said(run: dict) -> str:
    """A frame's words for the judge: all of them. Shown the verdict alone, it
    failed runs for a plan that "does not mention the guide" (2026-12-15)."""
    import json

    return json.dumps({k: v for k, v in run.items() if k not in ("window", "sources")}, ensure_ascii=False)


__all__ = ["CAP_EUR_A_DAY", "FRAMES", "SMALL", "Board", "Frame", "budget_eur", "for_the_judge", "named_in", "seed"]
