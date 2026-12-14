# Agent workspaces in the app: one lifecycle, one chat pane, agent slots

**Author:** Shirish Kadam · **Updated:** 2026-12-14

How the content, audit and insights workspaces are built, and the UI rules
their transcript, composer and document pane follow. The short rules a change
must keep are in [`app/AGENTS.md`](../../app/AGENTS.md) under "Agent
workspaces"; this is the detail behind them.

**At a glance**

- One protocol (create, stream, park on a pause, chat, reconnect, resume)
  lives in a pure reducer and one hook. A workspace adds only its right pane,
  its own events and its copy.
- The transcript has a fixed row vocabulary every agent gets for free. Live
  and replayed threads build the same rows.
- Every row is laid out by one kit: one text edge, one gap, one measure, two
  sizes. A burst of tool calls folds to one line once the answer is in.
- The working line, the composer and the document pane each say what is
  happening in words, never by animation.
- `npm run mock:agents` plus the smoke script drive all three workspaces with
  no backend.

## The protocol lives in two places

| Where | What it owns |
|---|---|
| `lib/agentSession.js` | The pure reducer over the shared `AgentEvent` vocabulary (`lib/agentEvents.js`) and the `Phase` enum (`lib/agentPhase.js`). No React, no network. Tested by replaying recorded streams from `lib/__fixtures__/*.json` (`npm test`) |
| `hooks/useAgentSession.js` | The effects: session creation with orphan cleanup, transcript hydration before the live stream, the reconnect loop (reattach to the live session, then resume the conversation), pause answers by `interrupt_id`, and the per-tab reload handle (`lib/agentSessionHandle.js`) that lets a reloaded tab reattach instead of re-running the prompt |

**Leaving mid-turn detaches; only Stop cancels.** The handle stays, the run is
noted in `lib/liveRuns.js` (the sidebar pulses its entry, and
`hooks/useLiveRuns.js` polls the session until the turn ends), and a return
hydrates the rows and reattaches from the segment after the ones it has
(`hydratedThroughSegment`), so the backlog is not drawn twice.

**Stop ends the turn, not the chat.** Once the session has opened, `stop`
asks `POST …/stop` and keeps the stream: the page goes READY at once, words
of the stopped turn still on the wire are ignored (`halted`) until its
`MESSAGE_STOP` with `stopped` arrives, and the next message is the next turn.
Closing the session on Stop sent that message to an id that no longer existed.
The opening run, and a backend without the route, still close the session.

`onHydrate` hands a workspace the stored rows verbatim, for a pane the
transcript does not cover. No workspace needs it today: insights derives its
Data pane from the transcript's own activity rows (`dataSourceRollup` in
`lib/toolActivity.js`), so a reload rebuilds it without fetching the thread
twice.

**A workspace composes** `useAgentSession` + `workspace/AgentChat` +
`workspace/SplitWorkspace` and keeps only what its agent owns: the right pane,
the events the reducer returns unchanged (a plan payload, an artifact version,
a slide render request) handled in `onEvent`, and the copy.
`components/content/ContentWorkspace.jsx` is the reference, the shortest of
the three.

**Before adding a lifecycle feature**, check
[agent-harness-references.md](agent-harness-references.md). It records which
open harnesses the shell borrows from, at which revision, and the gaps they
expose in ours (a status row with elapsed time, typed error codes, queued
follow-ups, context left); the answer is often already pinned to a
`file:line` there.

## Running it without a backend

`npm run mock:agents` replays the fixtures over SSE on :8012, pausing where
the real backend would. `scripts/smoke-agent-workspaces.mjs` drives all three
workspaces through a headless browser against it and screenshots each state:

- pause, reload-and-reattach, answer, follow-up;
- a dropped picture reaching the posted message (`GET /__mock/messages` is
  what the app posted);
- a reload of an idle run, and turn failure.

CI runs it in the `app-layout` job. A new path where the page waits on the
backend gets a step in it, because the reducer tests replay events and cannot
see a wait where none arrives.

The mock also takes `FIXTURES_DIR` (another set of streams with the same
filenames), `ROUTES_FILE` (canned JSON for the non-agent routes it would
otherwise answer with `[]`) and `MEDIA_DIR` (a folder served as
`/uploads/story/*`, so a post can have a cover). `scripts/shots/shoot.mjs` at
the repo root uses all three to shoot the README's product images from one
story, `lib/__fixtures__/solo-story.mjs`, whose `shot-*` scenes in `/preview`
are the component halves of the same week.

## Phases, queueing and failures

- **Only the reducer moves `phase`.** A workspace that needs a different input
  policy passes `inputDisabled` rather than inventing a state. The default
  keeps the box open while the agent works or a card waits: a message then is
  *queued* (the row carries a mark until `user_input_consumed` releases it),
  not refused and not a new turn.
- **Stop hands a queued message back.** A user row still marked queued when
  the run is stopped never reached the model: the reducer takes it out of the
  transcript and puts its text in `draft`, which `ChatInput` applies once per
  `draft.key`. Losing a typed message is worse than losing the run.
- **Failure copy.** `friendlyErrorMessage(raw, code)` and `errorAction(code)`
  turn a typed failure into words and a button. The `ERROR_COPY` rows are
  `msg` descriptors, because the reducer has no locale. The state holds a
  descriptor or, when a provider's own sentence passes through, a string; a
  component renders either with `errorText(i18n, value)`, never `i18n._` on
  the value, because a raw sentence with a brace in it is not an ICU message.
  The literal-string check cannot see a string in an object literal or a
  `dispatch`, so a sentence in `lib/` or `hooks/` is translated by this rule,
  not by the check.
- **A stored failure is a row, not a blank.** `agentHistory.js` maps the
  `failure` event kind to the same send-error row the live client showed (with
  its code, so the action under it is the right one), and a `cancelled` one to
  the "Stopped here" notice. Thread lists read `run_status` off the list route
  for their badge (`DeskLists`, the audit history); the desk routes `paused`
  and `failed` threads to "Needs you" (`lib/desk.js`).

## The working line and the composer

**The pane has no header: its state shows in place, and only while there is
one.** The header bar named the page, repeated the composer's mode and read
"Ready" for most of its life, so it went (2026-12-09).

| The agent is | What shows it |
|---|---|
| Working | The line under the last row: what it is doing, and a clock after three seconds (`WorkingIndicator`). A reply or a thought being written replaces it |
| Retrying a model, or compacting | The same line, in those words; a retry counts down (`retrying.until`, anchored on this client's clock at receipt) |
| Connecting or reconnecting | The composer, where Stop goes, and a strip in the transcript when the link dropped |
| Waiting for the person | The card |
| Idle | Nothing |

A condition the run is under (a rate-limited tier, "Not remembering", a mode
stepped down for the model) is a quiet line above the composer, there only
when it is true. The phase (`role="status"`, visually hidden) is the one live
region in each chat shell. It carries no clock, and streaming tokens and the
rotating `PipelineProgress` subtitle stay silent, because announcing them
talks over the user.

**The composer** (`workspace/ChatInput`) is the desk composer's card: text on
top, then a footer.

| Footer side | Holds | Why there |
|---|---|---|
| Left | Attach, and the shell's `composerTools` (`workspace/ComposerDials` for insights: the posture, Ask / Assisted / Auto, folded to the current choice and unfolding on hover, focus or a tap) | The posture applies to the next message, so it is inline |
| Right | `composerAside` (`TierDial`: the model tier as quiet text; its popover holds the tier list and thinking as a stepped slider), the context ring, Send | Tier and thinking ride on every message (`messageDials`), so the next one is answered on the new choice, and a divider names the model when it changed. They are one tap away because few people move them often; the panel's last line names the model the tier runs on. The tier is the choice people look for by name, so it stands at the corner like every chat app's model name; thinking is a property of it, so it lives under it. Every agent's chat has the dial, the audit's public teaser excepted |

- **The tier panel is a `ui/popover`, not a menu**: a menu swallows Tab, and a
  slider inside one is mouse-only.
- **The context ring** (`workspace/ContextRing` over the reducer's `usage`) is
  the same ring the insights desk shows. It is empty and labelled "New thread"
  until the first call reports. It carries no label; percent, tokens, cost and
  the cached share are its tooltip (a dash where the backend has no price for
  the model). It is a gauge, not a button: it answers hover and Tab and does
  nothing on click. After a compaction it is empty and says so
  (`usage.last.stale`) until the next call on the thread reports its size.
- **The brief's shape** (`preferred_artifact_format`) has no composer control
  any more; the preference and the backend's reading of it remain.
- **The box keeps what was typed.** `ChatInput` saves its text per `draftKey`
  (the shell's `handleKey`, so a reload of this thread finds this thread's
  draft) through `lib/composerDraft.js`, which the desk composer's Settings
  round-trip uses too, and clears it on send. The store is `sessionStorage`,
  per tab: the key names a thread, not a user, so anything that outlived the
  tab would follow a shared browser into the next sign-in.
- **Keys.** Esc in the box stops a streaming turn (scoped to the box: a
  window-level Escape would also fire while someone closes a popover);
  Shift+Enter is a new line; the footer names both while the box has focus.

## The right pane is one strip and one document

`ArtifactPaneHeader` carries everything about the document: the tab, its
title, the version picker, and the grid button back to the thread's other
documents. The pane below is the artifact and nothing else: full bleed, full
height, scrolling itself, never a card inside a margin and never a `vh`
height, which caps a document inside a pane that already has a size.

- **A markdown brief gets a centred page** (`DocumentPage`), because `card` and
  `background` are the same white in the light theme and something has to say
  "document" next to the chat. An HTML brief is its own white page already.
- **An HTML brief being written is not shown as markup.** `BriefWriting` draws
  its title once the heading has closed, "Writing the brief · <section>" as
  each section's heading lands (`writingProgress` in `lib/brief.js`), and the
  page in skeleton. A markdown brief still streams as itself.
- **The strip's two document controls are download and full screen.** The
  download saves the bytes the pane already holds (`briefFile` names the file,
  `lib/download.js` hands it to the browser), never a second fetch for content
  that is on screen. Full screen opens `DocumentFocus`, the same `BriefPane` on
  the app's dialog. Reading mode keeps only the name, the download and the way
  out, and never grows tabs or a version picker.

## The transcript's layout is one kit

How a row looks is decided once, for every workspace: one text edge, one gap,
one measure, two sizes, and a burst of tool calls that folds to one line when
the answer is in. The rules, the parts and how to add a row are in
[app-chat-transcript.md](app-chat-transcript.md).

## The transcript's row vocabulary

A run is mostly tool calls, and a harness that renders none of them is a text
box in front of a black box. `workspace/ActivityRow` draws one row per
allowlisted call where it happened: connector logo and name, what it read, the
window, the verdict. While the agent works the rows show; afterwards they sit
behind the burst's one line (above). One line until clicked, with the kind's own detail behind
the chevron (row counts, source chips with favicons, the picture, the
sub-agent's answer) and, for a failure, the provider's own sentence plus the
link that fixes it. It sits beside the other rows of the same register:
artifact card, change-set card, memory note, image, notice.

- **Live and replay build the same shape.** The rows arrive as one event
  (`TOOL_ACTIVITY`), land through the reducer (`Row.ACTIVITY`, upserted by
  `activity_id`) and come back on a reopened thread from stored tool traffic
  (`lib/toolActivity.js`). `test_app_event_contract.py` holds the app's
  allowlist to the backend's. A helper's own calls are stored with the Spawn
  call they belong to (`parent_id`), and `placeStoredActivity` puts them back
  under its row.
- **A new visible tool is two lines and a scene**: a mapper in
  `backend/agents/core/activity.py`, an entry in `ACTIVITY_TOOLS`
  (`lib/toolActivity.js`), and a `/preview` scene. Never a per-agent pane,
  never a second card component. The kinds are `ActivityKind` in the same
  file.
- **The backend sends fields, never a sentence.** A tool whose card has no
  sentence of its own (a read of the brand context, a post published) gets its
  verb from `TOOL_WORDS` in `ActivityRow`, so it is translated with the rest.
- **The run's own "Read project context" row** (`contextActivity`, from the
  stored CONTEXT row on replay) says which blocks the opening turn was
  enriched with. Memory's "Recalled" and "Remembered" rows come back from
  their stored rows the same way.
- **An answered card stays where it was asked.** The reducer swaps the live
  pause for a `Row.PAUSE_ANSWER` row on `ANSWER_SENT` (and takes it back if
  the send fails), and `PauseCard` draws it with `answer`: the pick marked,
  the other options dimmed and off, no tint, no buttons, and a "You …" strip
  (`workspace/DecisionLine`, the same strip the change-set card ends on). A
  reopened thread rebuilds it from rows already stored (`lib/agentHistory.js`):
  a `question` and its `answer`, or the parked `RequestConnection` or
  `SelectAccount` call and the `answer` after it. A tool approval is not
  rebuilt; its activity row carries the outcome. Before 2026-12-09 the card
  vanished on its answer and nothing showed what was chosen.
- **Where a fact belongs**: in the transcript when it is something the agent
  *did* (there once, in order); in a pane when it is something the thread
  *has* (the Data tab's roll-up, grouped by connector, built from the same
  rows so the two cannot disagree).

## The wait and the seams are said in words

Three rows in `workspace/AgentChat`, each a fact the reader could not
otherwise learn:

| Row | Says |
|---|---|
| `WorkingIndicator` | The running step's label when the ladder has one; "Compacting context" or "Reconnecting" when the harness is doing that; otherwise a few rotating generic verbs. Generic on purpose: a verb naming a step the run is not on is a lie the reader can catch. Still under reduced motion |
| `ThinkingBlock` (`workspace/Reasoning`) | Folds the reasoning under "Thought for 6s", measured on this client between the first reasoning token and the first word of prose (`thinkingStartedAt` / `thinkingEndedAt` on the assistant row), never an estimated token count. A row from history has no clock and says "Reasoning". Once it is over and a burst came before the reply, it is the burst's last line (`ReasoningLine`) |
| `Notice` dividers (`lib/agentSession.js`) | A compaction is a rule across the transcript that learns what it freed from the next thread-scoped `TOKEN_USAGE`, and folds the summary the backend sent (`summary` on `CONTEXT_COMPACTED`, an `EventKind.COMPACTED` row on replay) behind a chevron, in italic: the model's notes, not something said to the person. A run starting on a different model draws "Switched to …" from the `model_label` every `PIPELINE_STARTED` carries (`agents/models.run_model_fields`); replay draws it from the stored CONTEXT rows |

Anything true of everything after it is a divider, not a bubble.

## Two registers, not two bubbles

The person's message is the one bubble in the transcript: it came from
outside the run and the shape says so. Past a screen's worth
(`LONG_TEXT_LINES` / `LONG_TEXT_CHARS`) it folds behind Show more with the
whole text still in the DOM. The reply is prose on the page, no box.

Under either, on hover, `RowMeta`: when it was sent as "5 min ago" with the
full date and time in the tooltip (from `at`, stamped by the reducer on this
client's clock live and from `created_at` on replay, drawn only after mount so
a server render cannot disagree), plus one action on a reply: copy. Always
visible where there is no hover. The row is not a toolbar: no reactions,
regenerate or menu.

## A file on a message is one tile, both sides

`workspace/Attachments` draws it in the composer (with remove) and on the
user's row (read-only; an image opens the lightbox). `lib/attachments.js` is
the one parser between them, so the two cannot show different things:

- `contentBlocks` builds what the chat route takes: a plain string when
  nothing is attached, else text plus an image block, a `file` block for a
  PDF, or a text block wrapped in `<attachment name= type=>` for anything
  textual.
- `describeContent` reads that same list back for the live row and the
  reopened thread.

The composer takes files three ways into that one shape: the paperclip, a drop
anywhere on the card (`DropHint` while a file is over it), and a paste (an
image from the clipboard, or text past `PASTE_ATTACH_LINES` /
`PASTE_ATTACH_CHARS`, which becomes a tile named for what it looks like:
`sniffPaste` picks JSON, HTML, CSV, Markdown or plain text). What cannot be
read (a binary, a file over `ATTACH_MAX_BYTES`) says so under the tiles rather
than vanishing.

A folder on the person's computer is answered by the hook, not a workspace.
`useAgentSession` hands every `device_call` event to `lib/deviceBridge.js`,
which runs it through the shell's one `device_call` command and posts the
result back (`postDeviceCallResult`). In a browser it answers
`desktop_required` at once, so the agent says to open the desktop app instead
of the turn timing out; a call id runs once per tab, because a reattached
stream can replay a write. The page names a grant id and a path inside the
folder, never a directory (`setSessionFolders`); the shell owns where a grant
points (#603).

Attaching one is `hooks/useChatFolders`, which a workspace whose agent has the
`ATTACHED_FOLDERS` capability (Insights, Content) passes to `AgentChat` as
`composerFolders`. In the desktop app the paperclip becomes a menu (Files,
Folder, Recent folders) and each folder is a chip with ×; every change is a PUT
of the whole list, and the chips show what the backend says it mounted. The
conversation keeps the list in `meta.folders`, so a reopened thread seeds the
chips from it, and in a browser they still show which folders the chat used,
with a line saying to open the desktop app. The folders a computer has granted,
with Revoke, are tiles among their own sources on the Toolbox
(`components/connections/FolderTiles.jsx`). In Content the agent can also bring
a picture or an MP4 from the folder into the post; the row names the file,
never its path (`/preview` scene `content-chat`).

## Notifications and streaming markdown

- **Notifications come from phase transitions.** A workspace names itself
  (`notifyAs`) and `hooks/useAgentNotifications.js` turns done, needs-input
  and failed into a system notice, only while the window is not focused and
  never for a stop the user asked for. The transport is `lib/notify.js`: the
  shell's `notify` command when `getShellInfo()` reports `notifications`, the
  browser's `Notification` behind the sidebar's permission item otherwise.
  That sidebar item asks `notificationSurface()` rather than testing
  `"Notification" in window`: no desktop webview has that constructor, so the
  test hid the row on desktop. On the shell it reads "System", because the OS
  owns the switch.
- **Streaming markdown is settled plus a healed tail.** `AssistantMarkdown`
  with `streaming` splits at the last block boundary (`lib/markdownStream.js`).
  The settled part is memoised and parsed once per closed block; only the tail
  re-renders per delta, after `healTail` closes an open fence or emphasis and
  drops a table's partial row. That keeps a table's columns still while it
  streams; a per-token parse of the whole reply brings the jitter back.

The one thing to remember: a new agent is a ~150-line workspace over the
shared hook, chat pane and rows, never a fork of them, and a new row is built
from the transcript kit, never styled where it is written.
