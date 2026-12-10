---
name: fill-growth-overview
description: How to fill the Growth overview report (duct/artifacts/growth-overview) from Search Console, Google Analytics, PostHog, the schedulers, OpenSEO, Google Ads and Mixpanel. Read before writing a run of it: which pull fills which part, what each field must hold, and what to leave out when a source cannot answer.
---

# Filling the Growth overview report

The report's layout is fixed and the app draws it. You return one JSON object,
the **run**: the numbers and sentences that fill it. The run is checked against
the data schema in `<artifact_plan>` before anything is drawn, and a run that
fails is not shown. This is how to fill each part so it passes and is true.

## The pulls

Two windows: the one in the plan, and the same number of days ending the day
before it starts.

| Part of the run | Pull | Notes |
|---|---|---|
| `headline` | The totals of the pulls below, both windows | Sessions, organic clicks, signups or key events, post views, spend if ads ran. |
| `traffic.points` | `ga4_landing_pages` is per page, not per day: use PostHog's daily sessions, or `gsc_daily_performance` clicks when there is no analytics | Name which in `traffic.unit` ("sessions" or "clicks"). |
| `channels.items` | `ga4_landing_pages` or `ga4_conversion_paths` subtotals by channel | Sessions per channel, at most 10. |
| `search.rows` | `gsc_page_performance` and `gsc_query_performance`, both windows | The queries or pages whose clicks changed most; `previous` is the earlier window's clicks. `ctr` is a fraction. |
| `posts.items` | `social_post_metrics` | Posts published in the window, by views, `sub` the platform. |
| `product.items` | PostHog's tools or `mixpanel_event_counts` | Signups, activation, retention or the key events, as headline numbers. |
| `signals`, `actions` | Everything above | Ranked by what they are worth. |

## The fields every growth report shares

- **`window`**: the plan's dates, `from` and `to`, as `YYYY-MM-DD`.
- **`connected`**: the ids of the sources you read successfully, as the plan
  names them.
- **`verdict`**: two sentences with their numbers: what happened and what to
  do. Not a headline, not "Growth is up".
- **`headline`**: one to six numbers. `value` is the figure as a person reads
  it ("4,210", "2.3%", "7.4"). `delta` is the earlier figure and its window
  ("3,140 in 1 to 30 Sep"), never a percentage. For a count (sessions, views,
  signups) also give `now` and `before` as numbers, the two totals you
  fetched, and the app writes the percentage. For a rate or a position leave
  them out: a percentage of that change misleads. `tone` is `good`, `bad` or
  `neutral` by what the change means for the business.
- **A ranking** (`items`): at most 10, largest first, each `label` and
  `value` (a number), with `sub` for what the label needs beside it (a post's
  platform). Give the `unit` once for the list.
- **A series** (`points`): `{ "date": "YYYY-MM-DD", "value": 142 }`, one a
  day in date order, 2 to 120 of them, every value one a source returned.
  Leave out days a source marks as not final, and say so in the `note`.
- **`signals`**: at most 8, each `win`, `risk` or `watch`, with the number,
  its window and its source in `impact`, and the one thing to do in `action`.
- **`actions`**: at most 8, ordered by impact for the effort. `size` is what
  it is worth with the number behind it, `effort` what it takes, `check` how
  to tell in two weeks that it worked.
- **`sources`**: every source the plan named, with `status` `read`, `empty`,
  `failed` or `skipped` and a note for anything but `read`.
- **`could_not_check`**: required. Each gap that bears on the verdict, with
  the source that would close it.
- **`method_note`**: the filters, row counts and exclusions behind the
  numbers.

## What to leave out

- A part no source could fill is `null` (or an empty list for `signals` and
  `actions`), and the reason goes in `could_not_check`. The report leaves
  that block out. Never fill a part with an estimate so that it shows.
- A field the schema does not name is refused. Do not add one.
- No sums, averages or percentages of your own in any field. Where the report
  shows a change or a share, you give the figures and the app does the sum.
- A percentage in a sentence (the verdict, a signal) is the one sum you may
  do, from two totals you fetched, and only when both totals are in the run
  where a reader can check it.

Read the connector notes for every source you pull from before concluding
from it.

## Before you write it

1. Every number in the run appears in a tool result from this run.
2. Every fraction (`ctr`, `rage`, `dead`) is 1 or less.
3. Every `previous` and `before` is from the earlier window.
4. `could_not_check` names each part you left `null`, and why.
