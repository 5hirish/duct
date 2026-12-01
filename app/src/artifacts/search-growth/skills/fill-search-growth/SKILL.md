---
name: fill-search-growth
description: How to fill the Search growth report (duct/artifacts/search-growth) from Search Console, OpenSEO and Google Analytics. Read before writing a run of it, what each field must hold, which pull it comes from, and what to leave out when a source cannot answer.
---

# Filling the Search growth report

The report's layout is fixed and the app draws it. You return one JSON object,
the **run**: the numbers and sentences that fill it. The run is checked against
the data schema in `<artifact_plan>` before anything is drawn, and a run that
fails is not shown. This is how to fill each part so it passes and is true.

## The pulls

Two windows: the one in the plan, and the same number of days ending the day
before it starts. Fetch both for every table you fill.

| Part of the run | Pull | Notes |
|---|---|---|
| `headline` | `gsc_page_performance` totals, both windows | Page totals, never a sum of query rows: most clicks have no query. |
| `queries.rows` | `gsc_query_performance`, both windows | `previous` is the same query's clicks in the earlier window. |
| `pages.rows` | `gsc_page_performance`, both windows | Roll up locale and www variants of one page before choosing rows. |
| `clicks.points` | `gsc_daily_performance`, this window | One point a day. Leave out every row with `final: false`: those days are still being counted, and drawn they read as a fall. Without Search Console, use OpenSEO's daily clicks when its tools return them; otherwise `clicks` is `null`. |
| `rankings.rows` | OpenSEO tracked keywords | `null` without OpenSEO. |
| `signals` | `gsc_query_page` | Cannibalisation and a query landing on the wrong page only show there. |

Read the connector notes for every source you pull from before concluding
from it.

## The fields

- **`window`**: the plan's dates, `from` and `to`, as `YYYY-MM-DD`.
- **`connected`**: the ids of the sources you read successfully, as the plan
  names them.
- **`verdict`**: two sentences with their numbers: what happened and what to
  do. Not a headline, not "Search is growing".
- **`headline`**: one to six numbers. `value` is the figure as a person reads
  it ("4,210", "2.3%", "7.4"). `delta` is the earlier figure and its window
  ("3,140 in 1 to 30 Sep"), never a percentage. For a count (clicks,
  impressions, sessions) also give `now` and `before` as numbers, the two
  totals you fetched, and the app writes the percentage. For a rate or a
  position leave them out: a percentage of that change misleads. `tone` is
  `good`, `bad` or `neutral` by what the change means for the site: a lower
  average position is `good`.
- **`queries.rows` and `pages.rows`**: at most 25, the rows whose clicks
  changed most between the two windows, gains and losses both, largest change
  first. Each number is a number, never text:
  - `clicks`: this window. `previous`: the earlier window, or `null` when the
    row did not appear in it or you could not fetch it. The app subtracts; you
    do not write the change.
  - `ctr`: a fraction between 0 and 1 (`0.042`, not `4.2` and not `"4.2%"`).
  - `position`: the average position, 1 or more.
- **`clicks.points`**: `{ "date": "YYYY-MM-DD", "value": 142 }`, one a day in
  date order, 2 to 120 of them. Every value is one a source returned. When
  you left provisional days out, say how many and why in `clicks.note`.
- **`signals`**: at most 8, each `win`, `risk` or `watch`, with the number,
  its window and its source in `impact`, and the one thing to do in `action`.
- **`actions`**: at most 8, ordered by clicks at stake for the effort. `size`
  is what it is worth with the number behind it, `effort` what it takes,
  `check` how to tell in two weeks that it worked.
- **`sources`**: every source the plan named, with `status` `read`, `empty`,
  `failed` or `skipped` and a note for anything but `read`.
- **`could_not_check`**: required. Each gap that bears on the verdict, with
  the source that would close it.
- **`method_note`**: the filters, row counts and exclusions behind the
  numbers.

## What to leave out

- A part no source could fill is `null` (`clicks`, `queries`, `pages`,
  `rankings`) or an empty list (`signals`, `actions`), and the reason goes in
  `could_not_check`. The report leaves that block out. Never fill a part with
  an estimate so that it shows.
- A field the schema does not name is refused. Do not add one.
- No sums, averages or percentages of your own in any field. Where the report
  shows a change, you give both figures and the app does the sum: `clicks`
  and `previous` in a row, `now` and `before` in a headline number.
- A percentage in a sentence (the verdict, a signal) is the one sum you may
  do, from two totals you fetched, and only when both totals are in the run
  where a reader can check it.

## Before you write it

1. Every number in the run appears in a tool result from this run.
2. `ctr` values are all 1 or less.
3. Every `previous` is from the earlier window, not this one.
4. No point in `clicks.points` is a day the source marked `final: false`.
5. `could_not_check` says what is missing, including the daily chart when
   `clicks` is `null`.
