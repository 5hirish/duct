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
 *               Until then they keep what they had.
 *
 * `changed.shown` is the version of theirs in the app's place now, or "". It
 * is not always `artifactId`: a second change that waits leaves the first one
 * there, and one that fails as drawn (`broken`, `brokeAsDrawn`) gives the
 * first one back. A second change never costs them the first.
 *
 * One line above the app says which of these holds (`changeLine`), and only
 * ever one: the page never stacks a notice on a notice.
 */
import { msg } from "@lingui/core/macro";
import { FAILURE, KIT_MISSING } from "./artifactFormat.js";

export const OwnState = Object.freeze({ ON: "on", OFF: "off", WAITING: "waiting" });

/** What the person may answer about their own version (backend routes/apps.py `VERSION_ACTIONS`). */
export const VersionAction = Object.freeze({ UNDO: "undo", ALLOW: "allow", REFUSE: "refuse", KEEP: "keep", BROKEN: "broken" });

/**
 * How long a version has to stay on screen without failing before the page
 * counts it as drawn. It is also how long the app as made stands in for a
 * version that failed before that version is called broken, on a page where
 * nothing had drawn yet: if the app as made fails too in that time, nothing
 * here was her change's doing.
 */
export const TRY_MS = 3000;
/** "As drawn" ends here: a failure later than this after a version went on screen is not held against it. */
export const FRESH_MS = 15_000;

/**
 * Whether a frame's failure means the version in it broke as drawn: it threw
 * (`FAILURE.block`) soon after it was put on screen, in a window she can see.
 *
 * Everything else happens to a sound app too, and would take a working change
 * away from her: a frame slow to get ready or left without Duct's kit on a
 * poor connection, one that stopped answering because the laptop slept or the
 * tab was in the background, one that asked for something it may not have, or
 * an error an hour in. Those keep the frame's own line, and Undo is above it.
 *
 * @param code       `FAILURE` code.
 * @param detail     What the frame reported.
 * @param sinceDrawn Milliseconds since the version went on screen.
 * @param hidden     Whether the document is hidden.
 */
export function brokeAsDrawn(code, detail = "", { sinceDrawn = 0, hidden = false } = {}) {
  return code === FAILURE.block && !hidden && sinceDrawn <= FRESH_MS && !String(detail).includes(KIT_MISSING);
}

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

/** Whether what this person sees in the app's place is a version of their own. */
export const isOwn = (app) => Boolean(app?.changed?.shown);

/** Whether the row on screen is this person's own version of the app, in its place. */
export const ownOnScreen = (app, row) => Boolean(row?.id) && isOwn(app) && row.id === app.changed.shown;

export const Line = Object.freeze({ MAKING: "making", WAITING: "waiting", NEWER: "newer", CHANGED: "changed", BACK: "back", BROKEN: "broken" });

/**
 * The one line above the app, or "" for none.
 *
 * `making` is the chat saying Duct is rewriting the app now; `undone` that
 * the person pressed Undo on this visit. A change undone on an earlier visit
 * draws nothing: the app is simply as it was made, and Duct still keeps it.
 * A change that failed as drawn was not her choice, so its line stays until
 * she answers it. `checking` is the few seconds in which a failed version is
 * being told from a page that cannot draw anything: nothing is said yet.
 */
export function changeLine(app, { making = false, undone = false, checking = false } = {}) {
  if (making) return Line.MAKING;
  const changed = app?.changed;
  if (!changed || checking) return "";
  // Whatever she is back on, an earlier version of hers or the app as made.
  if (changed.broken) return Line.BROKEN;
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
