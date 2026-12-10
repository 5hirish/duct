// The words of the three growth report artifacts that are not Search (#646),
// translated: Growth overview, Social posts and Product.
//
// One module for three tables because they share most of their words. Each
// table is held to its own layout (lib/__tests__/artifactFormat.test.js), so
// a table carries exactly what its report shows. What a run says (the
// verdict, a signal, an action) is the agent's and is drawn as it came.
//
// Module-level tables hold `msg` descriptors, drawn with `i18n._()`.

import { msg } from "@lingui/core/macro";

const WORDS = {
  "Headline numbers": msg`Headline numbers`,
  "Visits over the period": msg`Visits over the period`,
  "Where visitors came from": msg`Where visitors came from`,
  "Search: queries and pages that moved": msg`Search: queries and pages that moved`,
  "Query or page": msg`Query or page`,
  Clicks: msg`Clicks`,
  Change: msg({ message: "Change", context: "how much a number moved" }),
  Impressions: msg`Impressions`,
  CTR: msg`CTR`,
  Position: msg({ message: "Position", context: "rank in search results" }),
  "Posts by views": msg`Posts by views`,
  Product: msg`Product`,
  "What moved": msg`What moved`,
  "What to do next": msg`What to do next`,
  "Posts headline": msg`Posts headline`,
  "Views by platform": msg`Views by platform`,
  "Visits from social": msg`Visits from social`,
  "What worked": msg`What worked`,
  "What to post next": msg`What to post next`,
  "Product headline": msg`Product headline`,
  "Signup funnel": msg`Signup funnel`,
  "Key events over the period": msg`Key events over the period`,
  "Where people get stuck": msg`Where people get stuck`,
  Page: msg({ message: "Page", context: "a page of a website" }),
  Sessions: msg`Sessions`,
  "Rage clicks": msg`Rage clicks`,
  "Dead clicks": msg`Dead clicks`,
  Experiments: msg`Experiments`,
  Experiment: msg`Experiment`,
  Status: msg`Status`,
  Exposed: msg({ message: "Exposed", context: "people who saw an experiment" }),
  Result: msg`Result`,
};

const pick = (...keys) => Object.fromEntries(keys.map((k) => [k, WORDS[k]]));

export const GROWTH_OVERVIEW = pick(
  "Headline numbers", "Visits over the period", "Where visitors came from", "Search: queries and pages that moved",
  "Query or page", "Clicks", "Change", "Impressions", "CTR", "Position", "Posts by views", "Product", "What moved", "What to do next",
);

export const SOCIAL_POSTS = pick(
  "Posts headline", "Posts by views", "Views by platform", "Visits from social", "What worked", "What to post next",
);

export const PRODUCT_GROWTH = pick(
  "Product headline", "Signup funnel", "Key events over the period", "Where people get stuck", "Page", "Sessions",
  "Rage clicks", "Dead clicks", "Experiments", "Experiment", "Status", "Exposed", "Result", "What moved", "What to do next",
);
