import { afterEach, describe, expect, it } from "vitest";
import {
  MAX_TABS,
  TabStatus,
  adoptConversation,
  closeTab,
  initialTabs,
  isBlank,
  nameTab,
  normalizeTabs,
  openBlank,
  openConversation,
  openRequest,
  recentToOpen,
  startTab,
  tabSession,
  tabStatus,
  tabTitle, landOn, activeTab, isBlank } from "../canvasTabs";
import { canvasHref, canvasThreadHref, fromCanvasHref, sendToCanvas, takeSent } from "../canvasLinks";
import { FrameFormat, frameFormat, liveCovered } from "../canvasFrames";

const started = (state, prompt) => startTab(state, state.active, prompt);

describe("the canvas's open sessions", () => {
  it("is never without a tab, and never offers two empty ones", () => {
    const first = initialTabs();
    expect(first.tabs).toHaveLength(1);
    expect(isBlank(first.tabs[0])).toBe(true);
    // A second "new session" lands on the blank one already open.
    expect(openBlank(first)).toEqual(first);
    const closed = closeTab(first, first.active);
    expect(closed.tabs).toHaveLength(1);
    expect(isBlank(closed.tabs[0])).toBe(true);
  });

  it("starts a session from the first message and keeps the tab's key when it gets a conversation", () => {
    let state = started(initialTabs(), "  When do I stop Google Ads?  ");
    const key = state.active;
    expect(tabSession(state.tabs[0])).toEqual({ conversationId: "", initialPrompt: "When do I stop Google Ads?" });
    state = adoptConversation(state, key, "c-1");
    expect(state.tabs[0].key).toBe(key);
    // A reload resumes the thread by id and does not ask the question again.
    expect(tabSession(state.tabs[0])).toEqual({ conversationId: "c-1", initialPrompt: "" });
    // An empty message starts nothing.
    expect(startTab(initialTabs(), "x", "   ").tabs[0].prompt).toBe("");
  });

  it("opens a stored conversation once: its own tab, the blank one, or a new one", () => {
    let state = openConversation(initialTabs(), "c-1");
    expect(state.tabs).toHaveLength(1);              // filled the blank tab
    state = openConversation(state, "c-2");
    expect(state.tabs.map((t) => t.conversationId)).toEqual(["c-1", "c-2"]);
    const again = openConversation(state, "c-1");
    expect(again.tabs).toHaveLength(2);
    expect(again.active).toBe(state.tabs[0].key);
  });

  it("hands the right-hand neighbour the floor when the active tab closes", () => {
    let state = openConversation(initialTabs(), "c-1");
    state = openConversation(state, "c-2");
    state = openConversation(state, "c-3");
    const [a, b, c] = state.tabs.map((t) => t.key);
    expect(closeTab({ ...state, active: b }, b).active).toBe(c);
    expect(closeTab({ ...state, active: c }, c).active).toBe(b);
    expect(closeTab({ ...state, active: a }, c).active).toBe(a);
  });

  it("stops at the cap", () => {
    let state = initialTabs();
    for (let i = 0; i < MAX_TABS + 3; i += 1) state = openConversation(state, `c-${i}`);
    expect(state.tabs).toHaveLength(MAX_TABS);
    expect(openBlank(state)).toEqual(state);
  });

  it("draws what was stored only when it is safe to", () => {
    expect(normalizeTabs(null).tabs).toHaveLength(1);
    expect(normalizeTabs({ tabs: "x" }).tabs).toHaveLength(1);
    const kept = normalizeTabs({ tabs: [{ key: "a", conversationId: 7, prompt: "q", extra: 1 }, { nope: true }], active: "gone" });
    expect(kept).toEqual({ tabs: [{ key: "a", conversationId: "", prompt: "q", ask: "", postId: "", docId: "", about: "" }], active: "a" });
  });

  it("names a tab by its conversation, else by its question", () => {
    const conversations = [{ id: "c-1", title: "Stopping Google Ads" }];
    expect(tabTitle({ conversationId: "c-1", prompt: "" }, conversations)).toBe("Stopping Google Ads");
    expect(tabTitle({ conversationId: "c-9", prompt: "why  did\ntrials fall" }, conversations)).toBe("why did trials fall");
    expect(tabTitle({ conversationId: "", prompt: "x".repeat(80) })).toHaveLength(48);
    expect(tabTitle({ conversationId: "", prompt: "" })).toBe("");
  });

  it("reads a tab's status from the live session first, then the stored run", () => {
    const tab = { conversationId: "c-1", prompt: "" };
    const conversations = [{ id: "c-1", run_status: "paused" }];
    expect(tabStatus(tab, { conversations })).toBe(TabStatus.NEEDS_YOU);
    expect(tabStatus(tab, { conversations: [{ id: "c-1", run_status: "failed" }] })).toBe(TabStatus.NEEDS_YOU);
    expect(tabStatus(tab, { conversations: [{ id: "c-1", run_status: "running" }] })).toBe(TabStatus.WORKING);
    expect(tabStatus(tab, { conversations: [{ id: "c-1", run_status: "completed" }] })).toBe(TabStatus.IDLE);
    // The mounted workspace knows this second's truth; the list is seconds old.
    expect(tabStatus(tab, { live: { working: true }, conversations })).toBe(TabStatus.WORKING);
    expect(tabStatus(tab, { live: { needsYou: true, working: true } })).toBe(TabStatus.NEEDS_YOU);
    expect(tabStatus({ conversationId: "", prompt: "" }, { conversations })).toBe(TabStatus.IDLE);
  });

  it("offers recent conversations that are not already open", () => {
    const state = openConversation(initialTabs(), "c-1");
    const conversations = [{ id: "c-1" }, { id: "c-2" }, { id: "c-3", status: "archived" }, { id: "c-4" }];
    expect(recentToOpen(state, conversations).map((c) => c.id)).toEqual(["c-2", "c-4"]);
    expect(recentToOpen(state, conversations, 1)).toHaveLength(1);
  });
});

describe("what a canvas frame holds", () => {
  it("is decided by the stored type, and left to the bytes when that says nothing", () => {
    expect(frameFormat({ content_type: "application/vnd.duct.artifact-run+json" })).toBe(FrameFormat.RUN);
    expect(frameFormat({ content_type: "text/html; charset=utf-8" })).toBe(FrameFormat.HTML);
    expect(frameFormat({ content_type: "text/markdown" })).toBe(FrameFormat.MARKDOWN);
    expect(frameFormat({ content_type: "" })).toBe(FrameFormat.OTHER);
    expect(frameFormat(null)).toBe(FrameFormat.OTHER);
  });

  // The row the site-audit skill stores for a canvas chat, as the list gives
  // it (backend service/artifact_store.py: the audit's adapter and kind).
  const audit = (version) => ({ agent_type: "insights", kind: "report", content_type: "application/vnd.duct.report+json", has_content: false, version });

  it("knows the SEO audit's report by its stored type, never by its kind alone", () => {
    expect(frameFormat(audit(1))).toBe(FrameFormat.AUDIT);
    // An audit written as a page is HTML bytes, and drawn as one.
    expect(frameFormat({ kind: "report", content_type: "text/html" })).toBe(FrameFormat.HTML);
    // A file is a file whatever it holds (lib/filePreview.js).
    expect(frameFormat({ kind: "file", content_type: "application/vnd.duct.report+json" })).toBe(FrameFormat.FILE);
  });

  it("draws the brief in memory until a stored one of that version is listed", () => {
    const run = { content_type: "application/vnd.duct.artifact-run+json", version: 5 };
    const brief = (version) => ({ content_type: "text/markdown", version });
    expect(liveCovered([], null)).toBe(true);
    expect(liveCovered([], { version: 1 })).toBe(false);
    // A report's version says nothing about the brief.
    expect(liveCovered([run], { version: 1 })).toBe(false);
    expect(liveCovered([run, brief(1)], { version: 2 })).toBe(false);
    expect(liveCovered([run, brief(2)], { version: 2 })).toBe(true);
    // Nor does an audit's: a second audit beside a first brief hid the brief.
    expect(liveCovered([audit(2)], { version: 1 })).toBe(false);
    expect(liveCovered([audit(2), brief(1)], { version: 1 })).toBe(true);
  });
});

describe("a tab opened from another screen", () => {
  const read = (href) => fromCanvasHref(new URLSearchParams(href.split("?")[1] || ""));

  it("carries the words and the post, and a plain visit carries nothing", () => {
    expect(read(canvasHref({ ask: "Write a LinkedIn post about ", postId: "p1" }))).toEqual({ ask: "Write a LinkedIn post about ", postId: "p1", docId: "" });
    expect(read(canvasHref({ docId: "d1" }))).toEqual({ ask: "", postId: "", docId: "d1" });
    expect(read(canvasHref())).toBe(null);
  });

  describe("a question sent on Home", () => {
    const real = globalThis.sessionStorage;
    afterEach(() => { globalThis.sessionStorage = real; });
    const stubStorage = () => {
      const kept = new Map();
      globalThis.sessionStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
    };

    it("crosses outside the address, and is taken once", () => {
      stubStorage();
      // Nothing in the address says "start": no link somebody pastes can run one.
      expect(sendToCanvas("  What did we spend in May?  ")).toBe("/canvas");
      expect(takeSent()).toBe("What did we spend in May?");
      // A reload, or the way back, finds nothing to ask again.
      expect(takeSent()).toBe("");
      expect(sendToCanvas("   ")).toBe("/canvas");
      expect(takeSent()).toBe("");
    });

    it("arrives typed, to send, where the browser keeps nothing", () => {
      globalThis.sessionStorage = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} };
      expect(read(sendToCanvas("What did we spend in May?"))).toEqual({ ask: "What did we spend in May?", postId: "", docId: "" });
      expect(takeSent()).toBe("");
    });
  });

  it("runs a question sent on Home at once, and the same one again as a second run", () => {
    const ask = "What did we spend in May?";
    let state = openRequest(initialTabs(), { ask, start: true });
    // The blank tab becomes the session: nothing waits to be pressed.
    expect(state.tabs).toHaveLength(1);
    expect(isBlank(activeTab(state))).toBe(false);
    expect(tabSession(activeTab(state))).toEqual({ conversationId: "", initialPrompt: ask });
    const first = state.active;
    // Home's box used to reopen the earlier chat for the same words.
    state = openRequest(state, { ask, start: true });
    expect(state.tabs).toHaveLength(2);
    expect(state.active).not.toBe(first);
    // The same words typed for them by a button still wait in a tab of their own.
    state = openRequest(state, { ask });
    expect(state.tabs).toHaveLength(3);
    expect(isBlank(activeTab(state))).toBe(true);
  });

  it("makes room for a sent question when the row is full", () => {
    let state = initialTabs();
    for (let i = 0; i < MAX_TABS; i += 1) state = openConversation(state, `c-${i}`);
    const next = openRequest(state, { ask: "What did we spend in May?", start: true });
    expect(next.tabs).toHaveLength(MAX_TABS);
    expect(activeTab(next).prompt).toBe("What did we spend in May?");
  });

  it("opens a thread from Home in its tab, with the document that was pressed", () => {
    expect(canvasThreadHref("c-1")).toBe("/canvas?c=c-1");
    expect(canvasThreadHref("c-1", "a-9")).toBe("/canvas?c=c-1&a=a-9");
  });

  it("waits with the words typed, and has asked nothing", () => {
    const state = openRequest(initialTabs(), { ask: "Plan our posts." });
    expect(state.tabs).toHaveLength(1);
    expect(isBlank(state.tabs[0])).toBe(true);
    expect(tabTitle(state.tabs[0])).toBe("Plan our posts.");
    // Pressed twice before Start, it is the same tab; a new session is another.
    expect(openRequest(state, { ask: "Plan our posts." }).tabs).toHaveLength(1);
    expect(openBlank(state).tabs).toHaveLength(2);
  });

  it("is a new session once the first has started, and the same tab for the same post", () => {
    let state = openRequest(initialTabs(), { ask: "Plan our posts." });
    state = startTab(state, state.active, "Plan our posts.");
    state = openRequest(state, { ask: "Plan our posts." });
    expect(state.tabs).toHaveLength(2);
    state = openRequest(state, { postId: "p1" });
    const onPost = state.active;
    state = nameTab(state, "p1", "Split every invoice");
    expect(tabTitle(state.tabs.at(-1))).toBe("Split every invoice");
    state = startTab(state, onPost, "Shorter.");
    expect(openRequest(openBlank(state), { postId: "p1" }).active).toBe(onPost);
  });

  it("still opens when the row is full, over the oldest tab behind it", () => {
    let state = initialTabs();
    for (let i = 0; i < MAX_TABS; i += 1) state = openConversation(state, `c-${i}`);
    const next = openRequest(state, { ask: "Plan our posts." });
    expect(next.tabs).toHaveLength(MAX_TABS);
    expect(next.tabs.map((t) => t.conversationId)).not.toContain("c-0");
    expect(next.tabs.at(-1).key).toBe(next.active);
  });
});


describe("where /canvas lands", () => {
  it("is the home for a bare address, the thread for ?c=, and keeps the tabs", () => {
    let state = initialTabs();
    state = startTab(state, state.active, "Where is Duct with its organic growth?");
    state = adoptConversation(state, state.active, "c-1");
    const home = landOn(state, "");
    expect(isBlank(activeTab(home))).toBe(true);
    expect(home.tabs.some((t) => t.conversationId === "c-1")).toBe(true);
    expect(activeTab(landOn(home, "c-1")).conversationId).toBe("c-1");
  });
});
