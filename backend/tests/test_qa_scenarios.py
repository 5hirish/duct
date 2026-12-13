"""QA scenarios a person can gate on with pytest. Paid: ``-m qa`` only.

    DUCT_ENV_FILE=backend/.env.local pytest -m qa tests/test_qa_scenarios.py

Each runs the QA core (tests/eval/qa/loop.py) against a target and asserts
the panel's verdict. The ``qa`` marker implies ``live``, so the offline suite
never collects these.
"""

import pytest


@pytest.mark.qa(scenario="insights-fewer-visitors", target="api", budget=2.0)
def test_a_founder_learns_why_visitors_fell(qa_target):
    found = qa_target.play()
    assert found["verdict"] == "PASS", f"{found['verdict']}: {found['page']}"
