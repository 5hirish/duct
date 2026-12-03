// The site-health artifact's words, translated (#630).
//
// An artifact's layout is written in one language, English, as any artifact's
// is. For one Duct ships, its strings are translated here like the rest of
// the app, and lib/__tests__/siteHealth.test.js holds these tables to the
// layout and to the audit, so a string added there without one here fails.
//
// Module-level tables hold `msg` descriptors, drawn with `i18n._()`.

import { msg } from "@lingui/core/macro";

/** Every string the layout (src/artifacts/site-health/report.json) carries. */
export const COPY = {
  "Do these next": msg`Do these next`,
  "The areas of the site, each filled to its score, weakest first": msg`The areas of the site, each filled to its score, weakest first`,
};

/**
 * The nine areas an audit grades, in a reader's words. The audit's own
 * labels are the long form ("Technical foundation", "E-E-A-T signals"); a
 * wheel has room for two words. An area the audit adds later is drawn with
 * the label it came with.
 */
export const AREAS = {
  on_page_seo: msg`On-page`,
  technical_foundation: msg`Technical`,
  blog_content_strategy: msg`Content`,
  internal_linking: msg`Internal links`,
  eeat_signals: msg`Trust signals`,
  geo_aio: msg`AI search`,
  structured_data: msg`Structured data`,
  open_graph_social: msg`Social previews`,
  off_page_authority: msg`Authority`,
};
