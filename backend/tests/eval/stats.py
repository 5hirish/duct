"""How sure a comparison of two arms can be, from the handful of runs an eval affords.

Three things this replaced, each a way small evals mislead:

* **A winner from one job.** Runs of one job say how the arms do on that job,
  not how the agent does: even 3/3 against 0/3 is p ≈ 0.10 (Fisher). So arms
  are compared **paired by job** and pooled over every job both ran (Miller,
  "Adding error bars to evals", Anthropic 2024): a job's own difficulty
  cancels, which is the variance pairing removes for free, and a gap is only
  called over :data:`MIN_JOBS` jobs or more.
* **Intervals too narrow at small n.** A normal approximation (and the
  bootstrap) is overconfident below a few hundred points (Bowyer et al.,
  2025), so each job's pass rate is a Beta posterior under Jeffreys' prior and
  the pooled gap is read off draws of it.
* **A pass rate that hides flakiness.** ``pass^k`` is the chance all of k runs
  of a job pass (Yao et al., τ-bench 2024): an arm right two times in three is
  not one a person can rely on.

A gap is called only when its 95% interval leaves zero out. Otherwise the
report says no difference was shown, and how many runs would show one.
"""

from __future__ import annotations

import math
import random
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from statistics import NormalDist

#: Draws of each posterior. Seeded, so the same rows give the same report.
DRAWS = 4_000
SEED = 1214
LEVEL = 0.95
#: Jobs a gap must hold over before it is said of the agent, not of the jobs.
MIN_JOBS = 3


def beta_interval(passes: int, n: int, level: float = LEVEL) -> tuple[float, float]:
    """An equal-tailed interval on a pass rate from ``passes`` of ``n`` runs,
    Jeffreys' prior (Beta(½, ½)): honest at 0 and n, and at n of two."""
    rng = random.Random(f"{SEED}:{passes}:{n}")
    draws = sorted(rng.betavariate(passes + 0.5, n - passes + 0.5) for _ in range(DRAWS))
    tail = (1 - level) / 2
    return draws[int(tail * DRAWS)], draws[min(DRAWS - 1, int((1 - tail) * DRAWS))]


def pass_hat_k(passes: int, n: int, k: int) -> float | None:
    """The chance that ``k`` runs drawn from these ``n`` all pass: the unbiased
    estimate of pass^k (C(passes, k) / C(n, k)). None when fewer than k ran."""
    if k < 1 or n < k:
        return None
    return math.comb(passes, k) / math.comb(n, k)


@dataclass(frozen=True)
class Gap:
    """``other`` minus ``base``, pooled over the jobs both ran."""

    base: str
    other: str
    jobs: int
    gap: float
    low: float
    high: float
    #: The chance, under the model, that ``other`` passes more often.
    better: float

    @property
    def excludes_zero(self) -> bool:
        return self.jobs > 0 and (self.low > 0 or self.high < 0)

    @property
    def shown(self) -> bool:
        return self.excludes_zero and self.jobs >= MIN_JOBS

    def says(self) -> str:
        if not self.jobs:
            return f"{self.other} and {self.base} ran no job in common"
        span = f"{self.gap:+.0%}, 95% from {self.low:+.0%} to {self.high:+.0%}, over {self.jobs} job(s)"
        if self.shown:
            return f"{self.other} passes {'more' if self.gap > 0 else 'less'} often than {self.base} ({span})"
        if self.excludes_zero:
            return (f"{self.other} passes {'more' if self.gap > 0 else 'less'} often than {self.base} on these "
                    f"jobs ({span}); under {MIN_JOBS} jobs, that is about the jobs, not the agent")
        return f"no difference shown between {self.other} and {self.base} ({span})"


def _by_job(rows: Iterable[dict], arm: str) -> dict[str, tuple[int, int]]:
    out: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for row in rows:
        if row["arm"] == arm:
            out[row["task"]][0] += bool(row["passed"])
            out[row["task"]][1] += 1
    return {job: (p, n) for job, (p, n) in out.items()}


def paired_gap(rows: Sequence[dict], base: str, other: str, level: float = LEVEL) -> Gap:
    """``other``'s pass rate minus ``base``'s, paired by job and averaged over
    the jobs both arms ran: each draw takes one posterior draw per job and arm."""
    a, b = _by_job(rows, base), _by_job(rows, other)
    jobs = sorted(set(a) & set(b))
    if not jobs:
        return Gap(base, other, 0, 0.0, 0.0, 0.0, 0.5)
    rng = random.Random(f"{SEED}:{base}:{other}:{len(rows)}")
    draws = sorted(
        sum(rng.betavariate(b[j][0] + 0.5, b[j][1] - b[j][0] + 0.5) - rng.betavariate(a[j][0] + 0.5, a[j][1] - a[j][0] + 0.5)
            for j in jobs) / len(jobs)
        for _ in range(DRAWS)
    )
    tail = (1 - level) / 2
    observed = sum(b[j][0] / b[j][1] - a[j][0] / a[j][1] for j in jobs) / len(jobs)
    return Gap(
        base, other, len(jobs), observed,
        draws[int(tail * DRAWS)], draws[min(DRAWS - 1, int((1 - tail) * DRAWS))],
        sum(d > 0 for d in draws) / DRAWS,
    )


def runs_to_show(base_rate: float, lift: float, *, alpha: float = 0.05, power: float = 0.8) -> int:
    """Runs per arm to show ``lift`` over ``base_rate`` with this ``power``,
    unpaired (a two-proportion test): the ceiling pairing by job comes under."""
    other = min(0.999, max(0.001, base_rate + lift))
    base = min(0.999, max(0.001, base_rate))
    z_a, z_b = _z(1 - alpha / 2), _z(power)
    mean = (base + other) / 2
    top = z_a * math.sqrt(2 * mean * (1 - mean)) + z_b * math.sqrt(base * (1 - base) + other * (1 - other))
    return math.ceil((top / (other - base)) ** 2)


def _z(p: float) -> float:
    return NormalDist().inv_cdf(p)


__all__ = ["MIN_JOBS", "Gap", "beta_interval", "paired_gap", "pass_hat_k", "runs_to_show"]
