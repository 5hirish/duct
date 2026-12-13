"""One agent with skills, or a lead with specialists: a test that can say.

Both designs are given the same tasks on the same synthetic accounts, on the
same model, and graded by the same outcome checks. What differs is only how
the work is divided (``arms.py``). The tasks and their planted truths are in
``tasks.py``; the checks, and the rule that picks a winner, in ``score.py``.
The rule was written before the first run and is not moved after one.

Run it with ``scripts/arch_eval.py`` (``make arch-eval``). It is paid and
never runs in CI; ``tests/test_arch_eval.py`` drives both arms offline on a
scripted model, so the plumbing is tested on every PR for free.

What it cannot say: whether people like being moved between workspaces, and
anything about a model it was not run on. Run it again when a tier changes.
"""
