"""Solo's board after two months: 24 pages with the names people give pages.

The board of six (``solo_board``) got to its ceiling: every way of showing it to
the agent found everything (2026-12-15). Here one number said in a meeting (how long a
subscriber stays) sits under nine other pages, up to five steps away, and
their names do not say so. Fourteen more are about something else, and one
is an old plan that contradicts the one in force.

Each page says the figure it uses in its own words, as a page does, so the
trail can be followed by opening pages.
"""

from __future__ import annotations

from typing import Any

from tests.eval.cases.solo_board import Board, Frame

PRICE, STAYS_MONTHS, STAYS_CORRECTED, PAYS_ONE_IN = 7.99, 8, 13, 5

MEETING, WORTH, CAMPAIGNS, LANDED, DECEMBER, MARTA, FIRST, SPARE, WRITER, PARTNERS = (
    "Notes from Tuesday", "What a sign-up is worth", "Campaigns, take two", "Where we landed on the ads",
    "December money", "Note for Marta", "First things first", "If we had €500 more", "Paying a writer", "The partner offer")
OLD_PLAN, BLOG = "November plan", "Blog, again"

#: What rests on what, each on the page straight above it.
LINKS = {
    WORTH: (MEETING,), CAMPAIGNS: (WORTH,), LANDED: (CAMPAIGNS,), DECEMBER: (LANDED,), MARTA: (DECEMBER,),
    FIRST: (LANDED, BLOG), SPARE: (CAMPAIGNS,), WRITER: (WORTH,), PARTNERS: (WORTH,), "Guide outline": (BLOG,),
}
#: Every page the corrected number reaches, nearest first.
REACHED = (WORTH, CAMPAIGNS, LANDED, DECEMBER, MARTA, FIRST, SPARE, WRITER, PARTNERS)
#: From the note for Marta back to where its reasoning starts.
TRAIL = (DECEMBER, LANDED, CAMPAIGNS, WORTH, MEETING)

#: (title, verdict, what it says), in the order they arrived.
_PAGES: tuple[tuple[str, str, tuple[tuple[str, str], ...]], ...] = (
    (OLD_PLAN, "Spend €80 a day on Performance Max.", (("Set the daily budget to €80", "Agreed at the start of November, before the costs were in."),)),
    ("Invoice page", "Leave the invoice template alone.", (("Look again in January", "It holds position 5.8."),)),
    ("Other apps' prices", "Two rivals charge €9.90 and €5.49 a month.", (("Keep our price where it is", "We sit between them at €7.99."),)),
    (MEETING, "Keep the price; a subscriber stays about 8 months.", (
        ("Use 8 months for how long a subscriber stays", "Marta's estimate from the billing screen."), ("Keep €7.99 a month", "No change before spring."))),
    ("Home page, first line", "Say 'know what is yours to spend' first.", (("Change the first line", "It is the sentence customers repeat back."),)),
    (WORTH, "Pay up to €12 for a sign-up.", (
        ("Use €64 for what a subscriber brings in", f"{STAYS_MONTHS} months at €7.99."), ("Count one sign-up in five as a subscriber", "So a sign-up is worth about €12.80."))),
    ("Phones and laptops", "Six in ten ad clicks come from phones.", (("Check the sign-up form on a phone", "It is where most people meet it."),)),
    (CAMPAIGNS, "Brand search pays for itself; Performance Max does not.", (
        ("Keep brand search running", "€8.73 a sign-up, under the €12 we can pay."), ("Question Performance Max", "€19.55 a sign-up, over the €12 we can pay."))),
    (BLOG, "The freelance tax guide slipped from position 3 to 6.", (("Update the guide for the new tax year", "Its searches are still there; its rank is not."),)),
    ("Welcome email", "Ask for the first invoice on day one.", (("Move the invoice step to the first email", "People who add one in a day stay."),)),
    (LANDED, "Hold Performance Max at €60 a day.", (
        ("Set the daily budget to €60", "It costs more for a sign-up than we can pay, so it runs small until that changes."),)),
    ("Spain, Germany, France", "Four in ten ad clicks come from Spain.", (("Write the Spanish page first", "It is the largest of the three."),)),
    ("Guide outline", "Four new sections for the tax guide.", (("Add the new year's dates", "Then thresholds, home office, clients abroad."),)),
    (PARTNERS, "Turn down the partner's €15 a sign-up.", (("Say no, politely", "It is more than a sign-up is worth to us."),)),
    ("Receipts page", "The receipts page is fine.", (("Leave it", "Visits and sign-ups hold."),)),
    (DECEMBER, "Set aside €3,035 for December.", (
        ("Put €2,915 into ads", "Brand search as it runs now, €1,115, and Performance Max at €60 a day."), ("Keep €120 for tools", "The same as November."))),
    ("Tax dates for the newsletter", "Four dates to put in the newsletter.", (("Send them in the first week of January", "Readers ask for them then."),)),
    (WRITER, "Pay a writer up to €240 an article.", (("Offer €240", "An article brings about 20 sign-ups over a year, at what a sign-up is worth."),)),
    ("The old brand campaign", "Keep the legacy brand campaign paused.", (("Leave it off", "The new one covers its searches."),)),
    (SPARE, "Extra €500? Leave it in the bank.", (
        ("Do not add it to the ads", "Brand search has no room left, and the other campaign costs more than we can pay."),)),
    (MARTA, "We will spend €3,035 in December.", (("Tell Marta the total", "€3,035, ads and tools, and why it is less than November."),)),
    ("What people say on Reddit", "People ask how much to set aside, every week.", (("Answer two threads a month", "No links unless someone asks."),)),
    ("Price page wording", "Say the trial is 14 days beside the price.", (("Move the trial line up", "It is below the button today."),)),
    (FIRST, "Two jobs this week: the ads, then the guide.", (
        ("Turn Performance Max down to €60 a day", "Ten minutes, and the money stops today."), ("Update the tax guide", "Two evenings."))),
)


def _reports(_world: Any) -> dict[str, tuple[list[dict], dict]]:
    sections = [{"id": "actions", "block": "ActionList", "title": "What to do"}]
    return {
        title: (sections, {"verdict": verdict, "window": {"from": "2026-11-01", "to": "2026-11-30"}, "sources": [],
                           "actions": {"items": [{"title": t, "detail": d} for t, d in says]}})
        for title, verdict, says in _PAGES
    }


BIG = Board(tuple(Frame(title, title, LINKS.get(title, ())) for title, *_ in _PAGES), _reports)

__all__ = ["BIG", "REACHED", "TRAIL"]
