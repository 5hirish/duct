"""What the gate's cases would send a model, as one hash, without sending it.

Most changes under ``agents/`` never reach an insights run: a canvas tool, a
refactor, a dependency bump. Ninety commits set the paid gate off between
8 and 15 December 2026, and path filters cannot tell which of them mattered.
This can: it drives every case through the real runner with a scripted model
and hashes what each call was sent, so two trees with the same hash put the
same request in front of the model and a paid run would only measure noise.

In the hash:

* every call's messages and tool schemas, through the data pulls and, in a
  brief, a hand-off to the verifier;
* the chat model as the runner built it (id, temperature, effort, output cap);
* the checks, rubric and judge that grade the answer;
* the locked versions of the packages that turn a request into bytes.

**Not in it:** what only a live model sets off, such as a refusal from a tool
the script never calls, a retry or a run limit. The weekly run on main is what
catches those. Anything that raises here means "cannot tell", and the caller
runs the eval (``scripts/eval_fingerprint.py``).
"""

from __future__ import annotations

import hashlib
import json
import re
import tomllib
from pathlib import Path
from typing import Any

from langchain_core.messages import AIMessage, BaseMessage

from tests.eval.gate import Case, run_trials
from tests.fakes import RecordingFake

BACKEND = Path(__file__).resolve().parents[2]

#: The files that grade an answer. A change to one changes the verdict.
GRADERS = (
    "tests/eval/gate.py", "tests/eval/judge.py", "tests/eval/client.py", "tests/eval/prompts.py",
    "tests/eval/rubric.py", "tests/eval/verdict.py", "tests/eval/rubrics/insights_brief.py",
)
#: Packages between our request and the provider.
TRANSPORT = re.compile(r"^(langchain|langgraph|deepagents|openrouter|openai$)")

# Minted per run, so never the same twice.
_MINTED = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?<=-)[0-9a-f]{6}\b", re.I,
)
#: A placeholder: the real client is built to read its settings, never called.
_NO_KEY = "fingerprint-no-key"


def fingerprint(cases: list[Case], *, provider: Any, models: tuple[str, ...]) -> str:
    """The hash for ``cases`` on every one of ``models``. Raises when a case did not run."""
    parts: dict[str, Any] = {
        "graders": {name: _sha((BACKEND / name).read_bytes()) for name in GRADERS},
        "transport": transport_versions(BACKEND / "poetry.lock"),
        "cases": {
            f"{case.id} on {model}": case_requests(case, provider=provider, model=model)
            for model in models for case in cases
        },
    }
    return _sha(_canonical(parts).encode())


def case_requests(case: Case, *, provider: Any, model: str) -> dict:
    """The models one case builds and every request its scripted run sends."""
    from agents.insights.v1 import runner as insights_runner

    fake = RecordingFake(responses=_script(case))
    built: list[Any] = []
    real = insights_runner.resolve_chat_model

    def resolve(*args: Any, **kwargs: Any) -> RecordingFake:
        llm = real(*args, **kwargs)
        built.append([type(llm).__name__, getattr(llm, "_identifying_params", {}), llm.metadata])
        return fake

    insights_runner.resolve_chat_model = resolve
    try:
        trial = run_trials(case, [1], provider=provider, model=model, api_key=_NO_KEY, judge=False)[0]
    finally:
        insights_runner.resolve_chat_model = real
    if trial.crash_code or not built or len(fake.requests) < len(_script(case)):
        raise RuntimeError(f"{case.id}: the scripted run stopped early: {trial.failures}")
    grading = [case.must_quote, case.markers, case.forbid_tools, case.expects_brief,
               case.cost_cap_usd, case.max_model_calls, case.max_seconds]
    return {
        "models": built,
        "grading": repr(grading),
        "requests": [
            {"messages": [_sent(m) for m in r["messages"]], "tools": r["tools"]} for r in fake.requests
        ],
    }


def transport_versions(lock: Path) -> dict[str, str]:
    packages = tomllib.loads(lock.read_text(encoding="utf-8"))["package"]
    return {p["name"]: p["version"] for p in packages if TRANSPORT.match(p["name"])}


def _script(case: Case) -> list[AIMessage]:
    """A run that reaches what the case puts in front of a model: the pulls it
    must make, the verifier where the case may call it, then an answer."""
    from agents.insights.subagents import VERIFY_SUBAGENT_NAME

    steps = [AIMessage(content="", tool_calls=[
        {"name": "FetchData", "args": {"entity_id": entity}, "id": f"pull-{i}"}
        for i, entity in enumerate(case.must_fetch)
    ])]
    if "task" not in case.forbid_tools:
        check = {"subagent_type": VERIFY_SUBAGENT_NAME, "description": "Check the figures."}
        steps += [AIMessage(content="", tool_calls=[{"name": "task", "args": check, "id": "verify"}]),
                  AIMessage(content="Every figure holds.")]
    return [*steps, AIMessage(content="Done.")]


def _sent(message: BaseMessage) -> list[Any]:
    return [message.type, message.content, getattr(message, "tool_calls", []) or [],
            getattr(message, "tool_call_id", ""), message.additional_kwargs]


def _canonical(value: Any) -> str:
    return _MINTED.sub("#", json.dumps(value, sort_keys=True, default=str, ensure_ascii=False))


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
