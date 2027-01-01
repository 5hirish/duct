# The artifact format: a folder that Duct can show, keep and refresh

**Author:** Shirish Kadam · **Updated:** 2027-01-01

An artifact is a small thing Duct shows a person and keeps for them: a report
today, a widget or a small app later. It is one folder in an open shape, so
the same thing can be saved, refreshed, shared and later installed without
being rebuilt. The SEO audit's report is the first one.

| Part of the folder | What it is | The standard it follows |
|---|---|---|
| The manifest | What the artifact is, where it may be shown, what it may read | JSON Schema, with the web app manifest's field names |
| The layout | A flat list of blocks, each pointing at the data it shows | A2UI's shape; JSON Pointer for the bindings |
| The data schema | The shape one run of the artifact must have | JSON Schema |
| Its own blocks | Pictures the artifact brings, each a small HTML page | MCP Apps for talking to the host |
| Editing notes | What must not change, and how to test a change | `AGENTS.md` |
| Tests | Example runs, and what must hold for each | Plain JSON |
| The lock | A hash of every file in the folder | sha256 |

## At a glance

- **The data is the contract and the view is free.** A run is plain data held
  to a schema. The layout only arranges it.
- **A refresh writes data and nothing else**, so two runs can be compared
  without a model.
- **A run that breaks the contract is never shown.** The person keeps the last
  good one and is told why.
- **A folder reaches nothing outside itself.** No file in it may load or call
  anything.
- **Blocks come in two kinds**: Duct's, drawn by the app, and the artifact's
  own, which run in a sandbox.
- **A carousel or a video is an artifact with a stage**: a fixed frame along
  pages or time. See [artifact-stage.md](artifact-stage.md).
- **An agent fills a shipped artifact, and may write its own report.** For a
  shipped one it returns a run held to the artifact's schema. For a report of
  its own it writes a page and a run; Duct derives the schema, and every
  refresh after that writes data only.
- **An app is a report the person uses.** The agent writes React source and a
  run; the app builds it at draw time and runs it in the same sandbox.
- **An app reaches more only through its host**, by MCP Apps' `tools/call`:
  Duct's read tools, its own storage, the web by Duct's rules, a proposal,
  and the person's own read-only tools with their yes. Never the network.

## The data is the contract

The report the audit used to draw showed each problem three times, because it
was drawn from the lists the audit happened to store. An artifact is drawn
from a run shaped for the reader instead, and that shape is written down as a
schema in the folder.

Everything else follows from this. A refresh can only write what the layout
can draw. "What changed since last time" is two runs compared in code. A
saved report records the recipe (which artifact, which version), not a
picture of it.

> **Rule:** no number and no word lives in a block. Every one comes from the
> run, so nothing has to be rewritten to refresh it.

## Two kinds of block

| | Duct's blocks | The artifact's own |
|---|---|---|
| Who draws it | The app | A page in the folder |
| What it can do | Whatever the app's components do | Draw. It has no network and no access to the app |
| Translated, checked at every width | Yes | The author's job |
| Use it for | Lists, cards, tables, anything with words | A picture the app has no block for |

An own block is handed its slice of the run and the theme's colours, and can
tell the host one thing back: what the pointer is on. If it fails or never
loads, the block that holds it shows the same data as plain text.

A layout names Duct's blocks; it cannot bring one. That is the line between
content anyone can supply and code only Duct ships.

## An agent fills it

The audit's report is filled by code: an adapter turns a stored audit into a
run. The four growth reports are filled by an agent: Search growth (#645),
then Growth overview, Social posts and Product (#646), under
`app/src/artifacts/`. The insights agent used to write a growth report as
blocks and their rows together, so the layout was invented again on every
run and the app kept a second renderer for it. Now the layout is the
artifact's, the agent returns the numbers and the sentences, and one
renderer draws all four. Their shared parts (the headline numbers, signals,
actions, sources, a series) have the same shape in all four, so Home reads
any of them and two runs can be compared field for field.

A growth report stored before this, in the block shape, still opens: the app
reads it into a run of its template's artifact (`lib/legacyGrowthReport.js`).
It reads and does not repair. A part that does not fit is left out, and a
report whose headline numbers cannot be read shows its verdict and asks to
be refreshed rather than being drawn wrong.

What a run goes through before it is stored:

1. **What the layout cannot draw is taken out, on the record.** A field the
   schema does not name, and the items of a list past its limit. Each is
   noted and the notes are stored with the run (`meta.adjusted`).
2. **What is wrong goes back once.** A required field missing, or a word
   where a number goes, is sent back to the agent as the exact place and the
   exact problem, for one more try.
3. **A run that still fails is not stored.** The person keeps the report
   they had, and is told this run failed.

> **Rule:** a run quotes what a source returned. Where the report shows a
> change, the run carries both numbers and the app subtracts.

### The skill travels with the artifact

How to fill an artifact is written once, as a skill in its folder
(`skills/<name>/SKILL.md`, the [Agent Skills](https://agentskills.io/specification)
shape): which pull fills which part, what each field must hold, what to leave
out. The agent gets one line about it in its prompt and reads the body with
one tool when it needs it.

A skill is words only. A folder whose skill carries anything but markdown
does not build: a script would be code the agent's host runs.

### One schema, two validators

The app checks a run with a small validator of its own and the backend with
a full JSON Schema validator. Two things keep them in agreement:

- A data schema may only use the keywords the app's validator enforces. The
  build refuses any other.
- Each folder's fixture runs say which are valid, and both sides are tested
  against the same files.

The backend cannot read the folders where it runs (its image is `backend/`
alone), so the build writes it a copy: `backend/agents/artifacts/_bundle.py`,
a generated Python module that a test holds to the folders it came from.

## A report the agent designs

When no shipped report answers a question, the insights agent builds one in a
chat. On the canvas this is how every analysis ends, a decision and its reasons
included; a free-form brief is for a document the person asked for. It comes
in two kinds, and the agent picks.

| | A page it writes (the default) | Sections of Duct's blocks (the floor) |
|---|---|---|
| The agent writes | One HTML page and the run | Sections (id, block, title) and the run |
| Duct builds | The manifest and the data schema, read off the run | The layout, and the schema from each block's shape |
| Its kind | `static`, display `page`: a manifest, `page.html`, `data.schema.json` | `layout` |
| Drawn by | The page, in the own-block sandbox, at the height it reports | The app's catalogue blocks |
| Held to | No outside load; no figure in its text the run lacks; a verdict of 12 words; 250 words of prose, 25 a line, each figure said under three times | Up to six sections; a verdict of 12 words; short titles; actions start with a verb |

**What a page report changes.** An agent now writes the artifact as well as
filling it, so the page is the agent's and the look is too: the `report`,
`dashboard`, `readability` and `ui-ux` skills hold it to a story, a length
someone finishes, and Duct's look. What
stays true is what made the format safe:

- **The data is still the contract.** The page draws whatever run it is sent
  over the MCP Apps bridge. Duct derives the schema from the first run
  (every key it has, each value's type, null allowed), and a refresh writes a
  new run to that schema. The page is never written again by a refresh.
- **Nothing loads from outside.** The backend refuses a page that reaches out,
  with the same patterns the app's `checkBundle` uses, and the app checks the
  stored page again before drawing it. The frame policy blocks requests anyway.
- **Figures come from the run.** A number of two digits or more in the page's
  visible text must be one of the run's. Text a script builds is not read, so
  the check also refuses a run figure of four significant digits written into
  a script. Reliable for static text; a script determined to hide a figure
  can.

A Media section holds pictures and clips by id, never by address: Duct checks
each belongs to the project, and a weekly refresh keeps the ones it had. A
page cannot load a picture at all.

The data goes through the same two validators as a shipped report's run.
Wrong data comes back as the tool's answer, and the agent calls again; a
report that never fits is not stored. Because no build carries its layout or
page, the row does (`meta.layout`, or `meta.page` and `meta.manifest`, with
`meta.schema`). The code is `backend/agents/artifacts/runtime.py`,
`backend/agents/artifacts/page.py` and `app/src/lib/designedReport.js`.

**A revision sends only what changes.** To change a page or an app, or fix
one Duct refused, the agent sends `edits`: find-and-replace lines against its
last refused attempt or the stored report, plus the run keys that change.
Each `find` must occur exactly once, every check runs on the result, and it
is stored as the next version. A Sonnet app had taken three or four calls of
up to 22,900 characters each (`backend/agents/artifacts/patch.py`).

Every number in it comes from the chat: a connected source, a file the person
attached, or a page the agent opened.

**Refresh weekly** keeps it. It is offered unless every source the report
read is a file or a web page: a file attached once has nothing new to say on
Monday, and the schedule route refuses one too.

One press on the report makes a schedule (`insights.refresh_report`). Each
Monday the agent fills the same sections (kept in `meta.sections`), or writes
a new run of the same shape for the same page, for a window as long as the
last one. The result is stored as the report's next version. A run that does
not fit stores nothing, and the Scheduled page says so. The job is in
`backend/routes/schedule_jobs.py`.

## An app the agent builds

A report is read once; an app is used. When the person will explore, filter,
compare or try a what-if (a keyword explorer, a budget calculator), the
canvas agent writes a small React app (issue 795). It is the third form of
the same BuildReport call, so it shares the report's envelope, its derived
schema, its store, its version chain and its weekly refresh.

| Step | Where | What happens |
|---|---|---|
| 1. Write | The agent, with the `app`, `ui-ux` and `readability` skills | Source files (`App.jsx` and up to five more) and a run; the entry's default export takes `{ data, host }` |
| 2. Check | `backend/agents/artifacts/app.py` | Nothing loads from outside, only React, the kit and its own files are imported, no storage, no run figure copied into the source, rows open 10 at a time, a symbol-only button has a name; the run gets a derived schema |
| 3. Store | `meta.app`, `meta.manifest` (`react`), `meta.schema` | The run is the row's data, as any report's |
| 4. Build | `app/src/lib/reactApp.js`, at draw time | Sucrase compiles each file and Tailwind its classes; the page links the kit and carries the modules and Duct's glue |
| 5. Draw | `host/AppView.jsx`, then `PageView` and `OwnBlock` | The folder passes `checkBundle`, then runs in the own-block sandbox with Duct's font; a build or render that fails shows the verdict and one line |
| 6. Refresh | `routes/schedule_jobs.py` | A new run to the same schema; the source is never written again |

**Measured as drawn.** The canvas eval renders every page and app a run
stores (`app/scripts/check-frame.mjs`, with the QA camera's own audit) at 390
and 1440, light and dark. It fails on text under 4.5:1 against what is really
behind it, words on an orange fill included, text under 12px as drawn (an SVG
label shrunk by its viewBox counts), a control with no name, a target under
44px, and anything wider than the frame. Words on the fill take the host's
on-colour: every frame gets `--duct-primary` and `--duct-on-primary`, and a
page reads `onPrimary` from the theme. Ink on Duct's orange measures 3.5:1 in
light; the on-colour, 5.2:1.

**Why the app builds it, not the backend.** The backend runs no JavaScript,
and a JS engine in the API image and the desktop sidecar would cost more than
the few hundred lines it compiles. The cost of building at draw time is that
a syntax error is found by the board, not by the agent's repair loop; the
canvas eval runs the same build on every app it stores.

**Ordinary parts come from a kit.** An app imports Duct's kit beside React,
so the agent writes only what is unique to the question:

| Module | What it is |
|---|---|
| `duct/blocks` | Duct's report parts bound to the run by path (`<DataTable rows="queries" sort="clicks" />`, `KpiTile`, `BarList`, `Caveats`): 10 rows and Show all, cards on a phone, 44px targets, built in |
| `duct/ui` | Every shadcn component Duct has, plus accordion, toggle, radio group, scroll area and hover card |
| `duct/charts` | shadcn's chart wrapper over Recharts, in Duct's chart colours |
| `lucide-react` | 165 common icons; any other draws as a square |

An app styles its own parts with Tailwind classes. The host compiles the
classes its source uses, about 13 ms an app, against the frame's theme, which
maps shadcn's colour names onto the host's variables. The frame runs no
compiler. A class with a value in square brackets is kept whole, so
`grid-cols-[minmax(0,1fr)_17rem]` and `w-[calc(100%-2rem)]` work; until #986
they were cut at the comma or the parenthesis and dropped without a word, in
the kit's own stylesheet too.

**Loaded once, a sandbox each.** `app/scripts/build-frame-kit.mjs` builds the
kit into files on the app's own origin, each named by its hash. A page links
them with SRI, and the frame policy allows exactly those addresses and nothing
else. Measured on 2026-12-12 with 10 frames open, in Chromium and WebKit:

| | Over the wire, once | Memory per frame |
|---|---|---|
| Kit (React via Preact, shadcn, blocks, icons) and its CSS | 433 KB (about 100 KB compressed) | about 13 MB |
| Plus charts, only when imported | 699 KB (157 KB) | about 28 MB in all |

Preact's compat layer runs Radix and Recharts with no shim, and is 225 KB
smaller than React 19. A page drawn alone (the eval's check, a future
export) carries the same files inline. The build also writes the kit's
reference for the app skill from the components' own exports, variants and
`doc`, and `check:parity` fails when either is stale.

**Duct's type in every frame.** A frame loads no font, so the host reads the
app's own DM Sans face (Latin, one variable weight, 36,980 bytes) once and
hands each page and app an `@font-face` with it as a data URL, about 49 KB of
text a frame. The frame still fetches nothing.

## What an app may call: only what it declared, through Duct

An app can keep scenarios, read this month's spend and propose a change, and
still send nothing anywhere itself. Every capability is a tool its host
provides over the bridge it already speaks, so the frame policy is untouched.

```mermaid
flowchart LR
  F["App frame<br/>(no origin, no network)"] -- "tools/call<br/>postMessage" --> H["Host<br/>lib/appHost.js"]
  H -- "declared? rate? size?" --> R["POST /api/user/apps/{id}/call"]
  R -- "member? declared?" --> T["service/app_host"]
  T --> D["Duct's MCP server tools<br/>(this project only)"]
  T --> S["Its storage<br/>(key-value, SQLite)"]
  T --> W["WebReach"]
  T --> C["A change set<br/>(waits for a click)"]
  T --> M["The person's MCP tools<br/>(read-only, with their yes)"]
```

**The protocol is MCP Apps'.** The app's page sends `tools/call` (and
`tools/list`) as JSON-RPC over postMessage; the host answers with a
`CallToolResult` and says so at `ui/initialize` (`hostCapabilities.serverTools`).
A refusal is a result with `isError` and a `code`, as an MCP tool's failure
is. The agent writes none of this: the kit's `duct/host` has `callTool`,
`useTool`, `useStored`, `storage` and `db`, and two hooks for an app with
Duct's chat beside it (below): `useProjectChange` and `useDuctWork`.

**Declared at build, checked twice.** The manifest's `capabilities.tools`
names each tool, `reasons` says in one sentence what the person gets from it, `entities` the FetchData ids `fetch_data` may read, and Duct
adds `sources` (their names, for the frame). `agents/artifacts/app.py`
refuses a name that is not in the catalogue
(`service/app_host/catalogue.py`), an MCP tool that is not a trusted preset's
read-only one, and a call or store in the source the manifest does not
declare. The host refuses anything else before Duct is asked, and the route
refuses it again.

**Asked when it is needed, one tool at a time.** The first time an app calls
a tool on the viewer's own server, or one that changes a post at once
(`skip_draft`, `take_back`), Duct refuses it with `needs_consent` and the host asks with the app's reason, in a
card outside the frame. Duct writes the question and the app only the reason,
so an app cannot name the tool as something it is not. Both answers are kept
(`GET` and `PUT /api/user/apps/{id}/grants`): a no is not asked again. The
app's Access button lists everything it uses, with a switch for each read
and for each of those two, and says which changes ask every time.

| Tool | Reaches | Limit |
|---|---|---|
| `get_project`, `list_data_sources`, `fetch_data`, `read_connector_notes`, `search_memory` | Duct's own MCP server tools, on the app's project (the host's id, never the app's) | `fetch_data` 30 a minute, declared entities only |
| `storage` (`get`, `set`, `delete`, `list`) | JSON values per app and project | 1 MB, 500 keys, 256 KB a value |
| `db` (`sql` or `batch`) | SQLite per app and project, run by the backend | 5 MB, 1.5 s a query, 1,000 rows |
| `web_search`, `web_fetch` | Search on the owner's own key; addresses WebReach allows | 10 and 30 in 10 minutes |
| `site_check` (`today`, `url`, `again`) | The twelve free SEO checks on the homepage of the project's own site or one it names, by the audit's own code and no model; a day's answer is kept and read back, with what the page says about itself cut to size | 30 answers in 10 minutes, 6 fetches an hour |
| `audit_summary` | The newest full audit stored in the project for its own site, in brief: score, weakest areas, five fixes, what changed since the audit before. Under the project's details, so a member allows it apart from `site_check` | shares `site_check`'s 30 answers |
| `read_plans` (`today`, `tz`, `plan`) | The project's content plans, and one of them as of today: each post's day, channel, kind, topic and where it stands, the counts, and why the plan is made that way. The plan board's own rules (`agents/content/plan_board.py`), no model, every string cut to size | 30 answers in 10 minutes |
| `read_posts` (`today`, `tz`, `channel`, `went_out`) | The project's posts by what a person does next: drafts waiting with their words and every slide, what is going out and to which accounts, what the scheduler refused, what went out with its numbers. It reads the project's posts, and asks the project's own scheduler what became of ones past their time (`agents/content/overdue.py`, on the owner's key; the post is updated with the answer). No model, every string cut to size | 30 answers in 10 minutes; the scheduler once a minute per project, ten posts, 8 seconds |
| `skip_draft` (`post`, `reason`) | Turns down one waiting draft for one of five reasons and teaches project memory why, by the drafts queue's own code | Their yes per app; 30 in 10 minutes |
| `take_back` (`post`) | Cancels one scheduled post at its scheduler and makes it a draft again; nothing is deleted. Refused once it is out | Their yes per app; 10 in 10 minutes |
| `restore_words` (`post`, `edit`) | Puts a waiting draft's title, words, hashtags and replies back as they were before the agent's last change to them, which `read_posts` names (`changed.edit`). Refused once anybody changed the words again | Their yes per app; 30 in 10 minutes |
| `propose_change` | A change set, `source="app"`, which policy never applies | 10 an hour |
| `mcp/<server>/<tool>` | The viewer's own server, a trusted preset's read-only tool | Their yes per app and tool; 30 a minute |

Every call also counts against 120 a minute per member and 240 per address,
and in the host 30 per 10 seconds and 4 at once per frame. An answer past
256 KB is refused, never cut. Storage survives a weekly refresh and a new
version, because it is keyed by the artifact's group, and goes when the app is
deleted (`app_store_entries`, [data-model.md](data-model.md)).

**Why SQLite runs in the backend, not the frame.** sql.js in the frame needs
WASM compilation and a 640 KB binary in every app, both of which the frame
policy refuses, and the whole file through the host on each save. The
standard library's SQLite runs the app's SQL on a copy in memory with no way
to the disk: no attach (which also stops `VACUUM INTO`), no extensions, read-only
pragmas, a size cap SQLite enforces itself (`service/app_host/sqlite.py`).
`AppStore` is the seam a paid "Duct storage" plugs into.

**Why it cannot leak what it reads.** The app's source may have been steered
by a stranger's words, so the rules are code. Its only ways out are a search
query, a WebReach address (none an address it chose freely on someone else's
site), a vetted read-only MCP tool's arguments, a change set or a
request typed into Canvas (`ask_duct`, below), each of which the person
reads before it goes anywhere, one of Duct's own pages the person
pressed to open (`open_duct`, below), and Duct's own publish dialog, where the
person decides (`publish_post`, below). A member's own MCP tools are the one thing not shared by membership:
each member allows each app per server on a prompt the host draws outside
the frame (revocable, an `activity_logs` row each way), such an app's storage
is that member's own, and it may not declare the web, proposals, `skip_draft`,
`take_back` or `restore_words`, so what one person's tools returned can never
reach another member.

**What cannot be capped from outside a frame**: its JavaScript heap, and a
loop while it runs. Chromium and WebKit run a sandboxed srcdoc frame on the
page's own thread: measured on 2026-12-12, the host's 100 ms timer ticked once
in two seconds while a frame spun. So the host pings an app every 4 seconds,
and an app silent for 10 (a long freeze that let go, a frame that hung) is
closed with one line in its place (`FAILURE.unresponsive`), so it cannot
freeze the tab twice; a loop that never ends meets the browser's own "not
responding" prompt. Stopping one mid-loop needs the frame on a second origin
in its own process, MCP Apps' sandbox proxy, which is not built.

**An app can type a request for the person; it cannot ask the agent.**
`ask_duct` is a tool the browser host runs itself. Duct never runs it or
sees the text, and is told only that it ran, so a press can be counted. It
puts the app's text in a composer, and only after the person has pressed
something in the app: the chat beside the app on the app's own page (#981),
Canvas anywhere else. Nothing starts and nothing is sent: they read it,
change it and send it, so it reaches the agent as a turn they chose to send.

**An app hears that Duct finished, and never what was said.** On its own page
an app has Duct's chat beside it. When a turn there ends the host tells the
frame the project changed, with nothing else in the message: `useTool` reads
again by itself, and `useProjectChange` is for an app that reads with
`callTool`. While a turn runs the host says so, and which post Duct has open
(`useDuctWork`), so that post can say it is being worked on. `stop_duct`,
run by the browser host on a press, stops that turn and takes no arguments,
so an app can stop only what the person can see being done. What Duct
changed an app learns from the tools it was already allowed: `read_posts`
marks a draft whose words the agent changed, until somebody edits them again.

**An app under Apps is changed for one person, never for the project.** In
that chat the agent can rewrite the app itself, after the person's yes to a
card that says what will change and what it costs. The result is stored as an
app like any other, in a group that belongs to that person and that app, and
is served to them in the app's place: same id, same pin, same kept data and
the same Access answers. Everyone else is served the app as it was made, and
Duct's releases keep reaching it. What the new version uses that the app did
not waits for a yes of its own, and until then they keep the app as it was.
Undo gives it back; the version is kept.

**An app can open one of Duct's pages; it cannot write an address.**
`open_duct` is run by the browser host too, and only on a press. The app names
a kind from a closed list (`OPEN_KINDS` in `service/app_host/catalogue.py`):
`post`, with the reference `read_plans` or `read_posts` gave it;
`post_to_change`, the same post open for changing even once it was scheduled or
refused; `planner`, the Planner app; or `plan_from_work`, the plan board with
"From your work" open. The host knows where each one is, so nothing
outside Duct can be opened, and the page itself checks the person may see it.
Duct is told which kind was opened, and not which post.

**An app can ask for a yes; it cannot give one.** `publish_post` is run by the
browser host too, on a press: it opens the publish dialog every other screen
opens, for the post the app names, on the time Duct suggests. The accounts,
the time and the press that sends are the person's, outside the frame. The
app hears one word when the dialog closes: scheduled, posted, or nothing. No
tool the server runs for an app can put anything on a social account
(`tests/test_read_posts.py`).

**Later, not now: an app asking the agent directly.** MCP Apps'
`ui/message` (a message in the person's voice) and sampling would let an
app hand Duct's agent a task with nobody reading it first. The host refuses
both by name today. When it answers them, the message is the app's words,
not the person's: it goes to the agent as untrusted data with the person's
click, never as a turn they typed.

## A report forms on the canvas while it is written

A page or app used to reach the board only once stored, minutes into a job.
On the canvas, BuildReport's arguments now stream to the app as the model
writes them, and the frame lands at its verdict, in its final place.

| Stage | What the frame shows |
|---|---|
| Title and verdict exist | The verdict in the report's headline style, a calm skeleton |
| A page is being written | The page so far, static: scripts dropped, a frame that allows none |
| An app is being written | The run's figures as they arrive; compiled only once stored |
| Refused | What it showed, and "Fixing 2 lines"; an `edits` repair patches the same frame |
| Stored | The stored report, swapped in where the draft stood |

**Order is the lever.** The model writes arguments in schema order, so
`BuildReportArgs` puts `title` and `run` (verdict first) ahead of `page` and
`app`. Measured on Sonnet on 2026-12-12: the old order wrote the page first
in 2 of 3 calls, the new one put the run first in 3 of 3.

**Anthropic must be asked to stream.** By default it holds each argument
until its JSON is whole: in a live canvas job the title landed 0.2 s after
the first token and the verdict 40 s later, with the app's source. The
canvas's BuildReport sets `eager_input_streaming`, which sends each value as
it is written.

The event is in [agent-ports-and-events.md](agent-ports-and-events.md)
(`tool_activity`, kind `draft`); the frame's logic is `lib/reportDraft.js`.

## One folder, so it can travel

The folder is whole: the manifest, the layout, the schema, the blocks, an
icon, a sample run, its tests and the skills that say how to fill it. That is
what makes three later things cheap.

1. **Saving** stores the folder's lock and the run.
2. **Sharing** sends a folder that needs nothing fetched.
3. **Installing** turns the manifest into a web app manifest. The manifest
   already has a `window` place to be shown, unused today, so nothing is
   re-published when a host can open one.

## Tests live with the artifact

Each folder carries example runs and a list of what must hold for each: this
run is valid, this block is shown, this one is hidden, this value is 5. They
run with the app's unit tests.

So a change to one of Duct's blocks that breaks an artifact fails the build,
and so does a change to the artifact that breaks its own promise.

## What is not built yet

- Artifacts made by anyone but Duct, and anywhere to publish one.
- An agent writing a layout freely, or bringing blocks into one. It writes
  a whole page instead (above).
- Refreshing a report on a schedule with what moved since last time (#631).
- Skills from anyone but Duct, and skills that carry scripts.
- An app asking Duct's agent to do something by itself (`ui/message`,
  sampling). `ask_duct` only types a request for the person to send, and
  `stop_duct` only stops a turn the person started.
- Apps beyond the agent's own page report and React app: either on a `tile`
  or in a `window`, and a shipped static app with no stage. The manifest
  describes them; only a page or an app shown as a page runs.
- A syntax check of an app before it is stored, which needs a JS engine in
  the backend.
- A journal of runs and failures per artifact.
- Installing to a window or a home screen.

## Go deeper

- Carousels and videos: [a stage](artifact-stage.md).

- The rules as code, and the tests that hold them:
  [`app/src/lib/artifactFormat.js`](../../app/src/lib/artifactFormat.js).
- The first artifact, with its own editing notes:
  [`app/src/artifacts/site-health/`](../../app/src/artifacts/site-health/AGENTS.md).
- The first one an agent fills:
  [`app/src/artifacts/search-growth/`](../../app/src/artifacts/search-growth/AGENTS.md).
  The backend's half is
  [`backend/agents/artifacts/`](../../backend/agents/artifacts/__init__.py) and
  [`backend/agents/insights/artifact_run.py`](../../backend/agents/insights/artifact_run.py).
- How to add a block or change an artifact:
  [`app/AGENTS.md`](../../app/AGENTS.md), "Artifacts".
- The standards: [Agent Skills](https://agentskills.io/specification),
  [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview),
  [A2UI](https://a2ui.org/), [AGENTS.md](https://agents.md/).
