/**
 * What leaves the browser, minus what must not: query strings (OAuth
 * `auth_code`s, invite tokens) and the three route shapes whose last segment
 * is a credential. Shared by the browser reporter and the server one, and kept
 * free of imports so both, and the tests, can load it.
 *
 * Every string in an event is cleaned, at any depth, and not a list of known
 * fields: PostHog repeats the address inside page timing, clicked links,
 * error frames and as the key of a heatmap, and a list missed each of them.
 */

/** Paths whose last segment is a credential: an invitation, a shared audit, a public share link. A route's own `[token]` stays. */
const SECRET_PATHS = /(\/(?:invite|open\/audit|r)\/)(?!\[|%5B)[^/?#\s"'&;]+/gi;

/** An address, absolute or from the root, wherever it sits in a string, and the query or fragment after it. */
const ADDRESS_TAIL = /(\b[a-z][a-z\d+.-]{0,20}:\/\/|(?:^|["'(\s])\/)([^\s"<>?#]*)[?#][^\s"<>]*/gi;
/** A link made of nothing but a query, as a clicked element carries it. */
const QUERY_ONLY_LINK = /(href=")[?#][^"]*/g;

function scrubText(text) {
  return text.replace(ADDRESS_TAIL, "$1$2").replace(QUERY_ONLY_LINK, "$1").replace(SECRET_PATHS, "$1[token]");
}

/** A credential in a path becomes its placeholder; a query string goes. */
export function scrubPath(path) {
  return typeof path === "string" ? scrubText(path.split(/[?#]/)[0]) : path;
}

export const scrubUrl = scrubPath;

function scrubDeep(value) {
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) return value.map(scrubDeep);
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) return value;
  const clean = {};
  for (const [key, inner] of Object.entries(value)) {
    const name = scrubText(key);
    const next = scrubDeep(inner);
    // Two heatmap addresses that differ only in what was cut become one.
    clean[name] = Array.isArray(clean[name]) && Array.isArray(next) ? [...clean[name], ...next] : next;
  }
  return clean;
}

/**
 * What a recording notes besides the screen: the page's address, each
 * request's, and every link's, where a page's links to itself carry its own.
 * It is packed before `beforeSend` sees it, so it is cleaned as it is made.
 * Links only: a stylesheet keeps its query, a replay needs it to draw the page.
 */
export const REPLAY_ADDRESSES = {
  maskCapturedNetworkRequestFn: (request) => ({ ...request, name: scrubUrl(request.name) }),
  maskAttributeFn: (name, value, element) => (name === "href" && element?.tagName === "A" ? scrubUrl(value) : value),
};

/**
 * The last step before an event leaves. PostHog has already lifted `utm_*`
 * and click ids into their own properties by the time this runs, so
 * attribution survives the cut.
 */
export function beforeSend(event) {
  if (!event || event.event === "$snapshot") return event;
  for (const part of ["properties", "$set", "$set_once"]) if (event[part]) event[part] = scrubDeep(event[part]);
  return event;
}
