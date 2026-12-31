// An app changed for one person (#982): what the list says about it, which
// line stands above the app, and what a reopened chat redraws of the card.
import { describe, expect, it } from "vitest";
import { AgentEvent } from "../agentEvents.js";
import { mapEventsToMessages } from "../agentHistory.js";
import { Row } from "../agentSession.js";
import { AppSource, appsFrom } from "../appPins.js";
import { Line, OwnState, WHY_CHANGES_APP, changeLine, changedFrom, estimateOf, isOwn, ownTool } from "../ownVersion.js";

const on = { state: "on", artifact_id: "v2", what: ["Views first", 7, ""], at: "2027-01-12T09:00:00Z", needs: [], refused: false, newer: false };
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
    expect(listed({ ...on, newer: "yes", refused: 1 }).changed).toEqual({
      state: OwnState.ON, artifactId: "v2", what: ["Views first"], at: "2027-01-12T09:00:00Z", needs: [], refused: false, newer: false,
    });
    expect(isOwn(listed(on))).toBe(true);
    expect(isOwn(listed({ ...on, state: "off" }))).toBe(false);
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
