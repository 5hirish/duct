"""LangChain binder for Spawn (framework-free rules: ``agents/insights/spawn.py``).

One tool. The model names a helper, writes its task and the capabilities it
needs; this builds the helper's graph (``deep_session.build_helper_agent``,
the one module allowed to), runs it to its answer, and hands the answer back
as the tool's result.

Three things the obvious version gets wrong:

* **The helper runs in a clean LangChain context.** Called from inside a
  tool, a graph inherits the parent run's config: its callbacks would stream
  the helper's tokens into the person's chat, and its checkpointer would
  write the helper into the parent's thread. The run is a task on a copy of
  the context with the inherited config cleared.
* **So its usage is counted here.** With the parent's callbacks gone, the
  parent's usage tracker never sees a helper's model calls; each one is
  turned into the same TOKEN_USAGE event (scope ``helper``) and emitted
  through the session's emit, which records it, and added to the budget.
  Those stored rows are also the budget's memory: a later session of the
  same conversation starts from their sum.
* **Its tool calls are rows under the Spawn row.** The parent's hooks never
  see a helper's calls either, so the allowlisted ones are emitted here as
  TOOL_ACTIVITY with ``parent_id`` set to the Spawn call. They are live
  and, with a recorder, kept: each is stored with the Spawn call it belongs
  to, so a reopened thread and a session audit show what a helper read, not
  only what it said it read.

A helper started in the background (the canvas agent's ``background``) is the
same run on a task of its own, held in the session's ``Roster``. Three more
tools let the lead look, redirect and stop, and a middleware stops whatever is
still running when the turn ends: a helper nobody is waiting for is spend
nobody asked for. The same middleware hands the lead, at its next model call,
any report that finished while nobody was collecting: a turn parked on a
question for the person never reaches its end, and its helpers run on.
"""

from __future__ import annotations

import asyncio
import contextvars
import json
import logging
from types import SimpleNamespace
from typing import Any, Awaitable, Callable

from pydantic import BaseModel, Field

from agents.core.errors import safe_excerpt
from agents.core.refusal import refusal_of
from agents.core.telemetry import tool_span
from agents.core.tool_calls import current_tool_call_id
from agents.insights.spawn import (
    BUILD_REPORT_TOOL,
    DEFAULT_WAIT_SECONDS,
    HELPER_NOTE_SOURCE,
    HELPER_SCOPE,
    MAX_ANSWER_CHARS,
    MAX_PARALLEL,
    MAX_WAIT_SECONDS,
    SPAWN_TOOL,
    STEER_TOOL,
    STOP_TOOL,
    WAIT_TOOL,
    Budget,
    Capability,
    HelperRun,
    HelperStatus,
    Roster,
    capability_lines,
    check_request,
    helper_note,
    helper_prompt,
    helper_tools,
)

logger = logging.getLogger(__name__)

SPAWN_DESCRIPTION = f"""Bring in a helper for one part of the job, so it runs beside you in its own context.

Use it to read several sources at once (one helper per source, started in the same turn, up to {MAX_PARALLEL} run together), or to hand off a long read whose details you do not need in your own context. Do not use it for one quick fetch: call the tool yourself.

Arguments:
- name: a short name the person sees, such as "Google Ads reader".
- task: everything the helper needs, because it sees nothing of this conversation: the question, the window, the entities, and what to bring back.
- capabilities: what it may reach, any of:
{capability_lines()}
- report: with edit_report only, the artifact_id of the one report it may revise.

The reply is the helper's report. Check its numbers against each other before you use them. Helpers cannot ask the person, start helpers, propose changes, publish or remember; you do those. Helpers share one budget for the whole chat: once it is spent, Spawn starts none for the rest of this conversation and you do the reading yourself."""


# What the canvas agent's Spawn says beyond the chat's. Appended, so the chat's
# own description stays as it was.
BACKGROUND_NOTE = f"""

With `background` true the helper starts and you get its id at once, so you can keep working while it reads, or start several and act on the first that answers. Collect a background helper with {WAIT_TOOL}; a helper still running when your turn ends is stopped, and its work is lost. Leave `background` false when you have nothing else to do meanwhile: the reply is then the report itself."""

WAIT_DESCRIPTION = f"""Look at the helpers you started in the background, and collect the reports of those that have finished.

- helpers: the ids to look at. Leave empty for every helper you have not collected yet.
- until: "all" (the default) to wait for all of them, or "first" to come back as soon as one finishes.
- seconds: how long to wait, at most {MAX_WAIT_SECONDS}. 0 looks without waiting.

Each helper comes back with its status (running, done, failed or stopped), the steps it has taken and the last thing it did. A finished helper's report is handed over once: here, or, when you have not collected it by your next step, in a note from Duct. A report is the helper's own account: check its figures and links before you use them. If one is still running and you no longer need it, stop it; if it is working on the wrong thing, steer it."""

STEER_DESCRIPTION = """Send a running background helper a new instruction: a correction, a narrower question, something you learned since you started it. It reads it at its next step and carries on with what it already has. Use it when a helper is working on the wrong thing; for a different job, stop it and start another."""

STOP_DESCRIPTION = """Stop a background helper that is no longer needed: another helper answered first, the person changed the question, or it is plainly on the wrong track. What it had read is lost, so steer it instead when it only needs a correction."""


class SpawnArgs(BaseModel):
    name: str = Field(description="A short name the person sees.")
    task: str = Field(description="The helper's whole instruction: question, window, entities, what to bring back.")
    capabilities: list[str] = Field(description="What it may reach: " + ", ".join(c.value for c in Capability))
    report: str = Field("", description="With edit_report: the artifact_id of the one report it may revise.")


class BackgroundSpawnArgs(SpawnArgs):
    background: bool = Field(False, description="True to start it and carry on; false to wait for its report.")


class WaitArgs(BaseModel):
    helpers: list[str] = Field(default_factory=list, description="Helper ids. Empty for all not yet collected.")
    until: str = Field("all", description='"all" or "first".')
    seconds: int = Field(DEFAULT_WAIT_SECONDS, ge=0, le=MAX_WAIT_SECONDS, description="How long to wait. 0 looks without waiting.")


class SteerArgs(BaseModel):
    helper: str = Field(description="The helper's id, as Spawn gave it.")
    message: str = Field(max_length=2000, description="The new instruction, complete: the helper sees nothing of this conversation.")


class StopArgs(BaseModel):
    helper: str = Field(description="The helper's id, as Spawn gave it.")
    reason: str = Field("", max_length=200, description="Why, in a few words.")


def build_spawn_tool_lc(
    *,
    tools: list[Any],
    llm: Any,
    model: Any,
    emit: Callable[[dict], Any],
    limits: Any,
    budget: Budget | None = None,
    identity: str = "",
    provider: Any = None,
    log_prefix: str = "insights-v1",
    on_done: Callable[[dict], Any] | None = None,
    prior_spend: Callable[[], Awaitable[float]] | None = None,
    roster: Roster | None = None,
    recorder: Any = None,
) -> list:
    """Spawn as a StructuredTool over the parent's ``tools``. ``llm`` runs the
    helpers (the runner passes its cheaper verify model when it has one) and
    ``model`` names it for pricing. ``on_done`` hears one dict of counts per
    finished helper (capabilities, tool calls, cost, whether the budget
    stopped it): the runner's analytics, never the helper's words.
    ``prior_spend`` answers what this conversation's helpers spent in earlier
    sessions; it is asked once, before the first helper, and makes the budget
    the chat's rather than the session's.

    With a ``roster`` a helper can also be started in the background, and the
    three tools that manage one are returned with Spawn. ``recorder`` keeps a
    helper's own tool calls with the conversation."""
    from langchain_core.tools import StructuredTool

    budget = budget or Budget()
    slots = asyncio.Semaphore(MAX_PARALLEL)
    seeding = asyncio.Lock()
    seeded = prior_spend is None

    async def _seed() -> None:
        """Add the chat's earlier helper spend, once. Parallel Spawn calls
        wait here, so none starts a helper against an unseeded sum. A read
        that fails leaves the session's own sum: a guard that cannot count
        the past still counts the present, and never fails the run."""
        nonlocal seeded
        async with seeding:
            if seeded:
                return
            seeded = True
            try:
                budget.add(await prior_spend())
            except Exception:  # noqa: BLE001 — the cap's history, never the run
                logger.warning("%s: could not read the chat's earlier helper spend", log_prefix, exc_info=True)

    async def spawn(name: str, task: str, capabilities: list[str], report: str = "", background: bool = False) -> str:
        with tool_span(tool_name=SPAWN_TOOL, agent_name=log_prefix):
            problems = check_request(name, task, capabilities, report)
            if problems:
                return "No helper was started. Fix each of these and call Spawn again:\n" + "\n".join(f"- {p}" for p in problems)
            await _seed()
            if budget.exhausted:
                return (
                    f"No helper was started: helpers in this chat have spent ${budget.spent:.2f} of "
                    f"${budget.cap:.2f}, and the budget is for the whole chat. Do the read yourself, "
                    "or answer with what you have."
                )
            picked = helper_tools(tools, capabilities)
            if Capability.EDIT_REPORT.value in capabilities:
                picked = [_pinned_report(t, report.strip()) if t.name == BUILD_REPORT_TOOL else t for t in picked]
            if not picked:
                return "No helper was started: none of those capabilities is available in this chat."
            parent_id = current_tool_call_id()
            run = roster.add(name, parent_id) if background and roster is not None else None
            from agents.core.deep_session import build_helper_agent

            graph = build_helper_agent(
                llm=llm,
                tools=picked,
                system_prompt=helper_prompt(capabilities, report.strip()),
                limits=limits,
                identity=identity,
                provider=provider,
                # What the lead sends it mid-run is read where the person's own
                # mid-turn message is: before its next model call.
                steer=SimpleNamespace(steer_queue=run.notes) if run is not None else None,
            )
            facts: dict = {"capabilities": sorted(set(capabilities)), "tool_calls": 0, "cost_usd": 0.0, "stopped": False, "failed": False}

            async def to_its_report() -> str:
                async with slots:
                    # A copy of this context with LangChain's inherited run config
                    # cleared: see the module docstring.
                    from langchain_core.runnables.config import var_child_runnable_config

                    from agents.core.lc import stop_billing

                    context = contextvars.copy_context()
                    context.run(var_child_runnable_config.set, None)
                    # This module counts a helper's calls itself, against its budget.
                    context.run(stop_billing)
                    work = _run_helper(
                        graph, task, parent_id=parent_id, emit=emit, model=model, budget=budget, limits=limits,
                        facts=facts, recorder=recorder,
                    )
                    try:
                        return await asyncio.create_task(work, context=context)
                    except Exception as exc:  # noqa: BLE001 — a tool fails as text, never raises
                        facts["failed"] = True
                        logger.warning("%s: helper %r failed", log_prefix, name, exc_info=True)
                        return f"The helper stopped with an error: {safe_excerpt(exc)}"
                    finally:
                        if on_done is not None:
                            try:
                                # Counts only: which tool it used last is for the lead.
                                counts = {k: v for k, v in facts.items() if k != "last"}
                                on_done({**counts, "cost_usd": round(facts["cost_usd"], 4)})
                            except Exception:  # noqa: BLE001 — a count, never the run
                                logger.debug("spawn: on_done failed", exc_info=True)

            if run is None:
                return await to_its_report()
            run.facts = facts
            run.task = asyncio.create_task(_in_the_background(run, to_its_report, emit=emit, recorder=recorder))
            return json.dumps({
                "helper": run.id, "status": str(run.status),
                "next": f"It is working. Carry on with your own part, then collect it with {WAIT_TOOL}.",
            })

    if roster is None:
        return [
            StructuredTool.from_function(
                coroutine=spawn,
                name=SPAWN_TOOL,
                description=SPAWN_DESCRIPTION,
                args_schema=SpawnArgs,
            )
        ]

    async def wait(helpers: list[str] | None = None, until: str = "all", seconds: int = DEFAULT_WAIT_SECONDS) -> str:
        runs, unknown = roster.pick(helpers)
        await roster.wait(runs, first=str(until).strip().lower() == "first", seconds=seconds)
        out = roster.collect(runs)
        answer: dict[str, Any] = {"helpers": out}
        if unknown:
            answer["unknown"] = unknown
        if not out:
            answer["note"] = "No background helper is waiting to be collected."
        return json.dumps(answer, ensure_ascii=False)

    async def steer(helper: str, message: str) -> str:
        run = roster.get(helper)
        if run is None:
            return f"No helper {helper!r}. {WAIT_TOOL} lists the ones you have."
        if run.status != HelperStatus.RUNNING or not message.strip():
            return f"{run.id} has already {run.status}: nothing was sent. Start another with Spawn if the job is still open."
        run.notes.put_nowait(f"A new instruction from the analyst who brought you in:\n{message.strip()}")
        return f"Sent to {run.id}. It reads it at its next step."

    async def stop(helper: str, reason: str = "") -> str:
        run = roster.get(helper)
        if run is None:
            return f"No helper {helper!r}. {WAIT_TOOL} lists the ones you have."
        if not roster.stop(run, reason):
            return f"{run.id} had already {run.status}. Its report is in {WAIT_TOOL}."
        run.collected = True
        return f"Stopped {run.id} after {int(run.facts.get('tool_calls') or 0)} steps."

    return [
        StructuredTool.from_function(
            coroutine=spawn, name=SPAWN_TOOL, description=SPAWN_DESCRIPTION + BACKGROUND_NOTE, args_schema=BackgroundSpawnArgs,
        ),
        StructuredTool.from_function(coroutine=wait, name=WAIT_TOOL, description=WAIT_DESCRIPTION, args_schema=WaitArgs),
        StructuredTool.from_function(coroutine=steer, name=STEER_TOOL, description=STEER_DESCRIPTION, args_schema=SteerArgs),
        StructuredTool.from_function(coroutine=stop, name=STOP_TOOL, description=STOP_DESCRIPTION, args_schema=StopArgs),
    ]


async def _in_the_background(run: HelperRun, to_its_report: Callable[[], Awaitable[str]], *, emit: Callable, recorder: Any) -> None:
    """A background helper from start to finish: its report kept on ``run``
    for the lead to collect, its row in the transcript closed, and its report
    stored under the Spawn call that started it, as a helper's always is."""
    try:
        report = await to_its_report()
        if run.status == HelperStatus.RUNNING:
            run.report = report
            run.status = HelperStatus.FAILED if run.facts.get("failed") or run.facts.get("refused") else HelperStatus.DONE
    except asyncio.CancelledError:
        # Stopped by the lead, the end of the turn or the chat closing: the
        # roster has already said why.
        if run.status == HelperStatus.RUNNING:
            run.status, run.report = HelperStatus.STOPPED, "Stopped before it finished."
    failed = run.status != HelperStatus.DONE
    try:
        from agents.core.activity import ACTIVITY_TOOLS, activity_payload
        from agents.core.events import StepStatus

        fields = ACTIVITY_TOOLS[SPAWN_TOOL][1]({"name": run.name}, run.report, failed)
        await emit(activity_payload(SPAWN_TOOL, run.call_id, fields, StepStatus.ERROR if failed else StepStatus.SUCCESS))
        if recorder is not None:
            await recorder.record_tool_result(SPAWN_TOOL, run.report, run.call_id, is_error=failed)
    except Exception:  # noqa: BLE001 — the row and the record, never the helper's report
        logger.debug("spawn: closing a background helper's row failed", exc_info=True)


def helpers_end_with_the_turn(roster: Roster) -> Any:
    """The middleware that stops what is still running when the lead's turn
    ends, and hands the lead what finished while nobody was collecting.

    A lead that says "the helpers are on it" and stops has made a promise
    nobody keeps: the chat goes idle and nothing reads their reports. A turn
    parked on a question for the person never reaches ``after_agent``, so its
    helpers run on and finish; nothing wakes the lead for them (a helper never
    starts a turn, nor answers for the person). Their reports, and those of
    helpers stopped at an earlier turn's end, reach the lead before its next
    model call: Duct's note (``helper_note``), checkpointed with the thread
    as a mid-turn message is, and never streamed or stored as anybody's words.
    """
    from langchain.agents.middleware import AgentMiddleware
    from langchain_core.messages import HumanMessage

    class HelpersEndWithTheTurn(AgentMiddleware):
        def before_model(self, state: Any, runtime: Any) -> dict | None:  # type: ignore[override]
            del state, runtime
            note = helper_note(roster)
            if not note:
                return None
            return {"messages": [HumanMessage(content=note, additional_kwargs={"lc_source": HELPER_NOTE_SOURCE})]}

        async def abefore_model(self, state: Any, runtime: Any) -> dict | None:  # type: ignore[override]
            return self.before_model(state, runtime)

        def after_agent(self, state: Any, runtime: Any) -> None:  # type: ignore[override]
            del state, runtime
            stopped = roster.stop_all("the turn ended before it was collected")
            if stopped:
                logger.info("spawn: stopped %d helper(s) at the end of the turn", len(stopped))

        async def aafter_agent(self, state: Any, runtime: Any) -> None:  # type: ignore[override]
            self.after_agent(state, runtime)

    return HelpersEndWithTheTurn()


async def _run_helper(
    graph: Any, task: str, *, parent_id: str, emit: Callable, model: Any, budget: Budget, limits: Any, facts: dict | None = None,
    recorder: Any = None,
) -> str:
    """One helper, to its last answer. Its allowlisted tool calls become rows
    under ``parent_id``; each model call is priced, emitted and budgeted.
    ``facts`` is filled as it goes, so a helper that fails still reports what
    it had spent."""
    facts = facts if facts is not None else {}
    from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

    from agents.core.activity import activity_hooks
    from agents.core.lc import UsageTracker

    async def nested(payload: dict) -> None:
        await emit({**payload, "parent_id": parent_id})

    # Kept with the conversation, under the Spawn call: what a helper read is
    # evidence for whatever the lead then said.
    async def _keep_use(name: str, tool_input: Any, tool_use_id: str) -> None:
        if recorder is not None:
            await recorder.record_tool_use(name, tool_input, tool_use_id, parent_id=parent_id)

    async def _keep_result(name: str, result: Any, tool_use_id: str, is_error: bool) -> None:
        if recorder is not None:
            await recorder.record_tool_result(name, result, tool_use_id, is_error=is_error, parent_id=parent_id)

    on_use, on_result = activity_hooks(nested, _keep_use, _keep_result)
    tracker = UsageTracker(model)
    # The parent's usage scope for a call in a nested namespace.
    scope = {"langgraph_checkpoint_ns": "tools:spawn"}
    answer, stopped, refused = "", False, ""

    async def _priced(message: Any) -> None:
        event = tracker.feed(message, scope) or tracker.flush()
        if event is None:
            return
        # Its own scope, so the chat's stored helper spend can be summed
        # apart from every other nested call (agents/insights/spawn.py).
        event = {**event, "scope": HELPER_SCOPE}
        budget.add(event.get("cost_usd"))
        facts["cost_usd"] = facts.get("cost_usd", 0.0) + float(event.get("cost_usd") or 0.0)
        try:
            await emit(event)
        except Exception:  # noqa: BLE001 — the bill's row, never the run
            logger.debug("spawn: usage emit failed", exc_info=True)

    stream = graph.astream(
        {"messages": [HumanMessage(content=task)]},
        config={"recursion_limit": getattr(limits, "recursion", 100)},
        stream_mode="updates",
    )
    async for update in stream:
        for value in (update or {}).values():
            messages = value.get("messages") if isinstance(value, dict) else None
            for message in messages or []:
                if isinstance(message, AIMessage):
                    await _priced(message)
                    refused = refused or refusal_of(message)
                    facts["tool_calls"] = facts.get("tool_calls", 0) + len(message.tool_calls or [])
                    for call in message.tool_calls or []:
                        facts["last"] = call.get("name", "")
                        await on_use(call.get("name", ""), call.get("args") or {}, call.get("id") or "")
                    text = _text(message.content)
                    if text and not message.tool_calls:
                        answer = text
                elif isinstance(message, ToolMessage):
                    await on_result(message.name or "", message.content, message.tool_call_id, message.status == "error")
        if budget.exhausted:
            stopped = True
            break
        if refused:
            break
    facts["stopped"] = stopped
    if stopped or refused:
        await stream.aclose()
    if refused:
        # Said to the lead as what it is. "Finished without a report" sent it
        # looking for a fault in its own brief.
        facts["refused"] = refused
        return (
            f"The helper's model declined this task ({refused}) and read nothing more. Reword the task, "
            "or do this part yourself."
        )
    answer = answer.strip() or "The helper finished without a report."
    if len(answer) > MAX_ANSWER_CHARS:
        answer = answer[:MAX_ANSWER_CHARS] + "\n[cut: the helper's report was longer]"
    if stopped:
        answer += f"\n\n[Stopped early: helpers in this chat reached the ${budget.cap:.2f} budget.]"
    return answer


def _text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    return ""


def _pinned_report(tool: Any, report: str) -> Any:
    """BuildReport with ``report`` fixed: the helper revises that report and
    can neither start a new one nor reach another."""
    from langchain_core.tools import StructuredTool
    from pydantic import create_model

    fields = {
        name: (field.annotation, field)
        for name, field in tool.args_schema.model_fields.items()
        if name != "report"
    }
    args = create_model("PinnedBuildReportArgs", **fields)

    async def build(**kwargs: Any) -> Any:
        return await tool.ainvoke({**kwargs, "report": report})

    return StructuredTool.from_function(
        coroutine=build,
        name=tool.name,
        description=tool.description + f"\n\nThis helper revises one report only: {report}. Every call stores its next version.",
        args_schema=args,
    )


__all__ = [
    "BACKGROUND_NOTE",
    "SPAWN_DESCRIPTION",
    "STEER_DESCRIPTION",
    "STOP_DESCRIPTION",
    "WAIT_DESCRIPTION",
    "SpawnArgs",
    "build_spawn_tool_lc",
    "helpers_end_with_the_turn",
]
