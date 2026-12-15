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
- **The canvas screen came last**, and stays only if comments prove people point.

## Five pieces, and the cheapest one goes first

| | Piece | Ships alone? | Status |
|---|---|---|---|
| A | Comment on any part of a report; Duct answers there and fixes it | Yes, in today's document pane | Ready, first |
| B | The agent builds a report for a question no report answers | Yes | Ready |
| C | Save a report as your own; it runs every week | Yes on built-ins; needs B for new ones | Ready, after B |
| D | One session uses every tool and brings in helpers | Yes, in chat | Built: Spawn in the insights chat |
| E | `/canvas`: a session's whole job on one page | Needs A, B, D | Built ahead of A's read, on the maintainer's call |

The riskiest assumption is that people correct by pointing rather than
re-asking in chat. A tests it with no new screen. The plan held E until A had
four weeks of data; the maintainer chose to ship E with A to D instead, so the
same number now decides whether the canvas stays: under 10% of report
sessions with a comment after four weeks, on either screen, and `/canvas`
comes out of the sidebar.

## A session is the unit, not an objective

No piece adds a table, and nothing stores an objective.

| On the canvas | In the code |
|---|---|
| A tab | A conversation; open tabs live in the browser |
| The chat | The existing chat pane |
| A frame | An artifact, or a tool with its own picture (approval card, live page) |
| The trail | The session's activity rows |
| "Needs you" | `run_status`, as #171 reads it |

## The canvas as built

`/canvas` is the insights session with its right pane as a board: every
report and brief the session wrote is a frame, and a report frame takes
comment pins. Tabs are this browser's, a blank tab creates nothing, and
closing a tab never stops a run. How it works:
[app-routes.md](app-routes.md#the-canvas-canvas).

Since 2026-12-10 the session on it is the **canvas agent**: no new agent
type, on purpose. A different screen is a section and a tool set on the same
agent; a second type is for a different authority, such as Content's
publishing ([the rule](agent-engineering.md#shape)). The chat is told it works
beside a board. An analysis ends in
a frame, the report tool is mounted from the start, a frame is changed in
place, and a post draft for LinkedIn or X is a frame of words. Pictures, the
persona review and publishing are still Content Studio's.

Three things from the table above are not on it yet:

- **Posts.** A session cannot draft or publish, so the board holds reports
  and briefs only.
- **Approval cards as frames.** They stay in the chat, where they already
  are; a second copy on the board would keep its own state.
- **A trail of its own.** The chat's activity rows are the trail.

| What to read | Event | The number |
|---|---|---|
| Is the canvas used | `agent_session_started`, by `screen` | Share of new insights sessions started on the canvas |
| Do people point | `artifact_comment_sent` over `artifact_generated`, both by `screen` | Share of report sessions with a comment, canvas against workspace |
| Do people run jobs side by side | `tabs` on `canvas_session_started` and `canvas_session_opened` | Share above 1 |
| Do helpers get used, and what do they cost | `helper_finished` | Helpers per session, cost per helper, share stopped by the cap |
| Do people come back to a report | `report_scheduled` over `artifact_created` | Scheduled share |

## The coordinator picks its own helpers

D adds no agent type. **Spawn** is one more tool in the insights chat: the
model writes a helper's instructions and names the capabilities it needs, and
Duct turns those names into tools from the chat's own set
(`agents/insights/spawn.py`). A helper never gets a tool the chat lacks.

| Capability | Reaches | Writes? | Pauses? |
|---|---|---|---|
| `read_data` | Connector fetchers, connector notes, skills | No | No |
| `read_web` | Search and fetch | No | No |
| `read_files` | The project's artifacts and memory | No | No |
| `edit_report` | `BuildReport`, pinned to one named report | That report | No |
| Draft text, Publish | Not offered yet | | |

Helpers cannot spawn helpers, at most four run at once, and a chat's helpers
stop at $1 between them for the whole conversation: the sum is the chat's own
usage rows, so a reload, an idle timeout or a reopened thread does not reset
it, and a chat that has spent it reads for itself from then on. Parallel readers are where multi-agent pays;
parallel writers conflict. No ad account changes: those stay with the
insights agent. Publishing waits until a pause raised inside a helper is
proven to come back through the chat.

A helper's own tool calls stream under its Spawn row while it works. They are
live only: a reloaded chat shows the Spawn row and the helper's answer.

## A comment is a message with an address

1. A click drops a pin: the artifact id and a JSON Pointer into its run.
2. Send puts `{artifact, pointer, thread}` on the steer queue, so a running
   turn picks it up.
3. The reply carries the thread id and is drawn on the pin.
4. A change fills a new run, checked like any run; a failed one leaves the
   old run and says why. A tick resolves the thread.
5. Since 2026-12-15 the address can be the board: an empty spot, a frame or
   several together, with what is around it ([routes](app-routes.md)).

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
| When `/canvas` ships | Decided 2026-12-05: now, with A to D | The recommendation was to wait for A's four-week read; the same read now decides whether it stays |
| The cost cap | Decided 2026-12-06: $1 per chat, one constant, not yet raisable per project | Covers the estimate and stops a fan-out on Standard. Per session, as first built, reset on every reload, so a long chat had no ceiling |

## Go deeper

- [artifact-format.md](artifact-format.md) and
  [app-agent-workspace.md](app-agent-workspace.md): what A to C build on.
- [2026-11-11-scheduled-runs-research.md](2026-11-11-scheduled-runs-research.md):
  the schedules C uses.
- [2026-11-10-opencode-2-harness-reading.md](2026-11-10-opencode-2-harness-reading.md):
  what the harness takes from OpenCode.
