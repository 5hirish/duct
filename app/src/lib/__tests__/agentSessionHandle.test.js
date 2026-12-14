import { beforeEach, describe, expect, it } from "vitest";
import { readSessionHandle, threadHandleKey, writeSessionHandle } from "../agentSessionHandle";

describe("a run's handle survives the tab learning its thread", () => {
  beforeEach(() => {
    const store = new Map();
    globalThis.sessionStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    };
  });

  it("is found by the thread after a reload keyed by the conversation", () => {
    // Started from a question: the page's key names the question.
    writeSessionHandle("insights:p:q:tab-1", { sessionId: "s1", conversationId: "c1" });
    writeSessionHandle(threadHandleKey("insights", "c1"), { sessionId: "s1", conversationId: "c1" });
    // After the reload the page's key names the conversation, and has no handle.
    expect(readSessionHandle("insights:p:c1")).toBeNull();
    expect(readSessionHandle(threadHandleKey("insights", "c1"))).toMatchObject({ sessionId: "s1" });
  });

  it("has no key without a thread", () => {
    expect(threadHandleKey("insights", "")).toBe("");
  });
});
