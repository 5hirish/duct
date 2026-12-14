---
trigger: glob
globs: backend/service/mcp_server/**, backend/service/mcp/**, backend/agents/core/mcp_tools.py, backend/routes/mcp_server.py, backend/routes/mcp_servers.py, backend/routes/mcp_oauth.py, backend/routes/mcp_tokens.py
paths:
  - "backend/service/mcp_server/**"
  - "backend/service/mcp/**"
  - "backend/agents/core/mcp_tools.py"
  - "backend/routes/mcp_server.py"
  - "backend/routes/mcp_servers.py"
  - "backend/routes/mcp_oauth.py"
  - "backend/routes/mcp_tokens.py"
---

# Backend: MCP, both directions

Moved from `backend/AGENTS.md`. Code paths are relative to `backend/`. The
rule above all of these stays there: no approve or apply tool, on the MCP
server or in any harness.

## Duct as a server, for the person's own agent

- **MCP server tools declare `scope`, `read_only` and `open_world`**, a write
  leaves `common.record_write`'s activity row, and none approves, applies,
  publishes, connects or touches credentials, whatever is granted
  (`service/mcp_server/__init__.py`).
- **The MCP playbook is the insights chat's prompt, never the scheduled
  brief's**: a person is waiting behind the calling agent, so a number is one
  fetch and an answer, and a brief is told before it is saved. It fits one tool
  reply: memory is cut first, then the catalog, never the request
  (`service/mcp_server/playbook.py`, `tests/test_mcp_reports_tools.py`).

## Duct as a client, of servers the person connects

- **Two fixed agent tools, never one per server tool**, and only a trusted
  preset's `readOnlyHint` is believed (`service/mcp/__init__.py`). A vendor
  whose API is one tool (PostHog's `exec`) has its reads named in
  `service/mcp/gateway.py`; those run unasked only in a project where the
  server's owner chose "Allow all reads" on the card, and a write always asks.
