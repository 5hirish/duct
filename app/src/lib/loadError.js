// Why something did not load, as a code a component has words for. A person is
// told what happened and whether trying again can help, never a status.

export const LoadError = Object.freeze({
  OFFLINE: "offline",
  GONE: "gone",
  // The record is there and its file is not: on a laptop running two copies
  // of Duct on one database, each keeps files on its own disk (2026-12-18).
  MISSING: "missing",
  NO_ACCESS: "no_access",
  UNREACHABLE: "unreachable",
  FAILED: "failed",
});

/** The backend's code for a stored record whose file is not in storage. */
export const CONTENT_MISSING = "content_missing";

/** `online` is a parameter for the tests; the browser's word for it is only
 *  trusted when it says no (lib/connection.js). */
export function loadError(err, online = typeof navigator === "undefined" || navigator.onLine !== false) {
  if (!online) return LoadError.OFFLINE;
  const status = err?.status;
  // The backend names this case (routes/artifacts.py, `content_missing`).
  if (err?.reason === CONTENT_MISSING) return LoadError.MISSING;
  if (status === 404 || status === 410) return LoadError.GONE;
  if (status === 401 || status === 403) return LoadError.NO_ACCESS;
  // No status: the request never got an answer.
  return status ? LoadError.FAILED : LoadError.UNREACHABLE;
}

/** Whether trying the same thing again could end differently. */
export const canRetry = (code) => code !== LoadError.GONE && code !== LoadError.NO_ACCESS && code !== LoadError.MISSING;
