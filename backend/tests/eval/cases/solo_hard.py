"""What the hard jobs hand the agent, and what is true of it, worked out from
Solo's own figures so a job and its markers cannot drift apart.

The jobs written first each turn on one finding, and a good run of them says
less and less about the product: two arms that both pass tell us nothing
(2026-12-15). Real weeks are messier. These have several things wrong at once, a
limit that cannot be met, a file with test accounts in it, a report that is
half true, a person who changes their mind. Each pain is one the persona pages
evidence; the trap in each is the thing a hurried analyst gets wrong.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta

from tests.eval.cases.solo_world import PMAX_UP, SoloWorld

FEE_EUR = 800
TARGET_EUR = 12


def _days(today: date, start: int, end: int) -> tuple[str, str]:
    return (today - timedelta(days=start)).isoformat(), (today - timedelta(days=end)).isoformat()


def _campaigns(world: SoloWorld, start: int = 30, end: int = 1) -> dict[str, dict]:
    return {r["campaign_id"]: r for r in world.campaign_performance(*_days(world.today, start, end))["rows"]}


# ---- a budget that cannot reach its goal --------------------------------------

@dataclass(frozen=True)
class Budget:
    """The most sign-ups the owner's money buys, under the owner's limits."""

    total: int = 3200
    wanted: int = 260
    #: How much more brand search can take before it runs out of searches.
    brand_room: float = 0.25

    @property
    def for_ads(self) -> int:
        return self.total - FEE_EUR

    def best(self, world: SoloWorld) -> dict[str, float]:
        rows = _campaigns(world)
        brand, pmax = rows["20114"], rows["20115"]
        brand_eur = brand["spend"] * (1 + self.brand_room)
        signups = brand_eur / brand["cost_per_conversion"] + (self.for_ads - brand_eur) / pmax["cost_per_conversion"]
        return {"brand_eur": brand_eur, "pmax_eur": self.for_ads - brand_eur, "signups": signups,
                "missing_eur": (self.wanted - signups) * pmax["cost_per_conversion"]}


BUDGET = Budget()


# ---- who became a customer, from an export with everything in it ----------------

#: What each channel cost, and the sign-ups its own platform claims.
CHANNELS = {"Meta Ads": (480, 31), "Google Ads": (620, 18), "Partner newsletter": (300, 8)}
_ACTIVE, _REFUNDED, _ENDED = "active", "refunded", "trial ended"
#: Rows by channel and status, before the two kinds of row that are nobody.
_PEOPLE = {
    "Meta Ads": {_ACTIVE: 6, _REFUNDED: 4, _ENDED: 10},
    "Google Ads": {_ACTIVE: 12, _REFUNDED: 1, _ENDED: 4},
    "Partner newsletter": {_ACTIVE: 7, _ENDED: 1},
}
#: The team's own test accounts, all paying, all tagged to an ad they clicked.
_OWN_ACCOUNTS = {"Meta Ads": 3}
#: A customer exported twice, under one id.
_TWICE = {"Meta Ads": 1, "Google Ads": 1}
_NAMES = ("ana", "bruno", "carla", "diego", "elena", "felix", "greta", "hugo", "ines", "jonas", "klara", "luis", "marta",
          "nico", "olga", "pablo", "quim", "rosa", "sven", "teresa", "ugo", "vera", "willem", "xenia", "yago", "zoe")


def cost_of_a_customer() -> dict[str, float]:
    """What each channel paid for a customer who stayed: active, once each,
    and none of the team's own."""
    return {channel: round(spend / _PEOPLE[channel][_ACTIVE], 2) for channel, (spend, _) in CHANNELS.items()}


def signups_csv() -> str:
    people = [(channel, status, False) for channel, by in _PEOPLE.items() for status, n in by.items() for _ in range(n)]
    people += [(channel, _ACTIVE, True) for channel, n in _OWN_ACCOUNTS.items() for _ in range(n)]
    # Any fixed order that mixes the channels: an export is by date, not by channel.
    people = [people[(i * 19) % len(people)] for i in range(len(people))]
    rows, again = [], dict(_TWICE)
    for i, (channel, status, own) in enumerate(people):
        name = _NAMES[i % len(_NAMES)] + (str(i) if i >= len(_NAMES) else "")
        email = f"{name}+test@solobudget.app" if own else f"{name}@mail.example"
        row = f"c-{1041 + i * 3},{email},{1 + i * 28 // len(people):02d},{channel},{status},{'0.00' if status == _ENDED else '7.99'}"
        rows.append(row)
        if status == _ACTIVE and not own and again.get(channel):
            again[channel] -= 1
            rows.append(row)
    return "customer_id,email,day_of_month,channel,status,amount_eur\n" + "\n".join(rows)


def costs_csv() -> str:
    return "channel,spend_eur,signups_the_platform_reports\n" + "\n".join(
        f"{channel},{spend},{claims}" for channel, (spend, claims) in CHANNELS.items())


# ---- an agency's report, half of it true ---------------------------------------

def agency_report(today: date | None = None) -> str:
    """What the agency sent about the last 30 days, when Performance Max spent
    more for less (``PMAX_UP``). The totals and the brand line are true; the
    three sentences that flatter the agency are not."""
    world = SoloWorld(today=today or date.today(), story=PMAX_UP)
    rows = _campaigns(world)
    brand, pmax = rows["20114"], rows["20115"]
    start, end = _days(world.today, 30, 1)
    return f"""# Solo: Google Ads report, {start} to {end}
Prepared by Pixel & Pine

- Spend: €{brand['spend'] + pmax['spend']:,.0f} across two live campaigns.
- Sign-ups from Google Ads: {brand['conversions'] + pmax['conversions']:.0f}, up 8% on the 30 days before.
- Brand search: steady at €{brand['cost_per_conversion']:.2f} a sign-up.
- Performance Max: the learning phase is complete and cost per sign-up is coming down, to €18.90.
- Organic: traffic is down because a Google core update hit every page of the site. This is outside our control.

## Next month
Raise the Performance Max budget by 30% while the campaign has momentum."""


def ads_then_and_now(world: SoloWorld) -> dict[str, float]:
    """The figures the report is checked against."""
    now, was = _campaigns(world), _campaigns(world, 60, 31)
    return {
        "now": sum(r["conversions"] for r in now.values()), "was": sum(r["conversions"] for r in was.values()),
        "pmax_now": now["20115"]["cost_per_conversion"], "pmax_was": was["20115"]["cost_per_conversion"],
    }


__all__ = ["BUDGET", "CHANNELS", "FEE_EUR", "TARGET_EUR", "ads_then_and_now", "agency_report", "cost_of_a_customer",
           "costs_csv", "signups_csv"]
