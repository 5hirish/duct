# Pages and apps stay; OpenUI does not come in: a three-way test

**Author:** Shirish Kadam, Claude · **Date:** 2026-12-12

Issue #796: should the canvas agent write interactive artifacts as pages
and React, or in OpenUI's language over Duct's components? We built one
dashboard all three ways. The page read best; OpenUI was cheapest.

| | 1. Static page | 2. React app | 3. OpenUI over Duct's components |
|---|---|---|---|
| **First screen words** (390 / 1440) | 93 / 93 ✅ | 94 ✅ / 210 ❌ | 134 ❌ / 134 ✅ |
| **Height at 1440** | 1.6 screens ✅ | 1.8 screens ✅ | 3.0 screens ❌, a 30-row table |
| **A figure said 3 times** | none ✅ | €19.55 ❌ | table cells ❌ |
| **Story checks failed** | one picture for three findings; a topic for a chart title | verdict 3 lines on a phone; no picture on the first screen | not run |
| **Light, dark, phone** | fine; chart labels tiny on a phone | fine | fine |
| **The person can** | read, open two folds | switch three views, jump from a finding to its rows | toggle three tables, filter by text |
| **Writing the view** | 2 min, stored on try 2 | 7.5 min, stored on try 3 | 15 s, one try |
| **View size** | 9,500 characters | 22,900 characters | 2,600 characters |
| **Cost** | $0.83 a run | $1.42 a run | $0.04, view only |
| **Next week redraws it** | yes | yes | yes, if the data comes by query |
| **What runs** | the agent's script, sandboxed | the agent's React, sandboxed | no agent code |
| **Added weight** | none | shipped: 26 kB runtime, 206 kB compiler on demand | about 560 kB |
| **New dependencies** | none | none | two young MIT packages, install telemetry on by default |

## At a glance

- **The page won on reading.** It alone met every readability budget, and
  long reports are what the user just rejected.
- **OpenUI won on cost and safety.** A quarter of the page's text, written
  in seconds, and nothing the agent wrote runs.
- **Only the view got cheaper.** All three spend two to three minutes
  reading data and writing the run first.
- **Both known risks showed up.** Its prompt still says "use realistic mock
  data", and with the data pasted in it typed 169 figures into the view.

## How it was run

One job for all three: "a dashboard to improve my site: what is off this
week, and where I should start; I check it every Monday". The app and
OpenUI arms added "I want to filter the pages and search terms myself".

1. **Page and app**: the real canvas agent, Claude Sonnet 5.5, on the canvas
   eval's invented Solo accounts, one trial each.
2. **OpenUI**: the same model, given the app arm's run as a tool to query,
   and Duct's readability rules. Eleven OpenUI names mapped onto Duct's
   report blocks and shadcn parts, in a throwaway folder now deleted.
3. **All three**: the QA camera's rules at 1440, 390 and 1440 dark, then a
   redraw with next week's run (every number up 13%).

The test cost about $2.50.

## OpenUI's language is good; the fit is not

**Better.** Its view is a few statements that point at the run, so next
week's run redraws it. Filters and toggles come with the language, and the
renderer draws only components we wrote.

**What adoption would cost us:**

- **Our schemas print as "any".** Duct marks fields nullable, and OpenUI's
  prompt shows those as `any`. The model guessed field names: two of three
  tiles drew blank, with no error. We would own an adapter.
- **The mock-data rule is still there.** Version 1.3.0 dropped "generate
  plausible data", but tool mode says "use realistic mock data". Duct would
  strip it, as an open issue on the project asks.
- **Weight and age.** 560 kB for a renderer, from a project at 1.0 since
  October.

Its paid repair cloud was not used. Duct's checks and one retry did that
job for the page and the app.

## Decision: keep the page and the app; take OpenUI's idea, not its package

**The page stays the default** for reports and dashboards. Its weak spots,
a chart title and tiny phone labels, are skill and block fixes.

**The app stays for exploring.** It gave the most to do, but took three
tries and failed the first-screen budget. Its skill should check the
budget before the build.

**OpenUI is not added.** It proved that statements bound to the run give a
filter and a toggle cheaply, with no agent code. Duct's own section layout
could bind those to the run without a new package. That is scope, so it
goes through `prioritize` first.

## What would change this

- **The app keeps failing.** Three tries per explore job would favour a
  statement language.
- **Duct draws outside the web app.** OpenUI renders the same text in
  SwiftUI, Compose, Slack and email.
- **OpenUI gets lighter and drops the rule.** That removes two of its
  three costs.
- **More trials disagree.** One trial per arm is an example, not a rate.

## Not tested

- The camera's story checks on OpenUI: it is not a stored report.
- OpenUI inside the real agent loop: its time excludes reading the data.
- Streaming for the page and app: both appear only once stored.

**Pages and apps stay; OpenUI does not come in.** Its one good idea,
binding a filter and a toggle to the run, belongs in Duct's own layout.
