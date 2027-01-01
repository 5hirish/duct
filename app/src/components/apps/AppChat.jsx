"use client";

/**
 * Duct's chat beside an app, on the app's own page (#981).
 *
 * It is the Canvas agent, told which app is open, in the shell every
 * workspace uses: `useAgentSession` and `AgentChat`, with no right pane of
 * its own, because the app is the right pane (`apps/[appId]/page.jsx`). The
 * rules it keeps are in `lib/appChat.js`:
 *
 *  - Opening it runs nothing. The page first asks which conversation this
 *    person carries on beside this app (`getAppChat`). One that exists is
 *    reopened, which runs no model; with none, the box is simply ready, and
 *    the first message is what creates the conversation.
 *  - A request an app hands over arrives as `draft` and is typed, never sent.
 *  - When a turn ends the page is told (`onTurnEnded`), and tells the app the
 *    project changed.
 *  - While Duct works the page knows it, and which post Duct has open
 *    (`onSession`), so that post can say so in the app; `stopper` is handed the
 *    way to stop the turn, which is all the app's Stop can do.
 *  - She can have the app itself changed (#982). Duct asks first on a card
 *    (`AppChangeCard`); her yes is what `making` reports to the page, and a
 *    version stored in the chat tells the page to ask which one she is served
 *    now (`onAppChanged`).
 *
 * `fresh` counts New chat: each is a chat with no conversation yet. The old
 * one is kept and is in the person's chats on Canvas.
 *
 * It has no header: the top bar is the page's header, and Ask Duct there is
 * what opens and closes this. The chat's own commands (New chat, Change how
 * this page works, Open on Canvas) are a small menu in the composer, beside the dials, where the built
 * chat keeps Start fresh: on a phone the bar already has the app's three dots.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { MoreHorizontal, PanelsTopLeft, SlidersHorizontal, SquarePen } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import AgentChat from "@/components/workspace/AgentChat";
import ComposerDials, { TierDial } from "@/components/workspace/ComposerDials";
import { MEASURE, TEXT_EDGE, TranscriptBlock } from "@/components/workspace/Transcript";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAgentSession } from "@/hooks/useAgentSession";
import { useChatFolders } from "@/hooks/useChatFolders";
import { AgentEvent } from "@/lib/agentEvents";
import { Phase } from "@/lib/agentPhase";
import { postPieceLook } from "@/lib/api";
import { APP_CHAT_AGENT, APP_CHAT_PLACE, chatBody, turnEnded, wordsOf } from "@/lib/appChat";
import { CHANGE_STARTER, WHY_CHANGES_APP } from "@/lib/ownVersion";
import { getAppChat } from "@/lib/appsApi";
import { getArtifact } from "@/lib/artifactsApi";
import { fetchProviderStatus } from "@/lib/modelTiers";
import { answerPieceLook } from "@/lib/pieceCamera";
import { answerOpeningStills, answerSlideRender } from "@/lib/postStream";
import { getProjectById } from "@/lib/projects";
import { randomId } from "@/lib/randomId";
import { AUTONOMY_ASK } from "@/lib/projectsApi";
import { loadPreferences, preferencesForMessage } from "@/lib/userPreferences";
import { cn } from "@/lib/utils";

const MODELS_ROUTE = "/settings/models";

/**
 * What an empty chat says beside each app Duct ships: what Duct reads there,
 * what to ask, and three requests to press. Keyed by the app's shipped key,
 * never its title, which a member's own version may have changed.
 */
const BESIDE = {
  "post-studio": {
    reads: msg`Reads the posts on this page. Nothing goes out without your yes.`,
    title: msg`Ask Duct about your posts`,
    lead: msg`Ask about your posts, or ask Duct to change one.`,
    examples: [msg`Make the top draft shorter`, msg`Why post it at that time?`, msg`Draft a new LinkedIn post`],
  },
  planner: {
    reads: msg`Reads the plan on this page. Nothing goes out without your yes.`,
    title: msg`Ask Duct about your plan`,
    lead: msg`Ask about your plan, or ask Duct to change it.`,
    examples: [msg`Move Friday’s post to Saturday`, msg`Why these days?`, msg`Plan the next two weeks`],
  },
  "seo-audit": {
    reads: msg`Reads your site’s checks on this page. Your site is never changed for you.`,
    title: msg`Ask Duct about your site`,
    lead: msg`Ask about your site’s checks, or ask Duct to draft a fix.`,
    examples: [msg`Draft the first fix for me`, msg`Why does the title matter?`, msg`Run the full audit`],
  },
  "daily-brief": {
    reads: msg`Reads today’s idea on this page. Nothing goes out without your yes.`,
    title: msg`Ask Duct about today’s idea`,
    lead: msg`Ask about the idea, or ask Duct to write the post.`,
    examples: [msg`Draft this as a LinkedIn post`, msg`Why this idea today?`, msg`Give me another angle`],
  },
};
// An app somebody made: Duct knows its name and what it may use, and no more.
const BESIDE_ANY = {
  reads: msg`Duct knows which app this is and what it can use. Nothing goes out without your yes.`,
  lead: msg`Ask about what you see, or ask Duct to do a job for you.`,
  examples: [],
};

/** Which AI account a message would run on: `{ connected, name }`, or null while unknown. */
function useConnectedAi() {
  const [ai, setAi] = useState(null);
  useEffect(() => {
    let live = true;
    fetchProviderStatus().then((status) => {
      if (!live) return;
      const reachable = status.providers.filter((provider) => provider.reachable);
      // Nobody could say (an older server, offline): never block the box on a guess.
      setAi({ connected: status.unknown ? true : reachable.length > 0, name: reachable.length === 1 ? reachable[0].label || "" : "" });
    });
    return () => { live = false; };
  }, []);
  return ai;
}

/** The first thing in an empty chat: what Duct reads here, what a message costs, and what to ask. */
export function AppChatIntro({ app, ai, onExample }) {
  const { i18n, t } = useLingui();
  const copy = BESIDE[app.shipped] || BESIDE_ANY;
  const name = app.title;
  const account = ai?.name || "";
  if (ai && !ai.connected) {
    return (
      <TranscriptBlock indent className={cn(MEASURE, "space-y-3 text-sm")}>
        <p className="text-foreground"><Trans>Duct works on an AI account you connect, and there isn’t one yet.</Trans></p>
        <p className="text-muted-foreground"><Trans>{name} works as before without one.</Trans></p>
        <Button size="sm" asChild>
          <Link href={MODELS_ROUTE}><Trans>Connect your AI</Trans></Link>
        </Button>
      </TranscriptBlock>
    );
  }
  return (
    <TranscriptBlock className="space-y-4 text-sm">
      <p className={cn(TEXT_EDGE, MEASURE, "text-xs text-muted-foreground")}>{i18n._(copy.reads)}</p>
      <div className={cn(TEXT_EDGE, MEASURE, "space-y-1")}>
        <h2 className="text-sm font-semibold text-foreground">{copy.title ? i18n._(copy.title) : t`Ask Duct about ${name}`}</h2>
        <p className="text-muted-foreground">{i18n._(copy.lead)}</p>
      </div>
      <p className={cn(TEXT_EDGE, MEASURE, "text-xs text-muted-foreground")}>
        {account ? (
          <Trans>Each message runs on the AI account you connected ({account}). The ring beside Send shows what it cost. Opening this is free.</Trans>
        ) : (
          <Trans>Each message runs on the AI account you connected. The ring beside Send shows what it cost. Opening this is free.</Trans>
        )}
      </p>
      {copy.examples.length > 0 && (
        // The rules start on the text edge with the words: the edge is the list's holder's, not its own padding.
        <div className={TEXT_EDGE}>
        <ul className={cn(MEASURE, "divide-y divide-border/60 border-y border-border/60")}>
          {copy.examples.map((example) => {
            const words = i18n._(example);
            return (
              <li key={words}>
                {/* Pressed, it is typed for her to read and send: the same as a request an app hands over. */}
                <button
                  type="button"
                  onClick={() => onExample(words)}
                  className="flex min-h-11 w-full items-center py-2 text-left text-sm text-foreground outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {words}
                </button>
              </li>
            );
          })}
        </ul>
        </div>
      )}
    </TranscriptBlock>
  );
}

/**
 * The chat's own commands. Changing how the page works is there from the
 * start (#982): it types the opening of the request and she says the rest.
 * Starting over and opening elsewhere need a conversation to exist.
 */
function ChatMenu({ onNew, onCanvas, onChange, working }) {
  const { t } = useLingui();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={t`More for this chat`} title={t`More for this chat`} className="text-muted-foreground">
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top">
        {/* A turn in flight belongs to this chat: a new one would leave it running where nobody can see or stop it. */}
        {onCanvas && (
          <DropdownMenuItem onSelect={onNew} disabled={working}>
            <SquarePen aria-hidden />
            <Trans>New chat</Trans>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={onChange}>
          <SlidersHorizontal aria-hidden />
          <Trans>Change how this page works</Trans>
        </DropdownMenuItem>
        {onCanvas && (
          <DropdownMenuItem asChild>
            <Link href={onCanvas}>
              <PanelsTopLeft aria-hidden />
              <Trans>Open on Canvas</Trans>
            </Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Thread({ projectId, app, conversationId, draft, ai, onExample, onNew, onCanvas, onTurnEnded, onAppChanged, onSession, stopper }) {
  const { t, i18n } = useLingui();
  // What the first message was, and the dials as they stood when it was sent:
  // both are read once, because a body that changes under a session restarts it.
  const [start, setStart] = useState(() => (conversationId ? { first: "", preferences: preferencesForMessage() } : null));
  const live = Boolean(start);
  // A chat with no conversation yet has no handle of an earlier one to pick up.
  const [nonce] = useState(randomId);
  // A chat begun here is opened by its first message. Once it is a conversation,
  // opening it again (Retry, after the link was lost for good) carries that
  // conversation on: the first message is never sent a second time.
  const [begun, setBegun] = useState("");
  const carriedOn = conversationId || begun;
  const body = useMemo(
    () => (start ? chatBody({ projectId, appId: app.app_id, conversationId: carriedOn, first: start.first, preferences: start.preferences }) : null),
    [projectId, app.app_id, carriedOn, start],
  );
  const handleKey = `${APP_CHAT_AGENT}:${projectId}:${conversationId || `app:${app.app_id}:${nonce}`}`;

  // The post Duct has open this turn, by the reference the app holds too.
  const [held, setHeld] = useState("");
  // She said yes to changing the app and Duct is at it (#982): the page says so until the turn ends.
  const [making, setMaking] = useState(false);
  // A version of the app was just stored: the page asks which one she is served now.
  const appChanged = useRef(onAppChanged);
  appChanged.current = onAppChanged;
  // What the agent waits on this browser for, wherever its chat is open.
  const onEvent = useCallback((event, { sessionId } = {}) => {
    if (event.event === AgentEvent.POST_DRAFT_UPDATED && !event.replay && typeof event.post_id === "string") setHeld(event.post_id);
    else if (event.event === AgentEvent.ARTIFACT_UPDATED && !event.replay) appChanged.current?.();
    else if (event.event === AgentEvent.SLIDE_RENDER_REQUESTED) answerSlideRender(event, sessionId);
    else if (event.event === AgentEvent.OPENING_STILLS_REQUESTED) answerOpeningStills(event, sessionId);
    else if (event.event === AgentEvent.PIECE_LOOK_REQUESTED) answerPieceLook(event, { agentType: APP_CHAT_AGENT, sessionId, load: getArtifact, post: postPieceLook });
  }, []);

  const agent = useAgentSession({
    agentType: APP_CHAT_AGENT,
    notifyAs: t`Duct`,
    screen: APP_CHAT_PLACE,
    body,
    handleKey,
    enabled: live,
    hydrateThreadState: true,
    onEvent,
  });
  const folders = useChatFolders({ agentType: APP_CHAT_AGENT, sessionId: agent.sessionId });
  const [autonomy, setAutonomy] = useState(() => getProjectById(projectId)?.autonomyLevel || AUTONOMY_ASK);
  useEffect(() => {
    const level = agent.started?.autonomy;
    if (level) setAutonomy(level);
  }, [agent.started]);

  // The app reads again when a turn ends, and only then.
  const phase = live ? agent.phase : Phase.READY;
  const before = useRef(phase);
  const ended = useRef(onTurnEnded);
  ended.current = onTurnEnded;
  useEffect(() => {
    if (live && turnEnded(before.current, phase)) {
      setMaking(false);
      ended.current?.();
    }
    before.current = phase;
  }, [live, phase]);

  const heard = useRef(onSession);
  heard.current = onSession;
  const shownConversation = agent.conversationId || conversationId;
  const working = live && (agent.isRunning || agent.isAgentTyping);
  const needsYou = live && (Boolean(agent.pending) || Boolean(agent.error));
  const post = working ? held : "";
  const changing = working && making;
  useEffect(() => {
    heard.current?.({ conversationId: shownConversation || "", working, needsYou, post, making: changing });
  }, [shownConversation, working, needsYou, post, changing]);
  // A turn that ended any way at all, a failure included, has no post open.
  useEffect(() => {
    if (!working) setHeld("");
  }, [working]);
  // A yes to the card that asks before the app is changed starts the change.
  const answer = (said) => {
    if (agent.pending?.why === WHY_CHANGES_APP && said?.approved) setMaking(true);
    return agent.answer(said);
  };
  const retry = () => {
    if (agent.conversationId) setBegun(agent.conversationId);
    agent.retry();
  };
  // The app's Stop: it stops this turn, as the composer's does, and says whether there was one.
  const stopTurn = () => agent.stop({ keepReady: agent.opened });
  useEffect(() => {
    if (!stopper) return undefined;
    stopper.current = async () => {
      if (!working) return false;
      await stopTurn();
      return true;
    };
    return () => { stopper.current = null; };
  });

  // One box, two sources of a draft: a request typed for her (an app's
  // hand-off, an example she pressed), and a message the session handed back.
  // Whichever came last is applied, under keys that cannot meet.
  const [shown, setShown] = useState(null);
  useEffect(() => { if (draft) setShown(draft); }, [draft]);
  useEffect(() => { if (agent.draft) setShown({ text: agent.draft.text, key: `own-${agent.draft.key}` }); }, [agent.draft]);

  const send = (content) => {
    if (live) return agent.send(content, { artifact_format: loadPreferences().preferred_artifact_format });
    const first = wordsOf(content);
    if (first) setStart({ first, preferences: preferencesForMessage() });
    return undefined;
  };
  const noAi = Boolean(ai) && !ai.connected && !live;

  return (
    <AgentChat
      title={t`Ask Duct`}
      draftKey={`app_chat:${projectId}:${app.app_id}`}
      phase={phase}
      steps={agent.steps}
      todos={agent.todos}
      messages={agent.messages}
      pending={agent.pending}
      errorMsg={agent.error}
      errorCode={agent.errorCode}
      errorRetryable={agent.errorRetryable}
      retrying={agent.retrying}
      tierStepDown={agent.tierStepDown}
      usage={agent.usage}
      compacting={agent.compacting}
      draft={shown}
      isAgentTyping={agent.isAgentTyping}
      isStreaming={live && agent.isStreaming}
      reconnecting={agent.reconnecting}
      inputDisabled={live ? agent.inputDisabled : noAi}
      answerDisabled={!agent.attached}
      onAnswer={answer}
      onSendMessage={send}
      onRetrySend={agent.send}
      onRetry={retry}
      onStop={stopTurn}
      // A connect asked for mid-run comes back to this app, where the chat reopens.
      connectReturnTo={`/apps/${app.app_id}`}
      composerTools={
        <>
          <ComposerDials projectId={projectId} autonomy={autonomy} onAutonomyChange={setAutonomy} deferred={live} />
          <ChatMenu onNew={onNew} onCanvas={onCanvas} onChange={() => onExample(i18n._(CHANGE_STARTER))} working={working} />
        </>
      }
      composerAside={<TierDial deferred={live} />}
      composerFolders={live ? folders : null}
      // The first message starts the conversation and is words alone.
      inputAttach={live}
      inputPlaceholder={t`Ask Duct…`}
      inputAriaLabel={t`Message Duct`}
      // A reopened chat shows the shape of its rows; a new one is ready at once.
      startingLabel={conversationId ? false : t`Starting…`}
      readyHint={<AppChatIntro app={app} ai={ai} onExample={onExample} />}
    />
  );
}

export default function AppChat({ projectId, app, draft = null, fresh = 0, onExample, onNew, onCanvas = "", onTurnEnded, onAppChanged, onSession, stopper = null }) {
  // Which conversation this person carries on here: undefined while asked, "" for none yet.
  const [found, setFound] = useState(undefined);
  const ai = useConnectedAi();
  const appId = app.app_id;
  useEffect(() => {
    let alive = true;
    setFound(undefined);
    // One that could not be asked about starts new: the chat still works.
    getAppChat(projectId, appId).then((id) => alive && setFound(id), () => alive && setFound(""));
    return () => { alive = false; };
  }, [projectId, appId]);

  if (found === undefined) {
    return <AgentChat title="" phase={Phase.STARTING} startingLabel={false} inputDisabled messages={[]} onSendMessage={() => {}} />;
  }
  return (
    <Thread
      key={fresh}
      projectId={projectId}
      app={app}
      conversationId={fresh ? "" : found}
      draft={draft}
      ai={ai}
      onExample={onExample}
      onNew={onNew}
      onCanvas={onCanvas}
      onTurnEnded={onTurnEnded}
      onAppChanged={onAppChanged}
      onSession={onSession}
      stopper={stopper}
    />
  );
}
