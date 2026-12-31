---
trigger: glob
globs: app/src/components/workspace/**, app/src/components/**/*Workspace.jsx, app/src/components/insights/**, app/src/hooks/useAgent*.js, app/src/lib/agentSession.js, app/src/lib/agentEvents.js, app/src/lib/insightsEvents.js, app/src/lib/transcript.js, app/src/lib/toolActivity.js, app/src/lib/notify.js, app/scripts/smoke-agent-workspaces.mjs, app/scripts/mock-agent-backend.mjs, backend/agents/core/activity.py
paths:
  - "app/src/components/workspace/**"
  - "app/src/components/**/*Workspace.jsx"
  - "app/src/components/insights/**"
  - "app/src/hooks/useAgent*.js"
  - "app/src/lib/agentSession.js"
  - "app/src/lib/agentEvents.js"
  - "app/src/lib/insightsEvents.js"
  - "app/src/lib/transcript.js"
  - "app/src/lib/toolActivity.js"
  - "app/src/lib/notify.js"
  - "app/scripts/smoke-agent-workspaces.mjs"
  - "app/scripts/mock-agent-backend.mjs"
  - "backend/agents/core/activity.py"
---

# App agent workspaces

Every agent workspace (content, audit, insights and the canvas) shares one
session protocol: `app/src/lib/agentSession.js` (the pure reducer) and
`app/src/hooks/useAgentSession.js` (the effects). A workspace composes that
hook with `workspace/AgentChat` and `workspace/SplitWorkspace` and keeps only
its right pane, its own events in `onEvent`, and its copy;
`app/src/components/content/ContentWorkspace.jsx` is the reference. How the
The chat beside an app (#981, `components/apps/AppChat.jsx`) is the same shell
with the app as its right pane and no left pane until Ask Duct is pressed
(`leftHidden`); its rules are in `lib/appChat.js`. How the
transcript, composer, working line and document pane work, and why:
[`docs/engineering/app-agent-workspace.md`](../../docs/engineering/app-agent-workspace.md).
Read it before changing any of them.

- **Never fork the chat pane or the lifecycle.** A new agent gets a new
  workspace file of ~150 lines, not a new `*Chat.jsx`. Two forks of the chat
  had drifted 600 lines apart while rendering the same thing; a third had
  none of the fixes.
- **A row or a card in the transcript is built from the kit**
  (`workspace/Transcript.jsx`, laid out in `app/DESIGN.md`'s canon row "Chat
  transcript"); a row never sets its own edge, gap or size. A burst of calls
  folds to one line once settled (`lib/transcript.js`, `workspace/WorkBurst`),
  so a new activity kind needs words for its row, not a layout. The rules:
  [`app-chat-transcript.md`](../../docs/engineering/app-chat-transcript.md).
- **Long transcripts stay flat.** The chat pane re-renders on every token
  and every clock tick, so anything it draws per row is `memo`ised and takes
  props that keep their identity (the reducer preserves unchanged rows). A
  stream that re-parses everything so far (a brief, a report) is throttled,
  never debounced: a debounce never fires while chunks keep coming.
- **A new pause is one entry in `workspace/PauseCard.jsx`, drawn in both
  states**: waiting, and answered (`answer`), which the transcript keeps as
  a row where it was asked, live and on a reopened thread. The reducer, the
  hook and the backend route already carry any pause event that arrives
  with an `interrupt_id`.
- **A new protocol event goes in the reducer, with a fixture.**
  Agent-specific payloads stay in the workspace's `onEvent`.
  `backend/tests/test_app_event_contract.py` parses `lib/agentEvents.js`,
  `lib/insightsEvents.js` and every fixture and fails when an event name,
  error code, step id or memory kind exists on one side only (`LEGACY_*`
  excepted, since the app deploys first). Add the member to both enums in
  the same change, and record only kinds the backend stores.
- **Phases are the protocol, not a UI mood.** Only the reducer moves
  `phase`; a workspace passes `inputDisabled` rather than inventing a state.
- **Failures are typed; copy comes from the code.** A new failure kind is a
  new `ErrorCode` (mirrored from the backend) with a row in `ERROR_COPY`,
  rendered with `errorText(i18n, value)`, never a regex on the message.
- **Notifications come from phase transitions, never from a workspace.** A
  workspace sets `notifyAs`; `hooks/useAgentNotifications.js` and
  `lib/notify.js` do the rest (`no-direct-notification`).
- **A new visible tool is a mapper in `backend/agents/core/activity.py`, an
  entry in `ACTIVITY_TOOLS`, and a `/preview` scene**, never a per-agent
  pane or a second card component.
- **Run the smoke test after touching the shell**: `npm run mock:agents`,
  then `node scripts/smoke-agent-workspaces.mjs` (CI runs it in
  `app-layout`). A new path where the page waits on the backend gets a step
  in it.
