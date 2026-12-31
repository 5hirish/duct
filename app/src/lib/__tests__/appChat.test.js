// The chat beside an app (#981): what a hand-off can do, what opens a
// session, and when the app is told the project changed.
import { describe, expect, it } from "vitest";
import { Phase } from "../agentPhase.js";
import { APP_CHAT_SCREEN, chatBody, isWorking, turnEnded, typed, wordsOf } from "../appChat.js";
import { answered, askDuctTool, REFUSAL } from "../appHost.js";

const PROJECT = "11111111-1111-4111-8111-111111111111";
const APP = "22222222-2222-4222-8222-222222222222";
const CHAT = "33333333-3333-4333-8333-333333333333";
const preferences = { tier: "" };

describe("a request an app hands over", () => {
  // The page's whole answer to `ask_duct`: the request becomes the box's next draft.
  const page = () => {
    const state = { asked: null, sent: [] };
    return { state, ask: (text) => { state.asked = typed(state.asked, text); } };
  };

  it("is refused when nobody pressed anything, and the chat is not touched", async () => {
    const { state, ask } = page();
    const tool = askDuctTool({ open: ask, activation: () => ({ isActive: false }) });
    const said = await tool({ text: "Draft a new LinkedIn post." });
    expect(said.isError).toBe(true);
    expect(said.structuredContent.code).toBe(REFUSAL.needsClick);
    expect(state).toEqual({ asked: null, sent: [] });
  });

  it("with a press is typed, and nothing is sent", async () => {
    const { state, ask } = page();
    const tool = askDuctTool({ open: ask, activation: () => ({ isActive: true }) });
    expect(await tool({ text: "  Draft a new LinkedIn post.  " })).toEqual(answered({ opened: true }));
    expect(state.asked).toEqual({ n: 1, text: "Draft a new LinkedIn post.", key: "ask-1" });
    expect(state.sent).toEqual([]);
  });

  it("is typed again under a new key each time, so the same words can be handed over twice", () => {
    const first = typed(null, "Plan the next two weeks.");
    const second = typed(first, "Plan the next two weeks.");
    expect(second.key).not.toBe(first.key);
    // Never a key the session's own handed-back drafts use: those are numbers.
    expect(typeof first.key).toBe("string");
  });

  it("answers the draft and nothing a caller could send with", () => {
    expect(Object.keys(typed(null, "x")).sort()).toEqual(["key", "n", "text"]);
  });
});

describe("what a session is opened with", () => {
  it("is nothing until there is a conversation or a first message: opening the chat runs nothing", () => {
    expect(chatBody({ projectId: PROJECT, appId: APP, preferences })).toBeNull();
    expect(chatBody({ projectId: "", appId: APP, first: "Hi", preferences })).toBeNull();
  });

  it("creates a conversation with the first message, as the canvas agent, told which app", () => {
    expect(chatBody({ projectId: PROJECT, appId: APP, first: "Make the top draft shorter", preferences })).toEqual({
      project_id: PROJECT, prompt: "Make the top draft shorter", user_preferences: preferences, screen: APP_CHAT_SCREEN, app_id: APP,
    });
  });

  it("reopens one with no prompt, so a reopening is never a new turn", () => {
    const body = chatBody({ projectId: PROJECT, appId: APP, conversationId: CHAT, first: "ignored", preferences });
    expect(body).toMatchObject({ conversation_id: CHAT, resume: true, prompt: "", app_id: APP, screen: APP_CHAT_SCREEN });
  });
});

describe("a first message", () => {
  it("is its words, whichever shape it was sent in", () => {
    expect(wordsOf("  Why 9:00?  ")).toBe("Why 9:00?");
    expect(wordsOf([{ type: "text", text: "Look at this" }, { type: "image", source: {} }])).toBe("Look at this");
    expect(wordsOf(null)).toBe("");
  });
});

describe("telling the app the project changed", () => {
  it("happens when a turn ends, and when Duct stops to ask", () => {
    expect(turnEnded(Phase.CHATTING, Phase.READY)).toBe(true);
    expect(turnEnded(Phase.PIPELINE, Phase.READY)).toBe(true);
    expect(turnEnded(Phase.PIPELINE, Phase.QUESTIONS)).toBe(true);
  });

  it("does not happen mid-turn, on a failure, or when nothing was running", () => {
    expect(turnEnded(Phase.PIPELINE, Phase.CHATTING)).toBe(false);
    expect(turnEnded(Phase.CHATTING, Phase.FAILED)).toBe(false);
    expect(turnEnded(Phase.READY, Phase.READY)).toBe(false);
    expect(turnEnded(Phase.QUESTIONS, Phase.READY)).toBe(false);
  });

  it("knows work a person could stop from a chat that is only open", () => {
    expect(isWorking(Phase.PIPELINE, false)).toBe(true);
    expect(isWorking(Phase.CHATTING, true)).toBe(true);
    expect(isWorking(Phase.CHATTING, false)).toBe(false);
    expect(isWorking(Phase.READY, false)).toBe(false);
  });
});
