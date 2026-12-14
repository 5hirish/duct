import { describe, expect, it } from "vitest";

import { Action, reduceAgentSession, initialAgentState, Row } from "../agentSession";
import { mapEventsToMessages } from "../agentHistory";
import { Phase } from "../agentPhase";
import { blockPointer, isArea, markResolved, pinPayload, pinThreads, placeArea, placeOn, quoteOf, threadsOn } from "../pins";

const PIN = { thread_id: "pin-1", artifact_id: "site-health@v2", block: "score", pointer: "/score", label: "Score 62" };

describe("blockPointer", () => {
  it("prefers the block's own when", () => {
    expect(blockPointer({ when: { "@path": "/headline" }, items: { "@path": "/other" } })).toBe("/headline");
  });
  it("falls back to its first binding and skips children", () => {
    expect(blockPointer({ children: { "@path": "/no" }, verdict: { "@path": "/verdict" } })).toBe("/verdict");
  });
  it("is empty for a block that binds nothing", () => {
    expect(blockPointer({ title: "Static" })).toBe("");
  });
});

describe("placeOn", () => {
  it("is fractions of the block, clamped", () => {
    expect(placeOn({ left: 100, top: 50, width: 200, height: 100 }, 150, 75)).toEqual({ x: 0.25, y: 0.25 });
    expect(placeOn({ left: 0, top: 0, width: 10, height: 10 }, 50, -5)).toEqual({ x: 1, y: 0 });
  });
});

describe("pinThreads", () => {
  const rows = [
    { role: Row.USER, text: "is this right?", pin: PIN },
    { role: Row.ASSISTANT, text: "It comes from Search Console." },
    { role: Row.USER, text: "an unrelated question" },
    { role: Row.ASSISTANT, text: "an unrelated answer" },
    { role: Row.USER, text: "and now?", pin: PIN },
    { role: Row.ASSISTANT, text: "Checking", streaming: true },
  ];

  it("files a reply under the pin it answers, never a chat answer", () => {
    const [thread] = pinThreads(rows);
    expect(thread.messages.map((m) => m.text)).toEqual([
      "is this right?", "It comes from Search Console.", "and now?", "Checking",
    ]);
  });

  it("is waiting while the reply streams or before it starts", () => {
    expect(pinThreads(rows)[0].waiting).toBe(true);
    expect(pinThreads(rows.slice(0, 2))[0].waiting).toBe(false);
  });

  it("keeps a resolved thread off its artifact", () => {
    expect(threadsOn(rows, "site-health@v2")).toHaveLength(1);
    expect(threadsOn(markResolved(rows, "pin-1"), "site-health@v2")).toHaveLength(0);
    expect(threadsOn(rows, "another")).toHaveLength(0);
  });
});

describe("the reducer and a reload agree on a thread", () => {
  it("carries the pin on the sent row and resolves it", () => {
    let state = { ...initialAgentState, phase: Phase.READY };
    state = reduceAgentSession(state, { type: Action.USER_SENT, text: "why?", clientId: "c1", pin: PIN });
    expect(state.messages.at(-1).pin).toEqual(PIN);
    state = reduceAgentSession(state, { type: Action.PIN_RESOLVED, threadId: "pin-1" });
    expect(state.messages.at(-1).pin.resolved).toBe(true);
  });

  it("rebuilds the pin and its resolve from stored events", () => {
    const rows = mapEventsToMessages([
      { kind: "user", data: { content: "why?", pin: PIN } },
      { kind: "assistant", data: { text: "Because." } },
      { kind: "pin_resolved", data: { thread_id: "pin-1" } },
    ]);
    const [thread] = pinThreads(rows);
    expect(thread.resolved).toBe(true);
    expect(thread.messages).toHaveLength(2);
  });
});

describe("pinPayload", () => {
  it("bounds every field the backend bounds", () => {
    const out = pinPayload({ ...PIN, label: "x".repeat(500), x: 0.5, y: Number.NaN });
    expect(out.label).toHaveLength(120);
    expect(out.x).toBe(0.5);
    expect("y" in out).toBe(false);
  });
});


describe("an area, not a spot", () => {
  const rect = { left: 100, top: 200, width: 400, height: 100 };

  it("a press that barely moves is a click; a drag is an area", () => {
    expect(isArea({ x: 10, y: 10 }, { x: 13, y: 12 })).toBe(false);
    expect(isArea({ x: 10, y: 10 }, { x: 40, y: 30 })).toBe(true);
  });

  it("is placed from its top left corner, whichever way it was dragged", () => {
    const down = placeArea(rect, { x: 140, y: 220 }, { x: 340, y: 270 });
    const up = placeArea(rect, { x: 340, y: 270 }, { x: 140, y: 220 });
    expect(down).toEqual({ x: 0.1, y: 0.2, w: 0.5, h: 0.5 });
    expect(up).toEqual(down);
  });

  it("is clipped to its block", () => {
    expect(placeArea(rect, { x: 0, y: 0 }, { x: 900, y: 900 })).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it("travels to the backend with its words, cut to the address's limit", () => {
    const out = pinPayload({ thread_id: "pin-1", artifact_id: "a", block: "page", x: 0.1, y: 0.2, w: 0.5, h: 0.1, quote: "x".repeat(900) });
    expect(out).toMatchObject({ x: 0.1, y: 0.2, w: 0.5, h: 0.1 });
    expect(out.quote).toHaveLength(600);
    // A click carries no size.
    expect(pinPayload({ thread_id: "pin-2", artifact_id: "a", block: "page", x: 0.5, y: 0.5 })).not.toHaveProperty("w");
  });

  it("quotes words as one line, and never a whole page", () => {
    expect(quoteOf(["Organic  clicks\n fell", " 12%"])).toBe("Organic clicks fell 12%");
    expect(quoteOf(["a ".repeat(400)], 50)).toHaveLength(50);
  });
});
