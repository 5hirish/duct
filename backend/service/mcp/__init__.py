"""MCP servers a user connects, so Duct's agent can reach tools it has no connector for.

Claude's connector directory and ChatGPT's plugins cannot be consumed by a
third-party app; what both ecosystems are made of is public Streamable HTTP MCP
servers with OAuth (Notion, Linear, OpenSEO, PostHog). Duct is a client of the
same servers. Anthropic's ``mcp_servers`` parameter and OpenAI's Responses
``mcp`` tool were the other way in, and both work only with their own models,
which is the rule ``backend/AGENTS.md`` already states for capabilities: a Duct
tool, not a provider feature (issue #345).

* ``http``    — every request goes to a public https address, redirects included.
* ``presets`` — the curated servers the Connections page offers by name.
* ``registry`` — the MCP Registry searched by name, with who runs each server.
* ``oauth``   — discovery, client registration (a client metadata document
                where the server takes one, dynamic registration otherwise),
                the code exchange and refresh.
* ``store``   — the ``connector_credentials`` rows, ``connector_type = "mcp"``.
* ``client``  — open a session, list tools, call one.

What is deliberately not here: stdio servers (a process on our machine, which
the hosted API never runs), and mounting a server's tools on the agent one by
one. The agent reaches all of them through two fixed tools in
``agents/core/mcp_tools.py``.

The rules, each held by ``tests/test_mcp_*.py``:

* **Our runtime, not the provider's**: the reference ``mcp`` SDK (2.x)
  in-process. Its transport takes only an ``httpx2`` client, so everything here
  speaks httpx2, and it turns a 401 into a generic JSON-RPC error, so
  ``client._session`` watches responses for the status instead.
* **A server is a credential row** (``store``), keyed by its canonical URL. A
  chat reaches only its own user's servers, in any project, never the project
  owner's; sessions are their creator's alone.
* **Only a trusted preset's ``readOnlyHint`` is believed** (``trust_read_only``,
  off by default). Infrastructure presets (Railway, Cloudflare) and an
  application preset whose tool list the consent scope does not narrow
  (HubSpot) stay untrusted; the connect dialog says which reason applies
  (``ASKS_FIRST_BECAUSE`` in ``McpConnectDialog.jsx``), so a new untrusted
  preset adds its id there.
* **Sign-in is GitHub's shape**: start (signed in) parks the flow under the
  OAuth ``state``, the callback parks the tokens as a grant, and only the user
  who started may claim it. A shared pre-registered client where the preset
  says so (``preset.pre_registered``), a client metadata document where the
  server takes one, dynamic registration otherwise, a pasted key when neither
  works. PKCE and the RFC 8707 ``resource`` on both legs.
* **A shared client's secret lives in settings, not on the connection**:
  ``store.registration_for`` reads it at token time and rows store
  ``CLIENT_SECRET: ""``, so rotating the setting needs no reconnects. Both
  settings or neither: ``_visible_presets`` hides the tile when either is empty.
* **Every request goes to a public https address** (``http.guarded_client``).
* **The registry is searched, never trusted** (``registry``); a server connected
  from it is a server added by address.
* **A server says why it needs its owner**: a failed listing or refused refresh
  records ``store.PROBLEM``; any call that works clears it; a failed tool call
  records nothing. ``POST /servers/{id}/check`` is the listing on demand.

The two agent tools mount only on interactive insights and content sessions,
and only when the user has a server, so every other prompt keeps its cached
prefix. A scheduled run mounts a trusted preset's read-only tools alone
(``build_mcp_tools_lc(trusted_only=True)``).
"""
