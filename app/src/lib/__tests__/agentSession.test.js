import { describe, expect, it } from "vitest";
import { AgentEvent } from "../agentEvents";
import { Phase } from "../agentPhase";
import {
  Action,
  ErrorAction,
  Notice,
  PASSED_ON,
  Row,
  cardBehindAMessage,
  cardsPassedOn,
  errorAction,
  friendlyErrorMessage,
  initialAgentState,
  isPauseEvent,
  reduceAgentSession,
  replayEvents,
} from "../agentSession";
import { StepStatus } from "../agentSteps";
import { mapEventsToMessages } from "../agentHistory";
import audit from "../__fixtures__/audit-run.json";
import content from "../__fixtures__/content-plan.json";
import insights from "../__fixtures__/insights-pause.json";

// A fixture is a recorded stream with two kinds of user action spliced in:
// {"__send__": text} is the user typing, {"__answer__": answers} is the user
// answering the card on screen. Replaying one through the reducer and noting
// the phase after every frame is the whole test — the sequence is the
// contract every workspace renders against.
function drive(frames, state = initialAgentState) {
  const phases = [];
  let s = state;
  for (const frame of frames) {
    if (frame.__send__ !== undefined) {
      s = reduceAgentSession(s, { type: Action.USER_SENT, text: frame.__send__ });
    } else if (frame.__answer__ !== undefined) {
      s = reduceAgentSession(s, { type: Action.ANSWER_SENT, pause: s.pauses[0] });
    } else {
      s = reduceAgentSession(s, { type: Action.EVENT, event: frame });
    }
    phases.push(s.phase);
  }
  return { state: s, phases };
}

const distinct = (phases) => phases.filter((p, i) => p !== phases[i - 1]);

describe("an insights run that pauses on a question", () => {
  const { state, phases } = drive(insights);

  it("moves starting → working → waiting → working → ready → chatting → ready", () => {
    expect(distinct(phases)).toEqual([
      Phase.PIPELINE,
      Phase.QUESTIONS,
      Phase.PIPELINE,
      Phase.READY,
      Phase.CHATTING,
      Phase.READY,
    ]);
  });

  it("keeps one card when the same pause is replayed", () => {
    const parked = drive(insights.slice(0, 11)).state;
    expect(parked.pauses).toHaveLength(1);
    expect(parked.pauses[0].interrupt_id).toBe("int_a1");
    expect(parked.phase).toBe(Phase.QUESTIONS);
  });

  it("does not let MESSAGE_STOP clear a pause that arrived just before it", () => {
    const afterStop = drive(insights.slice(0, 10)).state;
    expect(afterStop.phase).toBe(Phase.QUESTIONS);
    // The bubble with the sentence that introduced the question is closed.
    expect(afterStop.messages.at(-1)).toMatchObject({ role: Row.ASSISTANT, streaming: false });
  });

  it("carries PIPELINE_STARTED's payload for the workspace", () => {
    expect(state.started).toMatchObject({ autonomy: "ask", autonomy_configured: "assisted" });
  });

  it("puts the change set after the sentence that proposed it, and closes the bubble first", () => {
    const rows = state.messages.map((m) => m.role);
    const card = rows.indexOf(Row.CHANGE_SET_CARD);
    expect(card).toBeGreaterThan(0);
    expect(state.messages[card - 1]).toMatchObject({ role: Row.ASSISTANT, streaming: false });
    // The prose after the card is a new bubble, not appended to the old one.
    expect(state.messages[card + 1]).toMatchObject({ role: Row.ASSISTANT, text: " I proposed two changes above." });
  });

  it("collapses the per-pull steps onto one row that ends successful", () => {
    const collect = state.steps.filter((s) => s.step_id === "collect_source_data");
    expect(collect).toHaveLength(1);
    expect(collect[0].status).toBe(StepStatus.SUCCESS);
  });

  it("renders a recalled memory as a transcript row", () => {
    expect(state.messages[0]).toMatchObject({ role: Row.MEMORY_RECALL });
  });

  it("merges thinking onto the turn it belongs to", () => {
    const turn = state.messages.find((m) => m.role === Row.ASSISTANT && m.thinking);
    expect(turn.thinking).toBe("The user asked about CPA; I should confirm the goal first.");
  });
});

describe("a message typed while a card waits", () => {
  const card = { event: AgentEvent.CONNECTION_REQUIRED, interrupt_id: "card", connector_id: "gsc" };
  const pick = { event: AgentEvent.ACCOUNT_SELECTION_REQUIRED, interrupt_id: "pick", connector_id: "ga4" };
  const ask = { event: AgentEvent.QUESTIONS_REQUIRED, interrupt_id: "ask", questions: [{ question: "Which site?" }] };

  it("passes on every card, a question included: the message wins", () => {
    // A comment once sat "queued" behind a question that only a click could end.
    expect(cardsPassedOn([card, pick, ask], { skipped: ["card", "pick", "ask"] })).toEqual([card, pick, ask]);
    expect(cardsPassedOn([card, pick], { status: "queued" })).toEqual([]);
    expect(cardsPassedOn(undefined, { skipped: ["card"] })).toEqual([]);
  });

  it("settles each card in the transcript, where it was asked, as written past", () => {
    const parked = [card, ask].reduce((state, event) => reduceAgentSession(state, { type: Action.EVENT, event }), initialAgentState);
    const one = reduceAgentSession(parked, { type: Action.ANSWER_SENT, pause: card, answers: PASSED_ON, at: 1 });
    const both = reduceAgentSession(one, { type: Action.ANSWER_SENT, pause: ask, answers: PASSED_ON, at: 1 });
    expect(both.pauses).toEqual([]);
    expect(both.messages.at(-1)).toMatchObject({ role: Row.PAUSE_ANSWER, pause: ask, answers: { skipped: true, wrote_instead: true } });
  });

  it("passes on a card raised while a message of theirs is still unread", () => {
    // Sent while the agent worked: queued for its next model call.
    const working = { ...initialAgentState, phase: Phase.CHATTING };
    const sent = reduceAgentSession(working, { type: Action.USER_SENT, text: "Use the pricing page", clientId: "m1" });
    const parked = reduceAgentSession(sent, { type: Action.EVENT, event: ask });
    expect(cardBehindAMessage(parked)).toBe(parked.pauses[0]);

    // Read before the card came up: the card waits for its click.
    const read = reduceAgentSession(sent, { type: Action.EVENT, event: { event: AgentEvent.USER_INPUT_CONSUMED, client_message_id: "m1" } });
    expect(cardBehindAMessage(reduceAgentSession(read, { type: Action.EVENT, event: ask }))).toBeNull();

    // A card re-raised on a reopened thread has nothing typed behind it.
    expect(cardBehindAMessage(reduceAgentSession(sent, { type: Action.EVENT, event: { ...ask, replay: true } }))).toBeNull();
  });
});

describe("a content plan run", () => {
  const { state, phases } = drive(content);

  it("goes working → ready → chatting → ready", () => {
    expect(distinct(phases)).toEqual([Phase.PIPELINE, Phase.READY, Phase.CHATTING, Phase.READY]);
  });

  it("finishes every step by the time the run is ready", () => {
    expect(state.steps.every((s) => s.status === StepStatus.SUCCESS)).toBe(true);
    expect(state.steps.map((s) => s.step_id)).toEqual([
      "load_project",
      "enriching",
      "dispatch_subagent:research_pillar",
    ]);
  });

  it("leaves the agent-specific payloads to the workspace", () => {
    // The reducer knows nothing about plans or posts; it must not swallow them
    // into the transcript either.
    expect(state.messages.some((m) => m.payload)).toBe(false);
  });

  it("clears typing on the first token of a reply", () => {
    const sent = drive(content.slice(0, 14)).state;
    expect(sent.isAgentTyping).toBe(true);
    const replied = drive(content.slice(0, 15)).state;
    expect(replied.isAgentTyping).toBe(false);
    expect(replied.messages.at(-1)).toMatchObject({ role: Row.ASSISTANT, streaming: true });
  });
});

describe("an audit run", () => {
  const { state, phases } = drive(audit);

  it("goes working → ready → chatting → ready → chatting → ready", () => {
    expect(distinct(phases)).toEqual([
      Phase.PIPELINE,
      Phase.READY,
      Phase.CHATTING,
      Phase.READY,
      Phase.CHATTING,
      Phase.READY,
    ]);
  });

  it("keeps a step's payload when a later STEP_STARTED carries none", () => {
    const crawl = state.steps.find((s) => s.step_id === "crawl_pages");
    expect(crawl.payload).toEqual({ done: 1, total: 9 });
  });

  it("turns a turn failure into a transcript row, not the failed phase", () => {
    const afterFailure = drive(audit.slice(0, 15)).state;
    expect(afterFailure.messages.at(-1)).toMatchObject({ role: Row.SEND_ERROR, text: expect.stringMatching(/rephrasing/) });
    expect(afterFailure.phase).toBe(Phase.READY);
    expect(afterFailure.error).toBe("");
    // The next message the user sends supersedes the failure row.
    expect(state.messages.some((m) => m.role === Row.SEND_ERROR)).toBe(false);
  });

  it("merges several memory writes into one line", () => {
    const notes = state.messages.filter((m) => m.role === Row.MEMORY_NOTE);
    expect(notes).toHaveLength(1);
    expect(notes[0].memories.map((m) => m.title)).toEqual(["Homepage title is 71 chars", "Blog has no sitemap"]);
  });

  it("renders a complete AGENT_MESSAGE as its own bubble", () => {
    expect(state.messages.at(-1)).toEqual({
      role: Row.ASSISTANT,
      text: "The title runs past 60 characters and gets truncated in results.",
    });
  });
});

describe("a tool call the reader is allowed to watch", () => {
  const running = {
    event: AgentEvent.TOOL_ACTIVITY,
    activity_id: "call-1",
    kind: "data",
    tool: "FetchData",
    status: StepStatus.RUNNING,
    title: "ga4_landing_pages",
    source: "ga4",
    meta: {},
  };
  const finished = { ...running, status: StepStatus.SUCCESS, meta: { rows: 842 } };

  it("is one row, updated in place, not two", () => {
    const { state } = drive([running, finished]);
    const rows = state.messages.filter((m) => m.role === Row.ACTIVITY);
    expect(rows).toHaveLength(1);
    expect(rows[0].activity).toMatchObject({ status: StepStatus.SUCCESS, meta: { rows: 842 } });
  });

  it("lands after the sentence that introduced it, not inside it", () => {
    const { state } = drive([
      { event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "Let me read your analytics." },
      running,
      { event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "Traffic is flat." },
    ]);
    expect(state.messages.map((m) => m.role)).toEqual([Row.ASSISTANT, Row.ACTIVITY, Row.ASSISTANT]);
  });

  it("ignores a kind this build cannot draw", () => {
    const { state } = drive([{ ...running, kind: "hologram" }]);
    expect(state.messages).toHaveLength(0);
  });
});

describe("dividers and the thinking clock", () => {
  const started = (model, label) => ({ event: AgentEvent.PIPELINE_STARTED, status: "running", model, model_label: label });

  it("draws a divider when a run starts on a different model, and not on the first", () => {
    const first = drive([started("claude-sonnet-5-5", "Claude Sonnet 5.5")]);
    expect(first.state.model).toBe("claude-sonnet-5-5");
    expect(first.state.messages.filter((m) => m.role === Row.NOTICE)).toHaveLength(0);

    const second = drive([started("gpt-6.1-sol", "GPT-6.1 Sol")], first.state);
    const notices = second.state.messages.filter((m) => m.role === Row.NOTICE);
    expect(notices).toEqual([{ role: Row.NOTICE, kind: Notice.MODEL, label: "GPT-6.1 Sol", model: "gpt-6.1-sol", from: "claude-sonnet-5-5" }]);
  });

  it("draws the same divider when the dial moves mid-chat, and none when only the effort did", () => {
    const changed = (model, label, more = {}) => ({ event: AgentEvent.MODEL_CHANGED, model, model_label: label, ...more });
    const open = drive([{ ...started("claude-opus-5-5", "Claude Opus 5.5"), autonomy: "auto", autonomy_configured: "auto" }]).state;

    const effort = drive([changed("claude-opus-5-5", "Claude Opus 5.5")], open).state;
    expect(effort.messages.filter((m) => m.role === Row.NOTICE)).toHaveLength(0);

    const moved = drive([changed("gemini-3.8-flash", "Gemini 3.8 Flash", { autonomy: "assisted", autonomy_configured: "auto" })], open).state;
    expect(moved.messages.at(-1)).toEqual({ role: Row.NOTICE, kind: Notice.MODEL, label: "Gemini 3.8 Flash", model: "gemini-3.8-flash", from: "claude-opus-5-5" });
    expect(moved.started).toMatchObject({ autonomy: "assisted", autonomy_configured: "auto" });
    expect(moved.phase).toBe(open.phase);
  });

  it("says once when the ChatGPT plan answers on another model than the one picked", () => {
    const onGo = { ...started("gpt-6-luna", "GPT-6 Luna"), requested_model: "gpt-6.1-sol", requested_label: "GPT-6.1 Sol", plan: "go" };
    const first = drive([onGo]);
    const said = first.state.messages.filter((m) => m.kind === Notice.PLAN);
    expect(said).toEqual([{ role: Row.NOTICE, kind: Notice.PLAN, label: "GPT-6 Luna", requested: "GPT-6.1 Sol", plan: "go" }]);

    const again = drive([onGo], first.state);
    expect(again.state.messages.filter((m) => m.kind === Notice.PLAN)).toHaveLength(1);
  });

  it("a compaction learns what it freed from the next call on the thread", () => {
    const { state } = drive([
      { event: AgentEvent.TOKEN_USAGE, input_tokens: 180_000, output_tokens: 500, scope: "thread" },
      { event: AgentEvent.CONTEXT_COMPACTING },
      { event: AgentEvent.CONTEXT_COMPACTED },
      // A sub-agent's call is not the thread's size and must not fill it.
      { event: AgentEvent.TOKEN_USAGE, input_tokens: 9_000, output_tokens: 100, scope: "subagent" },
      { event: AgentEvent.TOKEN_USAGE, input_tokens: 42_000, output_tokens: 300, scope: "thread" },
    ]);
    const [notice] = state.messages.filter((m) => m.role === Row.NOTICE);
    expect(notice).toMatchObject({ kind: Notice.COMPACTED, before: 180_000, after: 42_000, summary: "" });
  });

  it("keeps the summary a compaction sends, so the divider can show what survived", () => {
    const { state } = drive([{ event: AgentEvent.CONTEXT_COMPACTED, summary: "Sessions fell 12%." }]);
    expect(state.messages.at(-1)).toMatchObject({ kind: Notice.COMPACTED, summary: "Sessions fell 12%." });
  });

  it("every bubble carries when it began, on this client's clock", () => {
    let s = reduceAgentSession(initialAgentState, {
      type: Action.USER_SENT, text: "see attached", at: 5000,
      attachments: [{ name: "deck.pdf", mediaType: "application/pdf", kind: "pdf" }],
    });
    expect(s.messages[0]).toMatchObject({ role: Row.USER, at: 5000, attachments: [{ name: "deck.pdf" }] });
    s = reduceAgentSession(s, { type: Action.EVENT, event: { event: AgentEvent.THINKING_CHUNK, text: "hm" }, at: 6000 });
    s = reduceAgentSession(s, { type: Action.EVENT, event: { event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "Yes." }, at: 7000 });
    // The row began with its first reasoning token, not its first word.
    expect(s.messages[1]).toMatchObject({ role: Row.ASSISTANT, at: 6000, text: "Yes." });
  });

  it("times reasoning from its first token to the first word of prose", () => {
    let s = initialAgentState;
    const at = (event, ms) => (s = reduceAgentSession(s, { type: Action.EVENT, event, at: ms }));
    at({ event: AgentEvent.THINKING_CHUNK, text: "Let me" }, 1000);
    at({ event: AgentEvent.THINKING_CHUNK, text: " check." }, 3000);
    at({ event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "Traffic is flat." }, 7000);
    const [row] = s.messages;
    expect(row.thinkingStartedAt).toBe(1000);
    expect(row.thinkingEndedAt).toBe(7000);
  });

  it("stops the clock at the end of a turn that never spoke", () => {
    let s = initialAgentState;
    s = reduceAgentSession(s, { type: Action.EVENT, event: { event: AgentEvent.THINKING_CHUNK, text: "hm" }, at: 1000 });
    s = reduceAgentSession(s, { type: Action.EVENT, event: { event: AgentEvent.MESSAGE_STOP }, at: 4000 });
    expect(s.messages[0].thinkingEndedAt).toBe(4000);
  });

  // On 2026-12-15 a report landed with no row before it, and "Thinking" went
  // on counting above it for minutes after a 20 s turn had ended.
  it.each([
    ["a report's card", { type: Action.EVENT, event: { event: AgentEvent.ARTIFACT_UPDATED, artifact: { id: "a1" } } }],
    ["a memory note", { type: Action.EVENT, event: { event: AgentEvent.MEMORY_WRITTEN, memory: { id: "m1" } } }],
    ["a recalled memory", { type: Action.EVENT, event: { event: AgentEvent.MEMORY_RECALLED, memories: [{ id: "m1" }] } }],
    ["a tool's row", { type: Action.EVENT, event: { event: AgentEvent.TOOL_ACTIVITY, activity_id: "t1", kind: "data", status: "running" } }],
    ["a message sent meanwhile", { type: Action.USER_SENT, text: "and Bing?" }],
  ])("stops the clock when %s lands under the reasoning", (_, action) => {
    let s = { ...initialAgentState, phase: Phase.CHATTING };
    const at = (event, ms) => (s = reduceAgentSession(s, { type: Action.EVENT, event, at: ms }));
    at({ event: AgentEvent.THINKING_CHUNK, text: "One table will do." }, 1000);
    s = reduceAgentSession(s, { ...action, at: 5000 });
    expect(s.messages).toHaveLength(2);
    expect(s.messages[0]).toMatchObject({ streaming: false, thinkingStartedAt: 1000, thinkingEndedAt: 5000 });
    at({ event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "It is on the board." }, 6000);
    at({ event: AgentEvent.MESSAGE_STOP }, 7000);
    expect(s.messages.filter((m) => m.streaming)).toEqual([]);
  });
});

describe("answering a pause", () => {
  const pause = { event: AgentEvent.QUESTIONS_REQUIRED, questions: [], interrupt_id: "i1" };
  const parked = replayEvents([{ event: AgentEvent.PIPELINE_STARTED }, pause]);

  it("returns to the pipeline when the run has not opened yet", () => {
    const s = reduceAgentSession(parked, { type: Action.ANSWER_SENT, pause });
    expect(s.phase).toBe(Phase.PIPELINE);
    expect(s.pauses).toEqual([]);
    expect(s.isAgentTyping).toBe(false);
  });

  it("returns to a chat turn once the run has opened", () => {
    const opened = replayEvents([{ event: AgentEvent.PIPELINE_FINISHED }, pause], parked);
    const s = reduceAgentSession(opened, { type: Action.ANSWER_SENT, pause });
    expect(s.phase).toBe(Phase.CHATTING);
    expect(s.isAgentTyping).toBe(true);
  });

  it("shows the next card when two pauses are pending", () => {
    const second = { event: AgentEvent.ACCOUNT_SELECTION_REQUIRED, candidates: [], interrupt_id: "i2" };
    const two = replayEvents([second], parked);
    expect(two.pauses).toHaveLength(2);
    const s = reduceAgentSession(two, { type: Action.ANSWER_SENT, pause });
    expect(s.pauses).toEqual([second]);
    expect(s.phase).toBe(Phase.QUESTIONS);
  });

  it("parks on a connected tool's approval like any other pause", () => {
    const approval = {
      event: AgentEvent.TOOL_APPROVAL_REQUIRED,
      interrupt_id: "i3",
      server: "notion",
      tool: "create_page",
      arguments: "{}",
    };
    const s = replayEvents([{ event: AgentEvent.PIPELINE_STARTED }, approval]);
    expect(s.phase).toBe(Phase.QUESTIONS);
    expect(s.pauses).toEqual([approval]);
    expect(isPauseEvent(approval)).toBe(true);
  });

  it("puts the card back when the answer could not be sent", () => {
    const sent = reduceAgentSession(parked, { type: Action.ANSWER_SENT, pause });
    const s = reduceAgentSession(sent, { type: Action.ANSWER_FAILED, pause, error: "offline" });
    expect(s.pauses).toEqual([pause]);
    expect(s.phase).toBe(Phase.QUESTIONS);
    expect(s.messages.at(-1)).toMatchObject({ role: Row.SEND_ERROR });
  });

  it("keeps the answered card in the transcript, with what was chosen", () => {
    const answers = { "Which goal?": "Signups" };
    const s = reduceAgentSession(parked, { type: Action.ANSWER_SENT, pause, answers, at: 5000 });
    expect(s.pauses).toEqual([]);
    expect(s.messages.at(-1)).toEqual({ role: Row.PAUSE_ANSWER, pause, answers, at: 5000 });
  });

  it("keeps a skip too: an empty answer is still an answer", () => {
    const s = reduceAgentSession(parked, { type: Action.ANSWER_SENT, pause, answers: {} });
    expect(s.messages.at(-1)).toMatchObject({ role: Row.PAUSE_ANSWER, answers: {} });
  });

  it("takes the answered row back out when the answer could not be sent", () => {
    const sent = reduceAgentSession(parked, { type: Action.ANSWER_SENT, pause, answers: { q: "a" } });
    const s = reduceAgentSession(sent, { type: Action.ANSWER_FAILED, pause, error: "offline" });
    expect(s.pauses).toEqual([pause]);
    expect(s.messages.some((m) => m.role === Row.PAUSE_ANSWER)).toBe(false);
    expect(s.messages.at(-1)).toMatchObject({ role: Row.SEND_ERROR });
  });

  it("stays waiting if PIPELINE_FINISHED lands while a card is up", () => {
    const s = replayEvents([{ event: AgentEvent.PIPELINE_FINISHED }], parked);
    expect(s.phase).toBe(Phase.QUESTIONS);
    expect(s.opened).toBe(true);
  });

  it("treats pauses without ids as one per kind", () => {
    const a = { event: AgentEvent.CONNECTION_REQUIRED, connector_id: "ga4" };
    const b = { event: AgentEvent.CONNECTION_REQUIRED, connector_id: "ga4" };
    expect(replayEvents([a, b], parked).pauses).toHaveLength(2); // the id'd one plus one connection
  });
});

describe("the state endpoint's pauses", () => {
  it("park the session before any stream event arrives", () => {
    const s = reduceAgentSession(initialAgentState, {
      type: Action.PAUSES,
      pauses: [{ event: AgentEvent.QUESTIONS_REQUIRED, questions: [], interrupt_id: "x" }],
      todos: [{ content: "Pull", status: "completed" }],
    });
    expect(s.phase).toBe(Phase.QUESTIONS);
    expect(s.todos).toHaveLength(1);
  });
});

describe("sending", () => {
  it("drops a previous send error and opens a chat turn", () => {
    const s0 = reduceAgentSession(initialAgentState, { type: Action.SEND_FAILED, error: "x", content: "hi" });
    const s = reduceAgentSession(s0, { type: Action.USER_SENT, text: "hi again" });
    expect(s.messages).toHaveLength(1);
    expect(s.messages[0]).toMatchObject({ role: Row.USER, text: "hi again", queued: false });
    expect(s.phase).toBe(Phase.CHATTING);
    expect(s.suppressThinking).toBe(false);
  });

  it("hides thinking on a resumed thread until the user acts", () => {
    const s0 = reduceAgentSession(initialAgentState, { type: Action.HYDRATE, messages: [], suppressThinking: true });
    const s1 = reduceAgentSession(s0, { type: Action.EVENT, event: { event: AgentEvent.THINKING_CHUNK, text: "hmm" } });
    expect(s1.messages).toEqual([]);
    const s2 = reduceAgentSession(s1, { type: Action.USER_SENT, text: "go" });
    const s3 = reduceAgentSession(s2, { type: Action.EVENT, event: { event: AgentEvent.THINKING_CHUNK, text: "hmm" } });
    expect(s3.messages.at(-1)).toMatchObject({ thinking: "hmm" });
  });
});

describe("failure and reconnect", () => {
  it("maps a raw backend error to something a user can act on", () => {
    const s = replayEvents([{ event: AgentEvent.PIPELINE_FAILED, error: "RuntimeError: ANTHROPIC_API_KEY missing" }]);
    expect(s.phase).toBe(Phase.FAILED);
    expect(words(s.error)).toBe("The assistant isn't connected. Ask your admin to finish setup.");
  });

  it("stops typing while reconnecting", () => {
    const typing = reduceAgentSession(initialAgentState, { type: Action.USER_SENT, text: "x" });
    const s = reduceAgentSession(typing, { type: Action.RECONNECTING, value: true });
    expect(s.reconnecting).toBe(true);
    expect(s.isAgentTyping).toBe(false);
  });

  it("stop keeps a chat ready but fails an opening run", () => {
    expect(reduceAgentSession(initialAgentState, { type: Action.STOPPED, keepReady: false }).phase).toBe(Phase.FAILED);
    expect(reduceAgentSession(initialAgentState, { type: Action.STOPPED, keepReady: true }).phase).toBe(Phase.READY);
  });

  it("a stopped turn's late words are ignored, and the next turn is not", () => {
    const ev = (event, extra = {}) => ({ type: Action.EVENT, event: { event, ...extra } });
    let s = reduceAgentSession(initialAgentState, { type: Action.USER_SENT, text: "and mobile?" });
    s = reduceAgentSession(s, ev(AgentEvent.AGENT_MESSAGE_CHUNK, { text: "Mobile is" }));
    s = reduceAgentSession(s, { type: Action.STOPPED, keepReady: true, halt: true });
    s = reduceAgentSession(s, ev(AgentEvent.AGENT_MESSAGE_CHUNK, { text: " flat, and" }));  // already on the wire
    s = reduceAgentSession(s, { type: Action.USER_SENT, text: "just the top line" });
    expect(s.phase).toBe(Phase.CHATTING);
    s = reduceAgentSession(s, ev(AgentEvent.MESSAGE_STOP, { stopped: true }));
    expect(s.phase).toBe(Phase.CHATTING);  // the stop marker does not end the new turn
    s = reduceAgentSession(s, ev(AgentEvent.AGENT_MESSAGE_CHUNK, { text: "Signups are up." }));
    s = reduceAgentSession(s, ev(AgentEvent.MESSAGE_STOP));
    const said = s.messages.filter((m) => m.role === "assistant").map((m) => m.text);
    expect(said).toEqual(["Mobile is", "Signups are up."]);
    expect(s.phase).toBe(Phase.READY);
  });

  it("a stop that found nothing running lifts the halt", () => {
    let s = reduceAgentSession(initialAgentState, { type: Action.STOPPED, keepReady: true, halt: true });
    s = reduceAgentSession(s, { type: Action.UNHALT });
    s = reduceAgentSession(s, { type: Action.USER_SENT, text: "next" });
    s = reduceAgentSession(s, { type: Action.EVENT, event: { event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "Answer." } });
    expect(s.messages.at(-1).text).toBe("Answer.");
  });
});

describe("a model call retried part way", () => {
  it("takes back what the failed call said, so the answer is not doubled", () => {
    const s = replayEvents([
      { event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "Half an answer that " },
      { event: AgentEvent.MODEL_RETRYING, attempt: 1, max_attempts: 4, code: "network", retry_in: 1, discard_text: 20 },
      { event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "The whole answer." },
      { event: AgentEvent.MESSAGE_STOP },
    ]);
    const said = s.messages.filter((m) => m.role === "assistant").map((m) => m.text);
    expect(said).toEqual(["The whole answer."]);
  });
});

// What the reducer stores is a `msg` descriptor for Duct's own sentences (the
// stub returns { id, message }) and a plain string for a provider's; the
// component renders either with errorText. The tests read the words.
const words = (v) => (v && typeof v === "object" ? v.message : v);

describe("friendlyErrorMessage", () => {
  it.each([
    ["", "The run stopped without saying why. Try again."],
    ["429 Too Many Requests", "We're hitting a rate limit — wait a minute and try again."],
    ["Read timed out", "That took longer than expected. Try again."],
    ["Traceback (most recent call last): line 12", "Something broke on our end. It's logged — try again in a moment."],
    ["That turn failed. Try rephrasing.", "That turn failed. Try rephrasing."],
  ])("%s", (raw, expected) => {
    expect(words(friendlyErrorMessage(raw))).toBe(expected);
  });

  it("a descriptor from the reducer or the hook passes through; a provider's sentence stays a string", () => {
    const ours = { id: "x", message: "Still connecting." };
    expect(friendlyErrorMessage(ours)).toBe(ours);
    expect(friendlyErrorMessage('Upstream said {"type":"error"}')).toBe('Upstream said {"type":"error"}');
  });
});

describe("typed failures", () => {
  it("a retry is status, not a failure, and the next token clears it", () => {
    const retrying = replayEvents([
      { event: AgentEvent.PIPELINE_STARTED },
      { event: AgentEvent.MODEL_RETRYING, attempt: 2, max_attempts: 4, code: "rate_limited" },
    ]);
    expect(retrying.retrying).toEqual({ attempt: 2, max: 4, code: "rate_limited", until: null });
    expect(retrying.phase).toBe(Phase.PIPELINE);
    expect(retrying.messages).toEqual([]);

    const streaming = replayEvents([{ event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "Back." }], retrying);
    expect(streaming.retrying).toBeNull();
  });

  it("a retry with a wait is anchored to the clock it arrived on, so the row can count down", () => {
    const at = 1_700_000_000_000;
    const s = replayEvents(
      [{ event: AgentEvent.MODEL_RETRYING, attempt: 1, max_attempts: 4, code: "rate_limited", retry_in: 7 }],
      initialAgentState,
      at,
    );
    expect(s.retrying.until).toBe(at + 7000);
  });

  it("a stored failure rehydrates as the row the live client showed", () => {
    const rows = mapEventsToMessages([
      { kind: "user", data: { content: "again" } },
      { kind: "failure", data: { code: "auth", retryable: false, error: "The model provider rejected the API key." } },
      { kind: "user", data: { content: "and again" } },
      { kind: "failure", data: { code: "cancelled", retryable: true, error: "Stopped." } },
    ]);
    expect(rows[1]).toMatchObject({ role: Row.SEND_ERROR, code: "auth", retryable: false });
    expect(words(rows[1].text)).toMatch(/Settings → Your AI/);
    expect(errorAction(rows[1].code)).toBe(ErrorAction.SETTINGS);
    expect(rows[3]).toMatchObject({ role: Row.NOTICE });
    expect(words(rows[3].text)).toMatch(/interrupted/);
  });

  it("a turn failure's code picks the copy and whether a retry is offered", () => {
    const ready = replayEvents([{ event: AgentEvent.PIPELINE_STARTED }, { event: AgentEvent.PIPELINE_FINISHED }]);
    const sent = reduceAgentSession(ready, { type: Action.USER_SENT, text: "again" });
    const failed = replayEvents(
      [{ event: AgentEvent.STEP_FAILED, status: "error", code: "auth", retryable: false, error: "The model provider rejected the API key." }],
      sent,
    );
    const row = failed.messages[failed.messages.length - 1];
    expect(row.role).toBe(Row.SEND_ERROR);
    expect(row.code).toBe("auth");
    expect(row.retryable).toBe(false);
    expect(words(row.text)).toMatch(/Settings → Your AI/);
    expect(failed.phase).toBe(Phase.READY);
  });

  it("a run failure carries its code into the FAILED phase", () => {
    const s = replayEvents([
      { event: AgentEvent.PIPELINE_STARTED },
      { event: AgentEvent.PIPELINE_FAILED, status: "error", code: "connector_expired", retryable: false, error: "x" },
    ]);
    expect(s.phase).toBe(Phase.FAILED);
    expect(s.errorCode).toBe("connector_expired");
    expect(s.errorRetryable).toBe(false);
    expect(errorAction(s.errorCode)).toBe(ErrorAction.CONNECTIONS);
    expect(words(s.error)).toMatch(/reconnecting/);
  });

  it("without a code the message text is still pattern matched", () => {
    expect(words(friendlyErrorMessage("429 Too Many Requests"))).toBe("We're hitting a rate limit — wait a minute and try again.");
    expect(words(friendlyErrorMessage("anything", "rate_limited"))).toMatch(/rate limiting/);
    expect(errorAction("")).toBe(ErrorAction.RETRY);
  });
});

describe("context and cost", () => {
  const bill = (input, output, extra = {}) => ({
    event: AgentEvent.TOKEN_USAGE, input_tokens: input, output_tokens: output, cache_read_tokens: 0,
    context_window: 200000, model: "claude-sonnet-5-5", scope: "thread", ...extra,
  });

  it("the gauge follows the thread's last call; the total counts every call", () => {
    const s = replayEvents([bill(40000, 500), bill(9000, 200, { scope: "subagent" }), bill(61000, 800)]);
    expect(s.usage.last).toMatchObject({ input: 61000, output: 800, window: 200000, model: "claude-sonnet-5-5" });
    // No bill carried a price, so the session's cost is unknown, not zero.
    expect(s.usage.total).toEqual({ input: 110000, output: 1500, cached: 0, calls: 3, cost: null });
  });

  it("cost rides with the tokens, and an unpriced model leaves it blank rather than zero", () => {
    const s = replayEvents([bill(40000, 500, { cost_usd: 0.085 }), bill(9000, 200, { scope: "subagent", cost_usd: 0.02 }), bill(1000, 10, { cost_usd: null })]);
    expect(s.usage.last.cost).toBeNull();
    expect(s.usage.total.cost).toBeCloseTo(0.105, 6);
    expect(replayEvents([bill(1000, 10, { cost_usd: null })]).usage.total.cost).toBeNull();
    const hydrated = reduceAgentSession(initialAgentState, {
      type: Action.PAUSES, pauses: [],
      usage: { last: { input_tokens: 1, output_tokens: 1, cost_usd: 0.01 }, total: { calls: 2, cost_usd: 0.3 }, context_window: 1, model: "m" },
    });
    expect(hydrated.usage.last.cost).toBe(0.01);
    expect(hydrated.usage.total.cost).toBe(0.3);
  });

  it("a card answered before the session's state arrives does not come back", () => {
    // The card is drawn from the thread's state, the person answers it, and
    // only then does the reattach's session snapshot (taken before the
    // answer) arrive, still listing it as pending.
    const card = { event: AgentEvent.QUESTIONS_REQUIRED, interrupt_id: "int_1", questions: [{ question: "Which goal?" }] };
    const shown = reduceAgentSession(initialAgentState, { type: Action.PAUSES, pauses: [card] });
    const answered = reduceAgentSession(shown, { type: Action.ANSWER_SENT, pause: card });
    const stale = reduceAgentSession(answered, { type: Action.PAUSES, pauses: [card] });
    expect(stale.pauses).toEqual([]);
    expect(stale.phase).not.toBe(Phase.QUESTIONS);
    // Nor does the resume's replay of it, when the answer got there first.
    const replayed = replayEvents([{ ...card, replay: true }], answered);
    expect(replayed.pauses).toEqual([]);
    // An answer that failed to send puts it back, and a fresh snapshot may too.
    const failed = reduceAgentSession(answered, { type: Action.ANSWER_FAILED, pause: card });
    expect(reduceAgentSession(failed, { type: Action.PAUSES, pauses: [card] }).pauses).toHaveLength(1);
  });

  it("a reattached session that sent nothing new still leaves Connecting", () => {
    const idle = reduceAgentSession(initialAgentState, { type: Action.ATTACHED, running: false });
    expect(idle.phase).toBe(Phase.READY);
    const opening = reduceAgentSession(initialAgentState, { type: Action.ATTACHED, running: true });
    expect(opening.phase).toBe(Phase.PIPELINE);
    // A follow-up in flight ends on its turn's stop, never on the run's finish.
    const followUp = reduceAgentSession(initialAgentState, { type: Action.ATTACHED, running: true, opened: true });
    expect(followUp.phase).toBe(Phase.CHATTING);
    expect(replayEvents([{ event: AgentEvent.MESSAGE_STOP }], followUp).phase).toBe(Phase.READY);
    // A frame that arrived first already said where the run is.
    const finished = replayEvents([{ event: AgentEvent.PIPELINE_STARTED }, { event: AgentEvent.PIPELINE_FINISHED }]);
    expect(reduceAgentSession(finished, { type: Action.ATTACHED, running: true }).phase).toBe(Phase.READY);
  });

  it("compaction is status while it runs, then a quiet note", () => {
    const during = replayEvents([{ event: AgentEvent.PIPELINE_STARTED }, { event: AgentEvent.CONTEXT_COMPACTING }]);
    expect(during.compacting).toBe(true);
    expect(during.phase).toBe(Phase.PIPELINE);
    const after = replayEvents([{ event: AgentEvent.CONTEXT_COMPACTED }], during);
    expect(after.compacting).toBe(false);
    expect(after.messages[after.messages.length - 1]).toMatchObject({ role: Row.NOTICE });
  });

  it("the gauge goes stale at compaction and is fresh again at the next call on the thread", () => {
    const before = replayEvents([bill(150000, 800)]);
    const summarised = replayEvents([bill(150000, 900, { scope: "compaction" }), { event: AgentEvent.CONTEXT_COMPACTED }], before);
    expect(summarised.usage.last).toMatchObject({ input: 150000, stale: true });
    expect(summarised.usage.total.calls).toBe(2);  // the summariser is on the bill
    const fresh = replayEvents([bill(30000, 100)], summarised);
    expect(fresh.usage.last).toMatchObject({ input: 30000 });
    expect(fresh.usage.last.stale).toBeUndefined();
  });

  it("a message that never reached the agent comes back to the composer", () => {
    const sent = reduceAgentSession(initialAgentState, {
      type: Action.USER_SENT, text: "why did signups drop?", clientId: "c1",
    });
    const failed = reduceAgentSession(sent, {
      type: Action.SEND_FAILED, error: "Failed to fetch", content: "why did signups drop?", clientId: "c1",
    });
    // Not left in the transcript looking sent.
    expect(failed.messages.some((m) => m.role === Row.USER)).toBe(false);
    // Back in the composer instead, on a fresh key so the box actually takes it.
    expect(failed.draft.text).toBe("why did signups drop?");
    expect(failed.draft.key).toBeGreaterThan(0);
    // And the error says the server was unreachable, not "Failed to fetch".
    const err = failed.messages[failed.messages.length - 1];
    expect(err.role).toBe(Row.SEND_ERROR);
    expect(words(err.text)).toMatch(/Couldn't reach the server/);
    expect(failed.isAgentTyping).toBe(false);
  });

  it("a failed image keeps its row, because a text box cannot hold it", () => {
    const sent = reduceAgentSession(initialAgentState, {
      type: Action.USER_SENT, text: "[image attached]", clientId: "c2",
    });
    const failed = reduceAgentSession(sent, {
      type: Action.SEND_FAILED, error: "Message failed: 500", content: { image_id: "img-1" }, clientId: "c2",
    });
    expect(failed.messages.some((m) => m.role === Row.USER)).toBe(true);
    expect(failed.draft).toBeNull();
    // The bubble keeps the payload so Retry has something to resend.
    const err = failed.messages[failed.messages.length - 1];
    expect(err.content).toEqual({ image_id: "img-1" });
    // A raw status code never reaches the user.
    expect(words(err.text)).not.toMatch(/500/);
  });

  it("a resumed thread reads its usage from the state route", () => {
    const s = reduceAgentSession(initialAgentState, {
      type: Action.PAUSES,
      pauses: [],
      usage: {
        last: { input_tokens: 52000, output_tokens: 700, cache_read_tokens: 30000 },
        total: { input_tokens: 120000, output_tokens: 3000, cache_read_tokens: 60000, calls: 4 },
        context_window: 200000,
        model_window: 1000000,
        model: "claude-sonnet-5-5",
      },
    });
    // Duct's budget and the model's own window, kept apart: the gauge once
    // called the 200k budget the "context window" of a 1M model.
    expect(s.usage.last).toEqual({ input: 52000, output: 700, cached: 30000, window: 200000, modelWindow: 1000000, model: "claude-sonnet-5-5", cost: null });
    expect(s.usage.total.calls).toBe(4);
    expect(s.phase).toBe(Phase.STARTING);
  });
});

describe("input while the agent is busy", () => {
  const working = replayEvents([{ event: AgentEvent.PIPELINE_STARTED }, { event: AgentEvent.STEP_STARTED, step_id: "collect_source_data" }]);

  it("is queued, not refused, and does not start a turn", () => {
    const s = reduceAgentSession(working, { type: Action.USER_SENT, text: "also mobile", clientId: "m1" });
    expect(s.phase).toBe(Phase.PIPELINE);
    expect(s.messages.at(-1)).toMatchObject({ role: Row.USER, text: "also mobile", clientId: "m1", queued: true });
  });

  it("is released by USER_INPUT_CONSUMED naming its id", () => {
    const sent = reduceAgentSession(working, { type: Action.USER_SENT, text: "also mobile", clientId: "m1" });
    const other = replayEvents([{ event: AgentEvent.USER_INPUT_CONSUMED, client_message_id: "zz" }], sent);
    expect(other.messages.at(-1).queued).toBe(true);
    const released = replayEvents([{ event: AgentEvent.USER_INPUT_CONSUMED, client_message_id: "m1" }], sent);
    expect(released.messages.at(-1).queued).toBe(false);
  });

  it("can be queued while parked on a card, and the card stays", () => {
    const parked = replayEvents([{ event: AgentEvent.QUESTIONS_REQUIRED, questions: [{ question: "Goal?" }], interrupt_id: "i1" }], working);
    const s = reduceAgentSession(parked, { type: Action.USER_SENT, text: "note for after", clientId: "m2" });
    expect(s.phase).toBe(Phase.QUESTIONS);
    expect(s.pauses).toHaveLength(1);
    expect(s.messages.at(-1).queued).toBe(true);
  });

  it("stopping hands a still-queued message back to the composer", () => {
    const sent = reduceAgentSession(working, { type: Action.USER_SENT, text: "also mobile", clientId: "m1" });
    const two = reduceAgentSession(sent, { type: Action.USER_SENT, text: "and tablets", clientId: "m2" });
    const stopped = reduceAgentSession(two, { type: Action.STOPPED, keepReady: true });
    expect(stopped.draft).toEqual({ text: "also mobile\n\nand tablets", key: 1 });
    expect(stopped.messages.some((m) => m.queued)).toBe(false);
    // One the model already took stays in the transcript.
    const consumed = replayEvents([{ event: AgentEvent.USER_INPUT_CONSUMED, client_message_id: "m1" }], two);
    const stoppedLater = reduceAgentSession(consumed, { type: Action.STOPPED, keepReady: true });
    expect(stoppedLater.draft.text).toBe("and tablets");
    expect(stoppedLater.messages.filter((m) => m.role === Row.USER).map((m) => m.text)).toEqual(["also mobile"]);
    // Nothing queued: nothing handed back.
    expect(reduceAgentSession(working, { type: Action.STOPPED, keepReady: true }).draft).toBeNull();
  });

  it("from READY it is an ordinary turn", () => {
    const ready = replayEvents([{ event: AgentEvent.PIPELINE_FINISHED }], working);
    const s = reduceAgentSession(ready, { type: Action.USER_SENT, text: "next", clientId: "m3" });
    expect(s.phase).toBe(Phase.CHATTING);
    expect(s.isAgentTyping).toBe(true);
    expect(s.messages.at(-1).queued).toBe(false);
  });

  it("TURN_STARTED puts an idle chat back to work and leaves a busy one alone", () => {
    const ready = replayEvents([{ event: AgentEvent.PIPELINE_FINISHED }], working);
    const woken = replayEvents([{ event: AgentEvent.TURN_STARTED }], ready);
    expect(woken.phase).toBe(Phase.CHATTING);
    expect(woken.isAgentTyping).toBe(true);
    expect(woken.messages).toEqual(ready.messages);
    expect(replayEvents([{ event: AgentEvent.TURN_STARTED }], working)).toEqual(working);
  });

  it("a failed send hands the text back rather than leaving it looking sent", () => {
    const sent = reduceAgentSession(working, { type: Action.USER_SENT, text: "x", clientId: "m4" });
    const failed = reduceAgentSession(sent, { type: Action.SEND_FAILED, error: "boom", content: "x", clientId: "m4" });
    expect(failed.messages.some((m) => m.role === Row.USER && m.clientId === "m4")).toBe(false);
    expect(failed.draft.text).toBe("x");
    expect(failed.messages.at(-1).role).toBe(Row.SEND_ERROR);
  });
});

// ---------------------------------------------------------------------------
// Tier step-down — the run is not on the model its owner picked
// ---------------------------------------------------------------------------

const STEP_DOWN = {
  event: AgentEvent.PIPELINE_STARTED,
  status: StepStatus.RUNNING,
  tier: "standard",
  tier_requested: "heavy",
  tier_skipped: [
    { tier: "heavy", reason: "quota_exhausted", detail: "heavy's provider is out of quota right now" },
  ],
  tier_retry_in: 240,
};

// `at` is the dispatcher's clock, the way useAgentSession supplies it — the
// reducer anchors the backend's durations to it.
function feed(events, state = initialAgentState) {
  return events.reduce(
    (s, event) => reduceAgentSession(s, { type: Action.EVENT, event, at: Date.now() }),
    state
  );
}

describe("tier step-down", () => {
  it("says nothing when the run got the tier it asked for", () => {
    // Silence on the happy path. A chip that appears when nothing happened is
    // the noise that teaches people to stop reading the status row.
    const state = feed([{ event: AgentEvent.PIPELINE_STARTED, status: StepStatus.RUNNING }]);
    expect(state.tierStepDown).toBe(null);
  });

  it("names the tier that ran and the one that was asked for", () => {
    const state = feed([STEP_DOWN]);
    expect(state.tierStepDown.ran).toBe("standard");
    expect(state.tierStepDown.requested).toBe("heavy");
  });

  it("carries the backend's sentence rather than one written here", () => {
    // `describe_skip` is the single source: the settings page prints the same
    // string, and two wordings of one fact drift the first time a reason is added.
    expect(feed([STEP_DOWN]).tierStepDown.detail).toBe(
      "heavy's provider is out of quota right now"
    );
  });

  it("anchors the wait to this client's clock", () => {
    // A duration on the wire, a timestamp in state — a skewed server clock
    // must not produce a countdown that is already over.
    const before = Date.now();
    const { until } = feed([STEP_DOWN]).tierStepDown;
    expect(until).toBeGreaterThanOrEqual(before + 240 * 1000);
  });

  it("survives the whole run, where a retry does not", () => {
    // The bug this exists to prevent: copying `retrying`'s clearing rules, so
    // the chip vanishes on the next token. A retry is "the provider is having
    // a moment" and is over when the next token arrives; a step-down is true
    // for the entire run and for the artifact it produced.
    const state = feed([
      STEP_DOWN,
      { event: AgentEvent.STEP_STARTED, step_id: "collect", label: "Collecting" },
      { event: AgentEvent.MODEL_RETRYING, attempt: 1, max_attempts: 4, retry_in: 2 },
      { event: AgentEvent.AGENT_MESSAGE_CHUNK, text: "your data" },
      { event: AgentEvent.STEP_FINISHED, step_id: "collect" },
    ]);
    expect(state.retrying).toBe(null);
    expect(state.tierStepDown?.ran).toBe("standard");
  });

  it("clears when the next run starts clean", () => {
    // Run-scoped: a new PIPELINE_STARTED either reports its own step-down or
    // clears the last one. A chip left over from yesterday's run is a lie.
    const state = feed(
      [{ event: AgentEvent.PIPELINE_STARTED, status: StepStatus.RUNNING }],
      feed([STEP_DOWN])
    );
    expect(state.tierStepDown).toBe(null);
  });
});

describe("a helper the agent brought in (Spawn)", () => {
  const row = (id, extra = {}) => ({
    event: AgentEvent.TOOL_ACTIVITY, activity_id: id, kind: "data", tool: "FetchData", status: "running", title: "google_ads_campaigns", ...extra,
  });

  it("draws the helper's calls under its row, updated in place, and never as rows of their own", () => {
    const { state } = drive([
      { event: AgentEvent.TOOL_ACTIVITY, activity_id: "spawn-1", kind: "subagent", tool: "Spawn", status: "running", title: "Ads reader" },
      row("c1", { parent_id: "spawn-1" }),
      row("c2", { parent_id: "spawn-1" }),
      row("c1", { parent_id: "spawn-1", status: "success" }),
      row("orphan", { parent_id: "spawn-9" }),
    ]);
    const rows = state.messages.filter((m) => m.role === Row.ACTIVITY);
    expect(rows.map((m) => m.activity.id)).toEqual(["spawn-1"]);
    expect(rows[0].activity.children.map((c) => [c.id, c.status])).toEqual([["c1", "success"], ["c2", "running"]]);
  });
});
