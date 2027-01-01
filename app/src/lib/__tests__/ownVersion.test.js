// An app changed for one person (#982): what the list says about it, which
// line stands above the app, and what a reopened chat redraws of the card.
import { describe, expect, it } from "vitest";
import { AgentEvent } from "../agentEvents.js";
import { mapEventsToMessages } from "../agentHistory.js";
import { Row } from "../agentSession.js";
import { AppSource, appsFrom } from "../appPins.js";
import { FAILURE, KIT_MISSING } from "../artifactFormat.js";
import { FRESH_MS, Line, OwnState, WHY_CHANGES_APP, brokeAsDrawn, changeLine, changedFrom, estimateOf, isOwn, ownOnScreen, ownTool } from "../ownVersion.js";

const on = { state: "on", shown: "v2", artifact_id: "v2", what: ["Views first", 7, ""], at: "2027-01-12T09:00:00Z", needs: [], refused: false, newer: false };
const listed = (changed) => appsFrom({ apps: [{ app_id: "a", artifact_id: "v2", source: "duct", changed }] }).apps[0];

describe("what the list says about her own version", () => {
  it("is nothing for an app she sees as everyone does, or a state the app does not know", () => {
    expect(changedFrom(undefined)).toBeNull();
    expect(changedFrom({ state: "replaced" })).toBeNull();
    expect(listed(null).changed).toBeNull();
    expect(isOwn(listed(null))).toBe(false);
    expect(appsFrom({ apps: [{ app_id: "a" }] }).apps[0]).toEqual({
      app_id: "a", artifact_id: "", title: "", description: "", source: AppSource.MEMBER, shipped: "", icon: "", version: 0, updated_at: "", changed: null,
    });
  });

  it("keeps the lines as text and reads only a true flag as true", () => {
    expect(listed({ ...on, newer: "yes", refused: 1, broken: "true", why: 7 }).changed).toEqual({
      state: OwnState.ON, shown: "v2", artifactId: "v2", what: ["Views first"], at: "2027-01-12T09:00:00Z", needs: [], refused: false, newer: false,
      broken: false, why: "", failed: [],
    });
    expect(isOwn(listed(on))).toBe(true);
    expect(isOwn(listed({ ...on, state: "off", shown: "" }))).toBe(false);
    // A second change that waits leaves her first one in the app's place: that is still hers on screen.
    expect(isOwn(listed({ ...on, state: "waiting", shown: "v1", artifact_id: "v2" }))).toBe(true);
  });
});

describe("the one line above the app", () => {
  it("says Duct is changing it over anything else, while that is so", () => {
    expect(changeLine(listed(on), { making: true })).toBe(Line.MAKING);
    expect(changeLine(listed(null), { making: true })).toBe(Line.MAKING);
  });

  it("says what changed with Undo, or asks which when the app itself is newer", () => {
    expect(changeLine(listed(on))).toBe(Line.CHANGED);
    expect(changeLine(listed({ ...on, newer: true }))).toBe(Line.NEWER);
  });

  it("asks for her yes while a version waits, and shows nothing of it as changed", () => {
    expect(changeLine(listed({ ...on, state: "waiting", needs: ["data"] }))).toBe(Line.WAITING);
  });

  it("says it is back only on the visit she undid it, and never after a no", () => {
    const off = listed({ ...on, state: "off" });
    expect(changeLine(off)).toBe("");
    expect(changeLine(off, { undone: true })).toBe(Line.BACK);
    expect(changeLine(listed({ ...on, state: "off", refused: true }), { undone: true })).toBe("");
    expect(changeLine(listed(null), { undone: true })).toBe("");
  });
});

describe("a change that fails as drawn", () => {
  const broken = { ...on, state: OwnState.OFF, shown: "", broken: true, why: "views is not defined", failed: ["Views beside each post"] };
  const soon = { sinceDrawn: 800, hidden: false };

  it("is a version that threw soon after it was put on screen, in a window she can see", () => {
    expect(brokeAsDrawn(FAILURE.block, "views is not defined", soon)).toBe(true);
    expect(brokeAsDrawn(FAILURE.block, "views is not defined", { sinceDrawn: FRESH_MS })).toBe(true);
  });

  it("is never what a sound app does on a poor connection, a sleeping laptop or an hour in", () => {
    // It never got ready, Duct's kit never reached it, or it stopped answering while nobody looked.
    expect(brokeAsDrawn(FAILURE.timeout, "", soon)).toBe(false);
    expect(brokeAsDrawn(FAILURE.block, `Error: ${KIT_MISSING}`, soon)).toBe(false);
    expect(brokeAsDrawn(FAILURE.unresponsive, "", soon)).toBe(false);
    expect(brokeAsDrawn(FAILURE.block, "views is not defined", { ...soon, hidden: true })).toBe(false);
    // An error after a press, long after it drew: the frame says so, and Undo is above it.
    expect(brokeAsDrawn(FAILURE.block, "views is not defined", { sinceDrawn: FRESH_MS + 1 })).toBe(false);
    expect([FAILURE.permission, FAILURE.contract, "", undefined].map((code) => brokeAsDrawn(code, "", soon))).toEqual([false, false, false, false]);
  });

  it("is hers to answer for only while a version of hers is what is on screen", () => {
    expect(ownOnScreen(listed(on), { id: "v2" })).toBe(true);
    // The app as made standing in for it, a version she undid, an app she never changed.
    expect(ownOnScreen(listed(on), { id: "v1" })).toBe(false);
    expect(ownOnScreen(listed({ ...on, state: OwnState.OFF, shown: "" }), { id: "v2" })).toBe(false);
    expect(ownOnScreen(listed(null), { id: "v2" })).toBe(false);
    expect(ownOnScreen(listed(on), null)).toBe(false);
    // Her first change, in the app's place while her second waits.
    expect(ownOnScreen(listed({ ...on, state: OwnState.WAITING, shown: "v1" }), { id: "v1" })).toBe(true);
  });

  it("says so until she answers, on any visit, and says nothing while the page is still telling which failed", () => {
    expect(listed(broken).changed).toMatchObject({ broken: true, why: "views is not defined", failed: ["Views beside each post"] });
    expect(changeLine(listed(broken))).toBe(Line.BROKEN);
    expect(changeLine(listed(broken), { undone: true })).toBe(Line.BROKEN);
    // Back on an earlier version of hers, it is still the newest change that is spoken of.
    expect(changeLine(listed({ ...broken, state: OwnState.ON, shown: "v1" }))).toBe(Line.BROKEN);
    expect(changeLine(listed(on), { checking: true })).toBe("");
    // Duct making it again is said over it; once she left it, it is an undone change like any other.
    expect(changeLine(listed(broken), { making: true })).toBe(Line.MAKING);
    expect(changeLine(listed({ ...broken, broken: false }))).toBe("");
  });
});

describe("what the card says a change costs", () => {
  it("is a figure only when Duct worked one out", () => {
    expect(estimateOf(0.3)).toEqual({ kind: "about", usd: 0.3 });
    expect(estimateOf(0)).toEqual({ kind: "free" });
    for (const none of [null, undefined, "0.30", NaN, -1]) expect(estimateOf(none)).toEqual({ kind: "unknown" });
  });
});

describe("a tool on her own server", () => {
  it("is told from one of Duct's by its name", () => {
    expect(ownTool("mcp/openseo/keyword_volume")).toEqual({ server: "openseo", tool: "keyword_volume" });
    expect(ownTool("data")).toBeNull();
  });
});

describe("a reopened chat", () => {
  const call = (input, id = "c1") => ({ kind: "tool_use", data: { name: "ChangeApp", tool_use_id: id, input } });
  const answer = (answers) => ({ kind: "answer", data: { answers } });
  const cards = (events) => mapEventsToMessages(events).filter((row) => row.role === Row.PAUSE_ANSWER);

  it("redraws the card she answered, with the lines it showed", () => {
    const [card] = cards([call({ what: ["The list is sorted by views"] }), answer({ approved: true })]);
    expect(card.pause).toEqual({ event: AgentEvent.TOOL_APPROVAL_REQUIRED, why: WHY_CHANGES_APP, lines: ["The list is sorted by views"], title: "" });
    expect(card.answers).toEqual({ approved: true });
  });

  it("draws no card for a change brought back, which asked nothing", () => {
    expect(cards([call({ bring_back: true }), answer({ approved: true })])).toEqual([]);
  });
});
