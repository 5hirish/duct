# App routes: what each screen does and why it is shaped that way

**Author:** Shirish Kadam · **Updated:** 2027-01-01

Every route in `app/src/app/`, with the decisions a change to it must keep.
The route table in [`app/AGENTS.md`](../../app/AGENTS.md) is the index; this is
the detail behind each row. A screen whose own file explains it is named here
and not repeated.

**At a glance**

- Three route groups: `(start)` onboarding, `(auth)` the front door, `(app)`
  the signed-in shell.
- Three signed-out entry points sit outside every group: `invite/`,
  `authorize/`, `open/audit/`, `r/`.
- Every routable segment renders `LocalBackendGate`; `check:gate` holds it.
- Nothing onboarding drafts is written to a project until the person confirms
  which project it is.
- In the `(app)` shell the top bar is every screen's header (#992): the name,
  its state and its buttons are drawn there by `PageHeader`, and the page
  starts with its work. `app/DESIGN.md`, "The page frame", has the rule.

## Onboarding is the audit (`(start)/start`)

One field, an answer, then a model, then the live audit. The order is the
point: an answer before an ask (#750).

1. **The URL, and the answer.** The root page is read back in a second; the
   crawl keeps going in the background through `/api/audit/prefetch`.
   Submitting mints a guest (`lib/guest.js`), so everything the audit makes
   has an owner before anyone signs in. The same response carries the twelve
   free checks, and this step shows them: the stones while they come in
   (`QuickCheckScan`), then `components/audit/QuickAnswer.jsx`, which draws
   the person's link the way a search result shows it, the three fixes to
   make first and the count of the rest. No model runs here, so every word in
   that picture is the person's own. The rules are `topFixes` and `linkFacts`
   in `lib/quickCheck.js`.
2. **The AI, as what it buys.** The heading is the next answer ("Find the
   searches you could win"), and `ProviderStep.jsx` offers two ways to run
   it, one card each. The ChatGPT plan: "Continue with ChatGPT" in the
   desktop app; in a browser, where that sign-in cannot run, a card that
   says so and links the download, shown only when the backend allows the
   plan. And an API key, verified by spending it: the providers as chips,
   OpenAI first. The way out is "Not now, keep my answer".
3. **The session** at `/audit/seo/[sessionId]`, with `crawl_id` and
   `draft_project` set. Skipped, it lands on the SEO page's free score of the
   same crawl instead (`seoCheckPath` in `lib/auditSession.js`), with the
   session parked behind the full-audit card, which asks for the model and
   then runs it as stored: skipping still gets an answer.

**Documents ride on the model step** (`components/onboarding/DocumentPicker.jsx`):
files are read on upload by `/api/audit/documents` and their ids sent as
`document_ids`. They sit beside the button that starts the audit they feed,
after the answer and not before it. The page leaves for the audit only once
no file is still being read.

**Nothing is written until the site card is confirmed.** For someone already
signed in, the crawl's draft would otherwise land in whichever project was
active and overwrite it. The card says which project this becomes, offers a
separate one, and asks when two projects share the site. The audit says so
again from the workspace, because that write happens while the person reads
the report.

**The layout is the threshold split**, with no `AuthGuard` and none of the app
shell: the story column (`components/onboarding/Threshold.jsx`, shared with
the front door) with the `salve` mosaic and the aqueduct strip
(`components/onboarding/Aqueduct.jsx`) on the left, the step on the right.
The aqueduct is the progress indicator, three pictures from the design canvas:
water reaches an arch when that step does. Blue is water and nothing else on the page is blue. The six-stone
palette is the `--tessera-*` tokens in `styles/onboarding.css`, and the one
celebration (`TesseraBurst`) is made of them. Design and phases:
[2026-09-08-smart-onboarding-plan.md](2026-09-08-smart-onboarding-plan.md).

## The front door (`(auth)/`)

A landing page before it is a login page, on the same two columns as
`/start`: the story on the left (`components/onboarding/Threshold.jsx`), the
stage on the right, so pressing "Check my site" changes only the stage. The
stage holds the offer first (`FrontDoor.jsx`: an address and the page's one
filled button), then the sign-in card (`SignInCard.jsx`). An ended session
puts the card first. Below 64rem the story column goes and the stage is the
page. The decisions, including what was cut on purpose, are in those three
headers and `app/(auth)/page.js`; `styles/signin.css` explains the one-row
field. `(auth)/desktop-auth` relays the desktop app's browser OAuth codes back
to the shell.

The onboarding sign-in bundle (`sources=onboarding`: Search Console and
Analytics read scopes in the same consent) is armed only by the connector
prompt on the onboarding audit, and the arming expires
(`lib/signInSources.js`). The Share dialog, an invitation and a plain visit
stay identity-only.

## The app shell (`(app)/`)

| Route | What it is |
|---|---|
| `insights/organic-growth/` + `[slug]/` + `generate/` | The Desk, stored insights, the generate entry. Home opens on three reports (#619): the site audit, then two report templates chosen by the project's North Star, each with its own connect ask (`desk/DeskReports.jsx`, rules in `lib/homeReports.js`). They lead a project with no insights work yet, in place of the old checklist and connect card, and sit under the three lists once there is work. Reading them never starts a run; Build it does. Under the headline Home has three lists, one per tense (`arrangeDesk` in `lib/desk.js`): Needs you (the lead card and up to four rows; past five, a last row "N more waiting · See all N" opens `/execute` when the rest are all change sets, and the rest in place otherwise), Up next (running now, scheduled runs soonest first, what Duct watches; three at most, link to `/scheduled`) and What's done (applied changes, documents built, measured results; three at most, link to `/activity`). Notes and the Activity rail left Home in December 2026: the memory page and `/activity` hold them. Home has no chat of its own: its question box, its ask buttons and every thread or document row open the canvas (`lib/canvasLinks.js`), so one agent answers wherever the question was typed |
| `insights/session/` | The older insights workspace: the same session without a board. Nothing in the app opens it since 2027-01-01: Home, the audit's ads card and the retired wizard's redirect all land on the canvas. Stored links still reach it, and the smoke test, the QA agent and the design capture still drive it |
| `canvas/` | The canvas: the insights session with every document it wrote as frames on one board, several sessions in tabs. Below |
| `apps/` + `[appId]/` | Apps (#915): the small tools listed in the project as cards, each with a look inside, its mark, one line, who can open it and Pin. A person pins up to the server's cap (five), and their pins show under Apps in the sidebar, in the order they pinned them. `[appId]` is the app's group id, so a pin survives a new version; the page draws the newest one. That page is a window (#985, #992): the top bar is its header (the way back, the app's name, who can open it, Access and Pin), and the app has the rest of the screen and scrolls inside its frame, so an app can keep something at the bottom of the window. Everywhere else an app is as tall as its content. Duct's chat is beside the app on that page, closed until Ask Duct in the top bar is pressed (#981): the Canvas agent, told which app is open, in one conversation per person and app that is carried on when the app is opened again. Opening it runs nothing and the first message starts the conversation. A request an app hands over is typed there for her to send, an example she presses is typed the same way, and when Duct finishes a turn the app reads again by itself. With the chat open the split takes the window's width; on a phone the chat and the app are one at a time, and Ask Duct stays in the bar. New chat and Open on Canvas are a small menu in the composer. Apps is in the sidebar and the palette only once the project has a listed app. With no apps, or only ones Duct made, the page invites her onto Canvas: three example requests, each a link that opens Canvas with the request typed and starts nothing (`AppsInvite`). Duct ships four apps, listed in every project: Daily brief (#910), Planner (#962), Post studio (#963) and SEO audit (#950). Each one's source is a folder under `app/src/shipped-apps/`, and each card shows the app's cover, because a card draws an app with no host (`.agents/rules/app-frames.md`). A card in the listing says which shipped app it is (`shipped`, read by `shippedApp` in `lib/appPins.js`), which is how `/audit/seo` finds the SEO audit app. SEO audit opens on twelve free checks of the homepage, as a count of what passes and never a score, with three to fix first; once a full audit is stored it leads with that audit's score and its five fixes. It runs no audit itself: "Run the full audit" and every "Draft the fix" type a request for Duct, for her to send (into the chat beside the app; into Canvas where an app is drawn without one). A request holds her site's host and the app's own words, and a fix is named by its number, so nothing read from a page is ever typed. Planner opens on this week of the content plan: how many posts went out, the next one to write, what last week left and where the plan ends. It writes nothing: a post to draft, a day to fit back in and a new plan are typed for Duct as a date and a channel, and a drafted post or Content Studio's From your work sheet is opened by Duct (`open_duct`, addresses in `lib/contentLinks.js`). Post studio opens on the draft that has waited longest, with the hour it would go out and why; under it, what else waits, what she approved and what went out with its numbers. What was made for her leads at the width it is given (slides side by side in a strip, a picture at its own shape, a clip on a stage), its words fold under it, and where the card is one column its three answers are a bar that stays at the bottom of the window while the draft is on screen. It cannot publish: Approve and schedule opens Duct's own publish dialog over the app. It skips a draft with a reason and takes a scheduled post back to a draft, each after she has allowed it once, on a press. The draft Duct is working on in the chat says so beside its answers, which wait, with Stop; a draft whose words Duct changed says so, with Undo, which puts the earlier words back unless they were changed again. An app itself can be changed for the person using it (#982): asked beside it, Duct shows a card with what will change and what it costs, and only a yes starts it. Her version then takes the app's place for her alone, at the same address and pin, with one line above the app that says what changed and holds Undo the change; everyone else keeps the app as it was made. A version that uses more than the app did waits on that line for her yes. A second change never costs her the first: the first stays while the second waits, and comes back if the second is refused. One that builds and then throws as it is drawn never stays in a working app's place: her page tells Duct, she is given back what she had, Duct says so in the same answer when it is still writing it, and the line offers to have the change made again. A failure a sound app also has (a slow connection, a sleeping laptop, an error an hour in) is never held against her version. `components/apps/` (`AppChat`, `AppBeside`, `AppChangeCard`, `AppChangeLine`), `lib/appPins.js`, `lib/appChat.js`, `lib/ownVersion.js`, `hooks/useApps.js`, `hooks/useChatBeside.js` |
| `audit/seo/` + `[sessionId]/` | SEO audit hub and live workspace. Since #950 the SEO audit is an app (the row above), and it took the hub's place in the sidebar and the palette: `/audit/seo` with no parameters sends a person on to that app's page. The hub is still drawn for two arrivals. Onboarding's "Not now, keep my answer" comes with a crawl and a parked audit (`seoCheckPath`), which the app knows nothing about. And a project whose Apps list could not be read, or holds no such app, gets the hub, never a dead end. The workspace under `[sessionId]/` is unchanged, so every stored audit and its conversation still open; an audit left running there is marked on the SEO audit app's row in the sidebar. The hub opens on a free, no-model score: one centred field (`Page width="focus"`) reads the homepage through the onboarding prefetch, twelve checks fill in, then the score (`components/audit/QuickCheck.jsx`, the checks in `backend/agents/audit/quick_check.py`). The full audit is offered under it, reuses its `crawl_id`, and with no model connected its card opens `ProviderStep` in place. Under it, while Google Ads is not connected, `AdsNextCard` goes straight to Google's sign-in and back to this score, because the homepage promises the ads answer and the check gives the website one. The report in the workspace's right pane is the site-health artifact (#630): one screen that says what to do next, drawn from the stored audit by `SiteHealthReport`, with five fix cards whose "Draft the fix" sends that one fix to the agent in the same conversation (the button said "Fix it" until #950: that wording left the persona asking whether Duct would change her live site). The same component draws a stored audit on `artifacts/[artifactId]`, where "Draft the fix" reopens the audit's conversation first. What an artifact is: [artifact-format.md](artifact-format.md). |
| `content/` | Content Studio hub; `content/plan/` is the planner board on its own full-bleed route |
| `content/posts/[postId]`, `posts/new`, `sessions/new` | A finished post's page. Making a post or a plan goes to the canvas with the request typed. The content agent's own workspace opens here only for what the canvas cannot do yet: cloning a TikTok, a plan from shipped work, a scheduled plan, and a chat that began before this |
| `execute/` | Change-set review queue: diffs, approve, apply, roll back |
| `scheduled/` | Runs nobody starts by hand |
| `editor/` + `[videoId]/` | Editor Studio: a recording on this computer, a cut list a person approves, the render and the publishing kit. Below |
| `connections/` | The Toolbox |
| `artifacts/` + `[artifactId]/`, `activity/`, `usage/`, `memory/` | Library, cross-agent feed, usage, memory |
| `settings/models/`, `settings/profile/`, `settings/agents/` | Your AI: what runs where, accounts and usage (below); profile; connect your AI agent |
| `projects/`, `project/[projectId]/` (+ `members/`, `memory/`) | Project list; Project context; members and invitations; project memory |
| `generate/` | The retired wizard: a bare redirect to `/canvas` |

### The canvas (`canvas/`)

One session's whole job on one page: the chat on the left, and on the right
a desk with every frame the session made on it (`components/canvas/`). It is
the insights workspace with `board` set, so there is one session hook, one
chat and one set of events.

- **The board is a desk you pan, zoom and arrange**, like a design canvas
  (#794): drag the empty desk or scroll to move, pinch or Ctrl/⌘ and scroll
  to zoom, keys and a toolbar for the same. A frame moves by its title bar,
  one line above it; its tools show on the frame that is picked. A picture, a
  clip or a designed page has no box round it, because it is one already.
  Double-click one to zoom to it; its corner button opens it alone with
  "Back to desk".
- **Where frames sit is the browser's, per conversation**
  (`lib/canvasLayout.js`, versioned). A missing or broken layout falls back to
  the automatic one: packed in the order the session made them into a block
  the shape of the desk, and each new frame in free space beside the last.
- **The scale is inside each frame, never on the desk.** The view is three
  CSS variables placed in layout, and each frame's content is scaled in its
  own box (`ZoomBox`). `PinLayer` measures two boxes to place a pin, so a pin
  lands on the part it names at any zoom only while its own box is unscaled.
- **A comment goes anywhere on the desk.** The Comment tool (C) takes a press
  on an empty spot, on a frame, or a drag over several; Shift on title bars
  picks frames first. It is a chat message with an address
  (`lib/boardComments.js`): the frames it is on, and the nearest on each side,
  by the ids the agent's board map uses. On one part of one report it is the
  report's own pin. What a comment on an empty spot asks for lands there.
- **A phone gets one column instead.** Below 768px of window pan and zoom
  fight the page's own scrolling, so the board is today's column, newest
  first, with a row of names to jump between frames.

- **A tab is a conversation, and which are open is the browser's**
  (`lib/canvasTabs.js`, per project, at most eight). No table knows a tab
  exists. Closing one never stops its run.
- **A blank tab creates nothing.** The session starts with the first message,
  so a tab opened and closed costs nothing on the person's key. It is a desk
  already (`CanvasStart.jsx`): the question in the middle, five things Duct
  could make round it, each a question that fills the box, and the last four
  canvases below. A past canvas is a picture of the kinds of thing on it
  (`lib/canvasPast.js`), drawn from the project's document list, never of its
  content.
- **Only the tab on screen is mounted.** Leaving a tab mid-run detaches from
  its stream and the run goes on; coming back resumes the conversation by id.
  The other tabs' marks ("Needs you", working) are read from the conversation
  list's `run_status`, polled while the page is visible.
- **A report frame takes comment pins**, the same `PinLayer` as the document
  pane, and the desk's own comments share its card (`PinCard.jsx`). A frame's versions are the workspace's own document view (versions,
  download, the weekly refresh); the desk draws no second one. The refresh is
  offered only for a report that read a connected source
  ([why](artifact-format.md#a-report-the-agent-designs)).
- **A document is edited where it is read** (`components/docs/DocEditor.jsx`),
  here and in Documents: click and type, and it saves itself
  (`hooks/useAutosave.js`). The saves of one sitting are one version
  (`SITTING` in `backend/service/artifact_store.py`), so the title's menu
  lists versions somebody would recognise. Picked words take a comment, and
  Duct answers with the next version. In Documents there is no chat beside
  it: Ask Duct opens a canvas tab with the document next to the question, and
  the create body carries `document_id`.
- **An app asks for a tool when it needs it**, in a card over its frame
  (`artifacts/host/AppAccess.jsx`), and lists what it uses under Access.
- **Approval cards stay in the chat.** A change set drawn twice would be two
  copies with their own state.
- **The session here is the canvas agent.** The create body carries
  `screen: "canvas"`, and the insights runner gives it instructions of its
  own (`agents/insights/prompts/canvas.py`): an analysis ends in a report
  frame, a brief is for a document the person asked for, and the report tool
  and helpers are mounted from the start. Same agent type and thread, so a canvas
  session still opens on the insights page, as an insights chat. Its
  notifications say "Canvas".
- **It says what the job is for first.** On anything larger than a lookup the
  chat opens with the goal and what the person will have at the end, while the
  first data loads, so a wrong reading is corrected before the wait.
- **A finished job is read once more before the turn ends.** A turn that said
  its goal is graded, and sent back at most once with Duct's note, which the
  chat never shows (`backend/agents/core/answer_check.py`).
- **It reads the open web**: competitors, news, the person's own pages. It
  cannot open an address that would carry their figures out
  (`backend/agents/core/web_reach.py`).
- **It plans posts with a skill.** Asked what to post, it loads the content
  planner (`backend/agents/skills`) and the plan lands first on the board, in
  Content Studio's own plan pane: Accept, Modify and Reject included, and
  nothing saved before Accept. The skills Duct ships are listed on the Toolbox
  (`lib/skills.js`).
- **It writes posts and makes their pictures with two more.** Each post is a
  frame in Content Studio's own post pane, under the plan, so it is edited,
  reviewed and published on the board as it is there; publishing is the
  person's button, never the agent's. The slides the agent asks to see are
  drawn by this browser (`lib/postStream.js`, shared with Content Studio).
- **It audits a site with one more** (#950). The report is a frame drawn by
  the report the SEO Audit screen draws (`components/audit/SiteHealthReport.jsx`),
  from the row the audit's own adapter stored for this chat. "Draft the fix" on a fix
  sends that one fix to this chat by its number, with none of the report's words (`boardFixAsk` says why), and the
  buttons wait while the agent works. The frame has no Versions button: the
  workspace's document view does not draw an audit yet.
- **Content Studio's buttons open it.** New post, Plan ahead, a planned day and
  Edit in chat land on a tab with the request typed, and a draft beside it
  (`lib/canvasLinks.js`). Nothing runs until the person presses Start. The
  create body then carries `post_id`, and the agent is told which post it is
  (`start_on_post` in `backend/agents/content/v1/writer.py`).
- **Home opens it, already running.** A question sent from Home's box or one
  of its ask buttons was sent by the person, so its tab starts at once
  (`sendToCanvas` in `lib/canvasLinks.js`), and the same words sent twice are
  two runs. The question crosses in the browser tab's own storage, never in
  the address: no link starts a run. A finding with no thread opens with its
  title typed, to send. A thread's row opens its tab (`?c=`), a document's row
  opens it over that thread's board (`?a=`). The board pane stays closed until something is
  on the board: a question answered in chat has the whole width, and the rows
  it read are behind Data in the top bar.
- **Pictures and clips need no post.** One made for the board is a frame of its
  own; a report takes it in a Media section and a Markdown brief by its id
  (`components/media/`). A picture at any outside address is drawn as a link.
- **It edits the person's own videos.** A short it cut is a file in their
  attached folder, played in its frame from there (`components/canvas/VideoFrame.jsx`);
  in a browser the frame says where the file is. A cut list it proposed is one
  line and a button to Editor Studio, where Apply is. The board keeps a card
  about each video, never the video.
- **A file shows as itself, with no report around it.** A file the person
  attaches to a canvas message, and a CSV, TSV, JSON or SVG the agent writes
  with `write_file`, is kept as an artifact of kind `file` and becomes a frame
  of its own (`components/canvas/FilePreview.jsx`, `lib/filePreview.js`). It
  is served only to a member, through the artifact routes. A CSV is a table
  (fixed header, numbers on the right, sort, the first 1,000 rows with the
  count said); a PDF is the browser's own viewer from a blob, or a card where
  the window has none; a picture or SVG is an `<img>`; JSON folds; text is
  text; Markdown and HTML use the brief renderers. Anything else is a card
  with a download. A row of a table takes a comment pin.
- **Plans, posts and pictures are rows, not transcript.** A reopened or reloaded canvas
  reads them back from the conversation's `meta` (`lib/canvasFrames.js`).

What it is for and what it measures:
[2026-12-05-canvas-plan.md](2026-12-05-canvas-plan.md).

### Content Studio plans

The hub's **Plans** tab (`?tab=plans`; links to the old `?tab=plan` still land
there) is the board: list, Kanban and calendar, titled by the plan picker
(`components/content/PlanPicker.jsx`). The picker is a menu of every plan as a
rich row (state, dates, progress, channels): current first, then upcoming,
then ended (`orderPlans`).

**A plan session is the plan manager for one period.** Three ways in:

| Way in | URL | From |
|---|---|---|
| Revise a plan | `?plan=<id>` | the board's Revise plan |
| Plan a period | `?start=<day>&days=<n>` | New plan and Plan ahead, through `PlanPeriodPicker.jsx` (the month, 1 or 2 weeks, 30 days) |
| From your work (#561) | `?source=work&…` | `FeedPlanDialog.jsx` |

Neither of the first two manages the plan covering today, or makes one for the
month in progress. A plan session's pane shows the plan being made with no day
actions; drafting from a day is the board's. A proposal that changes some days
(`only_days`) shows those days alone, before and after (`PlanChanges.jsx`,
`planChanges`).

**From your work** asks what to read and, folded behind one Options line that
states the defaults, how far back, how far ahead, how many posts and how much
of private code a post may mention. Source code is one row whatever hosts it
(`SOURCE_CODE_HOSTS`), with a host picker only once there are two. Milestones
is no longer offered (the backend still reads it for a schedule saved with
it). Linear and Notion appear only when connected (`offeredSources`, from the
MCP server rows' `preset`); Notion needs the one database to read
(`feedBlocker`). `lib/contentFeed.js` holds the values only and its words are
`contentFeedLabels.js`, because `contentApi.js` imports the values under plain
Node. The run is always fresh, never a resume of the covering plan's
conversation. Its read step is `FeedSummary.jsx`, above the plan or, when
nothing was worth a post, the whole pane; a reopened thread reads it back from
the stored `feed` row. A day it planned carries `sources`, drawn by
`SourceChips.jsx` on the agenda row, the Kanban card and the changed-day view.

**Dates come from `lib/contentSchedule.js`**, which mirrors
`backend/agents/content/plan_period.py` and must keep agreeing with it.

### Content Studio posts and brand

- **The Posts tab opens on its Waiting chip while any draft is unanswered.**
  That view is the drafts queue (#266, `components/content/DraftsQueue.jsx`),
  read from `status=draft` rather than a route of its own. Approve opens
  `PublishModal` on the channel's best slot (`suggestedAt`); Skip takes a
  `SkipReason` that the content agent's next draft reads as a feedback memory.
- **One notice a day**: `components/content/DailyDraftsReminder.jsx`, mounted
  once in the app layout inside `AuthGuard`. Its time and switch are per
  device (`lib/dailyReminder.js`).
- **The Brand tab's Writing samples and Voice rules** (#271,
  `WritingSamples.jsx`, `VoiceRulesFields.jsx`, caps in `lib/voiceRules.js`)
  save into `content_brand`. The rules are stored only once changed, so an
  untouched project keeps following Duct's defaults.

### Scheduled runs (`scheduled/`, #562)

One `components/schedules/ScheduleCard.jsx` per schedule of the active
project: what and when, the host, the state, the last run with its cost and a
link into the conversation it left, Run now, Pause/Resume, Delete, and the
history with every skip's reason. It runs over `lib/schedulesApi.js` and the
codes in `lib/schedules.js`.

- **No local mirror.** Only the server knows whether a run is going, and the
  page polls only while one is.
- **A schedule is made from the plan board's From your work sheet** (Repeat:
  every Monday at 09:00 in the reader's zone, or on each GitHub release, #563).
  `/content?tab=plans&from=work` opens that sheet, and the empty page's button
  lands there.
- **The card leads with a calendar leaf** for the next run and a strip of the
  last eight runs as stones (the list route's `recent`), each with a glyph
  beside its colour. An on-release schedule's leaf is a release tag, checked
  hourly.
- **An unanswered proposal is the server's `waiting`**, the sidebar's one
  count in brand ink (`hooks/useScheduledWaiting.js`, asked on focus, a project
  switch and a route change, never polled).
- This page and the feed surfaces share `styles/feed.css`: a source is a stone
  in its kind's mosaic colour (`FeedKind.jsx`), and a read is a sieve of kept
  against left-out stones.

### Editor Studio (`editor/`, #599)

A recording stays on the person's computer. The page is the go-between: the
desktop shell's render helper does everything that touches the file
(`lib/editorShell.js`), the backend holds the words and the cut list and
writes the three things a model writes (`lib/editorApi.js`), and
`hooks/useEditorVideo.js` is the steps in order.

| Step | Who does it | What the page sends on |
|---|---|---|
| Transcribe | The helper takes the voice out; the backend asks the person's speech model (`lib/editorSpeech.js`, `backend/service/speech.py`) | Five minutes of voice at a time, then the words |
| Propose cuts | One model call in the backend, on the person's key | Nothing: the list comes back |
| Review | The person, on the transcript | Each edit, saved a moment later; a corrected word at once |
| **Apply** | **The person's click**, then the helper compiles the list | The ranges and the list's id |
| Render | The helper | Where the file is inside the folder |
| Publishing kit | One model call in the backend | Nothing: the kit comes back |
| **Publish** | **The person's click**, then the helper sends the file to their scheduler | The file's size, then the title, description, tags, who can see it, the thumbnail and the caption file |

What each screen leads with:

| Screen | Leads with | Then |
|---|---|---|
| The list, with nothing in it | What the editor does and the ways in (`FirstVideo`): Record where this computer can, then a folder | An example transcript with its cuts |
| The list | The video whose cuts wait (`VideoHero`): a frame of it, and how much goes, by reason | Recordings not edited yet (`RecordingShelf`), newest first, then the other videos |
| New video | Record a new one, then the recordings in the folder, newest first, as tiles with a frame | How hard to cut, on one row |
| A recording with no cuts yet | The recording, ready to play (`RecordingPlayer`) | How hard to cut and one button beside it (`CutItDown`) |
| Cut | The recording with the cuts on its bar, and the transcript beside it | Apply |
| Publish | A frame of the rendered video (`VideoFrame`) with its title under it (`VideoTitle`) | Who can see it and one button (`PublishControls`); the description, chapters and tags beside it (`KitDetails`) |

- **Any key that can do it transcribes**: OpenRouter, Google Gemini or xAI, on
  this computer or saved to the account (`GET /editor/speech` says which). The
  voice passes through the backend and is not kept; the video never leaves.
- **A computer that can transcribe is set up on the card** (`CutItDown`, and
  the same block in the New video dialog). One button starts the download
  there, with how much has arrived, how long is left and Stop; when it ends
  the card says so and its button starts the cut. She is never sent to
  another screen to start a download and left to find her way back.
- **The card says what the cut still needs before she presses**
  (`cuts_ready` on `GET /editor/speech`): a computer that makes its own
  transcripts needs no key, and marking the cuts still needs a model.
- **A corrected word moves no cut, and a kept one asks for a new render**
  (`WordMenu`, `correct_words` in `service/editor.py`): it keeps its place
  and its time, so what was applied still stands. A word the video shows is
  drawn on it and written in its caption files, so the render and a post made
  from it stop being current and Render comes back (#999); a word inside a
  cut asks for nothing. A spelling that is gone from the transcript is also
  corrected in the chapters and the kit.
- **With no cut on, the one button is Render the video**, which applies and
  renders: there is nothing to approve.
- **A render leaves a caption file beside the video** (#965): the kept words
  on the video's clock, as `.srt` and `.vtt` under the video's name. The page
  sends the words with the render only to a helper that says it writes them
  (`helperWritesCaptions` in `lib/editorShell.js`); an older one renders as
  before. Where the `.srt` is goes on the render's record (`render.srt`), and
  the Publish tab names it under the video's file.
- **Captions on the video are one switch under the cuts** (`CaptionsCard`,
  #965), on until somebody turns it off, and shown only where the helper can
  draw text (`captionStyles` in its `probe` answer) and its font can write
  every letter of the recording's words (`captionLetters`, #991): a letter it
  lacks would be an empty box, so such a recording has no card. The player shows the
  captions the render will draw (`lib/editorCaptions.js`, held to the engine's
  rules by its test); Original shows none while cuts are on. Off is kept in
  the cut list, so it is a list to apply again, and the render draws what the
  applied list says. The card's line is also where a person learns the
  caption file exists.
- **A flag in the words is a moment the person marked while recording, and
  it opens what a mark is for** (`MarkMenu`, #968): play from here, start a
  chapter here, cut back to the last mark. The chapter starts on the first
  word of the sentence that was marked (`chapterWord` in `lib/editor.js`); the
  cut is the person's own, so it is undone like any of theirs. Chapters are
  renamed and removed in the list under the words. A cut proposal is sent the
  marks, and the model reads each as a flag before its word, never as an
  instruction (`build_cut_prompt`).
- **The list's title is the sentence that matters**: "11 cuts are ready to
  review" while a list waits, the plain name otherwise. The hero's button is
  then the one filled button and New video steps down to an outline.
- **The hero reads a row, never a transcript.** `GET /editor/videos` counts
  the cuts that are on, by reason, with the seconds of talk they remove
  (`_cut_counts`), so the list needs no words to draw it.
- **The shelf is what the person has not started**: recordings in the folders
  this project's videos came from (two folders at most), minus the ones
  already videos and Duct's own `.edited` files, newest first. Edit measures
  the file and goes straight to the proposal.
- **A recording is told apart by a frame, a length and a date**
  (`RecordingThumb`), because a folder of screen recordings is a list of
  names that differ by a timestamp. The helper's `thumbnail` job takes the
  frame and the length (`glanceRecordings`, twelve recordings a job, kept for
  the tab); the shell's glob gives the date when asked with `stat`.
- **A frame never leaves the computer.** It goes from the helper to the page
  as a `data:` URL and is never sent to the backend, so the browser's list
  has no pictures. The helper keeps what it made in the folder's
  `.duct/thumbs`.
- **Pictures decorate; they never gate.** The page draws from names at once
  and a picture's box is its final size while the frame is on its way. A
  helper with no `thumbnail` job (`helperHas`) or a shell that lists no dates
  gets the same screens without the boxes, never boxes that stay empty.
- **Apply is the approval and only a click runs it.** Before it nothing is
  cut. It sends the id of the list the computer compiled, so a list changed
  in another tab is refused (`stale`) and shown again, never applied unseen.
- **Gated on the shell's `editorStudio` capability and the helper's own
  status**, never on `isDesktopShell()`. A browser, or a desktop app from
  before 0.10.0, gets `EditorDesktopHero` and the project's videos to read.
  The hero promises what this version does: it says nothing of recording,
  zooms or posting until they exist. Its picture is the real `CutTranscript`
  over four invented lines, in an `ExampleFrame` so it reads as an example.
- **The page never holds a path on the disk.** A recording is a folder grant
  and a name inside it (`lib/folders.js`); New video lists the folder through
  the shell's `device_call` glob.
- **How a word is drawn says what happens to it** (`CutTranscript.jsx`):
  struck in a dashed box is Duct's suggestion, struck in a solid box is the
  person's own cut, a dotted underline is a suggestion switched off. Struck
  text goes and plain text stays, so colour never carries it alone.
- **The recording plays on the page, and never leaves the computer** (#701).
  The shell answers `recording_open` with addresses only its own window can
  play (`lib/recordingPlayer.js`, the `playRecordings` capability, on a Mac
  from 0.10.0). Anywhere else the answer is null and the screens are laid out
  without a player, never with an empty one.
- **A take of Duct's own is three files played as one.** The screen leads and
  the voice and camera follow it, and whichever is ahead waits (`keepStep`).
  The voice is never moved while it plays: each seek costs it up to half a
  second of silence. WebKit's clock cannot be believed for about a second
  after a start or a seek, so nothing is corrected before that (`SETTLE_MS`).
- **Play plays the edit, before anything is cut or rendered** (#604,
  `CutPlayer`). Switch a cut off and it is heard at once; Original plays the
  recording from the same moment. Nothing is applied: the header says the new
  length and still says "not applied yet".
- **The sound is the clock, and the pictures follow it** (`lib/cutPlayer.js`).
  A `<video>` cannot be the clock: WebKit leaves about 0.6 s of silence and
  loses half a second of speech each time one jumps. So the helper writes the
  sound out as samples (`listen`), the page plays exactly the kept ones with
  the render's own crossfade, and three muted videos take turns, the next
  already rolling when its join comes.
- **An edit is heard at once, and exact a second later** (`useLiveCut`). A click
  moves the pieces by the words' own times; then the helper's `cut` job
  answers with the joins Apply would make, and they take over. That job is a
  question, not Apply: nothing goes to the backend.
- **A desktop app before 0.11.0 has no `listen` job** and keeps
  `RecordingPlayer`, whose "Skip the cuts" jumps by the words' times with a
  gap at each cut.
- **A long wait plays fast, never cut** (#599). Five seconds or more with
  nobody talking is the screen at work, so the helper's `cut` keeps it at four
  to sixteen times the speed, silent. The player plays it that way, with the
  render's fast-forward mark in the top right corner, and the Cut card says
  how many waits there are and how long they now play.
- **What plays is what exists**: cuts, pauses, waits, the camera's place and
  the sound's mix. Zooms, captions and visuals join the preview when Duct makes
  them.
- **One file can be added without attaching its folder** (`useAddRecording`,
  the shell's `addRecording`): chosen, or on a Mac dropped anywhere on the
  page. The shell copies it into the project's own folder.
- **What it will cost is said before the button is pressed**
  (`useExpectedCost`). `GET /editor/speech` gives dollars a minute for the
  speech model and for the model that proposes the cuts, worked out from
  their price lists; the page multiplies by the length. It says "about", and
  says nothing where a price is not known.
- **Each kind of cut has one colour** (`styles/editor.css`): on the player's
  bar, beside its name and around the struck words. The six were picked with
  a colour-blindness checker; change one and check all six again.
- **A recording nobody named is called by when it was made** (`useVideoName`):
  "Recorded Dec 9 at 11:18 PM", not the file's timestamp. The stored title is
  not changed.
- **A job outlives the page.** The shell runs it, so its id is kept for the
  tab (`rememberJob`) with what its answer is for. Leaving a render and
  coming back picks it up; quitting the app stops it, and the card says to
  keep Duct open.
- **One primary button, always the next step**: Apply cuts while a list waits,
  Render once one is applied, Write the kit once the file is there, Publish
  once the kit is, and Open on the platform when the post is up.
- **The Publish tab is the video, not a form about it.** Its heaviest thing is
  a frame of the rendered file, with the title under it the way a platform
  shows a video. Nothing on it explains the screen: the file's name is the
  frame's caption, the lengths are in the page header, and the one sentence
  that stays says where the file goes and that Duct never holds it. It was
  five boxes of text until the 2026-12-09 review.
- **A new take is offered, whatever recorded it** (#701). A file written to
  a watched folder after the person last looked at the project is the card
  above the list (`NewTakeNotice`), one press from a proposed cut. Duct never
  asks which app made it: the helper reads any file with ffmpeg. The folder is
  read again when the window comes to the front, never on a timer, and a
  project with no video yet watches the folder attached last.
- **Record is there only when the shell can record** (#701, `lib/recorder.js`).
  The shell's `recorder` capability shows Record beside New video; no shell
  has it yet, so the screens are walked in `/preview` on a stand-in that keeps
  the same contract. The page names a pick's id, track switches and a folder
  grant, never a path, and the shell draws the stop bar a page cannot hide.
  While it records, Record becomes Stop with a clock; saved, the dialog opens
  on the file with Edit in Editor Studio, and the file is not offered again
  as a new take.
- **What to record is chosen in Apple's own picker, and nothing gates the
  set-up.** One button opens the picker; there the choice is the permission,
  so Duct never asks for Screen Recording and never lists a person's windows
  (a test on a real Mac decided it: #701). The rest is asked where it is
  used: macOS asks for the mic and the camera in place as the set-up opens,
  and a pill shows what will really record (`liveTracks`). Clicks need a
  switch in System Settings and may restart Duct, so they are never asked
  unprompted: the Clicks pill leads to a screen that shows the way. The click
  track is clicks only, never the keyboard, and that screen says so.
- **Zooms come from clicks, and only a take from Duct's recorder has clicks**
  (#701, `lib/editorZooms.js`). The helper suggests them (`probe` answers a
  take's `clicks` and `zooms`), so the same clicks always give the same
  suggestions; the Zooms tab is there only when it has some. Only the
  person's decisions are stored, in the cut list. A kept zoom changes the
  video, so it changes the list's id and waits for Apply like a cut (the
  button reads Apply zooms when nothing else changed). The player zooms as
  the render will, through `framingAt`; the camera is never zoomed.
- **A look is how the video is framed, and the helper is the one place it is
  defined** (#905, `lib/editorLooks.js`). `probe` lists the looks it can draw
  on this recording, each fitted to it, with where the screen's card and the
  camera sit and a small picture of the background; the player and the cards
  on the Look tab are drawn from that list, so the page holds no layout
  numbers and cannot drift from the render. The tab is there only when the
  list has a look: an older desktop app, an upright video and a voiceover
  have none. Plain is no look at all. The choice is stored in the cut list,
  changes the list's id and waits for Apply (the button reads Apply look, or
  Apply changes with a zoom); the render names it as the plan's `style`.
- **A window or an app carries only its own sound; a screen carries all of
  it.** That is how Apple's capture works, so there is no setting for it: one
  line under the pills says so when it applies (`soundIsNarrow`).
- **Every failure is a code with a sentence** (`components/editor/copy.js`).
  The helper's own words (a local path, an OS error) never reach the page.
- **Publishing goes computer to scheduler, never through Duct.** The page
  asks the backend where the file can go and for an address to send it to
  (`uploadTicket`), the helper's `upload` job sends it from the folder, and
  the page then asks for the post. The scheduler's own name for the file
  stays on the backend's row; the page never holds it.
- **The page names no scheduler.** Which accounts can take a long video, and
  through what, is data from the backend (`publishOptions`: a destination's
  `publisher_label`, its limits). A second scheduler that carries video shows
  up here with no change to the page. The account picker appears only when
  there is more than one place to send it.
- **The thumbnail is picked from frames, and the tab's picture shows the
  pick.** Six frames of the rendered file (the helper's `stills` job), the
  first the one the picture already shows. The picked one goes with the post
  as a small JPEG, the one file that passes through Duct. The strip appears
  only for an account whose scheduler sets one (a destination's `thumbnail`)
  and a video at least as wide as it is tall (`thumbnailFits`): YouTube takes
  640 pixels wide at least, and the still is 640 on its long side.
- **The caption file goes up with the video, and the one question is its
  language** (#965). Where the render wrote a `.srt` and the account's
  scheduler passes one on (a destination's `captions`), the page reads the
  file off the computer (`readText`, at most 1 MB) and sends its text with
  the post, the second small file that passes through Duct. Nothing knows
  what was spoken, so the card asks (`lib/captionLanguage.js`): the last
  language published in on this computer, else the app's own. There is no
  switch: YouTube writes automatic captions for a video without a track, and
  this one has the names spelled right. A file the scheduler will not take
  costs the captions, never the video, and the record says which language
  went (`publish.captions`). Only the video's own name with `.srt` is ever
  read (`captionFileOn`, and the same rule on the API): any member writes a
  render's record, and it is read on the computer of whoever publishes.
- **Private is the default, and the choice sits above the button**
  (`VISIBILITIES`). A first upload that turns out wrong is then seen by
  nobody. The post is made now; scheduling it for later is not here yet.
- **The first send from a folder to an address is asked in a system dialog**,
  which the page can neither draw nor press. A no comes back as `declined`,
  with a sentence and the button again.
- **A post that is going up is checked while the tab is visible**
  (`pollWhileVisible`, every 15 seconds), and the record stays under the
  title: where it went, who can see it, its views once it is up, and the
  scheduler's own words if it refused.
- **Views are read back when the video is read, at most hourly.** The
  backend asks the scheduler on `GET` of the video or its publish options
  and keeps the count on the publish record with when it asked
  (`views_due` in `backend/service/editor_publish.py`). The list shows the
  count from the last time a video was opened; an unknown count shows
  nothing, never zero.
- **No sparkle and no wand, here or on any new screen.** Write the kit is a
  pen and Write again is a turning arrow: an icon says what the control does.
  `no-sparkle-icon` in `check:design` holds it.
- **A helper without the `upload` job gets the kit and a line saying to
  update**, never a button that fails (`helperHas`).
- Not here yet, on purpose: recording (#701), the live preview and timeline
  (#604), a publish time, and Shorts, Reels and
  TikTok, which arrive with the vertical cut. A dropped connection starts
  the file again: the upload is one request.

### The Toolbox (`connections/`)

One searchable catalogue of native connectors and MCP servers
(`components/connections/ConnectorBrowser.jsx` over `lib/connectorCatalog.js`).
It was called Connections until November 2026, and the route kept the name
because every OAuth callback and the desktop shell's deep link land on
`/connections`; a rename would break connects already in flight.

- **A new native connector needs a category in `NATIVE_CATEGORY`, a new MCP
  preset one in `MCP_CATEGORY`**; without it the source is filed under Other.
- **A search also asks the MCP Registry**, whose results are a section of
  their own under the catalogue's (`useMcpConnectors`' `registry`, through
  `ConnectorBrowser`'s `moreResults`), never entries in it: they are not ours
  to file or rank. A search runs out in that order, then to adding by address.
- **The page opens on what is yours, then what can be added** (#625).
  Connected sources, what needs attention first, are cards with their state
  dot on the mark and a problem in words; the rest are quiet tiles under
  "More tools". This replaced three status tabs and a "Built by" menu: four
  ways to filter twenty-odd tiles, while a returning person's own tools sat
  behind a tab. The starters show only while nothing is connected.
- **One row of pills, and it depends on the question.** Browsing, the views
  of the person's toolbox: Folders, MCP, Needs attention (`View` in
  `lib/connectorCatalog.js`), each only when it would show something. Once a
  search is typed, or a link opens the page on a category, the categories.
- **One hero above the search, `ToolboxHero`.** With nothing connected, a
  carousel of the two ways in, Bring any tool and Work in a folder, that never
  turns on its own; after that, one card with both side by side.
- **Folders on this computer are tiles among the person's own** (#603,
  `FolderTiles.jsx`, desktop 0.8.0 and later): the same card, Folder · this
  computer, and a panel with Revoke. Add a folder in the hero grants one
  without a chat, so it is one click away in every chat's paperclip.
- **One tile, three looks** (`ConnectorTile.jsx`): a connected card, a quiet
  tile to add, a starter. One target each; reconnecting, disconnecting and
  where a key is kept live in the dialog it opens.
- **RSS and Atom feeds are a native card** (#564): one multiline field of feed
  URLs, saved as one row, read by the From your work sheet's "Your feeds"
  source and by FetchData (`rss_items`).
- **A connected server that needs attention says why on its tile**, in amber
  and without a "Needs attention" prefix, from the `problem` the server
  recorded (`lib/mcpServers.js`, `PROBLEM_SHORT`).

### Library, feed and memory

- **An agent's edit to the project carries Undo in the activity feed** (MCP
  `update_project`, #512). That button is what the consent page's "every edit
  can be undone in Duct" stands on, so it stays wherever that promise is made
  (`components/activity/UndoEdit.jsx`).
- **Activity answers what waits first, then what happened, by day.** The page
  reads the log through `lib/activityFeed.js` (codes only, no words): a change
  set's transitions fold into one line with its trail, repeated scheduled runs
  fold per day and outcome, and lines group by day. Its one hero is
  `WaitingChanges`, read from the review queue (`/api/execute`), not the log,
  because only the change set knows it is still unanswered. The change set's
  and the artifact's names come out of the backend's `summary` (between curly
  quotes), so a change to those f-strings shows up in `activityFeed.test.js`.
  `components/activity/ActivityEntry.jsx` writes each sentence twice, "You …"
  and "<actor> …", because most languages conjugate for the person; a new
  kind of row falls back to `summary`.
- **Both memory routes are one page** (`components/memory/MemoryPage.jsx`) with
  a Project / Only you tab: `project/[projectId]/memory` opens on the shared
  tab, `/memory` on the private one with the active project beside it. Kinds
  are filtered as the groups in `lib/memoryApi.js` (Goals, Facts, Numbers…),
  never as the backend's raw kinds.
- Members and invitations (owner/collaborator) are server-only
  (`lib/membersApi.js`).

### Your AI (`settings/models/`, #936)

**It answers "what can Duct do with what I have, and what does it cost", not
"which model".** The page was "Models & providers" (Tiers, Providers, Usage).
Someone on a ChatGPT plan had chat working and a picture failing, and nothing
said a plan cannot make one or which key would.

| Tab (`?tab=`) | What it shows |
|---|---|
| `where` (default; `tiers` still lands here) | A card per source (a plan, this computer, a key, a server) with its cost, then five jobs: thinking and writing, transcripts, pictures, video, scheduled runs. Each is set up and names where it runs, or offers the one step that sets it up |
| `accounts` (`providers` still lands here) | The provider tiles, split into what you have and what you could add, each saying what its key adds |
| `usage` | Money first, by account and by Duct app, for all projects or one. Tokens and models behind one disclosure |

**A job with something to choose opens one level down** (`?job=thinking`,
`transcripts`, `pictures`, `video`), set up or not: its page is where someone
finds out what would make it work.

Thinking and writing is one list: Heavy, Standard and Light, a row each, with
its model (`ModeList`). One provider for all three, reset, quota fallback and
compression are in Advanced.

The other three share one page (`JobPlaces`). Cards are the places the job can
run, this computer and online, each standing for the model it would use.
Pressing a card makes that place the one in use and lists its models
underneath, with a search and a price order. A place that is not set up is
still a full card with one button.

| On the page | Where it comes from |
|---|---|
| A model's name, sizes, reference pictures, price | The catalogue, built from generated facts: OpenRouter's public catalogue for online models, Hugging Face for models on the computer (`make media-facts`, `make local-facts`) |
| "By size" | Google and OpenAI bill a picture by tokens, so no feed has one price. No number is shown |
| A label (Most private, Lowest price, Vector files, Retired) | A rule over those facts in `lib/jobModels.js`, never typed |
| "Runs well", "Runs slowly", "Too big" | The download's size against the computer's memory. A rule of thumb, not a measurement |

**Open before closed.** An open model is listed first in its group and marked
with a bird. A card whose model is open carries a warm band. This computer
becomes the place in use the moment its model is ready, unless the person
chose online.

**One rule says where a job runs** (`placeFor` in `lib/localModels.js`). The
editor's run, the row on the first tab and the lit card all read it, and a
test holds the three to it over every state. Setting this computer up is
choosing it, from the press: until its model is ready a recording waits, and
is never sent to a key she happens to have.

**This computer is one more thing a person has** (#935). In the desktop app,
on a computer that can run a model, the first tab shows its card: Set up this
Mac (one download), how far along and how long is left, then what it does.
The same block (`LocalSetup`) is on a job's card and in the editor, so the
act has one name and one progress bar. The shell answers what is on the disk
(`lib/localModels.js`); the server cannot know, so `lib/yourAi.js` joins that
one row. Where a job runs on this computer is kept on this computer, not in
the account.

**The first visit gets a welcome panel**: what the screen is for and three
things worth knowing, then the same cards. It goes once one thing is set up.

**A provider's dialog says each thing once.** The key, one checkbox that says
where it is saved, the link to get one. Where the app can run the ChatGPT
sign-in and nothing is connected, that button comes first and the key is the
other way.

**The page computes nothing.** `/providers/status` says what each provider's
key adds (`can`) and what pictures, video, transcripts and scheduled runs would
use; `/models/preview` says what each tier runs. `lib/yourAi.js` arranges those
answers into rows and is tested without a browser. A scheduled run on a key
kept only in this app says "while Duct is open", because that key is lent only
while the app runs (`service/lent_keys.py`).

### Connect your AI agent (`settings/agents/`)

**The why comes first:** a drawing of repo → agent → Duct project, what that
profile feeds, and the can / can-never lists from `components/settings/AgentAbilities.jsx`.
The consent page says the same promise in fewer words (two choices in
`AgentGrantPicker`, one reassurance row). Both take their words from
`lib/agentScopes.js`, so the two cannot promise different things; change them
when the MCP server gains a tool.

**Then the agent, by its logo** (`AGENT_LOGOS` in `connections/logos.jsx`), and
three tracked steps:

1. The line to paste into Claude Code, Codex or OpenCode, or a one-click
   install link for Cursor and VS Code (hidden in the desktop shell, which
   opens only http(s) links outside itself). Every setup line is global,
   because the page says one setup works in every repo.
2. The browser sign-in. The page watches for it by polling the agent list
   while visible, from the first copy until an agent it did not know about
   appears (ten minutes at most).
3. The first prompt.

No secret in any step. Below: the agents that signed in, and personal tokens
for one that cannot (`components/settings/AgentAccess.jsx`,
`lib/mcpTokensApi.js`). A new token's plaintext lives in page state only.

### Project context (`project/[projectId]/`)

The editor for one project: the old wizard's five sections, minus creation (a
project starts at `/start`; there is no `/onboarding` route, and "new project"
everywhere means `/start`). Drafted fields carry a provenance chip ("From your
site" / "Duct's guess") with a one-click confirm, and typing confirms too
(`own()`, explained in the page). Deep-link a section with `#about`,
`#targets`, `#audience`, `#competition` or `#brand`.

## Signed-out entry points outside every group

Their visitor is usually signed out, and the app shell's guard would lose
where they were going.

| Route | What it does |
|---|---|
| `invite/[token]/` | The invitation landing page |
| `authorize/` | Where an agent's browser sign-in asks the person (`components/settings/AgentConsent.jsx`). The backend has checked the agent and parked the request; the page sends the browser back to the agent with the answer |
| `open/audit/[conversationId]/` | The share link for a report: parks the destination, sends through sign-in, then resumes the conversation. The backend hands it only to project members |
| `r/[token]/` | A public share link (#838): a report or app the agent made, opened by anyone who has the address, with no account. The page draws the copy its sharer published (sample numbers unless they chose real ones), says so once, names the tools it reads, and offers one action twice, "Run this with your project", which counts for the sharer, remembers the link's id for the sign-up it may lead to, and opens `/start`. A link that is off, taken down or mistyped is one screen. The server only writes the tags a pasted link unfurls into. Its address is treated as a secret until its sharer posts it: served under the policy that lets the browser reach nobody but us (`next.config.mjs`), left only by a page load, and scrubbed from analytics. Made from a frame's Share button on the canvas (`components/share/ShareSheet.jsx`); never offered on a backend that runs on the person's computer |

`?kickoff=sources` on the share link makes the resumed workspace open by
asking the agent to check what the bundled sign-in connected and bind the
property (`KICKOFF_MESSAGES` in `AuditWorkspace.jsx`). It rides the session's
`client` bag (`lib/auditSession.js`) and is spent once.

## Every segment waits for its backend

The desktop shell bundles its own backend and learns its port at runtime, so
`LocalBackendGate` holds hydration (not the HTML) until `lib/localBackend.js`
has it. A gated page's first render has to match the server's, so browser
state is read in an effect; the front door's Turnstile flag is the worked
example. A member opening `/` must not see the front door the server drew for
everyone, so `lib/sessionHint.js` marks `<html data-session="member">` before
paint and the page clears it if it stays. Why an ungated segment signs people
out: `scripts/check-backend-gate.mjs`.

The one rule to take away: confirm before a draft writes, and gate every
segment that reaches a backend.
