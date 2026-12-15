"""Run an eval's batches side by side, under one budget.

A batch (one job, one arm, its trials) already runs its trials at once, but
the batches ran one after another: 8 batches of about five minutes each took
forty. They cannot share a process, because a batch installs its job's world
over module-level state (``SoloWorld.install`` replaces the data fetchers, and
two jobs can ask for two different stories), so each runs in a process of its
own and writes its own file, which the caller folds into the results after.

The budget holds the way it did in one process: a batch starts only while
what was spent is under it, so a run overshoots by at most what is in flight.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from typing import TypeVar

Batch = TypeVar("Batch")
Result = TypeVar("Result")


def run_batches(
    batches: Iterable[Batch],
    launch: Callable[[Batch], Result],
    *,
    parallel: int,
    budget: float,
    cost: Callable[[Batch, Result], float],
    done: Callable[[Batch, Result], bool | None] = lambda _b, _r: None,
) -> float:
    """``launch`` each batch, at most ``parallel`` at a time, starting a new one
    only while the spend so far (``cost`` of each finished batch) is under
    ``budget``. ``done`` hears each batch as it finishes, in the order they do,
    and returns True to start no more (the provider is down, a key ran out):
    what is in flight still finishes. Returns what was spent."""
    pending = list(batches)
    running: dict[Future, Batch] = {}
    spent = 0.0
    with ThreadPoolExecutor(max_workers=max(1, parallel)) as pool:
        while pending or running:
            while pending and len(running) < max(1, parallel) and spent < budget:
                batch = pending.pop(0)
                running[pool.submit(launch, batch)] = batch
            if not running:
                break  # over budget, nothing left in flight
            finished, _ = wait(running, return_when=FIRST_COMPLETED)
            for future in finished:
                batch = running.pop(future)
                result = future.result()
                spent += cost(batch, result)
                if done(batch, result):
                    pending.clear()
    return spent


__all__ = ["run_batches"]
