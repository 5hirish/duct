/**
 * The Apps section's rules (#915): what is listed, what is pinned, and what a
 * card says about an app. Plain data in, plain data out, so the page, the
 * sidebar and the tests read one answer.
 *
 * An app here is one listed app of a project as `GET /api/user/apps` returns
 * it (backend service/apps.py): `app_id` is the artifact's group id, which
 * every version shares, so a pin survives a new version of the app.
 *
 * Pins are an ordered list of `app_id`s, the caller's own, and the server
 * replaces the whole list on every write. That is what makes the cap safe
 * with two tabs open, and it is why `togglePin` returns the next whole list
 * and never a patch. The cap is the server's number (`max_pins`): nothing
 * here knows what it is until a response says.
 *
 * Words are the components' business. This module returns codes
 * (`AppAccess`, `PinRefusal`) and the component maps each to a `msg`,
 * because a `t` handed to a plain helper is never extracted (app/AGENTS.md).
 */
import { AppWindow, Calculator, CalendarDays, ChartColumn, ChartPie, Hash, Lightbulb, Search, Send } from "lucide-react";

export const APPS_ROUTE = "/apps";

/** Where one app opens. */
export const appHref = (appId) => `${APPS_ROUTE}/${encodeURIComponent(appId)}`;

/** The app a path has open (`/apps/<app_id>`), or "" on any other page. */
export function appIdFromPath(pathname) {
  const [section, id, ...rest] = (pathname || "").split("/").filter(Boolean);
  if (`/${section}` !== APPS_ROUTE || !id || rest.length) return "";
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

/** Who listed an app. Mirrors `APP_SOURCES` in backend/models/apps.py. */
export const AppSource = { DUCT: "duct", MEMBER: "member" };

/** The keys of the apps Duct ships that a screen outside Apps sends a person to (the folder names under src/shipped-apps). */
export const ShippedApp = { PLANNER: "planner", SEO_AUDIT: "seo-audit" };

/** Who can open an app, as a code the card turns into words. */
export const AppAccess = { ONLY_YOU: "only_you", PROJECT: "project" };

/**
 * Why a pin did not stick. The first two are the backend's own names
 * (`detail.reason` on its 422); `FAILED` is this app's, for a write that got
 * no such answer (offline, a 500).
 */
export const PinRefusal = { TOO_MANY: "too_many_pins", UNKNOWN_APP: "unknown_app", FAILED: "failed" };

/** The refusal a failed pin write carries, from the error `authedRequest` threw. */
export function pinRefusalOf(error) {
  const named = [PinRefusal.TOO_MANY, PinRefusal.UNKNOWN_APP].find((reason) => reason === error?.reason);
  return named || PinRefusal.FAILED;
}

// The icons a listing may name, as lucide spells them. The list is the
// backend's: `APP_ICONS` in backend/service/apps.py is the source, it refuses
// any other name when an app is listed, and a test holds this map to exactly
// that set (lib/__tests__/appPins.test.js). An empty name, or one a newer
// backend added before this build knew it, draws the default: a listing must
// never leave a hole in the sidebar.
const DEFAULT_ICON_NAME = "app-window";
const ICONS = {
  [DEFAULT_ICON_NAME]: AppWindow,
  calculator: Calculator,
  "calendar-days": CalendarDays,
  "chart-column": ChartColumn,
  "chart-pie": ChartPie,
  hash: Hash,
  lightbulb: Lightbulb,
  search: Search,
  send: Send,
};
const DEFAULT_ICON = ICONS[DEFAULT_ICON_NAME];

/** The names `appIcon` draws as themselves. */
export const APP_ICON_NAMES = Object.keys(ICONS);

/** The lucide icon for a listing's `icon`, or the default one. */
export function appIcon(name) {
  return (typeof name === "string" && Object.hasOwn(ICONS, name) && ICONS[name]) || DEFAULT_ICON;
}

const text = (value) => (typeof value === "string" ? value : "");
const texts = (list) => (Array.isArray(list) ? list.filter((item) => typeof item === "string" && item) : []);

/**
 * Where a person's own version of an app stands (#982; lib/ownVersion.js
 * says what each means and holds everything a screen does with it).
 *
 * It is read here, and not there, because this module is loaded by plain
 * Node too (scripts/check-frame.mjs, through lib/appHost.js), and that one
 * holds copy: a Lingui macro has nothing to run it outside the build. An
 * import of it from here stopped the check that draws a stored app from
 * loading, and the canvas eval read a check that cannot start as "nothing to
 * measure". `npm run check:parity` now loads what the scripts load.
 */
export const OwnState = Object.freeze({ ON: "on", OFF: "off", WAITING: "waiting" });

/** `changed` of one listed app as the screens hold it, or null for an app seen as everyone sees it. */
export function changedFrom(body) {
  if (!body || typeof body !== "object" || !Object.values(OwnState).includes(body.state)) return null;
  return {
    state: body.state,
    shown: text(body.shown),
    artifactId: text(body.artifact_id),
    what: texts(body.what),
    at: text(body.at),
    needs: texts(body.needs),
    refused: body.refused === true,
    newer: body.newer === true,
    broken: body.broken === true,
    why: text(body.why),
    failed: texts(body.failed),
  };
}

/**
 * The response of `GET /api/user/apps`, as what the screens hold. Anything
 * that is not the documented object reads as no apps: the fixture backend
 * answers an unknown GET with `[]`, and an older backend has no such route.
 * `maxPins` is 0 when the response did not say, which `canPin` reads as "ask
 * the server".
 */
export function appsFrom(body) {
  const from = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  const apps = (Array.isArray(from.apps) ? from.apps : [])
    .filter((app) => app && typeof app === "object" && text(app.app_id))
    .map((app) => ({
      app_id: app.app_id,
      artifact_id: text(app.artifact_id),
      title: text(app.title),
      description: text(app.description),
      source: app.source === AppSource.DUCT ? AppSource.DUCT : AppSource.MEMBER,
      shipped: text(app.shipped),
      icon: text(app.icon),
      version: Number.isInteger(app.version) ? app.version : 0,
      updated_at: text(app.updated_at),
      // Their own version of it, if they ever had one written (lib/ownVersion.js).
      changed: changedFrom(app.changed),
    }));
  const listed = new Set(apps.map((app) => app.app_id));
  return {
    apps,
    pins: unique(Array.isArray(from.pins) ? from.pins : []).filter((id) => listed.has(id)),
    maxPins: Number.isInteger(from.max_pins) && from.max_pins > 0 ? from.max_pins : 0,
    members: Number.isInteger(from.members) && from.members > 0 ? from.members : 0,
  };
}

function unique(ids) {
  return [...new Set(ids.filter((id) => typeof id === "string" && id))];
}

export const isPinned = (pins, appId) => pins.includes(appId);

/** Whether one more app can be pinned. With no cap known, the server decides. */
export function canPin(pins, max) {
  return !(max > 0) || pins.length < max;
}

/**
 * The whole list after `appId` is pinned or unpinned. A new pin goes last,
 * the order the sidebar shows. `refused` is `PinRefusal.TOO_MANY` when the
 * list is full, and then `pins` is the list unchanged.
 */
export function togglePin(pins, appId, max) {
  if (isPinned(pins, appId)) return { pins: pins.filter((id) => id !== appId), refused: "" };
  if (!canPin(pins, max)) return { pins, refused: PinRefusal.TOO_MANY };
  return { pins: [...pins, appId], refused: "" };
}

/** The parts of "3 of 5 pinned": `full` adds what to do about it. */
export function pinCount(pins, max) {
  return { count: pins.length, max, full: max > 0 && pins.length >= max };
}

/**
 * Who can open an app today. Publishing is not built (#916), so there are two
 * answers and both are the project's: a project of one is only you, and
 * anything else is everyone in it. An unknown head count reads as the wider
 * answer, the one that is never a false promise of privacy.
 */
export function whoCanOpen(members) {
  return members === 1 ? AppAccess.ONLY_YOU : AppAccess.PROJECT;
}

/**
 * The app in this project that Duct ships under `key`, or null. Found by the
 * listing's `shipped`, never by title: a member may have had the agent change
 * the app, and it is still that app.
 */
export function shippedApp(apps, key) {
  return apps.find((app) => app.shipped === key) || null;
}

/** The pinned apps, in the order they were pinned. A pin whose app is no
 *  longer listed is left out, as the server leaves it out. */
export function pinnedApps(apps, pins) {
  const byId = new Map(apps.map((app) => [app.app_id, app]));
  return pins.map((id) => byId.get(id)).filter(Boolean);
}

/**
 * How much of the page asks for a first app of her own (components/apps/
 * AppsInvite.jsx): all of it, a section under the grid, or nothing.
 */
export const AppsInvitation = { FULL: "full", COMPACT: "compact", NONE: "none" };

/** Whether any listed app is the project's own, not one Duct ships. */
export function hasOwnApp(apps) {
  return apps.some((app) => app.source !== AppSource.DUCT);
}

/**
 * The invitation a list of apps calls for. With nothing listed the page is
 * the invitation. With only Duct's own apps she has something to open and
 * has still never asked for one, so it follows the grid. Once one app is
 * hers the question is answered, and the header's button is enough.
 */
export function invitationFor(apps) {
  if (apps.length === 0) return AppsInvitation.FULL;
  return hasOwnApp(apps) ? AppsInvitation.NONE : AppsInvitation.COMPACT;
}
