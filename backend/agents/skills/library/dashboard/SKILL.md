---
name: dashboard
description: Designs a weekly dashboard as a page of its own, when they want something creative or a better design overall. Not for an ordinary dashboard: that is BuildReport's sections, with no skill.
metadata:
  title: Dashboard
  publisher: Duct
  include_tools: BuildReport
  loads: ui-ux readability accessibility
---

## Writing a dashboard as a page

A dashboard is opened for ten seconds on a Monday. It answers "is anything off, and what changed?" before it answers anything else. You write one HTML page that draws the run Duct sends it; the person sets it to refresh weekly, and each Monday a new run of the same shape redraws the same page. Make it interactive where that saves a question: a switch between this week and last month, a filter by channel, a click from a number to the rows behind it. The answer still shows before anyone touches a control.

**Pick it** when the objective is to watch ("a weekly view of ads") and the person asked for a design of its own. Any other dashboard, and a change to part of one, is BuildReport's `sections`. A question with one answer is a **report**.

**The data contract.** The run is the data; the page holds none. Duct derives a schema from the first run and holds every refresh to it, so name keys for what they hold, never for this week, and give every figure the period before beside it.
- The report's own fields: `title`, `window: {from, to}`, `verdict` (what changed this period, 12 words or fewer), `summary`, `sources`, `could_not_check`.
- `tiles: [{label, value, before, unit?, good: "up"|"down"}]`, three to six: the numbers watched. The page works out the change from `value` and `before` and says it as "+12% vs last week" with an arrow and a word, never colour alone.
- `series: {unit, points: [{date, value}]}` for the one trend worth a line, newest last; `changes: [{title, detail}]` for what moved, ranked; `watch` for what to look at next.
- Only connected sources refresh: a figure from an attached file or a web page cannot come back next week, so leave it out of a dashboard.

**The page**
- Top: the verdict as the headline, the window and when it was refreshed.
- Then the tiles in a row (two across on a phone): label, the value large, the change against before. The tile most off its course carries the orange; the rest are ink.
- Then one line chart of the trend, the latest point labelled, the period before shaded or dashed for comparison.
- Then what changed, three at most, each a claim with its number; the rest folded.
- Titles say what is shown ("Sign-ups a week"), because the numbers change under them. Toggles or tabs (this week, four weeks) are welcome: each 44px tall, and the first view is the one that matters.
- Nothing on it is written for this week only: a sentence that will be false next Monday comes from the run.

**The bridge**: as in the report skill: listen for `ui/notifications/tool-result` and draw `params.structuredContent`, take colours from the host context and `_meta["ai.getduct/theme"]`, send `ui/notifications/size-changed` with the page's height after each draw, start with `ui/initialize`, set `colorScheme` to the host's theme with an explicit background from it, and mark the parts: `data-role="verdict"` on the headline (Duct refuses a page without it), `data-role="finding"` on each change, `data-highlight` on a chart's marked point. Load **report** if you need the worked example; its bridge is the same.

Then call **BuildReport** with `title`, `run`, `page`, `manifest: {"description": what it watches and for whom, "display": ["page"]}`, no sections, and tell the person they can set it to refresh weekly from the report.

**Before you send it**
1. The verdict says what changed this period, in 12 words or fewer.
2. Every tile has its before and the change written with a word and an arrow.
3. No figure typed into the page, no sentence that only holds this week.
4. It reads the same with next week's run: a longer list, an empty one, a null.
5. The headline is marked `data-role="verdict"`, each change `data-role="finding"`.
6. The ui-ux and accessibility checks: 390px and 1440px, light and dark, an explicit background from the host, words on orange in `onPrimary`.

**Done when:** the dashboard is stored, it reads at a glance, and the person knows they can set it to refresh weekly.
