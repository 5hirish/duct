// The words of every artifact Duct ships, by artifact id.
//
// An artifact's layout is English. A built-in one is translated in the app,
// one table per artifact beside this file; this is the index a host uses to
// find the table for the artifact it was handed. An artifact with no entry
// (one somebody else wrote) is drawn in the words it came with.
//
// lib/__tests__/artifactFormat.test.js holds each table to its layout: a
// string the layout shows with no entry here fails, and so does an entry the
// layout no longer uses.

import { GROWTH_OVERVIEW, PRODUCT_GROWTH, SOCIAL_POSTS } from "./growthReportCopy";
import { COPY as SEARCH_GROWTH } from "./searchGrowthCopy";
import { COPY as SITE_HEALTH } from "./siteHealthCopy";

export const ARTIFACT_COPY = {
  "duct/artifacts/site-health": SITE_HEALTH,
  "duct/artifacts/search-growth": SEARCH_GROWTH,
  "duct/artifacts/growth-overview": GROWTH_OVERVIEW,
  "duct/artifacts/social-posts": SOCIAL_POSTS,
  "duct/artifacts/product-growth": PRODUCT_GROWTH,
};
