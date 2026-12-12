"""The QA core as a pytest fixture: ``@pytest.mark.qa`` and ``qa_target``.

    @pytest.mark.qa(scenario="insights-fewer-visitors", target="api", budget=1.5)
    def test_fewer_visitors(qa_target):
        found = qa_target.play()              # the loop, then the judges
        assert found["verdict"] == "PASS", found["page"]

``qa_target.target`` is the ``Target`` itself (send, answer, cards,
artifacts, screenshot, measure) for a test that drives its own conversation;
``qa_target.play()`` runs the fixed loop and the panel, and returns the
findings ``get_findings`` would.

A ``qa`` test is paid, so the marker implies ``live`` (``tests/conftest.py``):
the offline suite (``-m "not live"``) never collects one, and ``pytest -m
qa`` runs them. The fixture points the process at a throwaway database for
the test and puts the old settings back after.
"""

from __future__ import annotations

import os
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any, Iterator

from tests.eval.qa.loop import Played


@dataclass
class QaSession:
    target: Any
    scenario: Any
    folder: Path
    budget: float | None = None
    model: str = ""
    played: Played = field(default_factory=Played)

    def play(self) -> dict:
        """The loop, then the judges. Returns the run's findings."""
        from tests.eval.qa.judge import judge
        from tests.eval.qa.loop import play, seen_by
        from tests.eval.qa.model import Model

        customer = Model(self.model)
        self.played = play(self.target, self.scenario, customer, budget_usd=self.budget, say=lambda _: None,
                           sees=seen_by(self.target))
        window = self.target.measure() if self.target.name == "web" else {}
        _, found = judge(Model(self.model), self.target.conversation, self.scenario, shots=self.target.shots(),
                         notes=self.played.notes, out=str(self.folder), quiet=True, invalid=self.played.invalid,
                         window=window, customer_usd=customer.cost_usd, stopped=self.played.stopped, emit=False)
        return found


@contextmanager
def sandboxed() -> Iterator[None]:
    """A throwaway database for this process, and the old one back after."""
    from tests.eval.qa.sandbox import reset, throwaway

    before = dict(os.environ)
    throwaway()
    reset()
    try:
        yield
    finally:
        os.environ.clear()
        os.environ.update(before)
        reset()


@contextmanager
def session(options: dict, folder: Path) -> Iterator[QaSession]:
    """A target for the scenario a ``qa`` marker names."""
    from tests.eval.qa.host import serve
    from tests.eval.qa.scenario import find
    from tests.eval.qa.target import open_target

    if not options.get("scenario"):
        raise ValueError('a qa test names its scenario: @pytest.mark.qa(scenario="<name>")')
    with sandboxed():
        scenario = find(options["scenario"])
        if options.get("behaves"):
            scenario = replace(scenario, behaves=options["behaves"])
        with serve(scenario.world) as base:
            target = open_target(options.get("target", "api"), base, scenario, folder / "window",
                                 model=options.get("agent_model", ""))
            try:
                yield QaSession(target, scenario, folder, options.get("budget"), options.get("model", ""))
            finally:
                target.close()
