/**
 * The chat beside an app (#981): the parts with no screen.
 *
 * An app's own page has Duct's chat beside it, closed until Ask Duct is
 * pressed. It is the Canvas agent, told which app is open
 * (backend/service/app_chat.py), and one conversation per person and app,
 * carried on when the app is opened again. `components/apps/AppChat.jsx`
 * draws it; this module holds what a test can hold.
 *
 * Three rules live here:
 *
 *  1. **A hand-off types, it never sends.** `typed` is everything an app's
 *     `ask_duct` can do to the chat: put its request in the box. It answers
 *     the next draft and nothing else, and there is no path from it to a
 *     send. The person reads the request and sends it, or does not.
 *  2. **Opening the chat costs nothing.** Nothing is created until the first
 *     message is sent (`chatBody` with `first`), so a pane opened and closed
 *     leaves no empty conversation behind and runs no model.
 *  3. **The app is told the project changed when a turn ends** (`turnEnded`),
 *     never during one: it reads again once, when there is something to read.
 */
import { Phase } from "./agentPhase";

/** The agent this chat runs on: the insights runner, as the canvas agent. */
export const APP_CHAT_AGENT = "insights";
/** The screen it is opened for, which is what makes it the canvas agent. */
export const APP_CHAT_SCREEN = "canvas";
/** How the product's own analytics name this place, beside "canvas" and "workspace". */
export const APP_CHAT_PLACE = "app";

/** Whether the pane is open beside this app, kept per browser. */
const openKey = (appId) => `duct_app_chat_open:${appId}`;

/** Read in an effect, never during render: the server's markup has no storage. */
export function readOpen(appId) {
  try {
    return localStorage.getItem(openKey(appId)) === "1";
  } catch {
    return false;
  }
}

export function writeOpen(appId, open) {
  try {
    if (open) localStorage.setItem(openKey(appId), "1");
    else localStorage.removeItem(openKey(appId));
  } catch {
    // storage unavailable (private mode, an embedded webview): the pane opens closed next time
  }
}

/**
 * The composer's next draft after an app handed over a request: the request,
 * under a key no other draft has (the session's own are numbers, and
 * ChatInput applies a draft once per key). This is the whole of what a
 * hand-off does.
 */
export function typed(previous, text) {
  const n = (previous?.n || 0) + 1;
  return { n, text: String(text || ""), key: `ask-${n}` };
}

/** The words of a message as it was sent: a first message is words alone. */
export function wordsOf(content) {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

/**
 * The body a session is opened with. A conversation that exists is resumed
 * with no prompt (a reopening runs nothing); a new one is created by its
 * first message. `null` while there is neither: nothing to open yet.
 */
export function chatBody({ projectId, appId, conversationId = "", first = "", preferences }) {
  if (!projectId || !appId || (!conversationId && !first)) return null;
  return {
    project_id: projectId,
    prompt: conversationId ? "" : first,
    ...(conversationId ? { conversation_id: conversationId, resume: true } : {}),
    user_preferences: preferences,
    screen: APP_CHAT_SCREEN,
    app_id: appId,
  };
}

const WORKING = new Set([Phase.STARTING, Phase.PIPELINE, Phase.CHATTING]);

/**
 * Whether a turn just ended: Duct was working and now waits. A question it
 * parked on counts: what it did before asking is already in the project.
 * A run that failed does not; nothing new is promised by a failure.
 */
export function turnEnded(before, now) {
  return WORKING.has(before) && (now === Phase.READY || now === Phase.QUESTIONS);
}

/** Whether Duct is doing something a person could stop. */
export function isWorking(phase, isStreaming) {
  return phase === Phase.PIPELINE || (phase === Phase.CHATTING && Boolean(isStreaming));
}
