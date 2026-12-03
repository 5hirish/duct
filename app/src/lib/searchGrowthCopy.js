// The Search growth artifact's words, translated (#645).
//
// The layout (src/artifacts/search-growth/report.json) is written in English,
// as any artifact's is. For one Duct ships, each string it shows is
// translated here like the rest of the app. What the run itself says (the
// verdict, a signal, an action) is the agent's, written in the language the
// project asked for, and is drawn as it came.
//
// Module-level tables hold `msg` descriptors, drawn with `i18n._()`.

import { msg } from "@lingui/core/macro";

/** Every string the layout carries: block titles and table columns. */
export const COPY = {
  "Organic headline": msg`Organic headline`,
  "Organic clicks over the period": msg`Organic clicks over the period`,
  "Queries that moved": msg`Queries that moved`,
  "Pages that moved": msg`Pages that moved`,
  "Rankings and volumes": msg`Rankings and volumes`,
  "What moved": msg`What moved`,
  "What to fix first": msg`What to fix first`,
  Query: msg`Query`,
  Page: msg({ message: "Page", context: "a page of a website" }),
  Keyword: msg`Keyword`,
  Clicks: msg`Clicks`,
  Change: msg({ message: "Change", context: "how much a number moved" }),
  Impressions: msg`Impressions`,
  CTR: msg`CTR`,
  Position: msg({ message: "Position", context: "rank in search results" }),
  "Searches a month": msg`Searches a month`,
};
