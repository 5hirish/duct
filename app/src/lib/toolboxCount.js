/**
 * The sidebar's Toolbox badge: how many sources the Toolbox says are
 * connected, for one project.
 *
 * The badge used to show `countConnectedSources`, the built-in connectors
 * only, while the Toolbox header counts everything on the page: those, the
 * MCP servers, the scheduler and Apify keys, and this computer's folders.
 * With GitHub, Analytics and Search Console beside OpenSEO, PostHog, Apify,
 * PostBridge and Zernio, the page said "8 connected" under a badge reading 3.
 * `countConnectedSources` keeps its narrower meaning (what a run can read);
 * the desk asks that question, the badge asks this one.
 *
 * Two answers, one number: `countToolbox` asks the same reads the page does,
 * for the badge before the page has been opened; once the page has drawn, it
 * reports its own count (`reportToolboxCount`) and the badge takes that, so
 * the two never disagree on screen, connects made on the page included.
 */

import { CONNECTORS_CHANGED, countConnectedSources, hasAuthToken, listMcpServers } from "./connectorsApi";
import { getVendorKeyStatus, listPublishers, VENDOR } from "./contentApi";
import { foldersSupported, listGrants } from "./folders";

/** Fired with `{ projectId, count }` when the Toolbox page reports its count. */
export const TOOLBOX_COUNT = "duct:toolbox-count";

// Asked on mount, focus and every project switch, like the native count:
// one answer per project per TTL, in-flight calls shared.
const TTL_MS = 20_000;
const cache = new Map();

if (typeof window !== "undefined") {
  window.addEventListener(CONNECTORS_CHANGED, () => cache.clear());
}

/** How many sources the Toolbox shows as connected. Never throws: a read that
 *  fails counts as none, the way the page draws no tile for it. */
export function countToolbox(projectId) {
  const key = projectId || "";
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = countUncached(key);
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

async function countUncached(projectId) {
  const none = () => null;
  const signedIn = hasAuthToken();
  const [native, servers, publishers, apify, folders] = await Promise.all([
    countConnectedSources(projectId).catch(() => 0),
    signedIn ? listMcpServers().catch(none) : null,
    signedIn && projectId ? listPublishers(projectId).catch(none) : null,
    signedIn && projectId ? getVendorKeyStatus(VENDOR.APIFY, projectId).catch(none) : null,
    foldersSupported()
      .then((ok) => (ok ? listGrants() : []))
      .catch(none),
  ]);
  return (
    native +
    (servers?.length || 0) +
    (publishers || []).filter((p) => p.connected).length +
    (apify?.connected ? 1 : 0) +
    (Array.isArray(folders) ? folders.length : 0)
  );
}

/** The Toolbox page's own count, once it has drawn: the badge shows this. */
export function reportToolboxCount(projectId, count) {
  const key = projectId || "";
  cache.set(key, { at: Date.now(), promise: Promise.resolve(count) });
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(TOOLBOX_COUNT, { detail: { projectId: key, count } }));
  }
}
