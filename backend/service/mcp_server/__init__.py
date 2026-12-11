"""Duct as an MCP server, for agents outside Duct (Claude Code, Codex, Cursor).

``protocol`` is the transport and the JSON-RPC dispatch; ``tools`` is what an
agent may do. The HTTP route is ``routes/mcp_server.py`` and the tokens it
accepts are ``service/mcp_tokens.py``. The other direction, Duct's own agent
calling someone else's MCP server, is a separate client (#345).

Stateless JSON-RPC with no SDK: six methods (initialize, ping, tools, prompts), no stored
sessions, no event stream. Two ways in, both rows in ``mcp_tokens`` listed
together with a ``kind`` and ended by one DELETE: browser sign-in (issue #197,
``oauth.py``) and a personal token minted at ``/api/user/mcp-tokens`` for an
agent with no browser.

**What a connection may do is two tiers and a project list** (``scopes.py``,
issue #594). The person's ticks are the grant, never what the agent asked for,
and both doors (consent and the token form) go through
``grants.check_grant``. A null ``scopes`` is a row from before tiers and means
``projects``; a null ``project_ids`` is every project. A tool outside the grant
is absent from ``tools/list`` and refused by name; every project-scoped tool
reaches its project through ``common.member_project``, so a project outside
the grant reads like a made-up id, and a limited connection cannot create one.

Tools live by capability (``tools.py`` for setup, ``tools_data.py``,
``tools_reports.py``, ``tools_work.py``) and meet only in ``common.py``. A new
tool declares its ``scope``, ``read_only`` and ``open_world``, and a write
leaves ``common.record_write``'s ``activity_logs`` row (``category="project"``
for the project tools). Adding a tool is a scope decision, not a refactor.

* Project tools: ``list_projects``, ``get_project``, ``draft_project``,
  ``update_project``. A draft goes through ``service/project_writes.apply_draft``
  labelled ``document`` (or ``inferred`` for what the agent guessed), so it
  never replaces the person or their site. ``update_project`` is the person
  asking in so many words: it can replace anything, carries ``destructiveHint``
  so the client confirms it, and is undoable from the activity feed (#512).
* ``data`` reads sources through ``fetch_entity``: ``fetch_data`` answers
  Duct's totals and rates by default, rows only on request and capped, with
  third-party text named in ``untrusted_fields``.
* ``memory`` searches and proposes through ``remember()``, refusing ``rule``
  and ``goal``, which an injected instruction would otherwise persist into
  every later run.
* ``reports`` lists and saves briefs; ``start_run`` (and the ``insights_brief``
  prompt) hands the agent the insights chat's prompt with a tool-name map and
  the project's context fenced as data (``playbook.py``). ``submit_brief``
  takes the brief's facts too, stored only where ``memory`` was also granted.
* ``changes`` proposes with ``source="mcp"``, which policy never auto-applies;
  a rollback is a request the person clicks.
* ``content`` saves text drafts held to the channel's rules and banned words;
  ``media`` generates images on the caller's own saved key.

**No tool calls a chat model on Duct's side** (the person's agent reasons on
its own plan); the one spend is ``generate_image`` on the caller's key, and
**none approves, applies, publishes, connects or touches credentials**,
whatever is granted. ``MCP_WRITE_TOOLS_ENABLED=false`` hides every write tool
at once; ``MCP_GOOGLE_DATA_ENABLED`` (off) keeps Google sources out of outside
agents until the Limited Use question is settled, and reads the connector
registry (``tools_data.is_google_source``), so it fails closed.

The hosted address has its own hostname, ``https://mcp.getduct.ai/mcp``
(``MCP_PUBLIC_URL``), on the same Railway service; sign-in stays on
``api.getduct.ai``. Both hosts answer ``/mcp`` forever and each names itself
in its discovery document and 401 (``oauth._origin_for``), because a client
checks the metadata names the address it called (RFC 9728 section 3.3). The
app asks ``GET /api/user/mcp-tokens/server`` for the address to show, except
on a desktop sidecar, whose port only the app's ``BASE`` knows. Every call is
reported (``telemetry.py``); tool links carry ``utm_source=mcp``. A tool's
failure is a class, not a message: ``validation``, a ``ToolError``'s ``code``
(``not_found``, ``rate_limited``, ``refused``), or ``internal``, which is also
the error report through ``logger.exception``.
"""
