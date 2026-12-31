/**
 * An app changed for one person (#982): the parts with no screen.
 *
 * Someone using an app can have Duct change how it works, from the chat
 * beside it. Their version takes the app's place for them alone (backend
 * service/app_versions.py): the list still names one app, at one address,
 * and its card carries `changed` when they have a version of their own.
 *
 * `changed.state` is the backend's word for where that version stands:
 *
 *  - `on`       it is what they see. Undo gives the app back as it was made.
 *  - `off`      they undid it, or said no to what it uses. It is kept.
 *  - `waiting`  it uses something the app did not, and waits for their yes.
 *               Until then they keep the app as it was.
 *
 * One line above the app says which of these holds (`changeLine`), and only
 * ever one: the page never stacks a notice on a notice.
 */
import { msg } from "@lingui/core/macro";

export const OwnState = Object.freeze({ ON: "on", OFF: "off", WAITING: "waiting" });

/** What the person may answer about their own version (backend routes/apps.py `VERSION_ACTIONS`). */
export const VersionAction = Object.freeze({ UNDO: "undo", ALLOW: "allow", REFUSE: "refuse", KEEP: "keep" });

/** Why the approval card is shown for a change to an app (backend app_change_tools.py `WHY_CHANGES_APP`). */
export const WHY_CHANGES_APP = "changes_app";

/** What the chat's menu types for "Change how this page works": she finishes the sentence. */
export const CHANGE_STARTER = msg`Change how this page works: `;

const text = (value) => (typeof value === "string" ? value : "");
const texts = (list) => (Array.isArray(list) ? list.filter((item) => typeof item === "string" && item) : []);

/** `changed` of one listed app as the screens hold it, or null for an app seen as everyone sees it. */
export function changedFrom(body) {
  if (!body || typeof body !== "object" || !Object.values(OwnState).includes(body.state)) return null;
  return {
    state: body.state,
    artifactId: text(body.artifact_id),
    what: texts(body.what),
    at: text(body.at),
    needs: texts(body.needs),
    refused: body.refused === true,
    newer: body.newer === true,
  };
}

/** Whether what this person sees in the app's place is their own version. */
export const isOwn = (app) => app?.changed?.state === OwnState.ON;

export const Line = Object.freeze({ MAKING: "making", WAITING: "waiting", NEWER: "newer", CHANGED: "changed", BACK: "back" });

/**
 * The one line above the app, or "" for none.
 *
 * `making` is the chat saying Duct is rewriting the app now; `undone` that
 * the person pressed Undo on this visit. A change undone on an earlier visit
 * draws nothing: the app is simply as it was made, and Duct still keeps it.
 */
export function changeLine(app, { making = false, undone = false } = {}) {
  if (making) return Line.MAKING;
  const changed = app?.changed;
  if (!changed) return "";
  if (changed.state === OwnState.WAITING) return Line.WAITING;
  if (changed.state === OwnState.ON) return changed.newer ? Line.NEWER : Line.CHANGED;
  return undone && !changed.refused ? Line.BACK : "";
}

/** What a waiting version would use, as the words Access uses; a tool on the person's own server is named by the screen. */
export const NEED_WORDS = Object.freeze({
  data: msg`your connected data`,
  project: msg`your project’s details`,
  memory: msg`what Duct remembers`,
  web: msg`the web`,
  skip: msg`skipping a draft for you`,
  unschedule: msg`taking a scheduled post back`,
  restore: msg`putting a draft’s words back`,
});

/** `mcp/<server>/<tool>` as `{ server, tool }`, or null for one of Duct's own. */
export function ownTool(need) {
  const [, server, tool] = String(need).match(/^mcp\/([^/]+)\/(.+)$/) || [];
  return server ? { server, tool } : null;
}

/**
 * What the card's estimate says, as a fact for the screen to word:
 * `{ kind: "free" }` on a model that runs on this computer, `{ kind:
 * "unknown" }` for a model with no price Duct knows, else `{ kind: "about",
 * usd }`. Never a figure anyone typed: the backend works it out from the
 * app's size and the running model's price (app_change_tools.py).
 */
export function estimateOf(usd) {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) return { kind: "unknown" };
  return usd === 0 ? { kind: "free" } : { kind: "about", usd };
}
