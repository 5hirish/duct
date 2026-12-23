/**
 * Public share links (#838): a report or app the agent made, opened by anyone
 * who has its address.
 *
 * Two sides, and they share nothing but the address.
 *
 * The sharer's side (`getShare` … `turnOffShare`) is a member's, through
 * `authedRequest`: preview a copy, fix what the preview found, publish, turn
 * off. The copy is made by the backend (`service/shares.py`), which is also
 * the only thing that decides whether a sample still holds something real.
 * This module never judges that; it shows what came back.
 *
 * The reader's side (`readSharedReport`, `countShare`, `reportSharedPage`) has
 * no session. The token in the address is all it sends, and what comes back is
 * a copy: `sharedRow` shapes it like the stored row `StoredArtifactRun` draws,
 * with no id, so an app in it has no host to call and every call is refused
 * (`host/AppView.jsx`).
 *
 * A link's address is `/r/<token>`: short, because it is pasted into posts.
 * `lib/analytics/scrub.js` cuts the token out of everything analytics sends.
 */
import { authedRequest } from "./authFetch.js";

export const SHARE_ROUTE = "/r";
export const ShareMode = { SAMPLE: "sample", REAL: "real" };
export const ShareStatus = { DRAFT: "draft", LIVE: "live", OFF: "off" };
/** The only kind of row a link can be made of (`shareable` in service/shares.py). */
const SHAREABLE_KIND = "custom-report";
/** sessionStorage: links this tab has already counted a view of. */
const VIEWED_KEY = "duct_share_viewed";
/** localStorage: the link that sent this browser to the start page. */
const FROM_KEY = "duct_from_share";
/** A link that sent someone here stops counting as why they signed up after this long. */
const FROM_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const sharesPath = (rest = "") => `/api/user/shares${rest}`;
const publicPath = (token, rest = "") => `/api/public/shares/${encodeURIComponent(token)}${rest}`;

/** The address of a live link, on the origin the app is served from. */
export function shareUrl(token, origin = typeof window === "undefined" ? "" : window.location.origin) {
  return token ? `${origin}${SHARE_ROUTE}/${encodeURIComponent(token)}` : "";
}

/** Whether Share is offered for a stored row at all. The backend has the last word (`available`). */
export function canShare(doc) {
  return doc?.kind === SHAREABLE_KIND && typeof doc?.id === "string" && Boolean(doc.id);
}

// ---------------------------------------------------------------------------
// The sharer's side
// ---------------------------------------------------------------------------

/** `{ available, share }`: the link a report has now (live, else its newest draft), or null. */
export function getShare(artifactId) {
  return authedRequest(sharesPath(`?artifact_id=${encodeURIComponent(artifactId)}`));
}

/** One link with the copy it shows. */
export function readShare(shareId) {
  return authedRequest(sharesPath(`/${encodeURIComponent(shareId)}`));
}

/** A draft: the exact copy a link would show, and what is still real in it. Sample mode spends one model call. */
export function previewShare(artifactId, mode = ShareMode.SAMPLE) {
  return authedRequest(sharesPath(), { method: "POST", body: { artifact_id: artifactId, mode } });
}

/**
 * What the sharer decides about what the preview found: `replace` swaps a
 * real name for another wherever the copy holds it; `keep` lets through a
 * flagged figure that is not theirs. The answer is the draft, checked again.
 */
export function fixShare(shareId, { replace = {}, keep = [] } = {}) {
  return authedRequest(sharesPath(`/${encodeURIComponent(shareId)}/fix`), { method: "POST", body: { replace, keep } });
}

export function publishShare(shareId, { confirmReal = false } = {}) {
  return authedRequest(sharesPath(`/${encodeURIComponent(shareId)}/publish`), { method: "POST", body: { confirm_real: confirmReal } });
}

export function turnOffShare(shareId) {
  return authedRequest(sharesPath(`/${encodeURIComponent(shareId)}`), { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// The reader's side
// ---------------------------------------------------------------------------

/** What a link shows, or a rejection whose `status` is 404 for off, taken down and never-existed alike. */
export function readSharedReport(token) {
  // A reader's 401 is impossible here and must never end a session they have.
  return authedRequest(publicPath(token), { retireSession: false });
}

/** One view, or one press of "Run this with your project". Never throws: a count is not worth an error. */
export async function countShare(token, event) {
  try {
    await authedRequest(publicPath(token, "/events"), { method: "POST", body: { event }, retireSession: false });
  } catch {
    /* uncounted */
  }
}

export function reportSharedPage(token, note) {
  return authedRequest(publicPath(token, "/report"), { method: "POST", body: { note }, retireSession: false });
}

/** A shared copy in the shape of the stored row the app draws a report from. */
export function sharedRow(shared) {
  return {
    // No id on purpose: nothing behind this page answers for the row.
    title: shared?.title || "",
    kind: SHAREABLE_KIND,
    structured_json: shared?.run || {},
    meta: shared?.meta || {},
  };
}

/** The tools a report read, by the names it gives them, for "Reads Google Ads and Stripe". */
export function sourcesRead(run) {
  const seen = new Set();
  for (const source of Array.isArray(run?.sources) ? run.sources : []) {
    const name = typeof source === "string" ? source : source?.label || source?.name || "";
    if (typeof name === "string" && name.trim() && source?.status !== "skipped" && source?.status !== "failed") {
      seen.add(name.trim());
    }
  }
  return [...seen];
}

/** Whether this tab has counted this link, marking it counted. One view per visit, not per render. */
export function firstViewHere(shareId, store = safeStore("sessionStorage")) {
  if (!shareId) return false;
  try {
    const seen = JSON.parse(store?.getItem(VIEWED_KEY) || "[]");
    if (seen.includes(shareId)) return false;
    store?.setItem(VIEWED_KEY, JSON.stringify([...seen, shareId].slice(-50)));
  } catch {
    /* private mode: counted once per page load instead */
  }
  return true;
}

/** Remember which link sent this browser to the start page, so a sign-up can name it. Its id, never its address. */
export function rememberShare(shareId, { store = safeStore("localStorage"), now = Date.now() } = {}) {
  try {
    if (shareId) store?.setItem(FROM_KEY, JSON.stringify({ id: shareId, at: now }));
  } catch {
    /* private mode: the sign-up goes unattributed */
  }
}

/** The link that sent this browser here, if one did recently. `take` forgets it: a sign-up is counted once. */
export function sharedFrom({ take = false, store = safeStore("localStorage"), now = Date.now() } = {}) {
  try {
    const kept = JSON.parse(store?.getItem(FROM_KEY) || "null");
    if (take) store?.removeItem(FROM_KEY);
    return kept?.id && now - Number(kept.at) < FROM_MAX_AGE_MS ? String(kept.id) : "";
  } catch {
    return "";
  }
}

function safeStore(name) {
  try {
    return typeof window === "undefined" ? null : window[name];
  } catch {
    return null;
  }
}
