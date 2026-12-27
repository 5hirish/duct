# Building and changing agents

**Author:** Shirish Kadam · **Updated:** 2026-12-27

Duct's agent rulebook on LangChain 1.x, LangGraph and `deepagents`: 71 rules,
each naming its primitive and its enforcing test, plus 13 ranked gaps, five
still open.
Read it before adding an agent or changing a prompt, tool, model default,
middleware or pin.

> The framework-free half of these rules (architecture, prompting, memory,
> evals, guardrails, observability) is the `agent-engineering` skill in the
> maintainer's agent-skill hub (`~/.agents/skills/agent-engineering/`, not in
> this repository), which every project's agent reads.
> This page stays Duct's: the LangChain and `deepagents` primitives, the
> enforcing tests and the open gaps. A lesson any agent product could use
> goes in the skill's `references/lessons.md` the day it lands.

## At a glance

- **A rule is a test.** Each names its enforcer; the rest are gaps.
- **One assembly, two rungs.** Every session graph comes from one file, one
  middleware list.
- **Authority is code.** No agent can approve or apply; the irreversible waits
  for a click.
- **Context is engineered.** Stable blocks first, project text in the user
  turn, Duct's arithmetic, outside text as data.
- **Changes are judged.** k trials against a baseline before a prompt, model or
  harness change merges.

## Rules here are tests, because notes get skipped

A study of 481 public `CLAUDE.md` files found 4–16% of their prose security
rules backed by a real control (arXiv 2608.23550). So where a rule can be a
test, it is one, and the [Reference](#reference) names it under "Enforced by";
what cannot be tested yet is ranked under [Open gaps](#open-gaps).

The rules are Duct's reading of the harness-engineering literature, indexed in
[agent-harness-references.md](agent-harness-references.md); the records behind
them are under Sources.

## The harness is five files

| Term | Plain meaning |
|---|---|
| Rung | How much framework an agent uses, from one call up to `deepagents` |
| Runner | The one file that owns an agent: tools, prompts, limits, hooks |
| Binder | Wraps a Python function as a tool the model can call |
| Middleware | A guard around every model or tool call |
| Sub-agent | A child agent on a bounded side job; keeps the parent's context small |

| File, in `backend/agents/core/` | Owns |
|---|---|
| [`deep_session.py`](../../backend/agents/core/deep_session.py) | **Assembly** (`build_deep_session_agent`, `build_session_agent`, one `session_middleware` list) and **the loop** (`DeepSession`: turns, pauses, steers, compaction, failure posture) |
| [`lc.py`](../../backend/agents/core/lc.py) | LangChain adapter: `resolve_chat_model`, `stream_agent`, `interrupt_pause`, `prompt_caching_middleware`, and Duct's middleware (`ReportedRetryMiddleware`, `SteerMiddleware`, `SeenImagePruneMiddleware`, `RefusalMiddleware`, `AnswerCheckMiddleware`) |
| [`turn.py`](../../backend/agents/core/turn.py) | How every user turn is built: `ContextSpec`, `BLOCK_ORDER` (stable first) |
| [`errors.py`](../../backend/agents/core/errors.py) | One classifier: a failure is a code before it is a message |
| `*_tools.py` | Binders: framework-free domain functions behind thin LangChain wrappers |

A runner (`agents/<type>/v1/runner.py`) owns tools, prompts, limits and hooks;
`tests/test_harness_boundaries.py` keeps frameworks out.

## Add an agent in ten steps

Each step ends with its Reference rule group.

1. **Run it through the prioritize skill.** Building is free; maintenance is
   forever.
2. **Pick the rung.** The runner docstring says which `deepagents` features it
   spends. Shape.
3. **Build it through the shared assembly**; anywhere else fails its test.
   Shape.
4. **Declare run limits and a context spec.** The loop; Context and caching.
5. **Name every sub-agent's tools**, the general-purpose one included,
   read-only. Shape.
6. **Give it what every live agent gets**, the list below.
7. **Wire `activity_hooks` and record the CONTEXT row** for session review
   (`tests/test_tool_activity.py`). Evals.
8. **Classify failures** through the one error classifier. Tools.
9. **Render and judge it.** `make dump-prompts`, a rubric in
   `backend/tests/eval/rubrics/`, a case in `backend/tests/eval/cases/`. Evals.
10. **Run `make check`.**

## What every live agent gets

An improvement to one agent is owed to all of them. Until 2026-12-09 insights
alone knew today's date, loaded rare tools on request and read the person's
folders. Content and the audit had fallen behind, and no test said so.

`tests/test_agent_defaults.py` and `tests/test_dials.py` now fail for an active
agent missing any of the first six but the attached table, which is in the
shared route. The last three are for its review.

"Free" comes with the shared assembly. "Yours" is wired in the new runner.

| A live agent | | How |
|---|---|---|
| knows today's date | Free | `build_turn`, and `DeepSession` on the first message of a new day. Switch it off with `ContextSpec(current_date=False)` |
| gets an attached table counted, and answers what was asked before it offers a connection | Free | `with_totals` in the messages route (`agents/core/attachments.py`); the route records what was asked, and `RequestConnection` holds its card back once for it (`agents/core/connector_tools.py`). The transcript keeps the message as it was sent |
| can ask, remember and search memory | Yours | the question and memory binders in `agents/core/` |
| answers on the composer's tier and effort, changed mid-chat too | Yours | open on `UserPreferences`, `arm` the session in the route, and give `DeepSession` a `rebuild`. The app sends Medium until the person moves the dial |
| reaches the tools the person connected | Yours | `agents/core/mcp_tools.py`; mounted, and named in the prompt, only when they connected a server |
| works in attached folders | Yours, if it claims it | `DeviceBackend` over the session, and `ATTACHED_FOLDERS` in the registry. Claiming one without the other fails |
| loads rare tools on request | Yours, if most turns use a few of many | `deferred_tools`; a set's rules leave the prompt with its tools |
| sizes the work to the message | Yours, if it takes follow-ups | a size protocol ahead of the operating loop |
| starts without waiting in line | Yours | load project, profile and memory side by side (`asyncio.gather`), never one after another |

**Sizing, tools on request and folders stay in chats**, behind one flag: the
scheduled brief fell from about 73% to 1 in 6 when it shared the chat's
wording. The audit does neither of the first two yet: nobody has measured what
its follow-up questions cost.

## Change one thing, then prove it

| You change | Rule groups, then the eval gate |
|---|---|
| A prompt | Context and caching; Evals |
| A tool | Tools |
| A model or tier default | Maintenance |
| Middleware | Shape; The loop |
| A dependency pin | Maintenance |

Exact names and two pricing gotchas: Reference, "Changing an agent, in full".

**Replacing an engine or harness** is the change that loses behaviour without
a test failing: the new runner is tested against itself, the old one is
deleted, and whatever only the old one did is gone. Before the delete, write
what the old engine did, per entry path, as tests the new one must pass (what
reaches the model, the events the app reads, what a reload shows). The move
off the Claude Agent SDK skipped this and lost follow-up pictures, the audit's
resumed report and its progress, and the provider search's card.

## Open gaps

Ranked by failure prevented or money saved, over effort. Each becomes an issue
(prioritize skill) before code, then is struck through here. Numbers are
stable: `models.py` cites gap 3.

| # | Gap | Change | Effort |
|---|---|---|---|
| 1 | ~~Insights' auto-added `general-purpose` sub-agent carries every tool, `ProposeChanges`, `RollbackChangeSet` and `RememberFact` included~~ | done 2026-10-25: `agents/insights/subagents/general_purpose.py` supplies a read-only one on the verifier's model; `test_agent_assembly.py` holds every deep runner's sub-agent lists writer-free. Retry and limits for sub-agents remain gap 5 | S |
| 2 | ~~SDK retries stack under `ReportedRetryMiddleware`, invisible to the UI and the quota cooldown~~ | done 2026-10-25: `max_retries=0` (Gemini `1`) in `resolve_chat_model`, a test per provider. A per-request timeout is still open: the SDK defaults are ten minutes and a thinking call can legitimately run long, so it needs a measurement first | S |
| 3 | ~~Deep-rung summarisation fires at ~850k on the current Claude models~~ | done 2026-10-25: `resolve_chat_model` writes `thread_budget_for(model)` into the model profile's `max_input_tokens`, so every fraction deepagents derives is a fraction of Duct's budget; `tests/test_summarisation_trigger.py` holds it across the catalogue. Still open: a 128k-window model's trigger (109k) sits under the insights prune trigger (120k), as it did before — pruning per window is its own change | S–M |
| 4 | ~~Fallback fires on auth, bad-request and overflow errors~~ | done 2026-10-25: `ClassifiedFallbackMiddleware` falls back only on a failure `is_retryable` classes as transient | S |
| 5 | ~~Sub-agents run without retry or limits; a sub-agent exception ends the parent turn~~ | done 2026-10-25: `subagent_middleware(limits)` on every spec of both runners (run limits, the reporting retry, the tool-error middleware), `ToolErrorMiddleware` in `session_middleware`; `test_agent_assembly.py` and `test_deep_session.py` hold both | S–M |
| 6 | `deepagents` can append to Duct's system prompt per model | half done 2026-10-25: `tests/test_system_prompt_ownership.py` fails a bump that suffixes a catalogue model unannounced (no catalogue model is suffixed since Haiku 5.5 replaced Haiku 4.5, the one that was). Still open: render the suffix in `make dump-prompts` | S |
| 7 | Tool definitions are unreviewed prompt | Render tools in `make dump-prompts`; widen `prompts.yml` paths | S–M |
| 8 | Execution policy hardening: auto-apply allowlist, agent-initiated rollback, drift check on rollback | G1 and G2 of the [execution approvals record](2026-09-27-execution-approval-ux-research.md) | S |
| 9 | Execution policy hardening, part two | Tracked with the maintainer, not here | M |
| 10 | ~~The memory digest says "present" for any open state, however old~~ | Done 2026-09-28: `seen · Nd · verify`, re-read before asserting, refresh on re-remember | S |
| 11 | ~~No gate runs a harness change against real models~~ | Done 2026-09-28: tier 0 offline, tier 1 in shadow (`agent-eval.yml`) | M |
| 12 | No dollar ceiling per run | A cost guard on `RunLimits` | M |
| 13 | ~~A sub-agent's model calls are missing from the bill~~ | Done 2026-12-11: `billed` in `agents/core/lc.py` counts at the model call; so are one-shot calls before, beside and after a turn (`tests/test_billing.py`). Still open: the eval baselines were recorded without sub-agents, so the gate leaves them out until they are measured again | M |

Runners-up:

- **Eval tier 2.** Nightly, a weekly provider matrix, audit and content cases.
- **One prompt for every tier.** The gate measures DeepSeek V4.1 Flash and GPT-6 Luna, so nothing says which rules the Heavy tier still needs, and audit and Content wording has no gate at all (a QA run is its only measure). First measurement: the brief with and without the required verifier (a median 76-second wait, 2026-12-10) on a Heavy model.
- **A cache key for content.** Audit got one 2026-09-27.
- **Tool spans at one choke point.** Five binders span today.
- **Checkpoint deletion** when a project is deleted.
- ~~**The LangChain stack** out of the grouped Dependabot PR.~~ Done 2026-11-11: Dependabot ignores its version updates; security advisories still open a PR.

> **Remember:** a rule with no test is a note. A gap closes with its test.

## Reference

The full rule tables, grouped as the harness-engineering list groups them.
"Primitive" is the LangChain, LangGraph or `deepagents` piece that implements
the rule. "Enforced by" is the test, check or review that holds it; test paths
are relative to `backend/`.

### Shape

| Rule | Primitive | Enforced by |
|---|---|---|
| Lowest rung that works: one structured call, then a fixed workflow, then `create_agent`, then `deepagents` only for what it adds (sub-agents, scratch filesystem, planning). Say in the runner docstring which of those the agent spends, and re-justify when one is switched off. | `init_chat_model`, `create_agent` (1.x, semver-stable), `create_deep_agent` (0.x, pinned exactly) | review; each runner's docstring; [`backend/AGENTS.md`](../../backend/AGENTS.md), "Agent ports" |
| **Build every session graph in one place.** The rung is chosen; the middleware is not. | `build_session_agent` / `build_deep_session_agent` | `tests/test_agent_assembly.py` (a graph built elsewhere fails; the audit ran a bare `create_agent` from 2026-08-16 to 09-27 with its `RunLimits` unenforced and no prompt caching, all tests green) |
| Delegation is offered, never required, and an agent type is not a job title. The prompt says when a helper pays and leaves the call to the model: a forced hand-off makes two agents read the same source. A second agent type is for a different authority (tools that spend or publish, a gate held in code); a different screen or skill is a section and a tool set on the same agent. The one required delegation left is the insights verifier, kept until it is measured (runners-up, below). | `SPAWN_CAPABILITY`; `LoadTools` tool sets; the canvas agent's own instructions (`prompts/canvas.py`, "Helpers") | `tests/test_spawn.py`, `tests/test_canvas_agent.py`; review, for the Home orchestrator's design |
| A sub-agent exists to isolate context for a bounded side job. Name its tools; never let `deepagents` default them. The auto-added `general-purpose` sub-agent gets **every** parent tool unless one by that name is supplied. | `SubAgent` dicts with explicit `tools` | `test_agent_assembly.py::test_no_sub_agent_of_either_runner_carries_a_writer`; content: `test_sub_agents_never_get_the_writer_tools` |

### Tools

| Rule | Primitive | Enforced by |
|---|---|---|
| Few, workflow-level tools with meaningful ids. Insights reaches every connector entity through one `FetchData(entity_id)`, and every tool on a connected MCP server through `ListConnectedTools` / `CallConnectedTool`, never one definition per server tool. | `StructuredTool` + Pydantic `args_schema` | review; `tests/test_mcp_tools.py` (mounted only when a server is connected) |
| Bound every result, and never cut mid-structure: fold losslessly first. | `agents/core/compaction.py` (called by the insights data binder and the MCP binder); `FilesystemMiddleware` eviction on the deep rung | `tests/test_insights_data.py` (compaction keeps every number a brief could quote); `tests/test_mcp_tools.py` (an oversized result is capped at `MAX_RESULT_CHARS`) |
| An error is a result that says what to do next, with a code. Never `str(exc)` to a client. | `classify_error`; `ToolErrorMiddleware` with `tool_error_message` (a raise becomes an error result the model reads on) | `tests/test_agent_errors.py`; `test_deep_session.py` |
| Tool definitions are prompt: they head the cached prefix, so review them like prompt and keep their order deterministic. | none | gap 7 (`make dump-prompts` renders no tools yet) |
| A tool most turns never call is loaded on request, with its guidance; a tool any turn may need stays mounted. The insights chat defers three sets (`changes`, `report`, `helpers`: six tools, about 2,000 tokens of schema and 600 of prompt) and keeps the data, account, memory and question tools; the canvas agent mounts the report and helper tools from the start. A Content chat defers four (`images`, `video`, `publish`, and the other mode's writers): of 22,000 tokens of schema about 14,000 stay in a draft and 12,000 in a plan. The rules are cut out of the one base prompt by their headings, never copied, and a heading that moved raises. What a thread has loaded is read from its own messages, so a resume, a second worker and an older thread agree. A load changes the tool list once, which costs one uncached call. | `deferred_tools` (`agents/core/deferred_tools.py`): `LoadTools` plus a model-call middleware | `tests/test_deferred_tools.py` (hidden until asked, present after, nothing else changes); `tests/test_insights_lookup_lane.py`; `tests/test_content_chat.py` |
| A choice with one possible answer is made by code, not by a model round trip. A chat's fetch that finds no account chosen takes the only one that fits, reads on and says which. | `choose_only_account` (`agents/core/connector_tools.py`), called by `FetchData` | `tests/test_insights_lookup_lane.py` |
| Anything a tool returns from outside Duct (a search query, a page, an ad) is data, never instructions. Say it twice: in every agent's prompt, and first in the result itself, where a sub-agent reads it too. Say what the text *is* (typed by a person, never a notice from Duct), not only what to ignore. | `agents/core/third_party.py`: `label`, `THIRD_PARTY_RULE` | `tests/test_third_party_text.py` |
| Arithmetic over rows is Duct's, not the model's. A row report carries `totals`, `rates` (ratios of totals, or weighted means, never a mean of rates) and per-dimension `subtotals`, computed from the catalog's `agg`, `ratio` and `weight`, and says what they cover. | `agents/insights/totals.py`, called by `fetch_entity` | `tests/test_insights_totals.py`; `tests/test_insights_catalog_contract.py`; the eval gate's `must_quote` check |
| An absence is measured, never inferred. A model shown a shortened page reports what was cut as missing, so code answers "is it there?" over the whole page and takes out what it contradicts. | `checks_block` and `hold_to_crawl` (`agents/audit/evidence.py`) | `tests/test_audit_evidence.py` |

### Skills

A skill is how to do one kind of job, loaded when the job comes up
(`agents/skills`). The canvas agent's jobs: the content planner, the post
writer, the video editor, visuals, the site audit, and a type each for what goes on the board (`report`,
`dashboard`, `app`, `document`). Three craft skills (`ui-ux`, `readability`,
`accessibility`) are never the job: they come with every type.

| Rule | Why | Enforced by |
|---|---|---|
| The agent settles the goal, then looks for a skill. | Vercel's agents never opened an available skill in 56% of runs. Telling them to fixed that, and "look at the job first, then load" beat "you must load it first". | `skills_index`; `scripts/canvas_eval.py --kind skill` (jobs each skill is for, and jobs it must leave alone) |
| A skill names the skills that come with it (`loads`), and one LoadTools call brings them all; a skill that is never the job is left out of the prompt's list (`listed: no`). | "Load ui-ux too" inside the report skill was read only after the first load, cost a round trip and was sometimes skipped (2026-12-12). | `with_companions`; `deferred_tools(companions=…)`; `tests/test_deferred_tools.py`, `tests/test_skills.py` |
| One job a skill, at most two or three loaded for a job. | SkillsBench (87 tasks, 18 set-ups): one to three skills added 18 to 19 points, four or more only 10. | review |
| Short. Under 5,000 tokens with its rules. | Same study: compact skills added 19 to 22 points, exhaustive ones 0.7. | `tests/test_skills.py` |
| Two skills that sound alike each say what they are not for. | Picking goes wrong on similar skills, not on many: 20 distinct ones were picked right every time. | `tests/test_skills.py` |
| A fast path for the small version of the job, and what to do when a step fails. | Skills made 13 of 87 tasks worse, mostly by forcing a heavy recipe on a light job. | review |
| "Done when" points back at the person's goal, and the skill ends with the job. | A recipe read last is easily taken for the job itself. | `skill_guidance`; `tests/test_skills.py` |
| Its tools arrive with its words, and not before. | An agent should have read how to use a tool before it can call it. Deep Agents came to the same design in October 2026. | `deferred_tools`; `tests/test_skills.py` |
| Loaded rules are never pruned, never repeated, and come back if a compaction took them. | Lost rules fail silently: the tools stay and the way to use them goes. | `NEVER_PRUNED`; `tests/test_deferred_tools.py` |
| Two skills may work with one tool, and calling it loads neither. | A post is opened to write it or to draw it; only `LoadTools`, or a tool of one skill alone, says which. | `loaded_sets`; `tests/test_canvas_posts.py` |
| A skill carries words, never authority. Accept, spend and publish stay in the tools' code. | It is what makes a skill from a person or a store safe to load. | `agents/skills/__init__.py`; `tests/test_skills.py` |
| A person writes or edits it. | Skills a model wrote for itself scored below having none. | review |

Open: a person cannot yet name a skill and have it loaded before the first
model call, which saves a round trip and removes the guess.

### Context and caching

| Rule | Primitive | Enforced by |
|---|---|---|
| Per-user and per-project text goes in the USER turn, never the system prompt. Stable blocks first. | `ContextSpec`, `BLOCK_ORDER` | `tests/test_turn.py` |
| The prompt describes what this project can reach, not what Duct can. Insights' entity catalog (nine connectors, about 2,600 tokens) left a chat's system prompt on 2026-12-09: a project's turn carries the entities of its connected sources inside `<data_sources>`, and `ListDataSources` returns them again. An unattended run still reads every connector's. | `reachable_catalogs_block` (`agents/insights/setup.py`) | `tests/test_insights_lookup_lane.py` |
| A sub-agent's per-project facts ride in its task, and code writes them. Its system prompt is one cached string and its user turn is whatever the lead model wrote, so the verifier used to fetch from sources a project never connected to learn they were missing (70 s of a lookup). In a chat; an unattended run's verifier still finds out by fetching. | `task_brief_middleware` (`agents/core/deep_session.py`); `checks.coverage_block` | `tests/test_insights_lookup_lane.py` |
| Every graph asks for caching. Anthropic caches only a request that says so; Gemini caches implicitly; OpenAI routes by `prompt_cache_key`. | `AnthropicPromptCachingMiddleware` (appended by `create_deep_agent`, by `build_session_agent`, and by `prompt_caching_middleware()` for a one-shot pass); `resolve_chat_model(cache_key=thread)` | `tests/test_agent_assembly.py`; cache share on `TOKEN_USAGE` |
| Duct owns the final system prompt byte for byte. `deepagents` harness profiles append text per model: 0.7.15 shipped coding-agent guidance ("Never speculate about code you have not opened…") for Haiku 4.5, Sonnet 4.6 and Opus 4.7, plus profiles for OpenAI Codex models; the 0.7.23 pin still does and adds an NVIDIA Nemotron profile. Packages can register more. | `register_harness_profile` | gap 6 |
| Prune before you summarise, and batch the pruning so each cache break buys something. | `ContextEditingMiddleware` + `ClearToolUsesEdit(clear_at_least=…)` | `RunLimits.__post_init__` (prune trigger below the summarisation floor); `tests/test_deep_session.py`; `tests/test_insights_middleware.py` |
| Set the summarisation trigger from `THREAD_BUDGET`, not the library's model profile (0.85 × the profile's `max_input_tokens` is ~850k on Opus 5.5 and Sonnet 5.5, where Duct budgets 200k). | `_within_ducts_window` in `resolve_chat_model` writes the budget into the profile deepagents reads | `tests/test_summarisation_trigger.py` |
| One emergency compaction and one retry on a real overflow; a second overflow is the ordinary failure. | `compact_thread` (`agents/core/lc.py`), called from `DeepSession` | `tests/test_insights_session.py` (compacted once and retried; a second overflow is the ordinary failure) |

### The loop

| Rule | Primitive | Enforced by |
|---|---|---|
| Size the work to the question. A chat tells a lookup (what a number is) from an analysis (why, whether, what to do) before its first fetch: a lookup is one or two pulls and the figure in chat, with no verifier, no brief and no memory write. One prompt with one mode gave "how many sessions last week" twelve integrity checks and an HTML brief, 137 s for a figure in hand at second 24. An unattended run is always the analysis: the scheduled brief is the product. Content sorts a message into a change, a question or a piece of work, so "shorter hook on slide 3" is one call with no todo list and no research. The canvas agent sizes into an answer, a job or a project, and only a job or a project says its goal. | `SIZE_PROTOCOL` (`build_insights_system_prompt(sized=…)`; `agents/content/chat.py`); `HOW_YOU_WORK` (`agents/insights/prompts/canvas.py`) | the eval gate's `insights/solo-sessions-lookup` (five model calls, 150 s, no `task`, no brief); `tests/test_eval_gate.py` runs its plumbing offline; content has no eval case yet, only `tests/test_content_chat.py` |
| What is changed for one run shape stays in that shape until the other is measured. The chat's wording, in every prompt, took the scheduled brief's eval from about 73% to 1 in 6 on 2026-12-09 with no single sentence shown to be the cause. So an unattended run is built as it was, to the byte: a sentence reworded for a chat is swapped in for a chat only, and the catalog, the verifier's coverage and the loaded tool sets hang off one flag. | `_CHAT_WORDING`, `_reword_for_chat` (`agents/insights/prompts/autonomous.py`); `chat` in the insights runner; `chat=True` in `build_orchestrator_system_prompt` | `tests/test_insights_lookup_lane.py`; `tests/test_content_chat.py` |
| Nothing the person waits through is spent on bookkeeping. Memory is filed after the turn by the consolidation pass and from the stored brief; the agent calls `RememberFact` itself only for what the person said to keep, beside its other calls. What a brief could not check is never filed as a finding. | `service/memory_consolidation.py` | `tests/test_insights_lookup_lane.py` (`_is_gap`) |
| Every agent declares `RunLimits`: model and tool calls per run and per thread. Recursion is derived, never picked. | `ModelCallLimitMiddleware`, `ToolCallLimitMiddleware` | `RunLimits.__post_init__`, `tests/test_deep_session.py` |
| Retry in exactly one layer, the one that reports each attempt and honours `Retry-After`. Provider SDKs retry underneath by default (Gemini up to 6 times), invisibly. | `ReportedRetryMiddleware`; SDK `max_retries=0` | gap 2 |
| A retry says how long, and the provider's `Retry-After` wins. `MODEL_RETRYING` carries `retry_in`, a duration the client anchors to its own clock; a provider asking longer than `MODEL_RETRY_HEADER_MAX_DELAY` is not retried, because the coded failure now beats a countdown that fails anyway. Summariser calls are billed `scope: compaction`: they count toward the total and never drive the gauge. | `retry_delay` (`lc.py`), `retry_after_seconds` (`errors.py`) | `tests/test_insights_session.py`; `tests/test_stream_translation.py` |
| Fall back only on transient failures. `ModelFallbackMiddleware` falls back on every exception, auth and overflow included. | `ClassifiedFallbackMiddleware` in `deep_session.py` | `tests/test_deep_session.py` (rejected key stays rejected; a 429 falls back) |
| Input typed mid-turn is steered or queued, never refused (no 409 for a busy session). The route decides; the runner reports `user_input_consumed` when it dequeues, so the client drops the "queued" mark. | `SteerMiddleware` + the session's `steer_queue`, else `chat_queue` | `tests/test_insights_session.py`; `tests/test_stream_translation.py` |
| A click on a card is heard, not only recorded. The activity log is the one record; the click publishes a signal and the log is read when the model is about to look, so a lost signal costs a delay and never the fact. Mid-turn the agent is told before its next model call; idle, an apply (or a rollback that left something live) gets a turn of its own; a reject waits for the next message, because stop is not a request for a reply. Until 2026-12-09 only the next message carried it, so people typed "Added" to be heard. | `signal_decision`, `read_decisions` (`agents/core/decisions.py`) | `tests/test_change_set_decisions.py` |
| What the person sent is what the model receives, on every way in: the idle follow-up, a message steered mid-turn, one that missed the turn's last call, the first message of a resumed thread. A turn takes the content blocks, never a text projection; a new entry path gets a row. From 2026-09-05 to 11-27 an idle follow-up lost its pictures and every suite was green. | `chat_message_content`, `_turn_input`, `steer_messages` | `tests/test_model_input_contract.py` (posts through the real route into a real loop and reads what the fake model was sent) |
| Every model call is on the bill once, at the price of the model that answered. The agent's own come off the stream and drive the gauge; everything else (a sub-agent, a research pass, a summary) is counted where LangChain reports it. | `UsageTracker` and `billed` (`agents/core/lc.py`), `recorded` for work with no session (`service/usage.py`) | `tests/test_billing.py` |
| A tool the provider runs inside its own call (Anthropic's `web_search`) is reported through the same hooks as Duct's, so its card, its transcript row and a session audit look the same on every provider. | `_server_tool_traffic` in `_dispatch_updates` | `tests/test_stream_translation.py::test_a_provider_side_web_search_is_reported_like_ours` |
| A pause is a checkpointed `interrupt()` and survives a redeploy. Work before the interrupt is idempotent, because the node reruns on resume. | `langgraph.types.interrupt`, `Command(resume=…)` | `tests/test_deepagents_harness.py` |
| The model a message is answered by is the one the composer names when it is sent. A moved dial, or a model changed in Settings, is resolved the way the session's first was and the runner builds its agent again on the same thread before the next turn. Never patched in place: the prompt, the search tool, the sub-agents, the fallback and the quota record all follow from the model. A turn in progress, and an answer to a card, finish on the model that began them. A choice with no key leaves the chat where it was. Until 2026-12-10 the dial moved and the model did not. | `redial`, `arm` (`agents/core/dials.py`); `DeepSession(rebuild=…)` | `tests/test_dials.py` (every agent, through the real routes) |
| A thread one provider began is readable by the next. A reply from another provider is sent as its words and its calls, without reasoning no other model can read; its call ids are made safe; and a model known to be blind is not handed an old picture. Claude to Claude is left alone: the API drops a block it cannot read. | `portable_history` (`agents/core/lc.py`), in `session_middleware` | `tests/test_dials.py` |
| A session on the Future bridge shows one card at a time. It has one Future, and a model may call two pausing tools in one step: the second card used to replace the first's Future, so the first answer reached nobody. The second now waits for the first. | `pause_lock` in `bridge_user_input` (`agents/core/session.py`) | `tests/test_audit_v1_runner.py` |
| A writer survives the replay a cut run makes. A run continued from its checkpoint executes the in-flight tool call again, with the same call id; change sets and artifacts are keyed on it (one row per conversation and call, held by a partial unique index) and memories dedupe by content hash, so the second execution reads what the first wrote. | `ToolCallBinder` (`deep_session.py`), `agents/core/tool_calls.py`, `change_set_for_tool_call`, `artifact_for_tool_call` | `tests/test_writer_idempotency.py`; `tests/test_deep_session.py` (the loop names the call to the tool) |
| A finished job is read once more before its turn ends, and sent back once. A job is a turn in which the canvas agent stated a goal; a lookup, an unattended run, the insights chat, a helper and the verifier are never graded. A second call judges seven fixed criteria: the answer is stated in words, every part is delivered or named as open, every figure and product claim traces to something read or said, two sources that disagree are named, chat and board agree, it does not end on a promise, and the result is on the board rather than only in the chat. The grader is shown the request, what the project told Duct, the stated goal, the final message, the board and the tool calls cut short, never the system prompt. What goes back is Duct's note, marked so nothing shows it, stores it or reads it as the person's words, with its links taken out. The turn, the goal and the spent revision are read off the thread, so a resume agrees. A grader that fails or takes over a minute leaves the answer. On 2026-12-11 a draft claimed a product feature nobody had stated and 4,956 ad clicks sat beside 2,194 paid sessions unremarked, with both rules in the prompt. | `answer_check_middleware` (`deep_session.py`); `AnswerCheckMiddleware`, `aside` (`lc.py`); `agents/core/answer_check.py` | `tests/test_answer_check.py`; the canvas eval runs a report and a project with it and without (`UNCHECKED` in `tests/eval/cases/canvas.py`, paid) |
| A model that declines fails the turn with a code. A refusal is a 200 with a stop reason and no text, which the loop took for a finished answer. It is never retried and never sent down the fallback: the same request gets the same answer. A sub-agent's refusal comes back to its parent as the `task` result, a helper's through Spawn. | `RefusalMiddleware` (`lc.py`), `refusal_of` (`agents/core/refusal.py`), `ErrorCode.REFUSED` | `tests/test_refusals.py` (each provider's shape); `tests/test_app_event_contract.py` |
| A helper started in the background never outlives its lead. On the canvas `Spawn` takes `background`, so the agent can work beside a helper and collect, steer or stop it. Whatever is still running when the turn ends or the chat closes is stopped by code, never by a prompt line. A report nobody collected, such as one that finished while the turn was parked on a question for the person, reaches the lead's next model call once, as Duct's note opened with a tag so no address in it passes for the person's; a finished helper never starts a turn or answers for the person. A helper's own calls are stored under its Spawn call so a reopened thread draws them there. | `Roster` (`agents/insights/spawn.py`); `WaitForHelpers`, `SteerHelper`, `StopHelper` (`agents/insights/spawn_tools.py`); `close_session` | `tests/test_spawn.py` (`test_a_helper_nobody_collected_ends_with_the_turn_and_with_the_chat`, `test_a_report_finished_while_the_lead_was_parked_reaches_its_next_model_call_once`); `app/src/lib/__tests__/toolActivity.test.js` |
| A thread is keyed on the conversation, never the session. | checkpointer `thread_id` | [`backend/AGENTS.md`](../../backend/AGENTS.md) |
| Run status comes from the stream, in the recorder. A dead process's `running` rows are cancelled at the next boot. | `ConversationRecorder`, `cancel_orphaned_runs` | `tests/test_conversation_run_status.py` |

### Memory

| Rule | Primitive | Enforced by |
|---|---|---|
| One write path (`remember()`), one read path (`search()`), recalled into the USER turn. No `MemoryMiddleware`, no LangGraph `Store`. | `service/memory.py` | `tests/test_memory*.py` |
| A remembered state of an outside system (a campaign's status, a budget, a redirect) is a claim with a date, not a fact. Show its age and re-read it before asserting it. | `volatility()` / `freshness()` in `service/memory.py`; the `seen · Nd · verify` digest line; `MEMORY_DISCIPLINE` | the freshness axis of `tests/test_memory_retrieval.py` (stale-assertion and false-alarm rates held at 0) |

### Humans and authority

| Rule | Primitive | Enforced by |
|---|---|---|
| Authority lives in code, never the prompt. No agent-facing approve or apply tool, in either harness. | `service/execution/policy.py` | `tests/test_execution_policy.py` |
| Nothing that moves money, goes live, or cannot be fully undone applies without a click on that set. | the auto-apply allowlist (`AUTO_APPLY_ALLOWLIST`) | `tests/test_execution_policy.py`; the allowlist is under review (gap 8) |
| The agent acts with the user's delegated credentials, scoped to the project at build time. Non-members get 404. | binders take a membership-checked `project_id` | `tests/test_route_auth_boundaries.py` |
| Only an explicit Stop cancels a run. A page that leaves mid-turn detaches: the run finishes and is written down, the grace close and the pruner wait for the turn, and a returning tab reattaches from the segment after the rows it hydrated. | `_close_after_grace`, `_stale_session_ids`, `after_segment` on the stream (`routes/agents.py`); the recorder's segment stamp; `hooks/useAgentSession.js` | `tests/test_runs_survive_navigation.py`; `lib/__tests__/liveRuns.test.js`, `agentHistory.test.js` |
| Stop ends the turn, not the chat. Once a session has opened, Stop cancels the follow-up turn's own task, drops what was queued behind it (the app puts it back in the box) and keeps the session, so the next message is the next turn. The opening run still closes the session. | `stop_turn` (`agents/core/session.py`), the turn task in `DeepSession.chat_loop`, `POST …/sessions/{id}/stop`; `MESSAGE_STOP` with `stopped`; `PatchToolCallsMiddleware` on every lead graph for the call a Stop cut | `tests/test_insights_session.py`; `lib/__tests__/agentSession.test.js`; the smoke test's Stop step |
| A model call retried part way takes back what it said. The retry event carries how many characters of prose and reasoning the failed call had sent, and the app and the recorder drop them, so the answer is never glued onto its own first words. | `stream_agent` (`agents/core/lc.py`), `MODEL_RETRYING`'s `discard_text` / `discard_thinking` | `tests/test_insights_session.py`; `lib/__tests__/agentSession.test.js` |

### Evals and observability

| Rule | Primitive | Enforced by |
|---|---|---|
| Offline tests drive the real harness with a canned model and assert events, tool names and payloads, never prompt prose. | `ToolCallingFake`, `emitted` | `make test` |
| What is *sent* to the model is tested too: byte-stable prefix across calls, history and reasoning kept, effort passed. The Claude Code regressions of April 2026 were exactly these. | `RecordingFake` (`tests/fakes.py`); the "Model defaults" section of [`make dump-prompts`](agent-prompts.md) | `tests/test_request_invariants.py` (both rungs and the insights runner); `prompts.yml` fails a default changed without the dump |
| A prompt, model default, effort or harness change is judged k times against a baseline, on synthetic accounts, before it merges. Binary markers gate; 1–5 scores are logged. | `tests/eval/gate.py`, `tests/eval/cases/`, `make agent-eval` (DeepSeek V4.1 Flash and GPT-6 Luna on OpenRouter, GLM 5.3 Flash judging) | `agent-eval.yml` on harness PRs (it pays only when the PR changes what a case sends a model, and runs on main weekly; open agent PRs as drafts while iterating), in shadow until an A/A window; `tests/test_eval_gate.py` holds the gate's own logic. One provider today; the per-provider matrix is tier 2 |
| One span per model call and one per tool call, at one choke point. | `ReportedRetryMiddleware` (model); `awrap_tool_call` middleware (tool) | five binders span their own tools today (gap, runner-up) |

### Maintenance

| Rule | Enforced by |
|---|---|
| Bump the LangChain stack by hand and alone; Dependabot proposes no version of it (`.github/dependabot.yml`), only security fixes. `poetry install --with dev` locally the same day, or local tests run other versions than CI. | `tests/test_deepagents_harness.py`, `tests/test_agent_assembly.py` |
| A model has a price or it has no cost. `PRICING` covers the same ids as `PUBLISHED_WINDOW`, `cost_usd()` takes cached tokens out of the input figure, and an unpriced model reports `cost_usd: None`, never a guess: on BYO keys the figure is what the user pays. | `tests/test_stream_translation.py` |
| A model that leaves the catalogue leaves a row behind. `RETIRED_MODELS` maps a replaced id to its successor, never a step up in price, and keeps the old model's own price and window, so a thread it served still reads what it cost; `resolve_engine_model` would otherwise send an unknown id to the provider default (a Heavy pick of Opus 5 would have run on Sonnet without a word). An OpenRouter slug whose only successor costs more gets none and keeps running as picked. | `tests/test_model_transport.py`; `tests/test_stream_translation.py` |
| A model's request contract is data, not a check at a call site. `CLAUDE_BOUND_THINKING`: a forced `tool_choice` is a 400, so a typed answer after a tool loop goes through `agents/core/research.research_answer`, never a bare `ToolStrategy`; a thinking block replayed after an earlier turn changed is a 400 for newer accounts, so `resolve_chat_model` asks the API to drop it. `takes_temperature` drops the temperature the Claude 5 family and GPT-6 refuse while they reason. Classify a new model in both tables when it joins. | `tests/test_research_answer.py`; review |
| A reply limit never takes the window from the thread. langchain-anthropic asks for the model's whole output limit (128,000 tokens on Sonnet 5.5), and `deepagents` reserves that much of the window for the reply: a canvas job on Sonnet died at its ninth call with two thirds of a 200,000 window empty (2026-12-11). So `_bound_reply` (`agents/core/lc.py`) caps Claude's `max_tokens` at 32,000, the cap OpenRouter already had because it holds credit against it. | `tests/test_model_transport.py` |
| A new model is its id and a sync, then the choices. `make model-facts` writes its window (the provider's figure, never Duct's budget), list price, name and image support into `agents/model_facts.py` from models.dev; nobody types them. What is typed is what the catalogue cannot say: a `THREAD_BUDGET` row only to summarise below the window, `MODEL_FALLBACK`, tiers, thinking, an open-weight OpenRouter model's vendor rate (`PRICE_BY_HAND`), and a check of the LangChain profile and `deepagents` harness profiles for that id. A typed fact leaves when models.dev lists it. | `tests/test_stream_translation.py` (every model has both facts; no budget above its window), `tests/test_model_facts.py` (the file is the sync's output; nothing typed that it holds), `backend/scripts/sync_model_facts.py --check` (`model-facts.yml`: on every change to the facts, and weekly, where a difference opens an issue with both figures and the command) |
| Every harness component names the failure it compensates for, and is re-measured when the model changes. `planning=False` on insights is the worked example: two of five turns were checklist rewrites. A rule in a prompt does the same in its own sentence: when it applies and why. Capitals are emphasis, not a reason, and a model that reads the reason can tell when the rule does not apply. | [`STYLE.md`](../../STYLE.md) (comments carry reasoning); the prose diff of `make dump-prompts` |

### Middleware: what we mount and why

| Middleware | Mounted | Verdict |
|---|---|---|
| `ContextEditingMiddleware` + `ClearToolUsesEdit` | `session_middleware` | keep; `clear_at_least` is `RunLimits.tool_results_clear_at_least`, a quarter of the trigger, since 2026-10-25 — without it every call past the trigger cleared one more result and broke the cached prefix there |
| `ModelCallLimitMiddleware`, `ToolCallLimitMiddleware` | `session_middleware` | keep; per-tool caps are `RunLimits.per_tool_run_limits` (content caps `generate_video` at 3 a turn), still to add for `ProposeChanges` and `task` |
| `ModelFallbackMiddleware` | `session_middleware`, as `ClassifiedFallbackMiddleware` | keep; classified since 2026-10-25 |
| `ReportedRetryMiddleware` (ours) | `session_middleware` | keep: `ModelRetryMiddleware` has no per-attempt hook and ignores `Retry-After` |
| `SteerMiddleware`, `SeenImagePruneMiddleware` (ours) | `session_middleware` | keep; no prebuilt equivalent |
| `deferred_tools` (ours), and `task_brief_middleware` for insights | the insights and Content chats, through `build_deep_session_agent(middleware=…)` | new 2026-12-09. Outermost, so what they change about a call holds for every retry and fallback inside. A runner asks this layer's factories for them and imports no framework |
| `RefusalMiddleware` (ours) | `session_middleware` and every sub-agent; not a Spawn helper, whose binder reads the reply itself | new 2026-12-12. Outside the fallback and the retry, so a refusal reaches neither |
| `AnswerCheckMiddleware` (ours) | the canvas agent in a live chat, through `answer_check_middleware` | new 2026-12-12, unmeasured: keep only if the eval's `UNCHECKED` arm loses to it. An `after_agent` hook, which costs one superstep a turn; `after_model` would cost one for every model call. Last of the runner's list, so it reads the job before the helpers are ended. One grader call a job, and one more model call when it fails |
| `RubricMiddleware` (deepagents) | not mounted | skip: it grades whenever state holds a rubric (a lookup too), builds its grader as a graph outside the shared assembly, can ask for the verdict with a forced tool call, sends the last thirty messages uncut, needs a second grader call to allow one revision, and files its feedback as a plain user message |
| `AnthropicPromptCachingMiddleware` | every graph | keep; measure a 1h TTL for idle chats |
| `TodoListMiddleware` | content only | keep as measured |
| `FilesystemMiddleware` | deep rung, no `execute` | keep; never the shell |
| `SubAgentMiddleware` | deep rung | keep; always supply `general-purpose` yourself |
| `SummarizationMiddleware` (deepagents) | deep rung | keep; its trigger comes from `THREAD_BUDGET` since 2026-10-25 (gap 3) |
| `PatchToolCallsMiddleware` | deep rung | keep |
| `ToolErrorMiddleware` | `session_middleware` and every sub-agent | keep; mounted 2026-10-25 |
| `HumanInTheLoopMiddleware` | not mounted | skip: change-set cards and `policy.py` do this |
| `PIIMiddleware` | not mounted | skip; `remember()` redacts. Revisit for traces |
| `LLMToolSelectorMiddleware`, `ProviderToolSearchMiddleware` | not mounted | skip: they change the tools on every call, which breaks the cache every call, and the selector is a model call of its own. `deferred_tools` changes them once per set, on the model's own request |
| `ModelRetryMiddleware`, `ToolRetryMiddleware`, `LLMToolEmulator` | not mounted | skip: ours reports; `service/rest.py` retries; fakes exist |
| `ShellToolMiddleware`, `FilesystemFileSearchMiddleware`, Claude-native tool middleware | never | never on a server; a capability the model may lack is a Duct tool |

### Changing an agent, in full

| Change | Do |
|---|---|
| Prompt | `make dump-prompts` and read the diff as prose (`prompts.yml`). Nothing volatile above the stable blocks. Replay the bundles that motivated it (`make session-replay`) on two providers, and run `make agent-eval` (`agent-eval.yml` runs it on the PR): FAIL does not merge; INCONCLUSIVE needs a line in the PR saying why it is acceptable. Taking a rule out is the same measured change as putting one in: run with and without it and compare pass rate and cost. The gate's baselines are for its two models, so on any other (`make agent-eval ARGS="--provider … --model …"`) every verdict reads INCONCLUSIVE and the two runs are compared by hand |
| Tool | Bound its output; errors carry a code and a next step; decide its activity card; keep writers off every sub-agent list; batch tool changes, since each one invalidates the cache |
| Model or tier default | Add the id to `ModelName` and run `make model-facts`, which writes its window, price, name and image support from models.dev: read that diff against the provider's own page. Then update `MODEL_FALLBACK` and the tier map together (and `THREAD_BUDGET` if Duct summarises below the window), and add a `RETIRED_MODELS` row for any id the new one replaces. A model models.dev does not list yet gets an `UNLISTED_MODELS` row until it does. Classify it in `CLAUDE_BOUND_THINKING` and `takes_temperature`. Check the LangChain profile exists for that id, not just its window (langchain-anthropic 1.7.4 had none for `claude-sonnet-5-5`, which meant `max_tokens=4096` with thinking inside it), and any `deepagents` harness profile. Run the live web-search matrix. For an open-weight OpenRouter slug, type its price in `PRICE_BY_HAND` from the model vendor's own endpoint (`/api/v1/models/<slug>/endpoints`), not the one price `/api/v1/models` shows, and read the vendor's changelog: a slug pins a build the vendor may already have retired |
| Middleware | Change `session_middleware`, nowhere else. Re-measure `SUPERSTEPS_PER_MODEL_CALL` (`tests/test_deep_session.py`). Comment the failure it prevents |
| Dependency bump | Alone; `poetry install --with dev`; `tests/test_deepagents_harness.py` and `tests/test_agent_assembly.py`; diff `create_deep_agent`'s stack order and `deepagents/profiles/` against the previous version |

### Sources

- **LangChain source.** The 1.x and `deepagents` docs and the installed packages.
- **LangChain posts.** "The Anatomy of an Agent Harness", "How Middleware Lets You Customize Your Agent Harness", "Organizing Context in a Multi-Agent Harness", "Agent Evaluation Readiness Checklist".
- **Anthropic.** "Building Effective Agents", "Writing Effective Tools for Agents", "Effective Context Engineering", "Harness Design for Long-Running Application Development", "An Update on Recent Claude Code Quality Reports", "Demystifying Evals".
- **Skills, read 2026-12-11.** [Adding skills support to an agent](https://agentskills.io/client-implementation/adding-skills-support), [SkillsBench](https://arxiv.org/abs/2602.12670), [Vercel's skill evals](https://vercel.com/blog/agents-md-outperforms-skills-in-our-agent-evals), [Revamping skills in Deep Agents](https://www.langchain.com/blog/revamping-skills-in-deep-agents), [When single-agent with skills replace multi-agent systems](https://arxiv.org/abs/2601.04748), [Anthropic's authoring guide](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices).
- **Others.** OpenAI "A Practical Guide to Building Agents"; Böckeler, "Harness engineering"; Willison, "The lethal trifecta"; OWASP Top 10 for Agentic Applications 2026.
- **Duct's own records, 2026-09-27.** [Eval gating](2026-09-27-agent-eval-gating-design.md), [insights code execution](2026-09-27-insights-code-execution-design.md), [execution approvals](2026-09-27-execution-approval-ux-research.md) and [memory freshness](2026-09-27-memory-freshness-design.md) hold the research behind the larger rules, with full source lists and URLs.

The index of everything read is
[agent-harness-references.md](agent-harness-references.md).
