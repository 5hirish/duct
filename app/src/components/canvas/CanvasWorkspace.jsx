"use client";

/**
 * The canvas: a session's whole job on one page (/canvas).
 *
 * Three parts, none of them new machinery:
 *  - a row of open sessions (CanvasTabs; which are open is this browser's,
 *    lib/canvasTabs.js);
 *  - the session itself, which is the insights workspace with its right pane
 *    switched to the board (`board` on InsightsWorkspace): the same hook, the
 *    same chat, the same events, no second agent and no second lifecycle;
 *  - a start screen on a blank tab (CanvasStart), so a tab costs nothing
 *    until a message is sent. One opened from another screen has the request
 *    typed, and the post it is about beside it; a question sent on Home is
 *    already running (`sendToCanvas` in lib/canvasLinks.js).
 *
 * The last few sessions shown stay mounted, hidden under the one on screen
 * (KEEP_MOUNTED), so switching between them is instant: no transcript
 * fetched again, no board redrawn, no stream reopened. A session pushed out
 * of that set is unmounted: its run goes on (hooks/useAgentSession.js) and
 * coming back resumes the conversation by id. A tab not mounted is read from
 * the conversation list, polled while the page is visible.
 *
 * `loadConversations`, `loadDocuments` and `loadPost` are props so /preview
 * can hand in a fixture.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import InsightsWorkspace, { BriefPane } from "@/components/insights/InsightsWorkspace";
import { BarScreen, useAppBar } from "@/components/ui/app-bar";
import { PageHeader } from "@/components/ui/page";
import { SkeletonDocument } from "@/components/ui/skeleton";
import SplitWorkspace from "@/components/workspace/SplitWorkspace";
import { AnalyticsEvent, trackEvent } from "@/lib/analytics";
import { listAgentConversations } from "@/lib/api";
import { getArtifact, getArtifactContent, listArtifacts } from "@/lib/artifactsApi";
import { takeSent } from "@/lib/canvasLinks";
import { artByConversation } from "@/lib/canvasPast";
import {
  activeTab,
  adoptConversation,
  closeTab,
  isBlank,
  nameTab,
  openBlank,
  landOn,
  openConversation,
  openRequest,
  readTabs,
  recentToOpen,
  selectTab,
  startTab,
  tabSession,
  tabTitle,
  writeTabs,
} from "@/lib/canvasTabs";
import { getPost } from "@/lib/contentApi";
import { cn } from "@/lib/utils";
import { pollWhileVisible } from "@/lib/visibility";
import CanvasBoard from "./CanvasBoard";
import CanvasStart from "./CanvasStart";
import CanvasTabs from "./CanvasTabs";

const AGENT_TYPE = "insights";
// How stale another tab's "Needs you" may be. The tab on screen reports
// itself and waits on nothing.
const POLL_MS = 20_000;
// Sessions kept mounted behind the one on screen. Each holds its stream and
// its board's pages; a browser allows six connections to one host over
// HTTP/1.1, so a handful, never every tab.
const KEEP_MOUNTED = 3;
// How long the router may take to read back an address this page wrote.
const ECHO_MS = 1000;

function loadInsightsConversations(projectId) {
  return listAgentConversations(AGENT_TYPE, { projectId });
}

async function loadStoredDocument(id) {
  const [row, content] = await Promise.all([getArtifact(id), getArtifactContent(id)]);
  return { title: row.title || "", version: row.version, format: "markdown", content, row };
}

const loadProjectDocuments = (projectId) => listArtifacts({ projectId, limit: 200 });

export default function CanvasWorkspace({
  projectId = "",
  loadConversations = loadInsightsConversations,
  loadDocuments = loadProjectDocuments,
  loadPost = getPost,
  loadDocument = loadStoredDocument,
  // What another screen asked for (lib/canvasLinks.js): `{ ask, postId, docId }`.
  request = null,
  // The conversation the address names (`?c=`), or "" for the canvas home.
  thread = "",
  // One of that conversation's documents (`?a=`, a document's row on Home):
  // open over its board when the thread opens.
  artifact = "",
}) {
  const { t } = useLingui();
  const bar = useAppBar();
  // null until storage is read: the server has none, and the first render
  // must match it.
  const [state, setState] = useState(null);
  const [conversations, setConversations] = useState([]);
  // What each mounted session says about itself, for its own tab's mark.
  const [lives, setLives] = useState({});
  const [refresh, setRefresh] = useState(0);

  const asked = useRef(request);
  // A question sent on Home, taken once and kept for this mount's second run.
  const sent = useRef("");
  useEffect(() => {
    const stored = readTabs(projectId);
    sent.current ||= takeSent();
    const wanted = sent.current ? { ask: sent.current, start: true } : asked.current;
    setState(wanted ? openRequest(stored, wanted) : landOn(stored, thread));
    // Not cleared after: development runs this twice, and a page is one project's.
    // The address is read once here; later changes come through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  // The sidebar's /canvas while a thread is open: home. A thread named in the
  // address (back, forward): that thread.
  const shown = state ? activeTab(state)?.conversationId || "" : "";
  // Addresses this page wrote and the router has not read back yet. They come
  // back as `thread` a moment later, and after a quick second switch that
  // would pull the person back to the tab they just left.
  // Forgotten after a moment: two writes that cancel out are never read back,
  // and must not swallow a real link to the same address later.
  const wrote = useRef([]);
  const forget = useRef(0);
  useEffect(() => () => clearTimeout(forget.current), []);
  useEffect(() => {
    const echo = wrote.current.indexOf(thread || "");
    if (echo >= 0) {
      wrote.current = wrote.current.slice(echo + 1);
      return;
    }
    if (!state) return;
    if ((thread || "") === shown) return;
    if (!thread && !shown) return;
    setState((s) => landOn(s, thread));
    // Only the address moves this; the tab moving writes the address (below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread]);

  // The address follows the tab on screen, so a reload comes back to it.
  useEffect(() => {
    if (!state) return;
    const url = new URL(window.location.href);
    if ((url.searchParams.get("c") || "") === shown) return;
    if (shown) url.searchParams.set("c", shown);
    else url.searchParams.delete("c");
    // The document named with the thread the address had is not this one's.
    url.searchParams.delete("a");
    wrote.current.push(shown);
    clearTimeout(forget.current);
    forget.current = setTimeout(() => { wrote.current = []; }, ECHO_MS);
    // `null`, never the state already there: with its own marker in hand Next
    // takes the write for one of its own and does not learn the address, and
    // its next refresh put the old one back. A reload then opened a new
    // session instead of the one on screen.
    window.history.replaceState(null, "", url.pathname + url.search);
  }, [state, shown]);

  // The post a tab was opened on: read before its session starts, so it is on
  // the board while the person says what to change. `gone` still lets them ask.
  const tabPost = state ? activeTab(state) : null;
  const wantedPost = tabPost && !tabPost.conversationId ? tabPost.postId : "";
  const [post, setPost] = useState({ id: "", row: null, gone: false });
  useEffect(() => {
    if (!wantedPost) return undefined;
    let cancelled = false;
    setPost({ id: wantedPost, row: null, gone: false });
    loadPost(wantedPost)
      .then((row) => {
        if (cancelled) return;
        setPost({ id: wantedPost, row, gone: false });
        setState((s) => nameTab(s, wantedPost, row?.hook_text || row?.topic || ""));
      })
      .catch(() => { if (!cancelled) setPost({ id: wantedPost, row: null, gone: true }); });
    return () => { cancelled = true; };
  }, [wantedPost, loadPost]);

  // And the document one was opened on, to read beside the question.
  const wantedDoc = tabPost && !tabPost.conversationId && !tabPost.prompt ? tabPost.docId : "";
  const [doc, setDoc] = useState({ id: "", brief: null, gone: false });
  useEffect(() => {
    if (!wantedDoc) return undefined;
    let cancelled = false;
    setDoc({ id: wantedDoc, brief: null, gone: false });
    loadDocument(wantedDoc)
      .then((brief) => {
        if (cancelled) return;
        setDoc({ id: wantedDoc, brief, gone: false });
        setState((s) => nameTab(s, wantedDoc, brief.title));
      })
      .catch(() => { if (!cancelled) setDoc({ id: wantedDoc, brief: null, gone: true }); });
    return () => { cancelled = true; };
  }, [wantedDoc, loadDocument]);

  useEffect(() => {
    if (state) writeTabs(projectId, state);
  }, [state, projectId]);

  useEffect(() => {
    if (!projectId) return undefined;
    let cancelled = false;
    const tick = () => {
      loadConversations(projectId)
        .then((rows) => { if (!cancelled) setConversations(Array.isArray(rows) ? rows : []); })
        .catch(() => { /* the tabs still work; they just keep their last marks */ });
    };
    tick();
    const stop = pollWhileVisible(tick, POLL_MS);
    return () => {
      cancelled = true;
      stop();
    };
  }, [projectId, loadConversations, refresh]);

  // What is on each earlier canvas, for the pictures of them on a blank tab.
  // Asked only when one is on screen; without it they are empty desks.
  const onBlank = state ? isBlank(activeTab(state)) : false;
  const [art, setArt] = useState({});
  useEffect(() => {
    if (!onBlank || !projectId) return undefined;
    let cancelled = false;
    loadDocuments(projectId)
      .then((docs) => { if (!cancelled) setArt(artByConversation(docs)); })
      .catch(() => { /* a picture, not the way in */ });
    return () => { cancelled = true; };
  }, [onBlank, projectId, loadDocuments]);

  // What each mounted workspace was mounted with, oldest shown first. Held
  // for as long as it stays mounted: giving a running session its own
  // conversation id as a prop would change its create body and restart it.
  // One mounted again reads its tab afresh, by then with its id.
  const held = useRef(new Map());
  // The document to open with the address's thread, taken by that thread's
  // tab the first time it mounts: coming back to the tab later is the board.
  const named = useRef(artifact);

  const onSession = useCallback((key, info) => {
    // Still opening: the stored run status speaks for the tab (tabStatus).
    const mark = info.opening ? null : { needsYou: Boolean(info.needsYou), working: Boolean(info.working) };
    setLives((all) => ({ ...all, [key]: mark }));
    if (info.conversationId) {
      setState((s) => {
        const next = adoptConversation(s, key, info.conversationId);
        // A session that just got its id has a title on the way.
        if (next !== s) setRefresh((n) => n + 1);
        return next;
      });
    }
  }, []);

  if (!state) {
    return <SkeletonDocument className="p-8" label={t`Loading the canvas`} />;
  }


  const tab = activeTab(state);
  const blank = isBlank(tab);
  const kept = held.current;
  const open = new Set(state.tabs.filter((each) => !isBlank(each)).map((each) => each.key));
  for (const key of [...kept.keys()]) if (!open.has(key)) kept.delete(key);
  if (!blank) {
    let session = kept.get(tab.key);
    if (!session) {
      session = { ...tabSession(tab), docId: tab.docId, postId: tab.postId, post: post.id === tab.postId ? post.row : null, artifactId: "" };
      if (named.current && thread && tab.conversationId === thread) {
        session.artifactId = named.current;
        named.current = "";
      }
    }
    kept.delete(tab.key);
    kept.set(tab.key, session);
    while (kept.size > KEEP_MOUNTED) kept.delete(kept.keys().next().value);
  }
  // The named document is for the arrival. A tab left and come back to is on
  // its board, also when its workspace mounts again.
  for (const [key, session] of kept) {
    if (session.artifactId && (blank || key !== tab.key)) session.artifactId = "";
  }

  // A mark from a session no longer mounted would outlive what it says.
  const marks = Object.fromEntries(Object.entries(lives).filter(([key]) => kept.has(key)));
  // In the app the row of conversations is the top bar's (ui/app-bar.jsx);
  // with no bar around it (a /preview scene) it is a row above the session.
  const tabs = (
    <CanvasTabs
      bar={Boolean(bar)}
      state={state}
      conversations={conversations}
      lives={marks}
      onSelect={(key) => setState((s) => selectTab(s, key))}
      onClose={(key) => setState((s) => closeTab(s, key))}
      onNew={() => setState(openBlank)}
    />
  );

  // The mounted sessions, in tab order: moving one in the page would reload
  // every page on its board. Only the one on screen takes the pointer, the
  // keyboard and a screen reader; the rest keep their size, so a desk
  // under them is not refitted to nothing.
  const sessions = state.tabs
    .filter((each) => kept.has(each.key))
    .map((each) => {
      const session = kept.get(each.key);
      const shown = !blank && each.key === tab.key;
      return (
        <div
          key={each.key}
          className={cn("absolute inset-0", !shown && "invisible pointer-events-none")}
          inert={!shown || undefined}
          aria-hidden={!shown || undefined}
        >
          {/* Only the one on screen may fill the top bar. */}
          <BarScreen value={shown}>
          <InsightsWorkspace
            board
            banner={tabs}
            name={tabTitle(each, conversations)}
            projectId={projectId}
            initialPrompt={session.initialPrompt}
            conversationId={session.conversationId}
            artifactId={session.artifactId}
            sessionKey={each.key}
            documentId={session.conversationId ? "" : session.docId}
            postId={session.postId}
            post={session.post}
            onSession={(info) => onSession(each.key, info)}
          />
          </BarScreen>
        </div>
      );
    });

  const shownPost = wantedPost && post.id === wantedPost ? post : null;
  const shownDoc = wantedDoc && doc.id === wantedDoc && !doc.gone ? doc : null;
  if (blank) {
    const about = tab.postId && !shownPost?.gone ? "post" : shownDoc ? "document" : "";
    const start = (
      <CanvasStart
        key={tab.key}
        ask={tab.ask}
        about={about}
        art={art}
        recent={tab.ask || tab.postId || tab.docId ? [] : recentToOpen(state, conversations)}
        onStart={(prompt) => {
          trackEvent(AnalyticsEvent.CanvasSessionStarted, { tabs: state.tabs.length });
          setState((s) => startTab(s, tab.key, prompt));
        }}
        onOpen={(conv) => {
          trackEvent(AnalyticsEvent.CanvasSessionOpened, { tabs: state.tabs.length });
          setState((s) => openConversation(s, conv.id));
        }}
      />
    );
    const view = about ? (
        <SplitWorkspace
          left={start}
          right={about === "document" ? (
            <BriefPane brief={shownDoc.brief} loading={!shownDoc.brief} projectId={projectId} />
          ) : (
            <CanvasBoard
              loading={!shownPost?.row}
              posts={shownPost?.row ? [{ type: "post", ...shownPost.row }] : []}
              onPostChanged={(row) => setPost({ id: wantedPost, row, gone: false })}
              idle
            />
          )}
          banner={bar ? null : tabs}
          storageKey="canvas_split_w"
          leftLabel={t`Chat`}
          rightLabel={t`Board`}
          rightStatus={shownPost?.row || shownDoc?.brief ? "ready" : "idle"}
        />
      ) : (
        <div className="flex h-full min-h-0 flex-col">
          {!bar && tabs}
          <div className="@container min-h-0 flex-1">{start}</div>
        </div>
      );
    return (
      <div className="relative h-full min-h-0">
        {/* A blank tab has no session to draw the bar's header, so the page does. */}
        {bar && (
          <PageHeader
            trail={[{ href: "/canvas", label: <Trans>Canvas</Trans>, disabled: true }]}
            title={tabTitle(tab, conversations) || t`New session`}
            lead={tabs}
          />
        )}
        {sessions}
        <div className="absolute inset-0 bg-background">{view}</div>
      </div>
    );
  }

  return <div className="relative h-full min-h-0">{sessions}</div>;
}
