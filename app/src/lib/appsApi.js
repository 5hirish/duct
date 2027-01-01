"use client";

/**
 * The Apps section's calls: what is listed under Apps in a project with the
 * caller's pins, replacing those pins (#915), and which conversation the
 * caller carries on beside one app (#981).
 *
 * All are the caller's own view of one project (`/api/user/apps`, backend
 * routes/apps.py; a non-member gets a 404). The app-host calls on the same
 * router (`/api/user/apps/{id}/call`) are `lib/appHost.js`'s.
 *
 * The sidebar, the command palette and the page all ask the same question as
 * a screen loads, so a read in flight is shared: one request per project,
 * whoever asks. Nothing is cached past the answer, because a pin made in
 * another tab has to show on the next focus.
 */
import { authedRequest } from "./authFetch";
import { appsFrom } from "./appPins";

/**
 * Fired on `window` when the caller's pins change, so the sidebar follows the
 * page. `detail` is `{ projectId, pins }` when the new list is already known
 * (a click, before the server has answered); without it a listener reads
 * again. A `storage` event would not cover this: the write goes to the server.
 */
export const APPS_CHANGED = "duct:apps-changed";

export function notifyAppsChanged(detail) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(APPS_CHANGED, { detail }));
}

const appsPath = (projectId, rest = "") =>
  `/api/user/apps${rest}?${new URLSearchParams({ project_id: projectId })}`;

const inFlight = new Map();

/** `{ apps, pins, maxPins, members }` for one project (`appsFrom`). */
export function listApps(projectId) {
  const pending = inFlight.get(projectId);
  if (pending) return pending;
  const read = authedRequest(appsPath(projectId))
    .then(appsFrom)
    .finally(() => inFlight.delete(projectId));
  inFlight.set(projectId, read);
  return read;
}

/**
 * Replace the caller's pins with `appIds`, in that order. Resolves to the
 * list the server kept. Throws with `error.reason` set to a `PinRefusal`
 * when it kept nothing: one too many, or an app that is no longer listed.
 */
export async function setPinnedApps(projectId, appIds) {
  const out = await authedRequest(appsPath(projectId, "/pins"), { method: "PUT", body: { app_ids: appIds } });
  // A backend that answers without the list (the fixture one) kept what was sent.
  return Array.isArray(out?.pins) ? out.pins : appIds;
}

/**
 * The conversation the caller carries on beside this app, or "" when they
 * have not asked Duct anything there yet (also from a server from before
 * #981, which has no such route: the chat then starts new each visit).
 * Theirs alone; reading it starts nothing.
 */
export async function getAppChat(projectId, appId) {
  try {
    const out = await authedRequest(appsPath(projectId, `/${encodeURIComponent(appId)}/chat`));
    return typeof out?.conversation_id === "string" ? out.conversation_id : "";
  } catch (err) {
    if (err?.status === 404) return "";
    throw err;
  }
}

/**
 * The caller's answer about their own version of an app (#982, backend
 * routes/apps.py): undo it, allow or refuse what a waiting one uses, or keep
 * theirs when the app has a newer version (`VersionAction`). Theirs alone.
 * Every copy of the list then reads again, so the sidebar, the Apps page and
 * the app's own page all name the version they are served now.
 */
export async function answerOwnVersion(projectId, appId, action, artifactId = "", detail = "") {
  // An answer about one version names the one the page held: Duct refuses one given to a version written since.
  const body = { action, ...(artifactId ? { artifact_id: artifactId } : {}), ...(detail ? { detail: detail.slice(0, 300) } : {}) };
  const out = await authedRequest(appsPath(projectId, `/${encodeURIComponent(appId)}/version`), { method: "PUT", body });
  notifyAppsChanged();
  return out?.app ?? null;
}
