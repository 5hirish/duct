/**
 * The address a visitor typed on another page, on its way to `/start`.
 *
 * It travels after the `#`, not in the query. Google Analytics is added to
 * every page at the edge, outside this repository, and reports the page's
 * address with its query string; it drops the fragment. `lib/analytics/scrub`
 * does the same job for the events this repository sends.
 */
const PARAM = "url";

export function startPath(site) {
  return `/start#${new URLSearchParams({ [PARAM]: site })}`;
}

/** The handed-over address, or "". `?url=` still works: links with it are out there. */
export function handedOverSite({ search = "", hash = "" } = {}) {
  return (
    new URLSearchParams(hash.replace(/^#/, "")).get(PARAM) ||
    new URLSearchParams(search).get(PARAM) ||
    ""
  ).trim();
}
