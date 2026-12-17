---
trigger: glob
globs: backend/agents/**, backend/routes/agents.py, backend/tests/eval/**
paths:
  - "backend/agents/**"
  - "backend/routes/agents.py"
  - "backend/tests/eval/**"
---

# Backend agents: a chat, an unattended run, and what code decides

Rules for changing how an agent behaves: its prompt, its tools, its turn. They
moved here from `backend/AGENTS.md`, which keeps the ones every backend task
needs. The canvas agent has its own file (`.agents/rules/backend-canvas.md`),
and so do reports and apps (`.agents/rules/backend-reports.md`), Content and
Editor Studio (`.agents/rules/backend-content.md`) and MCP
(`.agents/rules/backend-mcp.md`). The full rulebook, with the primitive and
the test behind each rule, is `docs/engineering/agent-engineering.md`. Code
paths are relative to `backend/`.

## A chat and an unattended run are built differently

- **An insights chat sizes the work to the question.** A lookup is a pull and
  the figure in chat, with no verifier, brief or memory write; the rare tools
  (changes, the designed report, helpers) load through `LoadTools`, and the
  data and account tools stay mounted. An unattended run keeps every tool and
  is always a brief. Before changing either: `SIZE_PROTOCOL` in
  `agents/insights/prompts/autonomous.py` and
  `agents/core/deferred_tools.py` (`tests/test_insights_lookup_lane.py`,
  `tests/test_deferred_tools.py`). A Content chat does the same
  (`agents/content/chat.py`, `tests/test_content_chat.py`): a change is
  one call, and pictures, video, publishing and the other mode's writers load
  on request.
- **What a chat changes stays in the chat.** An unattended insights run (a
  scheduled brief, a report, a replay) is built as it was before the chat
  learned to size its work: its prompt, its turn, its verifier and its tool
  descriptions, to the byte. The brief eval fell from about 73% to 1 in 6 with
  the chat's wording in every prompt (2026-12-09), so a sentence reworded for a
  chat goes in `_CHAT_WORDING`, never into the shared constant, and anything
  else hangs off the runner's `chat` flag. One rule is in every prompt on
  purpose, `THIRD_PARTY_RULE` (`agents/core/third_party.py`): an
  unattended run reads the same strangers' words with nobody watching. Content
  keeps one base prompt and cuts the chat's out of it by its headings, so
  renaming a heading there raises.
- **A chat asks when the answer turns on it.** The ASK posture's first line is
  reworded for a chat (`autonomy_posture(level, chat=True)`); an unattended run
  reads the posture as it was.
- **What a chat's project can reach rides in its turn**: the entity catalog of
  its connected sources is inside `<data_sources>`, not in the chat's system
  prompt, and the verifier's per-project facts are appended to its task by
  code (`task_brief_middleware`).
- **The composer's tier and effort answer the message they are sent with**, in
  every agent and mid-chat: the route calls `redial`, and the runner builds its
  agent again on the same thread. A new agent calls `arm` where it resolves its
  model (`agents/core/dials.py`, `tests/test_dials.py`). Max is the vendor's
  top model (Fable, Astra, Carbon), never a fourth tier: the composer offers it
  for one message and a weekly refresh offers it as a switch, both only when a key
  reaches one, and a Max nobody can serve runs as Heavy (`MAX_TIER`,
  `TOP_MODELS` in `agents/tiers.py`).
- **An improvement to one agent is owed to every agent**: the date, the
  composer's effort, the person's connected tools and folders. The list, and
  what a new agent wires for it, is "What every live agent gets" in
  `docs/engineering/agent-engineering.md` (`tests/test_agent_defaults.py`).

## Code decides what a prompt line cannot hold

- **A model that declines fails the turn, as a code.** Every loop built
  through `agents/core/deep_session.py` raises `ModelRefused`
  (`ErrorCode.REFUSED`), outside the retry and the fallback, so neither sends
  the request again. A sub-agent's comes back to its parent as the `task`
  result, a helper's through Spawn (`agents/core/refusal.py`,
  `tests/test_refusals.py`).
- **Duct adds up a pull; the model quotes the sum.** A new averaged catalog
  field declares `ratio` or `weight`, or `tests/test_insights_totals.py` fails
  (`agents/insights/totals.py`). The same for a table a person attaches
  to any chat (`agents/core/attachments.py`): the counts and how to
  read them ride with the message, never in a system prompt. What two ad tools
  each claim is named there as two figures, because a general rule was not
  enough.
- **FetchData names the year when a window is an old version of a recent one**
  (`year_check` in `agents/insights/fetchers.py`): a model told today's
  date still types last year's, and the figures look right.
- **An audit finding is held to the crawl.** A new rule about something a crawl
  can settle is a `Check`, not a prompt line
  (`agents/audit/evidence.py`, `tests/test_audit_evidence.py`).
- **A connection card waits for the answer**, in every agent. The first
  `RequestConnection` for a connector after each message comes back
  `not_shown`, unless the message named that source, asked to connect, or
  answers an offer made in words. An audit offers in words: its report is the
  answer, and the card waits for a yes. The route records what was asked;
  the binder decides (`agents/core/connector_tools.py`,
  `tests/test_connection_card.py`).
- **A message always wins over a waiting card.** Typed while any card waits
  (a question, an offer to connect, an account pick, an approval), it passes
  on every one (`_pass_on_pauses` in `routes/agents.py`): each pause resumes
  with `WROTE_INSTEAD` (`agents/core/session.py`), reads it as "follow the
  message" and an approval as a no, and Duct reads the message next. A card
  raised while a message sent earlier is still unread steps aside the same
  way: the app answers it (`cardBehindAMessage` in
  `app/src/lib/agentSession.js`). A new pause handles
  `wrote_instead(answer)` before anything else.
- **An answer carries its card, and a cut turn is told.** A paused tool
  re-runs from its start, and LangGraph hands each resume to the pause at
  the same position: the route stamps every answer with its card
  (`addressed`, `ANSWERED_CARD` in `agents/core/session.py`), and
  `interrupt_pause` asks again when the answer is another card's. A turn cut
  by a Stop, a closed tab or a restart is said to the model once, ahead of
  the next message (`TURN_CUT_NOTE`, `tests/test_pause_keys.py`).
- **A sign-in the provider refused is a reconnect, never "no accounts".**
  An account lookup that meets `invalid_grant` flags the credential
  (`needs_reconnect`) and says `reauth_required`; RequestConnection then
  shows the card again, worded "sign in again", and the answer row keeps
  that it asked again (`CARD_FACTS` in `agents/core/persistence.py`) so a
  reopened thread draws the same card. A new sign-in renews the account
  rows living on the refused one (`store_oauth_grant`), because a project
  reads its chosen account's row, never the agnostic one. A chosen account
  is saved to the project and never asked again: SelectAccount shows the
  list on a chosen source only when the person's message asks to switch
  (`_asks_to_switch`). A source signed in with nothing
  chosen skips the connection card for its list of what it can read; which
  entities are readable is the adapter's `list_accounts` (Ads lists a
  manager's clients, never the manager) (`agents/core/connector_tools.py`,
  `tests/test_connector_access.py`).
- **An agent that holds private numbers opens only addresses that can carry
  none out**: one a search returned or the person pasted, any page of their own
  site, and a plain page of a site they named. Code decides, helpers included;
  a new web tool goes through the same `WebReach`
  (`agents/core/web_reach.py`, `tests/test_web_reach.py`).
