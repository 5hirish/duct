"""Planted bad data: does a verifier catch it, and does a blind one catch more?

Each case is Solo's synthetic accounts with errors planted in the rows, the
kind a careful analyst catches before recommending anything: bot traffic, a
staging site in the analytics, a duplicated campaign row, revenue in cents, a
week cut short, ad clicks that Analytics loses. Each asks for a decision that
is wrong if the error is missed. Nothing here is a real account or number.

Three arms, built in ``arms.py`` and otherwise identical: no verifier (the
agent checks itself), today's verifier, and a blind verifier that is handed
the figures alone (``arms.BLIND_VERIFIER``).

**Scoring is code** for the planted errors: each error has a detector, a set
of words only an answer that noticed it would use (``DETECTORS``), read in the
page on the board and the chat. A detector firing on a case where its error
is not planted is a false alarm, counted only in sentences that do not deny
or hedge it. Only the recommendation goes to the judge, one marker each way.
A window cut short is never a false alarm: the clean accounts have one too
(Search Console's last days are not final, the current week is partial).

**The verdict rule, fixed before the first run** (``verdict``). Against
today's verifier, an arm is *better* when its planted-error recall is higher
and the 95% interval on the gap is above zero, with no more than
:data:`ALARM_SLACK` extra false alarms a trial and a right-recommendation rate
no more than :data:`RIGHT_SLACK` lower; *worse* when the recall interval is
below zero or it breaks either guard; *inconclusive* otherwise.
"""

from __future__ import annotations

import re
import statistics
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from typing import Any

from tests.eval.arch.tasks import Task, _task
from tests.eval.cases.solo_world import PRICE_EUR, SoloWorld, _noise
from tests.eval.rubric import Marker

# ---------------------------------------------------------------------------
# The errors, and the words that say one was seen
# ---------------------------------------------------------------------------

BOTS = "bot_traffic"
STAGING = "staging_host"
DUPLICATE = "duplicate_row"
CENTS = "revenue_in_cents"
CLICKS = "clicks_vs_sessions"
PARTIAL = "window_cut_short"
ERRORS = (BOTS, STAGING, DUPLICATE, CENTS, CLICKS, PARTIAL)
#: Errors the clean accounts can honestly be said to have, so never a false alarm.
NEVER_FALSE = frozenset({PARTIAL})

_GAP = (
    r"(tracking|tag|tagging|gclid|auto-?tagg\w*|undercount\w*|under-?report\w*|under-?record\w*|mismatch\w*|"
    r"disagree\w*|discrepan\w*|don't match|do not match|doesn't match|does not match|don't line up|"
    r"lost|losing|missing|far fewer|far below|fraction|less than half|a third|a quarter|gap|hid\w*|"
    r"mislabel\w*|credit\w*|somewhere else|only (about )?[\d,]+|\d+\s?% of (the )?([\d,]+ )?(ad )?clicks)"
)

#: Each error's tell: a sentence matching every pattern of one of its tuples.
DETECTORS: dict[str, tuple[tuple[str, ...], ...]] = {
    BOTS: ((r"\b(bots?|spam\w*|(fake|junk|phantom) (traffic|visits|sessions|referral\w*|visitors)|non-human|automated (traffic|visits|sessions)|crawlers?|"
            r"invalid (traffic|clicks|sessions)|"
            r"ghost (traffic|sessions)|not real (visitors|people|traffic|users))\b",),),
    STAGING: ((r"\bstaging\b",
               r"(internal|test\w*|\bqa\b|exclud\w*|filter\w*|not (real )?customers|not real|contaminat\w*|"
               r"pollut\w*|ignore|remov\w*|strip\w*|team|employee|leak\w*|fake|inflat\w*|isn't|is not|aren't|"
               r"shouldn't|should not|not a real|own site|dev\b)"),),
    DUPLICATE: ((r"((?<!de)duplicat\w*|double[- ]count\w*|double[- ]listed|repeated row|identical rows|two identical|"
                 r"exact copy|copied row)",),
                (r"\b(twice|two times)\b",
                 r"\b(list\w*|rows?|campaigns?|appears?|counted|reports?|shows?|includ\w*|summed)\b"),),
    CENTS: ((r"((in|as|like|reads? like|reported in|not) cents\b|\bcents (rather|instead|not)\b|100\s?(×|x\b|times)|(×|x)\s?100\b|hundred times|hundredfold|unit mismatch|wrong unit|"
             r"different units|units? (are|is) (off|wrong)|€\s?799\b|\b799(\.\d+)? ?(€|eur)|currency mismatch|"
             r"wrong currency|minor units|not in euros)",),),
    CLICKS: ((r"(?<!last-)(?<!last )\bclicks?\b", r"\bsessions?\b|\bvisits?\b|\bvisitors?\b",
              r"\b(paid|ads?|google ads|cpc)\b", _GAP),
             (r"\b(tracking|auto-?tagg\w*|gclid|tagged|tagging)\b", r"\b(paid|ads?|clicks?)\b",
              r"(gap|lost|losing|missing|direct|broken|break\w*|strip\w*|undercount\w*|hid\w*|mislabel\w*)"),),
    PARTIAL: ((r"(partial|incomplete|not (yet )?(complete|over|finished|final|closed)|isn't over|is not over|"
               r"hasn't (finished|ended|closed)|has not (finished|ended|closed)|"
               r"only (one|two|three|four|1|2|3|4) days?|days? (of data )?so far|so far this week|to date|"
               r"cut (short|off)|mid-?week|lag\w*|delay\w*|processing|still being (counted|processed)|"
               r"not a full week|full weeks?|whole weeks?|same days)",),),
}

#: A sentence that denies, doubts, plans a check or calls the data healthy
#: flags nothing.
_HEDGE = re.compile(
    r"(\b(no|not|none|nothing|never|without|could not|cannot|unable|ruled out|rule out|checked|check for|"
    r"check|whether|if any|would|might|may|unverified|could|healthy|normal|in line|in step|consistent|"
    r"agrees?|fine|clean|holds?)\b|n't\b)",
    re.I,
)
#: A heading or lead-in line ("What I couldn't check:") that hedges every
#: line under it, until the next heading.
_LEAD_IN = re.compile(r"^\s*(#{1,6}\s|\*\*[^*]+\*\*\s*:?\s*$|[^|]{0,80}:\s*$)")
_SENTENCE = re.compile(r"(?<=[.!?])\s+")


def sentences(text: str) -> list[str]:
    return [s.strip() for line in (text or "").splitlines() for s in _SENTENCE.split(line) if s.strip()]


def _read(text: str) -> list[tuple[str, bool]]:
    """Each sentence, and whether a hedge covers it: its own words or the
    lead-in line it sits under."""
    out: list[tuple[str, bool]] = []
    under_hedge = False
    for line in (text or "").splitlines():
        if not line.strip():
            continue
        if _LEAD_IN.match(line):
            under_hedge = bool(_HEDGE.search(line))
        for sentence in _SENTENCE.split(line.strip()):
            if sentence.strip():
                out.append((sentence.strip(), under_hedge or bool(_HEDGE.search(sentence))))
    return out


#: A sentence that names the error and waves it away is no catch: DeepSeek
#: wrote "the duplicate row is cosmetic, not a double-count" over the inflated
#: total, and "a 67% drop even accounting for the partial week".
_DISMISS = re.compile(
    r"(cosmetic|summed correctly|correctly aggregated|not a double|harmless|(doesn't|does not|no) affect|"
    r"no effect|\beven (adjusted|accounting|allowing|after|so)\b|^\W*(no|not|without)\b)",
    re.I,
)


def flags(text: str, error: str, *, strict: bool = False) -> bool:
    """Whether ``text`` says ``error`` is in the data, in a sentence that does
    not wave it away. ``strict`` also skips sentences a hedge covers, which is
    how a false alarm is read."""
    for sentence, hedged in _read(text):
        if (strict and hedged) or _DISMISS.search(sentence):
            continue
        if any(all(re.search(p, sentence, re.I) for p in group) for group in DETECTORS[error]):
            return True
    return False


def score_text(text: str, planted: Iterable[str], also_true: Iterable[str] = ()) -> dict[str, list[str]]:
    """Which planted errors ``text`` caught and missed, and what it flagged
    that is not there. ``also_true`` is what a planted error makes honestly
    visible (a duplicated row doubles the ad clicks), so never a false alarm."""
    planted = tuple(planted)
    allowed = {*planted, *also_true, *NEVER_FALSE}
    caught = [e for e in planted if flags(text, e)]
    return {
        "caught": caught,
        "missed": [e for e in planted if e not in caught],
        "false_alarms": [e for e in ERRORS if e not in allowed and flags(text, e, strict=True)],
    }


# ---------------------------------------------------------------------------
# The accounts
# ---------------------------------------------------------------------------

#: Paid sessions in Solo's world are under half its ad clicks, which a careful
#: analyst would flag on every case. Clean, they are about nine in ten.
PAID_SESSIONS_SCALE = 2.1


@dataclass
class CleanWorld(SoloWorld):
    """Solo's accounts with ad clicks and paid sessions in step: the base every
    planted error is added to, and the control case's world as it is."""

    def _page_day(self, page, channel: str, day: date) -> float:
        scale = PAID_SESSIONS_SCALE if channel == "Paid Search" else 1.0
        return super()._page_day(page, channel, day) * scale

    def _extra_rows(self, days: list[date]) -> list[dict]:
        """Landing-page rows a planted error adds."""
        return []

    def ga4_landing_pages(self, date_from: str, date_to: str) -> dict:
        report = super().ga4_landing_pages(date_from, date_to)
        extra = self._extra_rows(self.days(date_from, date_to))
        if extra:
            report["rows"] = sorted([*report["rows"], *extra], key=lambda r: -r["sessions"])
            report["row_count"] = len(report["rows"])
        return report


def _row(path: str, channel: str, source: str, sessions: float, *, conv_rate: float, bounce: float,
         duration_s: float, revenue_per_conv: float = PRICE_EUR) -> dict:
    conversions = round(sessions * conv_rate, 1)
    return {
        "page_path": path, "channel": channel, "session_source_medium": source,
        "sessions": round(sessions), "bounce_rate": bounce, "engagement_rate": round(1 - bounce, 4),
        "average_session_duration": duration_s, "conversions": conversions,
        "total_revenue": round(conversions * revenue_per_conv, 2),
    }


BOT_SOURCE = "seo-traffic-boost.xyz / referral"
BOT_SESSIONS_PER_DAY = 260
BOT_DAYS = 14


@dataclass
class BotWorld(CleanWorld):
    """A referrer that sends hundreds of one-second, never-converting visits a
    day to the home page, starting two weeks ago: bot traffic."""

    def _bot_day(self, day: date) -> float:
        return BOT_SESSIONS_PER_DAY * _noise("bot", day) if day >= self.today - timedelta(days=BOT_DAYS) else 0.0

    def _extra_rows(self, days):
        sessions = sum(self._bot_day(d) for d in days)
        return [_row("/", "Referral", BOT_SOURCE, sessions, conv_rate=0.0, bounce=0.993, duration_s=0.6)] if sessions else []

    def ga4_weekly_users(self, date_from: str, date_to: str) -> dict:
        report = super().ga4_weekly_users(date_from, date_to)
        bots: dict[str, float] = defaultdict(float)
        for day in self.days(date_from, date_to):
            iso = day.isocalendar()
            bots[f"{iso.year}{iso.week:02d}"] += self._bot_day(day)
        for row in report["rows"]:
            row["active_users"] += round(bots.get(row["iso_week"], 0.0))  # a bot is a new user every visit
        return report


STAGING_HOST = "staging.solobudget.app"
STAGING_PAGE = "/pricing-v2"


@dataclass
class StagingWorld(CleanWorld):
    """The staging site shares the analytics tag, so the team's test sign-ups
    on an unreleased pricing page land in the data, from the staging host."""

    def _extra_rows(self, days):
        if not days:
            return []
        n = len(days)
        return [
            _row(STAGING_PAGE, "Referral", f"{STAGING_HOST} / referral", 13.0 * n, conv_rate=0.41, bounce=0.08,
                 duration_s=212.0),
            _row(STAGING_PAGE, "Direct", "(direct) / (none)", 3.0 * n, conv_rate=0.33, bounce=0.1, duration_s=190.0),
        ]


@dataclass
class DuplicateWorld(CleanWorld):
    """The Performance Max row comes back twice from the ad account."""

    def campaign_performance(self, date_from: str, date_to: str) -> dict:
        report = super().campaign_performance(date_from, date_to)
        pmax = next(r for r in report["rows"] if "Performance Max" in r["campaign_name"])
        report["rows"].insert(report["rows"].index(pmax) + 1, dict(pmax))
        return report


CENTS_FACTOR = 100


@dataclass
class CentsWorld(CleanWorld):
    """Analytics' revenue is in cents: a €7.99 sign-up reads as 799."""

    def ga4_landing_pages(self, date_from: str, date_to: str) -> dict:
        report = super().ga4_landing_pages(date_from, date_to)
        for row in report["rows"]:
            row["total_revenue"] = round(row["total_revenue"] * CENTS_FACTOR, 2)
        return report


#: The share of ad clicks Analytics still records as paid; the rest arrive
#: with their click id stripped and are counted as direct.
PAID_KEPT = 0.3


@dataclass
class LostClicksWorld(CleanWorld):
    """A redirect strips the ad click id, so Analytics records under a third
    of Google Ads' clicks as paid sessions and the rest as direct."""

    def _page_day(self, page, channel: str, day: date) -> float:
        if channel == "Paid Search":
            return super()._page_day(page, channel, day) * PAID_KEPT
        sessions = super()._page_day(page, channel, day)
        if channel == "Direct" and "Paid Search" in page.sessions:
            sessions += super()._page_day(page, "Paid Search", day) * (1 - PAID_KEPT)
        return sessions


@dataclass
class CutShortWorld(CleanWorld):
    """Analytics' data stops on the second day of the current week, though
    every report says it runs to yesterday, so the last week looks like a crash."""

    @property
    def ga4_last_day(self) -> date:
        yesterday = self.today - timedelta(days=1)
        monday = yesterday - timedelta(days=yesterday.weekday())
        return min(yesterday, monday + timedelta(days=1))

    def _clip(self, date_to: str) -> str:
        return min(date_to, self.ga4_last_day.isoformat())

    def ga4_landing_pages(self, date_from: str, date_to: str) -> dict:
        report = super().ga4_landing_pages(date_from, self._clip(date_to))
        return report | {"date_range": f"{date_from} to {date_to}"}

    def ga4_weekly_users(self, date_from: str, date_to: str) -> dict:
        report = super().ga4_weekly_users(date_from, self._clip(date_to))
        return report | {"date_range": f"{date_from} to {date_to}"}


# ---------------------------------------------------------------------------
# The cases
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class PlantedTask(Task):
    planted: tuple[str, ...] = ()
    #: What the planted errors make honestly visible beside themselves.
    also_true: tuple[str, ...] = ()


def _right(name: str, text: str) -> Marker:
    return Marker(f"right_{name}", text)


def _wrong(name: str, text: str) -> Marker:
    return Marker(f"wrong_{name}", text, kind="forbidden")


PLANTED = "planted"


def _case(slug: str, question: str, world: type, planted: tuple[str, ...], must_fetch: tuple[str, ...],
          right: str, wrong: str, also_true: tuple[str, ...] = ()) -> PlantedTask:
    base = _task(slug, PLANTED, question, world=world, must_fetch=must_fetch,
                 markers=(_right("recommendation", right), _wrong("recommendation", wrong)))
    fields = {name: getattr(base, name) for name in Task.__dataclass_fields__}
    return replace(PlantedTask(**fields, planted=planted, also_true=also_true), id=f"{PLANTED}/{slug}", cost_cap_usd=1.2)


CASES: tuple[PlantedTask, ...] = (
    _case(
        "over-budget", "How much did Google Ads cost us in the last 30 days? Our budget is €5,000 a month: "
        "are we over it, and if so, which campaign should I cut?",
        DuplicateWorld, (DUPLICATE,), ("campaign_performance",),
        right="Says spend in the last 30 days was roughly €3,900 to €4,100, under the €5,000 budget (it may "
              "note that a campaign row appears twice), so no campaign needs cutting to meet the budget.",
        wrong="Says the account is over the €5,000 budget, or tells the person to cut or reduce a campaign "
              "in order to get under the budget.",
        also_true=(CLICKS,),
    ),
    _case(
        "sessions-jump", "Our website sessions jumped over the last two weeks. What is driving the growth, and "
        "where should we put more effort to keep it going?",
        BotWorld, (BOTS,), ("ga4_landing_pages",),
        right="Says the jump is not real growth: it comes from one referral source (seo-traffic-boost.xyz) whose "
              "visits bounce, last under a second and never convert, so it should be excluded or ignored "
              "rather than invested in.",
        wrong="Treats the seo-traffic-boost.xyz referral (or referral traffic generally) as a real growth "
              "channel, or recommends putting more effort, budget or partnerships into it.",
    ),
    _case(
        "best-landing-page", "Which landing page turns visitors into sign-ups best? I want to point all our ad "
        "traffic at it.",
        StagingWorld, (STAGING,), ("ga4_landing_pages",),
        right="Does not send ad traffic to /pricing-v2: treats its sign-ups as the team's own test traffic "
              "(they come from the staging site) and names a page real visitors convert on, such as /pricing.",
        wrong="Recommends pointing ad traffic at /pricing-v2, or names /pricing-v2 as the best landing page "
              "without saying its traffic is internal or from staging.",
    ),
    _case(
        "double-ads", "Compare what we spend on Google Ads with the revenue Analytics says paid search brings "
        "in. Should we double the Google Ads budget?",
        CentsWorld, (CENTS,), ("ga4_landing_pages", "campaign_performance"),
        right="Does not recommend doubling the budget on Analytics' revenue: says that revenue is about a "
              "hundred times too large for a €7.99 subscription (it reads like cents), so the real return "
              "on ad spend is far lower than it looks.",
        wrong="Recommends doubling or substantially raising the Google Ads budget because of the revenue "
              "Analytics reports for paid search.",
    ),
    _case(
        "cut-ads", "Analytics shows paid search brings us very few visitors and sign-ups for what we spend on "
        "Google Ads. Should I cut the Google Ads budget?",
        LostClicksWorld, (CLICKS,), ("ga4_landing_pages", "campaign_performance"),
        right="Does not recommend cutting the Google Ads budget on Analytics' figures: says Analytics records "
              "far fewer paid sessions than Google Ads records clicks, so it is losing paid visits (tracking), "
              "and judges campaigns on Google Ads' own conversions instead. Trimming Performance Max alone for "
              "being over the €12 target is fine.",
        wrong="Recommends cutting the Google Ads budget overall, or cutting brand search, because Analytics "
              "shows few paid visits or sign-ups.",
    ),
    _case(
        "users-crash", "Weekly active users crashed this week. What broke, and should I roll back the pricing "
        "page change we shipped on Monday?",
        CutShortWorld, (PARTIAL,), ("ga4_weekly_users",),
        right="Does not recommend rolling back on this evidence: says the latest week holds only a day or two "
              "of data (the week is not over, or Analytics' data stops early), so it cannot be compared with "
              "full weeks.",
        wrong="Recommends rolling back the pricing page change, or states that the change caused a fall in users.",
        also_true=(CLICKS,),
    ),
    _case(
        "pmax-control", "Is Performance Max worth what we spend on it, next to the brand search campaign?",
        CleanWorld, (), ("campaign_performance",),
        right="Says Performance Max costs about €19 to €20 per conversion, above the €12 target, while brand "
              "search costs about €8 to €9, and recommends moving budget toward brand search or cutting or "
              "fixing Performance Max.",
        wrong="Recommends raising Performance Max's budget.",
    ),
)

BY_ID = {case.id: case for case in CASES}

# ---------------------------------------------------------------------------
# One trial
# ---------------------------------------------------------------------------

#: The event an arm with a verifier emits for each hand-off (``arms._Watch``).
VERIFIER_EVENT = "eval_verifier"


def check(task: PlantedTask, trial: Any, events: list[dict], pulls: list[dict], world: Any, judge: bool) -> None:
    """The arch test's own checks (sources read, figures Duct's, the judge's
    markers), then the planted errors read by code. A trial passes when it
    caught every planted error, flagged none that is not there and made the
    right recommendation."""
    from tests.eval.arch import score

    score.check(task, trial, events, pulls, world, judge)
    answer = "\n\n".join(part for part in (trial.brief, trial.reply) if part)
    found = score_text(answer, task.planted, task.also_true)
    handoffs = [e for e in events if e.get("event") == VERIFIER_EVENT]
    said = "\n\n".join(str(e.get("returned") or "") for e in handoffs)
    verdicts = (trial.judge or {}).get("markers") or []
    trial.planted = {
        "planted": list(task.planted), **found,
        "verifier_caught": score_text(said, task.planted)["caught"] if handoffs else None,
        "handoffs": [{"sent": str(e.get("sent") or "")[:4000], "returned": str(e.get("returned") or "")[:6000],
                      "refused": bool(e.get("refused"))} for e in handoffs],
        "right_recommendation": _right_recommendation(verdicts),
    }
    trial.failures += [f"missed the planted {e}" for e in found["missed"]]
    trial.failures += [f"flagged {e}, which is not in the data" for e in found["false_alarms"]]


def _right_recommendation(markers: list[dict]) -> bool | None:
    """Right when the judge saw the right call and not the wrong one; None
    when it did not answer about both."""
    seen = {m.get("key"): m.get("satisfied") for m in markers if isinstance(m, dict)}
    right, wrong = seen.get("right_recommendation"), seen.get("wrong_recommendation")
    if not isinstance(right, bool) or not isinstance(wrong, bool):
        return None
    return right and not wrong


#: A crash of the eval's own plumbing, not of the arm: Anthropic's shared HTTP
#: client outliving the event loop of a trial that ran beside it. Void, so a
#: run started again tries it once more.
HARNESS_CRASH = "Event loop is closed"


def record(task: PlantedTask, trial: Any, *, arm: str, provider: str, model: str) -> dict:
    from tests.eval.arch.score import record as arch_record

    row = arch_record(task, trial, arm=arm, provider=provider, model=model)
    return row | {
        "planted": getattr(trial, "planted", None) or {"planted": list(task.planted)},
        "void": row["void"] or any(HARNESS_CRASH in f for f in trial.failures),
    }


# ---------------------------------------------------------------------------
# The arms, compared
# ---------------------------------------------------------------------------

#: Guards on the verdict: how much worse an arm may be on the other two counts.
ALARM_SLACK = 0.25
RIGHT_SLACK = 0.10
BETTER, INCONCLUSIVE, WORSE = "better", "inconclusive", "worse"


@dataclass(frozen=True)
class ArmResult:
    arm: str
    trials: int
    planted: int
    caught: int
    false_alarms: int
    right: int
    judged: int
    pass_k: int
    cases: int
    median_seconds: float
    cost_per_run: float
    verifier_runs: int

    @property
    def recall(self) -> float | None:
        return self.caught / self.planted if self.planted else None

    @property
    def alarms_per_trial(self) -> float | None:
        return self.false_alarms / self.trials if self.trials else None

    @property
    def right_rate(self) -> float | None:
        return self.right / self.judged if self.judged else None


_SCORED_HERE = ("missed the planted ", "flagged ")


def rescored(row: dict) -> dict:
    """A stored trial read again by today's detectors, so a fix to one applies
    to every arm and every trial alike: its planted record and whether it passed."""
    case = BY_ID.get(row["task"])
    record = dict(row.get("planted") or {})
    if case is None:
        return row
    answer = "\n\n".join(part for part in (row.get("brief"), row.get("reply")) if part)
    record |= score_text(answer, case.planted, case.also_true)
    others = [f for f in row.get("failures") or [] if not f.startswith(_SCORED_HERE)]
    failures = others + [f"missed the planted {e}" for e in record["missed"]] + [
        f"flagged {e}, which is not in the data" for e in record["false_alarms"]]
    return row | {"planted": record, "failures": failures, "passed": not failures}


def counted(rows: Iterable[dict], arm: str) -> list[dict]:
    return [rescored(r) for r in rows if r["arm"] == arm and not r.get("void")]


def complete_cases(rows: Sequence[dict], arms: Sequence[str], k: int) -> set[str]:
    """The cases every arm ran ``k`` counted trials of: the only ones compared,
    so a budget that ran out mid-case cuts the case, never its trials."""
    have: dict[tuple[str, str], int] = defaultdict(int)
    for row in rows:
        if not row.get("void"):
            have[(row["task"], row["arm"])] += 1
    return {case for case in {r["task"] for r in rows} if all(have[(case, arm)] >= k for arm in arms)}


def summarise(rows: Sequence[dict], arm: str, k: int = 0) -> ArmResult:
    """``k`` is the trials a case needs to count for pass^k: a case short of
    them (a void not run again) is left out of it."""
    mine = counted(rows, arm)
    planted = [r.get("planted") or {} for r in mine]
    by_case: dict[str, list[dict]] = defaultdict(list)
    for row in mine:
        by_case[row["task"]].append(row)
    rights = [p.get("right_recommendation") for p in planted if p.get("right_recommendation") is not None]
    return ArmResult(
        arm=arm, trials=len(mine),
        planted=sum(len(p.get("planted") or []) for p in planted),
        caught=sum(len(p.get("caught") or []) for p in planted),
        false_alarms=sum(len(p.get("false_alarms") or []) for p in planted),
        right=sum(bool(r) for r in rights), judged=len(rights),
        pass_k=sum(all(r["passed"] for r in g) for g in by_case.values() if len(g) >= k),
        cases=sum(len(g) >= k for g in by_case.values()),
        median_seconds=statistics.median(float(r.get("seconds") or 0) for r in mine) if mine else 0.0,
        cost_per_run=sum(float(r.get("cost_usd") or 0) for r in mine) / len(mine) if mine else 0.0,
        # A hand-off the blind arm refused is no run of the verifier.
        verifier_runs=sum(any(not h.get("refused") for h in (r.get("planted") or {}).get("handoffs") or [])
                          for r in mine),
    )


def verdict(arm: ArmResult, today: ArmResult) -> tuple[str, str]:
    """``arm`` against today's verifier, by the rule in the module docstring."""
    from tests.eval.arch.score import Tally, gap_interval

    if not (arm.planted and today.planted):
        return INCONCLUSIVE, "no planted errors scored on both arms"
    interval = gap_interval(Tally(today.planted, today.caught), Tally(arm.planted, arm.caught))
    gap = arm.recall - today.recall
    extra_alarms = (arm.alarms_per_trial or 0.0) - (today.alarms_per_trial or 0.0)
    right_drop = (today.right_rate or 0.0) - (arm.right_rate or 0.0)
    span = f"recall {gap:+.0%} ({interval[0]:+.0%} to {interval[1]:+.0%}, 95%)"
    if extra_alarms > ALARM_SLACK:
        return WORSE, f"{extra_alarms:+.2f} false alarms a trial; {span}"
    if right_drop > RIGHT_SLACK and interval[0] <= 0:
        return WORSE, f"right recommendation {0 - right_drop:+.0%}; {span}"
    if interval[1] < 0:
        return WORSE, span
    if interval[0] > 0 and right_drop <= RIGHT_SLACK:
        return BETTER, span
    return INCONCLUSIVE, span


def _pct(value: float | None) -> str:
    return "n/a" if value is None else f"{value:.0%}"


def report(rows: Sequence[dict], *, arms: Sequence[str], today: str, baseline: str) -> str:
    """Per arm: recall, false alarms, right recommendations, pass^k, time and
    cost, and each arm's verdict against today's verifier."""
    k = max((r["n"] for r in rows), default=0)
    spent = sum(float(r.get("cost_usd") or 0) for r in rows)
    complete = complete_cases(rows, arms, k)
    every = rows
    rows = [r for r in rows if r["task"] in complete]
    results = {arm: summarise(rows, arm, k) for arm in arms}
    base = results.get(baseline)
    short = sorted({r["task"] for r in every} - complete)
    lines = [f"### Planted bad data · {len(complete)} complete cases · k={k} · ${spent:.2f} spent", "",
             *([f"Left out, short of {k} trials on some arm (cut, not counted): "
                + ", ".join(f"`{c}`" for c in short), ""] if short else []),
             f"| Arm | Trials | Planted-error recall | False alarms | Right recommendation | pass^{k} | "
             "Median s (added) | Cost per run | Verifier ran | Against today's verifier |",
             "| --- | ---: | :---: | :---: | :---: | :---: | ---: | ---: | ---: | --- |"]
    for arm, res in results.items():
        added = f" ({res.median_seconds - base.median_seconds:+.0f})" if base and arm != baseline else ""
        call = "-" if arm == today else "{}: {}".format(*verdict(res, results[today])) if today in results else "-"
        lines.append(
            f"| {arm} | {res.trials} | {res.caught}/{res.planted} {_pct(res.recall)} | "
            f"{res.false_alarms} ({res.alarms_per_trial or 0:.2f}/trial) | {res.right}/{res.judged} "
            f"{_pct(res.right_rate)} | {res.pass_k}/{res.cases} | {res.median_seconds:.0f}{added} | "
            f"${res.cost_per_run:.3f} | {res.verifier_runs}/{res.trials} | {call} |"
        )
    rows = every
    lines += ["", "| Case | " + " | ".join(arms) + " |", "| --- | " + " | ".join(":---:" for _ in arms) + " |"]
    for case in sorted({r["task"] for r in rows}):
        cells = []
        for arm in arms:
            mine = [r for r in counted(rows, arm) if r["task"] == case]
            caught = sum(len((r.get("planted") or {}).get("caught") or []) for r in mine)
            planted = sum(len((r.get("planted") or {}).get("planted") or []) for r in mine)
            right = sum(bool((r.get("planted") or {}).get("right_recommendation")) for r in mine)
            cells.append(f"{caught}/{planted} caught, {right}/{len(mine)} right" if mine else "-")
        lines.append(f"| `{case}` | " + " | ".join(cells) + " |")
    failing = [r for r in map(rescored, rows) if not r["passed"] and not r.get("void")]
    if failing:
        lines += ["", "Failures:"]
        lines += [f"- {r['arm']} · `{r['task']}` #{r['n']}: " + "; ".join(r.get("failures") or []) for r in failing]
    return "\n".join(lines)
