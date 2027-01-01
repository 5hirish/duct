---
trigger: glob
globs: backend/agents/insights/**, backend/agents/skills/**, backend/agents/core/goal_tool.py, backend/agents/core/answer_check.py, backend/agents/core/lc.py, backend/routes/agents.py, backend/tests/eval/cases/canvas.py
paths:
  - "backend/agents/insights/**"
  - "backend/agents/skills/**"
  - "backend/agents/core/goal_tool.py"
  - "backend/agents/core/answer_check.py"
  - "backend/agents/core/lc.py"
  - "backend/routes/agents.py"
  - "backend/tests/eval/cases/canvas.py"
---

# Backend: the canvas agent, its skills and its helpers

Moved from `backend/AGENTS.md`. Code paths are relative to `backend/`. What
the canvas draws (reports, apps, files on the board) is in
`.agents/rules/backend-reports.md`.

## One agent, its instructions, and skills for jobs

- **The canvas agent is the insights chat's runner with instructions of its
  own, not an agent type.** A session created with `screen: "canvas"` reads
  `agents/insights/prompts/canvas.py` and none of the chat's sections: one way
  of working for an answer, a job or a project, each rule once with its reason,
  and a section only for a tool that is mounted. `BuildReport` and `Spawn` are
  mounted from the start. In a project an analysis is a report, and a brief is
  for a document the person asked for; the format preference says so each
  turn, because alone it read as "write a page". It says what a job is for,
  and the route of a job with several parts, with `SayGoal`
  (`agents/core/goal_tool.py`). Its events, storage and thread are the
  insights chat's, and the flag does nothing to an unattended run
  (`tests/test_canvas_agent.py`).
- **Those instructions say how to work, never how to do one job**: a job with
  steps of its own is a skill, and a job the agent should manage unaided is a
  case in `tests/eval/cases/canvas.py`. A new agent type is for a different
  authority (tools that spend or publish, a gate held in code), and delegation
  is offered, never required (`docs/engineering/agent-engineering.md`,
  "Shape").
- **A kind of job is a skill on the canvas agent** (`agents/skills`): one
  folder with its steps, whose tools are built by the runner and hidden until
  the agent loads it. A skill carries words, never authority: Accept, spending
  and publishing stay in the tools. The content planner, the post writer and
  visuals are Content's own planner and writer in another chat
  (`agents/content/v1/planner.py`, `agents/content/v1/writer.py`, put together
  in `agents/content/v1/skills.py`), never second ones: each keeps a
  `ContentSession` on the chat, the agent opens the dates or the post first,
  the accept route writes the plan and the post's own button publishes it.
  The site audit is the SEO audit's own crawl, evidence check, scoring and
  stored report (`agents/audit/v1/canvas.py`, `tests/test_canvas_audit.py`):
  the agent crawls with `CrawlSite`, and the report is stored on the chat
  without being streamed, because a version on that stream is a brief. A
  type of artifact (`report`, `dashboard`, `app`, `document`) brings the craft
  skills in the same load (`loads` in its file); those are never listed as
  jobs. Before writing one, read "Skills" in
  `docs/engineering/agent-engineering.md` (`tests/test_skills.py`,
  `tests/test_canvas_posts.py`; `scripts/canvas_eval.py --kind skill`, paid).

## A finished job is read once more

- **A job the canvas agent finished is graded before its turn ends.** A turn
  that stated a goal (`SayGoal`) is graded by one call on the verifier's model
  against seven fixed criteria, and a failure sends the agent back once with
  Duct's note: never the person's message, and never shown, stored or read as
  their words. A lookup, an unattended run, the insights chat, a helper and the
  verifier are never graded. A grader that fails leaves the answer, and its
  call is billed once under `check`. The runner's `answer_check=False` is for
  the eval arm that measures it (`agents/core/answer_check.py`,
  `tests/test_answer_check.py`). A final message that draws a table or lists
  figures is counted, never sent back (`held_in_chat`, in the verdict's facts
  and the canvas eval): by then it has streamed, so the instructions are where
  it is fixed.
  The person's own pages the answer names that nothing in the conversation
  opened are found in code and shown to the grader (`unread_pages`,
  `<pages_not_opened>`), which decides whether naming one was advice that
  needed a read: code supplies the fact, never the verdict, because Duct is a
  general agent. The grader has 120 s (`ANSWER_CHECK_TIMEOUT_SECONDS`): at 60
  it ran out on Gemini 3.8 Flash in 4 of 6 jobs; each verdict counts `seconds`.
- **The canvas agent is told what is on its board** (`<board>`,
  `artifact_store.board_block`), ahead of a message whenever it changed: each
  frame once, at its newest version, with one line on what it says, under the
  frame it builds on. BuildReport's `builds_on` names those, and the frames
  opened just before stand in when it names none (`board_links`). It opens
  one with `GetArtifact`: what a frame says, a file's rows, and a page's source
  only when asked for. A tool the block names is one the agent has
  (`tests/test_canvas_agent.py`). Asked where a figure came from, it links the
  frame: `[title](duct://frames/<group id>)` (`frame_link`), whose shape
  `<board>` and BuildReport's reply both give, so the prompt need not.

- **Beside an app, the canvas agent is told which app, once** (#981,
  `service/app_chat.py`): a session created with `app_id` gets
  `<app_beside_the_chat>` in its opening turn, or ahead of the first message
  of a reopened chat. It holds the app's name, its artifact id and version,
  what it may use in Duct's words, and for an app Duct ships what its screen
  shows; never the app's source or its manifest's own description, which a
  stranger may have steered. A conversation has no owner, so "one chat per
  person and app" is a mark in its `meta` (`mark_beside`, never overwritten),
  and `GET /api/user/apps/{app_id}/chat` answers the caller's own or none
  (`tests/test_app_chat.py`). The words of a saved post the agent rewrites are
  kept in `activity_logs` (`service/post_words.py`), which is what an app's
  Undo puts back.
- **An app under Apps is changed for one person, after their yes** (#982,
  `service/app_versions.py`, `agents/insights/app_change_tools.py`). Beside an
  app the agent has `ChangeApp`: its card says what will change in the agent's
  lines and what it costs, which Duct works out from the source's size and the
  model's price. Only a yes there, for the message being answered, lets
  BuildReport revise the app, and then as that member's own version in a group
  of their own, never the app's: a next version there would replace it for
  every member and stop Duct's releases (`_app_target`). The list serves it to
  them under the app's id. Storage and Access answers stay keyed by the app
  (`app_of`), a version is its member's alone to call, and what it uses on top
  of the app waits for their yes (`tests/test_app_versions.py`).

## Helpers (Spawn) belong to the lead

- **A helper reaches tools by capability name**, never by tool name, and only
  the chat's own tools: nothing on `CAPABILITY_TOOLS` asks, pauses, proposes,
  publishes or remembers, and a helper cannot spawn
  (`agents/insights/spawn.py`, `tests/test_spawn.py`).
- **A helper in the background is still the lead's, and never outlives it.**
  On the canvas `Spawn` takes `background`, and `WaitForHelpers`,
  `SteerHelper` and `StopHelper` look at one, redirect it and end it. The
  session's `Roster` holds them: whatever is still running when the turn ends
  or the chat closes is stopped by code, never by a prompt line. A report
  nobody collected (a turn parked on a question never ends, so its helpers
  finish) reaches the lead's next model call once, as Duct's note; a helper
  never starts a turn or answers for the person. A helper's own calls are
  stored with the Spawn call they belong to (`parent_id`), so a reopened
  thread draws them under it, and a helper whose model declines says so to the
  lead as its result (`agents/core/refusal.py`).
