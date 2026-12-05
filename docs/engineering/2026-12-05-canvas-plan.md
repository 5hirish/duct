# Canvas: one session does the whole job, and you correct it by pointing

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-05

One session writes the report, the fix and the post, and the person corrects
any part by clicking on it. It ships in five pieces, the cheapest test first.

![You ask or pin a comment. The session brings in reader helpers that read your tools and one writer that fills the report or draft shown back on the page. Publishing pauses on an approval card until you say yes.](../figures/2026-12-05-canvas-plan-flow.svg)

*Helpers are chosen by the model at run time; only publishing waits for a person.*

**At a glance**

- **A comment is a message with an address**, answered on the pin.
- **The model picks its own helpers.** No roster in code; the session checks
  what each one asks to reach.
- **Readers fan out, one writer per artifact, and publishing always pauses.**
- **An agent may now write a report from Duct's blocks**, checked like a
  built-in. A good one is saved and run weekly.
- **The canvas screen comes last**, once comments prove people point.

## Five pieces, and the cheapest one goes first

| | Piece | Ships alone? | Status |
|---|---|---|---|
| A | Comment on any part of a report; Duct answers there and fixes it | Yes, in today's document pane | Ready, first |
| B | The agent builds a report for a question no report answers | Yes | Ready |
| C | Save a report as your own; it runs every week | Yes on built-ins; needs B for new ones | Ready, after B |
| D | One session uses every tool and brings in helpers | Yes, in chat | Ready, waits on #532 pricing it |
| E | `/canvas`: a session's whole job on one page | Needs A, B, D | Backlog until A's four-week read |

The riskiest assumption is that people correct by pointing rather than
re-asking in chat. A tests it with no new screen. Under 10% of report sessions
with a comment after four weeks, and E stays in the backlog.

## A session is the unit, not an objective

No piece adds a table, and nothing stores an objective.

| On the canvas | In the code |
|---|---|
| A tab | A conversation; open tabs live in the browser |
| The chat | The existing chat pane |
| A frame | An artifact, or a tool with its own picture (approval card, live page) |
| The trail | The session's activity rows |
| "Needs you" | `run_status`, as #171 reads it |

## The coordinator picks its own helpers

D adds one agent type on the shared session loop, assembled from the tool
builders that exist. Its one new tool is **Spawn**: the model writes a
helper's instructions and names the capabilities it needs.

| Capability | Reaches | Writes? | Pauses? |
|---|---|---|---|
| Read data | Connector fetchers | No | No |
| Read web | Search and fetch | No | No |
| Read files | The session's artifacts and uploads | No | No |
| Draft text | Content drafting | A draft only | No |
| Edit one artifact | One named artifact's runs | That artifact | No |
| Publish | PostBridge, Zernio | Outside Duct | **Always** |

Helpers cannot spawn helpers, at most four run at once, and a run stops at a
cost cap. Parallel readers are where multi-agent pays; parallel writers
conflict. No ad account changes in v1: those stay with the insights agent.

Today a helper's own tool calls are invisible in the transcript; D streams
them under its row, and decides whether skills move to deepagents' middleware.

## A comment is a message with an address

1. A click drops a pin: the artifact id and a JSON Pointer into its run.
2. Send puts `{artifact, pointer, thread}` on the steer queue, so a running
   turn picks it up.
3. The reply carries the thread id and is drawn on the pin.
4. A change fills a new run, checked like any run; a failed one leaves the
   old run and says why. A tick resolves the thread.

## An agent may now write a report, from Duct's blocks only

Today an agent only fills artifacts that exist
([artifact-format.md](artifact-format.md), "What is not built yet"). B lets it
write a layout from catalogue blocks, derive the schema and fill it, validated
as a built-in is. No artifact-supplied blocks, so the sandbox rules hold.

C is the lifecycle around it:

| Action | What happens |
|---|---|
| Save | The artifact becomes a project template, versioned by group |
| Change, by comment or chat | A preview, then **Save** (new version) or **Save as new** (new group) |
| Old runs | Draw with the version they were made with |
| Run every week | A #562 schedule on the group's latest version |
| A built-in report | Read-only; saving makes a copy |

> **Gotcha:** a ChatGPT-plan token lives on the desktop for about an hour, and
> scheduled runs use credentials the server holds. If a weekly run needs the
> app open on that plan, the Save dialog says so.

## A question costs about 40 cents on the person's key

Estimated on the default models, for #532 to measure; arithmetic in E's PR/FAQ.

| Run | Estimate |
|---|---|
| One question: 8 turns, 3 readers, 1 writer | $0.40 cached, $0.65 not |
| One comment round | $0.12 |
| A saved report, weekly | $1.72 a month |
| Six helpers on Standard instead of Light | adds $0.48; the $1 cap exists for this |

## Decisions waiting on the maintainer

| Decision | Recommendation | Why |
|---|---|---|
| When `/canvas` ships | After A's four-week read | Largest permanent surface: a route, every language, preview scenes, a second workspace |
| The cost cap's default | $1 per run, raisable per project | Covers the estimate; stops a fan-out on Standard |

## Go deeper

- [artifact-format.md](artifact-format.md) and
  [app-agent-workspace.md](app-agent-workspace.md): what A to C build on.
- [2026-11-11-scheduled-runs-research.md](2026-11-11-scheduled-runs-research.md):
  the schedules C uses.
- [2026-11-10-opencode-2-harness-reading.md](2026-11-10-opencode-2-harness-reading.md):
  what the harness takes from OpenCode.
