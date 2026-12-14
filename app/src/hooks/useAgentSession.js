"use client";

/**
 * useAgentSession — the one session lifecycle every agent workspace runs on.
 *
 * Owns the network half of an agent session so no workspace has to: create
 * the session (closing the orphan if the component was torn down first),
 * hydrate the stored transcript before the live stream, open the stream, run
 * the reconnect loop, resolve pauses by id, and put a reloaded tab back on the
 * run it was watching. State transitions go through the pure reducer in
 * lib/agentSession.js; this file only decides *when* to dispatch.
 *
 * What a reload does, in order: read the tab's handle for `handleKey`; if it
 * names a live session, reattach (the backend holds a run for a grace window
 * after its stream drops and buffers what it emitted meanwhile); if not,
 * create a session that resumes the conversation. Either way the transcript
 * is rehydrated first so the order is history, then live turns.
 *
 * What the caller owns: everything agent-specific. Events the reducer does
 * not handle (an artifact version, a plan payload, a slide render request)
 * reach `onEvent` — and so does every other event, after the reducer, so a
 * workspace can react to PIPELINE_STARTED's payload without re-parsing it.
 *
 *   const agent = useAgentSession({
 *     agentType: "insights",
 *     body: { project_id, prompt, conversation_id?, resume? },
 *     handleKey: `insights:${projectId}:${conversationId || prompt}`,
 *     notifyAs: "Insights",
 *     onEvent: (event, { appendMessage }) => { ... },
 *   });
 *
 * `notifyAs` turns phase transitions into system notifications while the tab
 * is not being looked at — done, needs input, failed — through
 * hooks/useAgentNotifications.js. A workspace never sends its own.
 *
 * `body` is the create payload; the effect reopens when it changes by value.
 * `handleKey` scopes the reload handle — make it specific to what the page
 * shows (a post id, a plan, a question) so a different page never resumes the
 * wrong run.
 */

import { msg } from "@lingui/core/macro";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  closeAgentSession,
  stopAgentTurn,
  createAgentSession,
  getAgentConversation,
  getAgentSessionState,
  getAgentThreadState,
  openAgentStream,
  sendAgentMessage,
} from "../lib/api";
import { trackEvent, AnalyticsEvent, AnalyticsParam } from "../lib/analytics";
import { AgentEvent } from "../lib/agentEvents";
import { hydratedThroughSegment, mapEventsToMessages } from "../lib/agentHistory";
import { describeContent } from "../lib/attachments";
import { Phase } from "../lib/agentPhase";
import {
  Action,
  PASSED_ON,
  cardBehindAMessage,
  cardsPassedOn,
  friendlyErrorMessage,
  initialAgentState,
  reduceAgentSession,
} from "../lib/agentSession";
import { clearSessionHandle, readSessionHandle, threadHandleKey, writeSessionHandle } from "../lib/agentSessionHandle";
import { answerDeviceCall } from "../lib/deviceBridge";
import { forgetDetachedRun, rememberDetachedRun } from "../lib/liveRuns";
import { RunMoment, announceRun, runMoment } from "../lib/starAsk";
import { consumeSseStream } from "../lib/sse";
import { messageDials } from "../lib/userPreferences";
import { useAgentNotifications } from "./useAgentNotifications";

const MAX_RECONNECT = 5;
function newClientId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }
}

// Descriptors, not strings: the reducer stores them and AgentChat renders
// them with errorText(i18n, …) in the interface language.
const NOT_ATTACHED = msg`Still connecting to the session — try again in a moment.`;
const LOST_FOR_GOOD = msg`We lost the connection and couldn't reconnect. Please retry.`;
const LOST_RUN = msg`We lost the connection to this run. Please retry.`;
const STREAM_ERROR = msg`Stream error.`;

/** Jittered exponential backoff: ~1s, 2s, 4s, 8s, 15s (±50% jitter). */
function backoffDelay(attempt) {
  const base = Math.min(15000, 1000 * 2 ** (attempt - 1));
  return Math.round(base * (0.5 + Math.random() * 0.5));
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

export function useAgentSession({
  agentType,
  body,
  handleKey = "",
  enabled = true,
  hydrateThreadState = false,
  // The agent's name in a system notification ("Insights is done"). Omit it
  // and the session never notifies.
  notifyAs = "",
  // Where this session is on screen ("workspace" | "canvas"), for analytics.
  // Naming it is what opts a workspace into `agent_session_started`: a
  // workspace that opens a session per page view (content, on a post) would
  // count views, so it is not counted until it can say what a start is.
  screen = "",
  onEvent,
  // The stored rows of a resumed thread, verbatim, before the live stream
  // opens. The transcript is mapped for the chat here; a workspace with a
  // pane that the transcript does not cover (insights' Data pane reads the
  // tool traffic) rebuilds it from the same rows rather than fetching twice.
  onHydrate,
}) {
  const [state, dispatch] = useReducer(reduceAgentSession, initialAgentState);
  useAgentNotifications(state, notifyAs);
  const [sessionId, setSessionId] = useState(null);
  const [conversationId, setConversationId] = useState(null);
  const [attempt, setAttempt] = useState(0);        // retry re-runs the effect
  const [override, setOverride] = useState(null);   // start-fresh replaces the body

  const sessionIdRef = useRef(null);
  const conversationIdRef = useRef(null);
  const abortRef = useRef(null);
  // Both handles this run is known by: the page's key and the thread's.
  const forgetHandles = () => {
    clearSessionHandle(handleKey);
    if (conversationIdRef.current) clearSessionHandle(threadHandleKey(agentType, conversationIdRef.current));
  };
  // Latest props/state for callbacks created once per effect.
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onHydrateRef = useRef(onHydrate);
  onHydrateRef.current = onHydrate;
  const screenRef = useRef(screen);
  screenRef.current = screen;

  // Artifacts announce themselves twice on the versioned agents — a
  // `artifact_version` while it streams and an `artifact_updated` when the card
  // lands — and a resumed session replays both. Activation is "the product made
  // something", once, so identity is remembered for the life of the hook.
  const countedArtifacts = useRef(new Set());
  // Whether the run in progress made something, by the same count: the star
  // ask's moment (lib/starAsk.js) is a run that made something and ended well.
  // Spent at the run's end, not reset at its start, because a fast stream can
  // deliver its artifact in the same batch as the phase change that started it.
  const madeThisRun = useRef(false);

  const trackArtifact = useCallback(
    (event) => {
      let identity = "";
      let agent = agentType || "";
      let kind = "";

      if (event.event === AgentEvent.ARTIFACT_UPDATED) {
        // Carries the row itself, so it can say which agent and what kind
        // without being told.
        const artifact = event.artifact || {};
        identity = artifact.group_id || artifact.id || artifact.slug || "";
        agent = artifact.agent_type || agent;
        kind = artifact.kind || "";
      } else if (event.event === AgentEvent.ARTIFACT_VERSION) {
        // The versioned agents (audit, insights) announce a version instead,
        // and its shape is nothing like the other: `version_id` and `payload`,
        // no artifact row. Keying on `artifact` here counted none of them —
        // which would have been the two agents that matter most.
        if (event.replay) return; // a resumed session re-emitting what it stored
        if (!event.version_id) return;
        identity = `version:${event.version_id}`;
      } else {
        return;
      }

      if (!identity || countedArtifacts.current.has(identity)) return;
      countedArtifacts.current.add(identity);
      madeThisRun.current = true;
      trackEvent(AnalyticsEvent.ArtifactGenerated, {
        agent,
        kind,
        ...(screenRef.current ? { [AnalyticsParam.Screen]: screenRef.current } : {}),
      });
    },
    [agentType],
  );
  // Runs starting and ending, for whoever listens (the star ask). Read off
  // the phase, as notifications are, so no workspace has to remember to say.
  const lastPhase = useRef(state.phase);
  useEffect(() => {
    const moment = runMoment(lastPhase.current, state.phase, madeThisRun.current);
    lastPhase.current = state.phase;
    if (!moment) return;
    if (moment !== RunMoment.STARTED) madeThisRun.current = false;
    announceRun(moment);
  }, [state.phase]);

  const stateRef = useRef(state);
  stateRef.current = state;
  const bodyRef = useRef(body);
  bodyRef.current = body;

  const openBody = override || body;
  const bodyKey = JSON.stringify(openBody || null);

  const appendMessage = useCallback((message) => {
    dispatch({ type: Action.APPEND_MESSAGE, message });
  }, []);

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  useEffect(() => {
    if (!enabled || !openBody) return undefined;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    // Per-effect-instance state (closures, not refs) so a StrictMode
    // double-mount never lets one instance clobber or leak the other's session.
    let cancelled = false;
    let adopted = null;      // the session this instance is attached to
    let reconnects = 0;
    // A real run failure — never auto-reconnect after it.
    let terminal = false;
    // How far the hydrated rows of the handle's session reach. A reattach
    // asks for the backlog after it, so a reply the rows already hold is
    // not drawn a second time from the queue.
    let hydratedThrough = 0;

    const dead = () => cancelled || ctrl.signal.aborted;

    function adopt(sid, cid) {
      adopted = sid;
      sessionIdRef.current = sid;
      setSessionId(sid);
      const next = cid || conversationIdRef.current || null;
      conversationIdRef.current = next;
      setConversationId(next);
      writeSessionHandle(handleKey, { sessionId: sid, conversationId: next });
      // Also under the thread itself: a tab opened by a question is keyed by
      // that question until it has a conversation, and by the conversation
      // after a reload. Read only under the first key, the reload found no
      // handle, opened a second session on the same thread, and the two ran
      // it side by side: rows out of order, and "the turn was interrupted"
      // when the first one's grace ran out (2026-12-14).
      if (next) writeSessionHandle(threadHandleKey(agentType, next), { sessionId: sid, conversationId: next });
    }

    function handleEvent(event) {
      // Any frame proves the stream is healthy — a drop later starts the
      // backoff from zero again.
      reconnects = 0;
      if (event.event === AgentEvent.PIPELINE_FAILED) {
        terminal = true;
        forgetHandles();
      }
      // `at` is this client's clock at receipt: a retry countdown is anchored
      // to it, never to the server's clock.
      dispatch({ type: Action.EVENT, event, at: Date.now() });
      trackArtifact(event);
      // A file operation in an attached folder: answered here for every
      // agent, never by a workspace (lib/deviceBridge.js).
      if (event.event === AgentEvent.DEVICE_CALL) {
        void answerDeviceCall(event, {
          agentType: event.agent_type || agentType,
          sessionId: event.session_id || sessionIdRef.current,
        });
      }
      onEventRef.current?.(event, { appendMessage, sessionId: sessionIdRef.current, dispatch });
    }

    async function hydrate(cid, liveSessionId = "") {
      // History first, so the order is stored turns then live ones. Non-fatal:
      // the server still resumes; the UI just lacks the transcript.
      try {
        const { events, conversation } = await getAgentConversation(agentType, cid);
        if (dead()) return;
        hydratedThrough = hydratedThroughSegment(events, liveSessionId);
        const messages = mapEventsToMessages(events);
        dispatch({ type: Action.HYDRATE, messages, suppressThinking: true });
        onHydrateRef.current?.(events || [], conversation || null);
      } catch {
        /* see above */
      }
      if (!hydrateThreadState) return;
      // The parked card, before any session exists to replay it — and the
      // context the thread has already spent, which is what the composer's
      // ring reads.
      try {
        const thread = await getAgentThreadState(agentType, cid);
        if (dead()) return;
        // `usage.last` is null until a model call has been billed, so this
        // restores the ring on a thread that spent context without parking a
        // question, and still leaves a genuinely empty one reading "New
        // thread". Gating on pauses/todos alone meant every finished thread
        // reopened at 0%: the reducer handled it (agentSession.test.js, "a
        // resumed thread reads its usage from the state route"), but nothing
        // ever dispatched.
        if (thread?.pauses?.length || thread?.todos?.length || thread?.usage?.last) {
          dispatch({ type: Action.PAUSES, pauses: thread.pauses || [], todos: thread.todos || [], usage: thread.usage });
        }
      } catch {
        /* an agent without a durable thread, or offline — the stream will tell */
      }
    }

    async function create(extra) {
      const res = await createAgentSession(agentType, { ...openBody, ...extra });
      // Torn down before the stream opened (StrictMode remount / fast nav):
      // close the orphan so its worker is cancelled instead of racing the
      // surviving session.
      if (dead()) {
        closeAgentSession(agentType, res.session_id).catch(() => {});
        return null;
      }
      // The backend handed back the session already running this thread (a
      // reload inside its grace window): one thread, one runner. It is a
      // session that exists, so it is joined the way one is reattached.
      if (res.attached) return reattach(res.session_id, res.conversation_id);
      adopt(res.session_id, res.conversation_id);
      return openAgentStream(agentType, res.session_id, { signal: ctrl.signal });
    }

    // Re-open the stream of a session that already exists. The session id is
    // adopted the instant the stream is open — before anything else is
    // awaited — because a card restored from the thread state may already be
    // on screen, and an answer to it needs somewhere to go.
    async function reattach(sid, cid) {
      let stream;
      try {
        stream = await openAgentStream(agentType, sid, { signal: ctrl.signal, afterSegment: hydratedThrough });
      } catch {
        return null;  // past the grace window, or a different backend — create instead
      }
      if (dead()) return null;
      adopt(sid, cid);
      forgetDetachedRun(sid);  // this page is watching it again
      // The stream only carries what happens from now on. A card the run is
      // already parked on was delivered before the drop, so it is put back
      // from the session's state rather than waited for, and so is whether a
      // turn is running at all. Not awaited: the
      // stream must start draining now, and the card can land a beat later.
      getAgentSessionState(agentType, sid)
        .then((state) => {
          if (dead()) return;
          if (state?.pending?.length) dispatch({ type: Action.PAUSES, pauses: state.pending });
          else dispatch({ type: Action.ATTACHED, running: Boolean(state?.running), opened: Boolean(state?.opened) });
        })
        .catch(() => { /* an older backend without the field — the next event will tell */ });
      return stream;
    }

    // After an unexpected drop: prefer the same live session so the in-flight
    // run continues gap-free; if it is gone, resume from the conversation.
    // Without a conversation there is nothing to resume into, and silently
    // re-running the whole pipeline is worse than saying the link was lost.
    async function reconnect() {
      if (sessionIdRef.current) {
        const stream = await reattach(sessionIdRef.current, conversationIdRef.current);
        if (stream) return stream;
      }
      if (dead() || !conversationIdRef.current) return null;
      // Never the opening prompt: the backend runs a resumed request's prompt
      // as a follow-up turn, so each restart of the API (a deploy, a dev
      // reload) asked the first question again under the transcript and cut
      // whatever was running (2026-12-14). `start` drops it the same way.
      return create({ conversation_id: conversationIdRef.current, resume: true, prompt: "" });
    }

    async function start() {
      const handle =
        readSessionHandle(handleKey) ||
        (openBody.conversation_id ? readSessionHandle(threadHandleKey(agentType, openBody.conversation_id)) : null);
      const resumeCid = openBody.conversation_id || handle?.conversationId || null;
      if (resumeCid) await hydrate(resumeCid, handle?.sessionId || "");
      if (dead()) return;

      let stream = null;
      if (handle?.sessionId) stream = await reattach(handle.sessionId, handle.conversationId);
      if (!stream && !dead()) {
        const resuming = Boolean(openBody.conversation_id) || Boolean(handle?.conversationId);
        // A reload of a `?q=` page still carries the question in `openBody`.
        // Resuming from the handle must not send it again: the backend runs
        // a resumed request's prompt as a follow-up turn, so every refresh
        // re-asked the question and re-ran the whole analysis on top of the
        // transcript it had just restored.
        const extra =
          !openBody.conversation_id && handle?.conversationId
            ? { conversation_id: handle.conversationId, resume: true, prompt: "" }
            : {};
        // A brand-new thread opens with what was asked, the way the backend
        // records it — a transcript that starts with the answer reads wrong.
        if (!resuming && typeof openBody.prompt === "string" && openBody.prompt.trim()) {
          dispatch({ type: Action.HYDRATE, messages: [{ role: "user", text: openBody.prompt.trim() }] });
        }
        stream = await create(extra);
        // A new conversation, created: the count every "share of sessions"
        // divides by. Never a resume, a reattach or a reload of this one.
        if (stream && !dead() && !resuming && screenRef.current) {
          trackEvent(AnalyticsEvent.AgentSessionStarted, {
            [AnalyticsParam.Agent]: agentType,
            [AnalyticsParam.Screen]: screenRef.current,
          });
        }
      }
      if (!stream || dead()) return;

      // Stream → reconnect loop. consumeSseStream returns on a server-side end
      // and throws on a network error; both are drops unless the run is truly
      // terminal or we have been torn down.
      while (true) {
        try {
          await consumeSseStream(stream, handleEvent, ctrl.signal);
        } catch {
          /* network drop → reconnect below */
        }
        if (dead() || terminal) return;

        reconnects += 1;
        if (reconnects > MAX_RECONNECT) {
          dispatch({ type: Action.FAILED, error: LOST_FOR_GOOD });
          return;
        }
        dispatch({ type: Action.RECONNECTING, value: true });
        await sleep(backoffDelay(reconnects), ctrl.signal);
        if (dead()) return;

        let next = null;
        try { next = await reconnect(); } catch { next = null; }
        if (dead()) return;
        if (!next) {
          if (!conversationIdRef.current) {
            dispatch({ type: Action.FAILED, error: LOST_RUN });
            return;
          }
          continue;  // open failed → loop backs off again
        }
        stream = next;
        dispatch({ type: Action.RECONNECTING, value: false });
      }
    }

    start().catch((err) => {
      if (dead()) return;
      const code = err?.code || "";
      dispatch({ type: Action.FAILED, error: friendlyErrorMessage(err?.message || STREAM_ERROR, code), code });
    });

    return () => {
      cancelled = true;
      ctrl.abort();
      const sid = sessionIdRef.current || adopted;
      // A turn in flight is left to finish: the stream closes, the handle
      // stays so this page can pick the run back up, and the sidebar says
      // the agent is still working. Closing the page used to delete the
      // session, so opening Connections mid-brief killed the brief. Only an
      // explicit Stop cancels a run; an idle session is closed as before.
      const { phase } = stateRef.current;
      const inFlight = phase === Phase.PIPELINE || phase === Phase.CHATTING;
      if (sid && adopted && inFlight) {
        rememberDetachedRun({ agentType, sessionId: sid, conversationId: conversationIdRef.current, handleKey });
      } else if (sid) {
        closeAgentSession(agentType, sid).catch(() => {});
        // Only an instance that actually attached forgets the handle. A
        // StrictMode first mount is torn down before it attaches, and clearing
        // then would rob the second mount of the reload it was about to do.
        if (adopted) forgetHandles();
      }
      if (sessionIdRef.current === sid) sessionIdRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentType, bodyKey, enabled, attempt, handleKey, hydrateThreadState]);

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  const send = useCallback(
    async (content, extra = {}) => {
      // The row shows the same text and tiles a reopened thread rebuilds
      // from the stored content — one parser for both (lib/attachments.js).
      const { text, attachments } = describeContent(content);
      // The id is what lets USER_INPUT_CONSUMED release this row and no other.
      const clientId = newClientId();
      dispatch({ type: Action.USER_SENT, text, attachments, clientId, at: Date.now(), ...(extra.pin ? { pin: extra.pin } : {}) });
      if (!sessionIdRef.current) {
        dispatch({ type: Action.SEND_FAILED, error: NOT_ATTACHED, content, clientId });
        return;
      }
      try {
        const sent = await sendAgentMessage(agentType, sessionIdRef.current, {
          type: "chat",
          content,
          client_message_id: clientId,
          ...messageDials(),
          ...extra,
        });
        // Typing past a card is an answer to it: every waiting card settles.
        for (const pause of cardsPassedOn(stateRef.current.pauses, sent)) {
          dispatch({ type: Action.ANSWER_SENT, pause, answers: PASSED_ON, at: Date.now() });
        }
      } catch (err) {
        dispatch({ type: Action.SEND_FAILED, error: err?.message, content, clientId });
      }
    },
    [agentType],
  );

  // A comment pin's thread marked done: off the page at once, and recorded on
  // the conversation so a reload agrees. Nothing reaches the model.
  const resolvePin = useCallback(
    async (pin) => {
      dispatch({ type: Action.PIN_RESOLVED, threadId: pin.thread_id });
      if (!sessionIdRef.current) return;
      try {
        await sendAgentMessage(agentType, sessionIdRef.current, { type: "resolve", pin });
      } catch {
        // Resolved here already; a reload shows it open again, which is the
        // honest state when the record did not land.
      }
    },
    [agentType],
  );

  const answer = useCallback(
    async (answers) => {
      const pause = stateRef.current.pauses[0];
      if (!pause) return;
      dispatch({ type: Action.ANSWER_SENT, pause, answers, at: Date.now() });
      if (!sessionIdRef.current) {
        dispatch({ type: Action.ANSWER_FAILED, pause, error: NOT_ATTACHED });
        return;
      }
      try {
        await sendAgentMessage(agentType, sessionIdRef.current, {
          type: "answer",
          answers,
          ...(pause.interrupt_id ? { interrupt_id: pause.interrupt_id } : {}),
        });
      } catch (err) {
        // Put the card back so the user can try again — the session is fine.
        dispatch({ type: Action.ANSWER_FAILED, pause, error: err?.message });
      }
    },
    [agentType],
  );

  // A card raised while a message of theirs is still unread: the message
  // wins, as it does when they type past a card (cardBehindAMessage).
  // One card per render; answering it moves the next to the front.
  const behind = cardBehindAMessage(state);
  useEffect(() => {
    if (behind && sessionId) answer(PASSED_ON);
  }, [behind, sessionId, answer]);

  /** Stop the in-flight work. Stopping a chat turn returns to READY; stopping
   *  the opening run is a failure (there is nothing to be ready with) unless
   *  the caller says otherwise via `keepReady`. */
  const stop = useCallback(
    ({ keepReady } = {}) => {
      const { opened } = stateRef.current;
      const ready = keepReady ?? opened;
      const sid = sessionIdRef.current;
      const closeAll = () => {
        abortRef.current?.abort();
        if (sid) {
          forgetDetachedRun(sid);
          closeAgentSession(agentType, sid).catch(() => {});
        }
        forgetHandles();
      };
      // A session that has opened stops the turn and stays open, stream and
      // all: closing it here sent the next message to an id that no longer
      // existed. The opening run, and a backend without the route, still
      // close the whole session. `keepReady` only says what the page shows.
      if (!opened || !sid) {
        closeAll();
        dispatch({ type: Action.STOPPED, keepReady: ready });
        return;
      }
      dispatch({ type: Action.STOPPED, keepReady: ready, halt: true });
      stopAgentTurn(agentType, sid)
        .then((status) => {
          // Nothing was running: no stop marker will come to lift the halt.
          if (status !== "stopped") dispatch({ type: Action.UNHALT });
        })
        .catch(() => {
          closeAll();
          dispatch({ type: Action.UNHALT });
        });
    },
    [agentType, handleKey],
  );

  /** Start the same request over from nothing. */
  const retry = useCallback(() => {
    forgetHandles();
    setOverride(null);
    dispatch({ type: Action.RESET });
    setAttempt((n) => n + 1);
  }, [handleKey]);

  /** Abandon the conversation, keep whatever it produced, open a new one.
   *  `extra` lets the caller bind the new conversation (to the same post, say). */
  const startFresh = useCallback(
    (extra = {}) => {
      abortRef.current?.abort();
      if (sessionIdRef.current) {
        forgetDetachedRun(sessionIdRef.current);
        closeAgentSession(agentType, sessionIdRef.current).catch(() => {});
      }
      forgetHandles();
      sessionIdRef.current = null;
      conversationIdRef.current = null;
      setSessionId(null);
      setConversationId(null);
      dispatch({ type: Action.RESET });
      setOverride({
        ...(bodyRef.current || {}),
        ...extra,
        conversation_id: undefined,
        resume: false,
        start_fresh: true,
      });
    },
    [agentType, handleKey],
  );

  // ---------------------------------------------------------------------------
  // Derived
  // ---------------------------------------------------------------------------

  const { phase, isAgentTyping, reconnecting } = state;
  const isRunning = phase === Phase.STARTING || phase === Phase.PIPELINE;
  const pending = state.pauses[0] || null;

  return {
    ...state,
    pending,
    sessionId,
    conversationId,
    // A card can be on screen before the session is (restored from the
    // thread's state on open); until this is true it has nowhere to answer to.
    attached: Boolean(sessionId),
    isRunning,
    // The agent is producing tokens — drives the Stop button.
    isStreaming: isRunning || (phase === Phase.CHATTING && isAgentTyping),
    // The default input policy: open whenever there is a session to send to.
    // A message while the run works or a card waits is queued (the backend
    // steers it in at the next model call, or holds it for the next turn),
    // so the box only closes before the session exists, while the link is
    // down, or after a terminal failure.
    inputDisabled: phase === Phase.STARTING || phase === Phase.FAILED || reconnecting,
    send,
    resolvePin,
    answer,
    stop,
    retry,
    startFresh,
    appendMessage,
    dispatch,
  };
}

export default useAgentSession;
