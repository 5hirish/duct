"""Duct as the host of an app the agent built: what the app may call, and how.

An app (``agents/artifacts/app.py``) is React the canvas agent wrote, drawn in
a sandboxed frame with no origin and no network. It reaches anything only by
asking its host over the MCP Apps bridge (postMessage, JSON-RPC): ``tools/call``
with a tool's name and arguments. The app's host (``app/src/lib/appHost.js``)
checks the name against what the app declared and forwards the call to
``POST /api/user/apps/{artifact_id}/call`` (``routes/app_host.py``), which runs
it here, for the member who has the app open and the project the app belongs
to. One protocol covers Duct's tools, the app's own storage and the person's
MCP servers.

* ``catalogue`` names every tool an app may declare, and the group
  it is shown and switched under in the app's Access list.
* ``tools`` runs one call: checks it was declared, holds it to its limits,
  and answers in MCP's ``CallToolResult`` shape.
* ``store`` is the app's storage, behind one interface (``AppStore``): a
  key-value store and a SQLite database per app and project. The seam a paid
  "Duct storage" plugs into later.
* ``sqlite`` runs an app's SQL on a copy of its database in memory, in the
  standard library's SQLite, with no way to the disk.
* ``ideas`` is ``post_ideas``, the one tool here that calls a model: what is
  worth posting today, answered once a day on the calling member's own key.
* ``site_check`` is the tool of that name: a site's twelve free homepage
  checks by the audit's own code, once a day, each day kept. No model. Beside
  it, ``audit_summary``: the project's stored audit of its own site in brief.
* ``plans`` is ``read_plans``: the project's content plans and where each post
  of one stands today, by the plan board's own rules. No model, no write.
* ``posts`` is ``read_posts`` (what waits for a yes, what is going out, what
  went out) and the two answers that publish nothing, ``skip_draft`` and
  ``take_back``, by Content Studio's own code. No model. Reading asks the
  project's own scheduler what became of posts past their time.
* ``shipped`` puts the apps that ship with Duct in every project and keeps
  them at their shipped version (``_shipped`` is their generated source).

What an app can reach, and why it cannot leak what it reads
------------------------------------------------------------
The app's code was written by a model that may have read a stranger's words
(a crawled page, a search term), so the rules are in code, never in the
prompt, and the frame is never trusted to keep them:

1. **Only what it declared at build** (``capabilities.tools`` in its
   manifest, checked by ``agents/artifacts/app.check_capabilities`` against
   what exists and what the builder may use). A call to anything else is
   refused, here and in the host. ``fetch_data`` reads only the entities it
   declared (``capabilities.entities``).
2. **Reads from Duct**: the project, its sources (``fetch_data`` answers
   Duct's totals, with rows capped), connector notes, memory search. Through
   Duct's own MCP server tools (``service/mcp_server``), on the app's project
   alone: the project id is the host's, never an argument the app sends.
3. **Reads from a member's own MCP servers**, only a trusted preset's tools
   marked read-only (the rule ``service/mcp`` follows for a run nobody
   watches), and only once that member has allowed this app that server, on
   a prompt the host draws outside the frame (revocable, logged). Their own
   connection is not the project's, so such an app keeps its storage per
   member and may not declare the web or proposals: what one member's tools
   returned can never reach another.
4. **The web by WebReach** (``agents/core/web_reach.py``): the project's own
   site, a plain page of a site the project names as a competitor, and an
   address a search returned to this app. An address the app makes up on
   anyone else's site cannot carry a figure out. ``site_check`` is held to
   the same rule and to less: of another site it names the host alone, and
   the homepage is what is read.
5. **Propose, never apply**: ``propose_change`` lands as a change set
   (``source="app"``), which ``service/execution/policy.py`` never applies
   by itself. No tool here approves, applies, publishes or connects. Two act
   at once, on one post of the project each: ``skip_draft`` turns a draft down
   and ``take_back`` cancels a scheduled one. Neither can put anything on a
   social account, and neither runs until that member has allowed this app
   that one, on the host's prompt, as with a tool of their own under 3.
6. **Its own storage**, capped here (1 MB of key-value pairs, a 5 MB
   database), shared by the project's members (per member, under 3).
7. **A request handed to the person, never sent** (``ask_duct``): the page
   that holds the frame opens Canvas with the text typed, on the person's own
   click, and they send it or not. The server runs no part of it
   (``catalogue.host_side``), so an app cannot start an agent. It is told
   that the page ran it, and keeps that and nothing of the request.
8. **One of Duct's own pages, on a press** (``open_duct``): the app names a
   kind from ``catalogue.OPEN_KINDS`` and, for a post, the reference
   ``read_plans`` or ``read_posts`` gave it. The page that holds the frame knows
   the address, so the app never writes one and no page outside Duct can be
   opened. The post's page checks the person may see it, as it does for any link.
9. **Duct's own publish dialog, on a press** (``publish_post``): the app names
   the post, and the page opens the dialog the rest of Duct opens. Accounts,
   time and the press that sends are the person's, outside the frame, and the
   app is told only that something was scheduled, posted or neither.

So the ways out of the frame are: arguments to a search (the project owner's
own search key, as the chat's ``WebSearch``), arguments to a vetted read-only
MCP tool the person connected, an address WebReach allows, a change set
the person reads before anything happens, a request the person reads in
Canvas before they send it, a page of Duct's own the person pressed to
open, a publish dialog of Duct's own they decide in, and which of the
project's posts to skip or take back. None takes an address the app chose freely. Text the web or a server returns is a stranger's: it is
marked untrusted, shown by the app and read by no model.

What cannot be capped from outside a frame is the JavaScript heap and a
loop while it runs (the frame shares the page's thread in Chromium and
WebKit): the host's watchdog closes a frame that went silent past its
``ping`` (``host/OwnBlock.jsx``), and everything that crosses the bridge is
capped by size and rate.

Later, not now: an app asking Duct's agent to do something by itself (MCP
Apps ``ui/message``, or sampling) is a seam in
``docs/engineering/artifact-format.md``; nothing here answers it. ``ask_duct``
is not that: a person reads the request and sends it.
"""
