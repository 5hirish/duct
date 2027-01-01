"use client";

/**
 * The insights session UI — one chat, no wizard.
 *
 * What it replaces: a six-step form (sources → Ads account → GA4 property →
 * GSC site → goal → review) that had to be completed before the agent ran at
 * all. Everything that form collected, the agent now discovers or asks for
 * mid-run, so most of what this component renders is *a pause*: a question, a
 * connect offer, or an account choice, inline in the transcript.
 *
 * The session itself — create, stream, reconnect, resume, the pause cards,
 * retry — is `useAgentSession`, the same hook the content and audit
 * workspaces run on. Opening a stored thread resumes it: the transcript is
 * rehydrated, a question the thread is still parked on comes back as its
 * card, and a run that was cut mid-turn picks up where it stopped. Nothing
 * here re-runs a prompt because the tab was reloaded.
 *
 * The right pane is the deliverable. The agent writes its brief inside
 * `<duct_artifact>`, which streams — so the pane fills in as the brief is
 * written, then settles into a stored version when the tag closes. Versions
 * accumulate within a session; the picker appears once there is a second one.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check, ChevronDown, Database, FileText, History, LayoutGrid, Maximize2, Minimize2, RotateCcw } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { ActivityRow } from "@/components/workspace/ActivityRow";
import { CONNECTOR_NAMES, LOGOS } from "@/components/connections/logos";
import AgentChat from "@/components/workspace/AgentChat";
import EmptyState from "@/components/ui/empty-state";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { BarButton, BarMenu, BarSwitch, useAppBar } from "@/components/ui/app-bar";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page";
import { SkeletonDocument } from "@/components/ui/skeleton";
import ComposerDials, { TierDial } from "@/components/workspace/ComposerDials";
import { ShowFrameProvider } from "@/components/workspace/FrameLink";
import SplitWorkspace from "@/components/workspace/SplitWorkspace";
import { AUTONOMY_ASK, AUTONOMY_OPTIONS } from "@/lib/projectsApi";
import { getProjectById } from "@/lib/projects";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MarkdownView } from "@/components/artifacts/ArtifactRenderer";
import SealedHtmlFrame from "@/components/artifacts/host/SealedHtmlFrame";
import { ArtifactGallery } from "@/components/artifacts/ArtifactCards";
import ExportMenu from "@/components/artifacts/ExportMenu";
import PinLayer from "@/components/artifacts/PinLayer";
import CanvasBoard from "@/components/canvas/CanvasBoard";
import DocEditor from "@/components/docs/DocEditor";
import { SaveState } from "@/hooks/useAutosave";
import BriefWriting from "@/components/insights/BriefWriting";
import ReportSchedule from "@/components/insights/ReportSchedule";
import StoredArtifactRun from "@/components/artifacts/StoredArtifactRun";
import { useAgentSession } from "../../hooks/useAgentSession";
import { getArtifact, getArtifactContent, listArtifacts, listArtifactVersions, resolveArtifact, restoreArtifactVersion } from "../../lib/artifactsApi";
import { frameKeyOf } from "../../lib/frameLinks";
import { AgentEvent } from "../../lib/agentEvents";
import { PlanStatus } from "../../lib/contentEnums";
import { pinPayload, pinThreads } from "../../lib/pins";
import { postPieceLook } from "../../lib/api";
import { answerPieceLook } from "../../lib/pieceCamera";
import { answerOpeningStills, answerSlideRender, changePost, drawPostEvent, focusSlide } from "../../lib/postStream";
import { FrameFormat, boardMediaIds, boardPostIds, frameFormat, heldPlan } from "../../lib/canvasFrames";
import { FILE_KIND } from "../../lib/filePreview";
import { draftReady } from "../../lib/reportDraft";
import { addMedia, loadAsset } from "../../lib/mediaAssets";
import { addVideo, boardVideos } from "../../lib/boardVideos";
import { getPost } from "../../lib/contentApi";
import { Phase } from "../../lib/agentPhase";
import { InsightsEvent } from "../../lib/insightsEvents";
import { editableVersion, frontMatterTitle, sniffFormat, stripFrontMatter } from "../../lib/brief";
import { Row } from "../../lib/agentSession";
import { dataSourceRollup } from "../../lib/toolActivity";
import { loadPreferences, preferencesForMessage } from "../../lib/userPreferences";
import { useChatFolders } from "../../hooks/useChatFolders";

const AGENT_TYPE = "insights";
// `openedGroup` for the brief being written in this session, which has no
// stored group id until its first version lands.
const LIVE_GROUP = "live";
// Ten repaints a second reads as live typing and keeps a long brief's
// re-parse off the per-chunk path.
const BRIEF_REPAINT_MS = 100;

export default function InsightsWorkspace({
  projectId,
  initialPrompt = "",
  conversationId = "",
  artifactId = "",
  // The canvas (/canvas, components/canvas/CanvasWorkspace.jsx): the same
  // session with the right pane as a board of every document, a bar above
  // the split (its tabs), and a callback that tells it which conversation
  // this is and whether it waits on the person.
  board = false,
  banner = null,
  onSession = null,
  // Also the canvas's: which tab this is, and the post it was opened on
  // (lib/canvasLinks.js), on the board before the agent has said a word.
  sessionKey = "",
  postId = "",
  post = null,
  // And the stored document it was opened on, beside the chat from the start.
  documentId = "",
  // What the top bar calls this conversation: on the canvas its tab's title.
  // Elsewhere it is what was asked.
  name = "",
}) {
  const { t } = useLingui();
  const bar = useAppBar();
  // The pane, for what is printed from the page as drawn (ExportMenu's `within`).
  const [paneEl, setPaneEl] = useState(null);
  // onEvent is created once, so it reads the mode from a ref.
  const boardRef = useRef(board);
  boardRef.current = board;
  // The brief: every version this session produced, plus the one being written.
  const [versions, setVersions] = useState([]);
  const [selected, setSelected] = useState(-1);   // -1 = follow the latest
  const [writing, setWriting] = useState("");
  // On the canvas: the content plan the planner skill put up (a proposal, or
  // the plan once accepted). Not a document: it is answered, not versioned.
  const [plan, setPlan] = useState(null);
  // And the posts the post writer put up, newest first, each changed in place.
  const [posts, setPosts] = useState(() => (post ? [{ type: "post", ...post }] : []));
  // And the pictures and clips that are for no post, newest first.
  const [media, setMedia] = useState([]);
  // And the videos in the person's own folders it cut or proposed cuts for.
  const [videos, setVideos] = useState([]);
  const [pane, setPane] = useState("brief");      // brief | data
  // The document alone, over the whole window.
  const [focused, setFocused] = useState(false);
  // Every document this thread has written (latest version per group), and
  // which one the pane is showing: null is the gallery, LIVE_GROUP is the
  // one being written in this session, otherwise a stored group's id.
  const [docs, setDocs] = useState([]);
  const [openedGroup, setOpenedGroup] = useState(null);
  const openedGroupRef = useRef(null);
  openedGroupRef.current = openedGroup;
  // Bumped when a version lands, so the gallery learns about the new group.
  const [docsRefresh, setDocsRefresh] = useState(0);
  // A built report to open once openGroup exists (it is declared below
  // onEvent, which hears of the report first).
  const [toOpen, setToOpen] = useState("");
  // A later open supersedes an earlier one still loading.
  const openTokenRef = useRef(0);
  // What the pane is waiting on. `opening` is a document's versions on their
  // way in; `docsPending` is the thread's document list on a reopen, before
  // we know whether there is anything to show at all. Either way the pane
  // shows the shape of a brief rather than "Nothing written yet", which used
  // to flash for the half-second before the brief you came back for arrived.
  const [opening, setOpening] = useState(false);
  const [docsPending, setDocsPending] = useState(Boolean(conversationId));
  // Streamed brief text also lives in a ref: the event callback would
  // otherwise close over a stale value on every chunk.
  const briefRef = useRef("");
  // At most one repaint per BRIEF_REPAINT_MS while it streams: each repaint
  // re-parses the whole brief so far, and once per chunk made a long brief
  // quadratic.
  const briefTimer = useRef(null);
  // The posture this conversation runs at. Seeded from the stored project,
  // corrected by PIPELINE_STARTED (the backend may step it down for the
  // model), and changed from the composer chip — which writes the project
  // and reaches the agent at its next message.
  const [autonomy, setAutonomy] = useState(
    () => (projectId && getProjectById(projectId)?.autonomyLevel) || AUTONOMY_ASK,
  );

  const body = useMemo(
    () => ({
      project_id: projectId || null,
      prompt: initialPrompt,
      // Resuming extends the stored thread rather than opening a second one,
      // so the brief keeps versioning up from where it left off.
      ...(conversationId ? { conversation_id: conversationId, resume: true } : {}),
      // Carries the deliverable format the agent should write in, among the
      // rest of the profile.
      user_preferences: preferencesForMessage(),
      // On the canvas this session is the canvas agent: the same thread and
      // tools, told about the board its briefs and reports land on.
      ...(board ? { screen: "canvas" } : {}),
      ...(postId && !conversationId ? { post_id: postId } : {}),
      ...(documentId && !conversationId ? { document_id: documentId } : {}),
    }),
    [projectId, initialPrompt, conversationId, board, postId, documentId],
  );

  const onEvent = useCallback((event, { sessionId } = {}) => {
    switch (event.event) {
      case InsightsEvent.ARTIFACT_CHUNK:
        // The brief, arriving. Show it being written rather than waiting for
        // the closing tag — a long brief is a long silence otherwise.
        briefRef.current += event.text || "";
        if (!briefTimer.current) {
          briefTimer.current = setTimeout(() => {
            briefTimer.current = null;
            setWriting(briefRef.current);
          }, BRIEF_REPAINT_MS);
        }
        setPane("brief");
        break;
      case InsightsEvent.ARTIFACT_VERSION: {
        clearTimeout(briefTimer.current);
        briefTimer.current = null;
        briefRef.current = "";
        setWriting("");
        const payload = event.payload || {};
        const versionId = event.version_id;
        setVersions((prev) => [
          ...prev.filter((v) => v.version !== versionId),
          {
            version: versionId,
            // Fallback words are put on at render, where the locale is known.
            label: event.label || "",
            title: payload.title || "",
            format: payload.format || "markdown",
            content: payload.content || "",
          },
        ].sort((a, b) => a.version - b.version));
        setSelected(-1);  // a new version is what you want to be looking at
        // On the canvas the board is what you are looking at: the new
        // version redraws its frame there, and the pane stays where it is.
        if (!boardRef.current || openedGroupRef.current !== null) setOpenedGroup(LIVE_GROUP);
        setDocsRefresh((n) => n + 1);
        setPane("brief");
        break;
      }
      case AgentEvent.PLAN_GENERATED:
        if (!boardRef.current) break;
        setPlan({ type: "plan", ...event.payload });
        // A new proposal is the next thing to answer, so back to the board
        // from whatever document was open. A reopened one was there already.
        if (event.payload?.status === PlanStatus.PROPOSED && !event.replay) {
          setOpenedGroup(null);
          setPane("brief");
        }
        break;
      case AgentEvent.POST_DRAFT_UPDATED:
        if (!boardRef.current) break;
        drawPostEvent(event, (draw) => setPosts((prev) => changePost(prev, event.post_id, draw)));
        if (!event.replay) {
          setOpenedGroup(null);
          setPane("brief");
        }
        break;
      case AgentEvent.MEDIA_ADDED:
        if (!boardRef.current) break;
        setMedia((prev) => addMedia(prev, event));
        if (!event.replay) {
          setOpenedGroup(null);
          setPane("brief");
        }
        break;
      case AgentEvent.VIDEO_ADDED:
        if (!boardRef.current) break;
        setVideos((prev) => addVideo(prev, event));
        if (!event.replay) {
          setOpenedGroup(null);
          setPane("brief");
        }
        break;
      case AgentEvent.SLIDE_RENDER_REQUESTED:
        // The agent is looking at this slide composed; so should the person.
        setPosts((prev) => changePost(prev, event.post_id, (post) => post && focusSlide(post, event.slide_id)));
        answerSlideRender(event, sessionId);
        break;
      case AgentEvent.OPENING_STILLS_REQUESTED:
        answerOpeningStills(event, sessionId);
        break;
      case AgentEvent.PIECE_LOOK_REQUESTED:
        answerPieceLook(event, { agentType: AGENT_TYPE, sessionId, load: getArtifact, post: postPieceLook });
        break;
      case AgentEvent.ARTIFACT_UPDATED: {
        // A report the agent built (BuildReport): open it, as a brief opens.
        const card = event.artifact || {};
        if (card.content_type === RUN_TYPE && card.artifact_id) {
          if (!boardRef.current || openedGroupRef.current !== null) setToOpen(card.artifact_id);
          setDocsRefresh((n) => n + 1);
        } else if ((card.kind === FILE_KIND || frameFormat(card) === FrameFormat.AUDIT) && boardRef.current) {
          // A table or picture the agent wrote, or the audit it ran as a
          // skill: a frame of the board, as itself.
          setDocsRefresh((n) => n + 1);
        }
        break;
      }
      default:
        break;
    }
  }, []);

  // A thread by its id, a fresh question by its text: a different question
  // in the same tab is a different run, and a reload of this one is this
  // one — with the draft it had. On the canvas a tab is the run: the same
  // ready-typed request in a second tab is a second piece of work.
  const handleKey = `${AGENT_TYPE}:${projectId || ""}:${conversationId || `q:${sessionKey || initialPrompt}`}`;
  // A reopened thread comes back with the folders it was given (#603); the
  // stored conversation names them, and the chips show them from the start.
  const seedFolders = useRef(null);
  const onHydrate = useCallback((_events, conversation) => {
    seedFolders.current?.(conversation?.meta);
    if (!boardRef.current) return;
    // A plan and a post are rows, not lines of the transcript, so a reopened
    // or reloaded canvas reads them back: the plan still waiting for an
    // answer, and the posts this chat put up. What is already here is newer.
    const held = heldPlan(conversation?.meta);
    if (held) setPlan((prev) => prev || held);
    setVideos((prev) => [...prev, ...boardVideos(conversation?.meta).filter((video) => !prev.some((shown) => shown.id === video.id))]);
    // One deleted since is simply not there.
    Promise.allSettled(boardPostIds(conversation?.meta).map((id) => getPost(id))).then((read) => {
      const stored = read.filter((r) => r.status === "fulfilled").map((r) => ({ type: "post", ...r.value }));
      setPosts((prev) => [...prev, ...stored.filter((post) => !prev.some((shown) => shown.id === post.id))]);
    });
    Promise.allSettled(boardMediaIds(conversation?.meta).map(loadAsset)).then((read) => {
      const stored = read.filter((r) => r.status === "fulfilled").map((r) => r.value);
      setMedia((prev) => [...prev, ...stored.filter((made) => !prev.some((shown) => shown.id === made.id))]);
    });
  }, []);
  const agent = useAgentSession({
    agentType: AGENT_TYPE,
    notifyAs: board ? t`Canvas` : t`Insights`,
    screen: board ? "canvas" : "workspace",
    body,
    handleKey,
    hydrateThreadState: true,
    onEvent,
    onHydrate,
  });
  const folders = useChatFolders({ agentType: AGENT_TYPE, sessionId: agent.sessionId });
  seedFolders.current = folders.seed;

  // The Data tab is the transcript's own rows, rolled up: every source this
  // thread read, grouped by connector. It fills from the same activity rows
  // the chat shows — live and on a reopened thread alike — so the two can no
  // longer disagree about what the agent read, which is what happened while
  // one filled from step events and the other from stored tool traffic.
  const sources = useMemo(
    () => dataSourceRollup((agent.messages || []).filter((m) => m.role === Row.ACTIVITY).map((m) => m.activity)),
    [agent.messages],
  );

  useEffect(() => {
    const level = agent.started?.autonomy;
    if (level) setAutonomy(level);
  }, [agent.started?.autonomy]);

  // Put a stored document in the right pane: every version of its group,
  // newest selected. `id` is any version's id; the route resolves the group.
  const openGroup = useCallback(async (id) => {
    const token = ++openTokenRef.current;
    setOpening(true);
    try {
      const rows = await listArtifactVersions(id);
      const ordered = [...rows].sort((a, b) => a.version - b.version);
      const loaded = await Promise.all(
        ordered.map(async (row) => {
          // A report the agent built is a run: its data is the row itself
          // (structured_json), drawn by its own layout, never bytes to sniff.
          if (row.content_type === RUN_TYPE) {
            let full = row;
            try {
              full = await getArtifact(row.id);
            } catch {
              /* drawn as "could not be shown" rather than dropped */
            }
            return { id: row.id, version: row.version, byPerson: Boolean(row.meta?.by_person), at: row.created_at, label: `Version ${row.version}`, title: row.title || "", format: "run", content: "", row: full };
          }
          let content = "";
          try {
            content = row.has_content ? await getArtifactContent(row.id) : "";
          } catch {
            /* a version whose bytes are gone still belongs in the picker */
          }
          return {
            id: row.id,
            groupId: row.group_id,
            version: row.version,
            byPerson: Boolean(row.meta?.by_person),
            at: row.created_at,
            label: `Version ${row.version}`,
            title: row.title || "Growth brief",
            // The stored MIME type is authoritative; sniffing is the fallback
            // for rows written before content_type was recorded.
            format: (row.content_type || "").includes("html") ? "html" : sniffFormat(content),
            content,
          };
        }),
      );
      if (token !== openTokenRef.current) return;
      setVersions(loaded);
      setSelected(-1);
      setOpenedGroup(ordered[0]?.group_id || id);
      setPane("brief");
    } catch {
      /* the thread still opens; the pane just starts empty */
    } finally {
      // Only the newest open owns the flag; a superseded one must not clear
      // it under the load that replaced it.
      if (token === openTokenRef.current) setOpening(false);
    }
  }, []);

  useEffect(() => {
    if (!toOpen) return;
    openGroup(toOpen);
    setToOpen("");
  }, [toOpen, openGroup]);

  // From the desk, where opening a brief means opening the thread that
  // argued for it: the named document goes straight into the pane.
  useEffect(() => {
    const named = artifactId || documentId;
    if (named) openGroup(named);
  }, [artifactId, documentId, openGroup]);

  // A thread's documents are its own whether it was reopened or started in
  // this tab. Listing only the reopened ones left a live session with no way
  // to reach the gallery, however many briefs it had written by then.
  const threadId = conversationId || agent.conversationId;

  // Reopening a thread by id alone used to leave the pane empty however many
  // briefs the thread had written — only the desk's ?artifact= link loaded
  // one. Now the thread's documents are listed on open: one is shown as it
  // was, several become the gallery, and nothing needs a click to see the
  // brief you came back for.

  useEffect(() => {
    if (!threadId || !projectId) {
      setDocsPending(false);
      return undefined;
    }
    let cancelled = false;
    listArtifacts({ projectId, agentType: AGENT_TYPE, conversationId: threadId })
      .then((rows) => {
        if (cancelled) return;
        // A file is the board's (lib/filePreview.js); the gallery holds briefs.
        const list = (Array.isArray(rows) ? rows : []).filter((doc) => board || doc.kind !== FILE_KIND);
        setDocs(list);
        if (!board && !artifactId && list.length === 1 && openedGroupRef.current === null) {
          openGroup(list[0].id);
        }
      })
      .catch(() => {
        /* the list is a convenience; the thread still opens */
      })
      .finally(() => {
        if (!cancelled) setDocsPending(false);
      });
    return () => { cancelled = true; };
  }, [threadId, projectId, artifactId, docsRefresh, openGroup, board]);

  function showGallery() {
    openTokenRef.current += 1;  // drop a load still in flight
    setOpening(false);
    setOpenedGroup(null);
    setVersions([]);
    setSelected(-1);
    setPane("brief");
  }

  function handleRetry() {
    clearTimeout(briefTimer.current);
    briefTimer.current = null;
    setWriting("");
    briefRef.current = "";
    agent.retry();
  }

  const shown = versions.length ? versions[selected < 0 ? versions.length - 1 : selected] : null;

  // The newest version of a stored Markdown document is edited where it is
  // read and saves itself (docs/DocEditor.jsx). The one just written is in
  // memory without its id until the list has it, and takes it then.
  const [saving, setSaving] = useState(SaveState.IDLE);
  const newest = shown?.format === "markdown" && !versions.some((v) => v.version > shown.version) ? shown : null;
  const stored = newest && editableVersion({ shown, versions, docs });
  const storedId = stored?.id || "";
  const storedGroup = stored?.groupId || versions.find((v) => v.groupId)?.groupId || "";
  const doc = useMemo(
    () => newest && { id: storedId, groupId: storedGroup, version: newest.version, title: newest.title, content: newest.content },
    [newest, storedId, storedGroup],
  );
  const savedEdit = useCallback((row, content) => {
    setVersions((prev) => [
      ...prev.filter((v) => v.version !== row.version),
      { id: row.id, groupId: row.group_id, version: row.version, byPerson: true, at: row.created_at, label: `Version ${row.version}`, title: row.title || "", format: "markdown", content },
    ].sort((a, b) => a.version - b.version));
    setSelected(-1);
    setDocsRefresh((n) => n + 1);
  }, []);
  const restore = async () => {
    const row = await restoreArtifactVersion(shown.id).catch(() => null);
    if (!row) return;
    setDocsRefresh((n) => n + 1);
    openGroup(row.id);
  };

  // A frame named in the chat (lib/frameLinks.js): back to the board from
  // whatever was open, and the board moves to it. An id the list does not
  // know is an older version's, so the API is asked whose it is.
  const [look, setLook] = useState({ key: "", n: 0 });
  const docsRef = useRef(docs);
  docsRef.current = docs;
  const showFrame = useCallback(async (id) => {
    let key = frameKeyOf(docsRef.current, id);
    if (!key) {
      const doc = await resolveArtifact(projectId, id).catch(() => null);
      key = frameKeyOf(docsRef.current, doc?.group_id || "");
    }
    if (!key) return;
    setOpenedGroup(null);
    setPane("brief");
    setLook((was) => ({ key, n: was.n + 1 }));
  }, [projectId]);

  // Answered once: a board drawn again later stays where the person left it.
  const forgetLook = useCallback(() => setLook((was) => ({ ...was, key: "" })), []);

  // Comment pins on a built report: a comment goes to the agent with its
  // address, and the agent revises the report it names (lib/pins.js).
  const { send: sendToAgent, resolvePin, messages: agentMessages, sessionId: agentSessionId } = agent;
  const pinOnSend = useCallback(
    (text, pin) => sendToAgent(text, { artifact_format: loadPreferences().preferred_artifact_format, pin: pinPayload(pin) }),
    [sendToAgent],
  );
  const pinOnResolve = useCallback((pin) => resolvePin(pinPayload(pin)), [resolvePin]);
  const openThreads = useMemo(() => pinThreads(agentMessages).filter((th) => !th.resolved), [agentMessages]);
  const pins = { threads: openThreads, onSend: pinOnSend, onResolve: pinOnResolve, disabled: !agentSessionId };
  const hasBrief = Boolean(shown) || Boolean(writing);
  // A document on its way in, or a reopened thread whose list has not come
  // back yet: the pane keeps a brief's shape rather than declaring it empty.
  const loadingBrief = !writing && (opening || (docsPending && !hasBrief));
  // The gallery is where the thread's documents live. It opens by itself only
  // when there is a choice to make; with one document the pane shows it, and
  // the header's own button is how you get back to the shelf.
  const gallery = !board && docs.length > 0 && openedGroup === null && !writing && !opening;
  // The canvas's board stands where the gallery does, and also while a brief
  // is being written and before anything is: it is the pane's home.
  const onBoard = board && openedGroup === null && !opening;
  // A report being written is on the board from its verdict on.
  const drafting = board && draftReady(agent.reportDraft);
  // The document's name and state. They belong to the pane header rather than
  // to a strip of its own: the strip under the tabs restated the version the
  // picker beside it already showed, and the document paid for both.
  const liveTitle = useMemo(() => frontMatterTitle(writing), [writing]);
  const docTitle = writing
    ? liveTitle || t`Writing…`
    : shown
      ? shown.title || t`Growth brief`
      : "";
  // What the bar calls a conversation that is not on the canvas: what was asked.
  const asked = useMemo(() => (board ? "" : asLine(initialPrompt) || firstAsk(agentMessages)), [board, initialPrompt, agentMessages]);

  // A connect asked for mid-run comes back to this thread, resumed — never to
  // the ?q= form of this page, which would ask the question again from scratch.
  const connectReturnTo = useMemo(() => {
    const cid = agent.conversationId || conversationId;
    if (!cid) return "";
    // The canvas, on this thread's tab: `/canvas` alone is the canvas home,
    // and a sign-in came back to a new session instead of the one that asked.
    if (board) return `/canvas?${new URLSearchParams({ ...(projectId ? { project: projectId } : {}), c: cid })}`;
    const qs = new URLSearchParams({ conversation: cid });
    if (projectId) qs.set("project", projectId);
    return `/insights/session?${qs}`;
  }, [agent.conversationId, conversationId, projectId, board]);

  // The canvas's tab for this session: which conversation it is, and whether
  // it is waiting on the person (a pause to answer, or a turn that failed).
  const onSessionRef = useRef(onSession);
  onSessionRef.current = onSession;
  const sessionConversation = agent.conversationId || conversationId;
  const sessionNeedsYou = Boolean(agent.pending) || Boolean(agent.error) || plan?.status === PlanStatus.PROPOSED;
  const sessionWorking = agent.isRunning || agent.isAgentTyping;
  // Opening (or reopening, on a reload) says nothing about the run yet: the
  // tab keeps the stored status until the session does. Reported as working,
  // a reload spun the tab while the transcript said it was opening, two
  // loaders for one wait, and for a run that had long finished.
  // A new question is starting a run, so it spins as working.
  const sessionOpening = agent.phase === Phase.STARTING && Boolean(conversationId);
  useEffect(() => {
    onSessionRef.current?.({
      conversationId: sessionConversation,
      needsYou: sessionNeedsYou,
      working: sessionWorking,
      opening: sessionOpening,
    });
  }, [sessionConversation, sessionNeedsYou, sessionWorking, sessionOpening]);

  // On the canvas a file they attach is kept for the board before the send
  // returns (routes/agents.py, _files_to_board), so the list is read again.
  const sendMessage = (content) =>
    agent.send(content, { artifact_format: loadPreferences().preferred_artifact_format }).then(() => {
      if (board && Array.isArray(content) && content.some((block) => block?.type !== "text" || /^<attachment /.test(block.text || ""))) {
        setDocsRefresh((n) => n + 1);
      }
    });

  const chat = (
    <AgentChat
      title={board ? t`Canvas` : t`Insights`}
      draftKey={handleKey}
      phase={agent.phase}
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
      draft={agent.draft}
      isAgentTyping={agent.isAgentTyping}
      isStreaming={agent.isStreaming}
      reconnecting={agent.reconnecting}
      inputDisabled={agent.inputDisabled}
      answerDisabled={!agent.attached}
      onAnswer={agent.answer}
      // The brief format rides on every message, so a dial change reaches
      // the agent now rather than at the next session; the backend restates
      // it to the thread only when it differs from what the thread has read.
      onSendMessage={sendMessage}
      onRetrySend={agent.send}
      onRetry={handleRetry}
      onStop={() => agent.stop({ keepReady: agent.opened })}
      connectReturnTo={connectReturnTo}
      composerTools={
        <ComposerDials projectId={projectId} autonomy={autonomy} onAutonomyChange={setAutonomy} deferred />
      }
      composerAside={<TierDial deferred />}
      composerFolders={folders}
      inputPlaceholder={t`Ask about your growth data…`}
      inputAriaLabel={t`Message the insights agent`}
      // Reopening a stored thread: its rows are on their way and the tab
      // carries its status, so no opening line above them (false hides it).
      startingLabel={conversationId ? false : t`Opening the session…`}
      notice={autonomyStepDown(agent.started, autonomy) && <AutonomyStepDown configured={agent.started.autonomy_configured} />}
    />
  );

  const inDocument = !onBoard && !gallery;
  const paneHead = {
    pane,
    onPane: setPane,
    dataCount: sources.reduce((n, g) => n + g.rows.length, 0),
    title: onBoard ? "" : gallery ? t`All documents` : docTitle,
    saving: inDocument && doc && !writing ? saving : SaveState.IDLE,
    status: onBoard ? "" : writing ? t`being written` : gallery ? t`${docs.length} in this thread` : "",
    docCount: gallery || onBoard ? 0 : docs.length,
    onShowGallery: showGallery,
    board,
    exporting: !onBoard && !gallery && !writing ? shown : null,
    onRestore: inDocument && !writing && shown?.id && versions.at(-1) !== shown ? restore : null,
    onFocus: !onBoard && shown?.content ? () => setFocused(true) : null,
    versions: gallery || onBoard ? [] : versions,
    selected,
    onSelect: setSelected,
  };
  const viewport = (
    <div ref={setPaneEl} className="flex h-full min-h-0 flex-col" data-export-scope="">
      {/* In the app the top bar is this screen's header (ui/app-bar.jsx): the
          conversation is what is open, and the pane's switch and the
          document's buttons are the bar's. The strip is for where there is no
          bar (a /preview scene of the pane). */}
      {bar ? (
        <PaneBar {...paneHead} lead={banner} name={name || asked} within={paneEl} />
      ) : (
        <ArtifactPaneHeader {...paneHead} />
      )}

      {/* Each pane scrolls itself, so a document can fill the height it is
          given instead of being capped at a guessed 74vh inside a scroller
          that then had a second scrollbar of its own. */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {pane !== "brief" ? (
          <DataPane sources={sources} />
        ) : onBoard ? (
          <CanvasBoard
            docs={docs}
            writing={writing}
            draft={agent.reportDraft}
            loading={docsPending}
            pins={pins}
            onOpen={(doc) => openGroup(doc.id)}
            live={shown}
            onOpenLive={() => setOpenedGroup(LIVE_GROUP)}
            plan={plan}
            sessionId={agentSessionId}
            conversationId={sessionConversation || ""}
            look={look}
            onLooked={forgetLook}
            onSendMessage={sendMessage}
            posts={posts}
            media={media}
            videos={videos}
            onPostChanged={(post) => setPosts((prev) => changePost(prev, post.id, () => ({ type: "post", ...post })))}
            idle={agent.phase === Phase.READY && !agent.reconnecting}
            failed={agent.phase === Phase.FAILED}
          />
        ) : gallery ? (
          <div className="h-full overflow-y-auto bg-muted/30">
            <ArtifactGallery docs={docs} onOpen={(doc) => openGroup(doc.id)} />
          </div>
        ) : (
          <BriefPane
            brief={shown}
            doc={doc}
            onSaved={savedEdit}
            onSaving={setSaving}
            onNewer={openGroup}
            writing={writing}
            empty={!hasBrief}
            loading={loadingBrief}
            pins={pins}
            projectId={projectId}
          />
        )}
      </div>

      <DocumentFocus
        open={focused && Boolean(shown?.content)}
        onOpenChange={setFocused}
        brief={shown}
        title={docTitle}
        sub={shown ? t`v${shown.version}` : ""}
      />
    </div>
  );

  const workspace = (
    <SplitWorkspace
      left={chat}
      right={viewport}
      // The canvas's row of conversations is the bar's, where there is one.
      banner={bar ? null : banner}
      bringRight={look.n}
      storageKey={board ? "canvas_split_w" : "insights_split_w"}
      leftLabel={t`Chat`}
      // The words the top bar's switch uses for the same pane.
      rightLabel={board ? t`Board` : t`Report`}
      rightStatus={writing || agent.isRunning || loadingBrief ? "busy" : hasBrief || (board && (docs.length > 0 || plan || posts.length > 0 || media.length > 0 || videos.length > 0)) ? "ready" : "idle"}
      // The pane is for documents. A pull alone used to open it on an empty
      // "Nothing written yet": a lookup answers in chat, and its rows are
      // already there. The canvas keeps its board as long as there is
      // anything to put on it, and the same holds there: a question answered
      // in chat has no board, and the rows it read open from the bar's Data.
      // Until 2026-12-31 one pull opened "Nothing on this desk yet" beside
      // the answer.
      rightEmpty={
        board
          ? pane === "brief" && !hasBrief && !loadingBrief && !plan && !drafting && posts.length === 0 && media.length === 0 && videos.length === 0 && docs.length === 0
          : !hasBrief && !opening && !artifactId && docs.length === 0
      }
    />
  );
  return board ? <ShowFrameProvider value={showFrame}>{workspace}</ShowFrameProvider> : workspace;
}

// How much of a question names its conversation in the bar; the bar truncates the rest by width.
const ASKED_CHARS = 80;

const asLine = (text) => {
  const line = String(text || "").replace(/\s+/g, " ").trim();
  return line.length > ASKED_CHARS ? `${line.slice(0, ASKED_CHARS - 1).trimEnd()}…` : line;
};

/** What the person first asked, as one line: the name of a conversation that has no title yet. */
function firstAsk(messages) {
  const content = messages.find((m) => m.role === Row.USER)?.content;
  if (typeof content === "string") return asLine(content);
  if (!Array.isArray(content)) return "";
  return asLine(content.find((b) => b?.type === "text" && !/^<attachment /.test(b.text || ""))?.text);
}

/**
 * The same header as `ArtifactPaneHeader`, drawn in the top bar (ui/app-bar.jsx).
 *
 * Three states:
 *  - a conversation outside the canvas: Home, what was asked, the open
 *    document as the line of state; Report | Data and the document's buttons;
 *  - the canvas's board: the row of conversations (`lead`) is where you are,
 *    and Board | Data is the one switch. The pane's own tab said "Canvas"
 *    under a bar that said it already, so here it says Board;
 *  - a document open over the board: the way back to the board, the
 *    document's name, and its buttons. The other conversations are one press
 *    away, behind Board.
 */
function PaneBar({ pane, onPane, dataCount = 0, title = "", status = "", docCount = 0, onShowGallery, exporting = null, onRestore = null, onFocus, saving = SaveState.IDLE, versions = [], selected = -1, onSelect, board = false, lead = null, name = "", within = null }) {
  const { t, i18n } = useLingui();
  const onBrief = pane === "brief";
  const overBoard = board && onBrief && Boolean(title) && Boolean(onShowGallery);
  const saved = { [SaveState.SAVING]: t`Saving…`, [SaveState.SAVED]: t`Saved` }[saving];
  const on = selected < 0 ? versions.length - 1 : selected;
  const version = versions[on]?.version;
  const paneSwitch = (
    <BarSwitch
      aria-label={t`What the pane shows`}
      value={onBrief ? "brief" : "data"}
      onChange={onPane}
      options={[
        { value: "brief", label: board ? t`Board` : t`Report` },
        { value: "data", label: dataCount ? t`Data · ${dataCount}` : t`Data` },
      ]}
    />
  );
  const docTools = onBrief && (
    <>
      <BarMenu
        icon={History}
        aria-label={t`Version ${version}, versions`}
        contentClassName="max-h-80 w-64 overflow-y-auto"
        items={versions.length > 1 ? versions.map((v, i) => ({ v, i })).reverse().map(({ v, i }) => {
          const number = v.version;
          const when = v.at ? relativeTime(v.at, { locale: i18n.locale }) : "";
          const who = v.byPerson ? t`By hand` : t`Duct`;
          return {
            key: number,
            icon: i === on ? Check : History,
            current: i === on,
            label: t`Version ${number}`,
            hint: when ? `${who}, ${when}` : who,
            onSelect: () => onSelect(i),
          };
        }) : []}
      >
        {t`v${version}`}
      </BarMenu>
      {onRestore && <BarButton icon={RotateCcw} keep onClick={onRestore}><Trans>Use this version</Trans></BarButton>}
      {exporting && <ExportMenu bar brief={exporting} within={within} />}
      {/* Reading, rather than working: the document over the whole window. */}
      {onFocus && <BarButton icon={Maximize2} onClick={onFocus}><Trans>Full screen</Trans></BarButton>}
    </>
  );
  if (overBoard) {
    return (
      <PageHeader
        trail={[{ label: <Trans>Board</Trans>, onSelect: onShowGallery }]}
        title={title}
        status={saved || status || (version && versions.length <= 1 ? t`v${version}` : "")}
        actions={docTools}
      />
    );
  }
  if (board) {
    return (
      <PageHeader
        trail={[{ href: "/canvas", label: <Trans>Canvas</Trans>, disabled: true }]}
        title={name || t`New session`}
        lead={lead}
        actions={paneSwitch}
      />
    );
  }
  return (
    <PageHeader
      trail={[{ href: "/insights/organic-growth", label: <Trans>Home</Trans> }]}
      title={name || t`Conversation`}
      status={onBrief && title ? [title, saved || status].filter(Boolean).join(" · ") : null}
      actions={
        <>
          {paneSwitch}
          {/* The shelf. A thread writes several documents and the pane shows one. */}
          {onBrief && docCount > 0 && onShowGallery && (
            <BarButton icon={LayoutGrid} onClick={onShowGallery}><Trans>All documents</Trans> <span className="tabular-nums">{docCount}</span></BarButton>
          )}
          {docTools}
        </>
      }
    />
  );
}

/** Whether this run got less freedom than the project is set to.
 *
 * PIPELINE_STARTED carries `autonomy` (what the run got) and
 * `autonomy_configured` (what the project is set to). They differ when the
 * model driving it is not on the allowlist for `auto`, and saying so is the
 * difference between a considered step-down and an agent that mysteriously
 * keeps asking questions. Once the person moves the dial, the run follows it. */
function autonomyStepDown(started, dial) {
  const got = started?.autonomy;
  const set = started?.autonomy_configured;
  return Boolean(got && set && set !== got && (!dial || dial === got));
}

/** The step-down in words. The mode itself is the composer dial's to show. */
function AutonomyStepDown({ configured: level }) {
  const { i18n } = useLingui();
  // The enum is the API's; the word is the composer dial's own label for it.
  const option = AUTONOMY_OPTIONS.find((o) => o.value === level);
  const configured = option ? i18n._(option.label) : level;
  return (
    <span>
      <Trans>Set to {configured}, stepped down for this model.</Trans>
    </span>
  );
}

/**
 * The right pane's chrome, in one strip: which tab, which document, which
 * version, and the way back to the thread's shelf of documents.
 *
 * It used to be two strips — tabs, then a title line restating the version
 * the picker on the first line already named — above a document sitting in a
 * card inside a margin. Three nested surfaces for one page. Exported so
 * /preview can show the strip with the pane under it, which is the only way
 * to judge either.
 */
export function ArtifactPaneHeader({
  pane,
  onPane,
  dataCount = 0,
  title = "",
  status = "",
  docCount = 0,
  onShowGallery,
  // The stored version the download menu is for, or null for none.
  exporting = null,
  // On an older version: make it the newest again.
  onRestore = null,
  onFocus,
  // How the document's own saving stands (hooks/useAutosave.js).
  saving = SaveState.IDLE,
  versions = [],
  selected = -1,
  onSelect,
  // On the canvas the first tab is the board, and the way back to it from a
  // document says so.
  board = false,
}) {
  const { t } = useLingui();
  const onBrief = pane === "brief";
  // A document open on the canvas: the way back to the board stands where
  // the board's tabs were, and the strip is the document's.
  const overBoard = board && onBrief && Boolean(title) && Boolean(onShowGallery);
  const saved = { [SaveState.SAVING]: t`Saving…`, [SaveState.SAVED]: t`Saved` }[saving];
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-border/60 px-2 py-1.5">
      {overBoard ? (
        <button
          type="button"
          onClick={onShowGallery}
          aria-label={t`Back to the canvas`}
          className="flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          <Trans>Board</Trans>
        </button>
      ) : (
        <>
          <PaneTab active={onBrief} onClick={() => onPane("brief")}>
            {board ? <Trans>Canvas</Trans> : <Trans>Artifact</Trans>}
          </PaneTab>
          <PaneTab active={pane === "data"} onClick={() => onPane("data")}>
            <Trans>Data</Trans>{dataCount ? ` · ${dataCount}` : ""}
          </PaneTab>
        </>
      )}

      {onBrief && (title || status) && (
        <div className="ml-1 flex min-w-0 flex-1 items-center gap-1.5 border-l border-border/60 pl-1.5">
          {versions.length > 1 ? (
            <VersionMenu title={title} versions={versions} selected={selected} onSelect={onSelect} />
          ) : (
            // Alone it stands down below a pane of ~28rem, where it truncated
            // to three letters while taking the room the controls needed.
            <span className="hidden truncate pl-1 text-xs font-medium @md:inline" title={title}>{title}</span>
          )}
          {(saved || status) && <span role={saved ? "status" : undefined} className="hidden shrink-0 text-2xs text-muted-foreground @md:inline">{saved || status}</span>}
        </div>
      )}

      <div className="ml-auto flex shrink-0 items-center gap-1">
        {onBrief && onRestore && (
          <Button size="xs" variant="outline" onClick={onRestore}><Trans>Use this version</Trans></Button>
        )}
        {onBrief && !board && docCount > 0 && onShowGallery && (
          // The shelf. A thread writes several documents and the pane shows
          // one; without this the others were reachable only by reopening the
          // thread, and in a live session not at all.
          <button
            type="button"
            onClick={onShowGallery}
            aria-label={t`All documents in this thread`}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <LayoutGrid className="size-3.5" aria-hidden="true" />
            <span className="hidden @md:inline"><Trans>All documents</Trans></span>
            <span className="tabular-nums">{docCount}</span>
          </button>
        )}
        {onBrief && exporting && <ExportMenu brief={exporting} className={ICON_ACTION} />}
        {onBrief && onFocus && (
          // Reading, rather than working: the document over the whole window,
          // with the chat, the rail and the rest of the app out of the way.
          <IconAction icon={Maximize2} label={t`Read full screen`} onClick={onFocus} />
        )}
      </div>
    </div>
  );
}

/** The document's name, and behind it every version it has had: whose each
 *  one is and when, newest first. */
export function VersionMenu({ title, versions, selected = -1, onSelect, className }) {
  const { t, i18n } = useLingui();
  const on = selected < 0 ? versions.length - 1 : selected;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" title={title} aria-label={t`${title}, versions`} className={cn("flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted", className)}>
          <span className="truncate">{title}</span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-64">
        {versions.map((v, i) => ({ v, i })).reverse().map(({ v, i }) => {
          const version = v.version;
          const when = v.at ? relativeTime(v.at, { locale: i18n.locale }) : "";
          return (
            <DropdownMenuItem key={version} onSelect={() => onSelect(i)} aria-current={i === on || undefined}>
              {i === on ? <Check /> : <History />}
              <span className="flex-1 truncate"><Trans>Version {version}</Trans></span>
              <span className="text-xs text-muted-foreground">
                {v.byPerson ? <Trans>By hand</Trans> : <Trans>Duct</Trans>}{when && `, ${when}`}
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// A square control in a strip: 1.75rem, which clears the 24px WCAG target and
// still sits quietly beside a tab. The class is shared because the focus
// view's close button is the same control wrapped in `DialogClose`.
const ICON_ACTION =
  "flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

/** Icon, no label; the name is the tooltip and the accessible name. */
function IconAction({ icon: Icon, label, onClick }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className={ICON_ACTION}>
      <Icon className="size-3.5" aria-hidden="true" />
    </button>
  );
}

function PaneTab({ active, onClick, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      // `shrink-0` and no wrapping: in a narrow pane beside the document
      // controls, "Data · 2" folded onto two lines and took the strip with it.
      className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
        active ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

/** The deliverable. A finished version when there is one, otherwise the one
 *  being written — which is the same document a few seconds earlier.
 *
 *  The document is the pane: full height, full bleed, no card. What sat here
 *  before was a rounded card inside a 1rem margin inside a muted scroller,
 *  with an HTML brief pinned to 74vh inside that — chrome around chrome, and
 *  a second scrollbar, for a page that only ever wanted the room. */
// Exported for /preview only, the UsagePanel/UsageEmpty precedent: these two
// panes' empty states are the states a reviewer most needs to open and the
// ones no fixture-free gallery could otherwise reach.
// A stored run of an artifact (backend service/artifact_store.py ARTIFACT_RUN_JSON).
const RUN_TYPE = "application/vnd.duct.artifact-run+json";

export function BriefPane({
  brief, writing, empty, loading, pins = null, projectId = "", schedule, topModel,
  // The stored document to edit in place, when this is the newest version of
  // one (docs/DocEditor.jsx).
  doc = null, onSaved, onSaving, onNewer,
}) {
  const { t } = useLingui();
  // While it streams there is no parsed version yet, so the front matter has
  // to come off here and the format has to be read from the bytes.
  const live = useMemo(() => stripFrontMatter(writing), [writing]);

  if (writing) {
    return (
      <DocumentPage>
        {sniffFormat(live) === "markdown" ? (
          <MarkdownView source={live} page className="max-w-none px-6 py-8 @2xl:px-12" />
        ) : (
          // Markup is not something to watch arrive: the title, the section
          // being written and the page's shape, until the page itself lands.
          <BriefWriting html={live} className="px-6 py-5" />
        )}
      </DocumentPage>
    );
  }

  if (loading && !brief) {
    return (
      // The page's own anatomy, drawn in skeleton. It swaps texture for words
      // when the bytes land, and never claims the thread is empty while the
      // answer is still on its way.
      <DocumentPage>
        <SkeletonDocument className="px-6 py-5" label={t`Loading the brief`} />
      </DocumentPage>
    );
  }

  if (empty || !brief) {
    return (
      // No CTA on purpose, which is the one case ui/empty-state allows. What
      // fills this pane is the agent deciding an answer is worth keeping, and
      // the control for that is the composer already on screen beside it — a
      // button here could only say "go and type over there".
      <div className="h-full overflow-y-auto p-4">
        <EmptyState icon={FileText} title={t`Nothing written yet`}>
          <Trans>
            An answer worth keeping becomes an artifact here, and versions pile up as it is
            rewritten.
          </Trans>
        </EmptyState>
      </div>
    );
  }

  if (brief.format === "run") {
    const reportId = brief.row?.id || "";
    const report = brief.row;
    const body = <StoredArtifactRun artifact={report} pinnable={Boolean(pins)} className="px-4 py-5 @md:px-6" />;
    return (
      <div className="h-full overflow-y-auto">
        {/* On any version: the schedule names the report, and a refresh
            fills the newest version's sections. */}
        <ReportSchedule projectId={projectId} report={report} schedule={schedule} topModel={topModel} />
        {pins ? (
          <PinLayer
            threads={pins.threads.filter((th) => th.pin.artifact_id === reportId)}
            artifactId={reportId}
            title={brief.title || ""}
            onSend={pins.onSend}
            onResolve={pins.onResolve}
            disabled={pins.disabled}
          >
            {body}
          </PinLayer>
        ) : body}
      </div>
    );
  }

  const title = brief.title || t`Growth brief`;
  if (brief.format === "html") {
    return (
      <SealedHtmlFrame
        title={title}
        html={brief.content}
        className="h-full w-full border-0 bg-white"
      />
    );
  }
  if (doc) {
    return (
      <DocumentPage>
        <DocEditor
          key={doc.groupId || "new"}
          doc={doc}
          projectId={projectId}
          onSaved={onSaved}
          onState={onSaving}
          onNewer={() => onNewer?.(doc.id)}
          comments={pins && { ...pins, threads: pins.threads.filter((th) => th.pin.artifact_id === doc.groupId) }}
        />
      </DocumentPage>
    );
  }
  return (
    <DocumentPage>
      <MarkdownView source={brief.content} page className="max-w-none px-6 py-8 @2xl:px-12" />
    </DocumentPage>
  );
}

/**
 * The document, alone, over the window.
 *
 * A brief is a thing to read, and reading it in a pane beside a transcript is
 * reading it in the corner of a working screen. This is the same `BriefPane`,
 * so there is one renderer and no second copy of the markdown and iframe
 * rules — on the app's dialog, so the portal, the focus trap, Escape and the
 * scroll lock come with it. The portal is the load-bearing part: the pane
 * declares `container-type`, and a `fixed` overlay rendered inside one is
 * positioned against the pane rather than the window.
 */
export function DocumentFocus({ open, onOpenChange, brief, title = "", sub = "" }) {
  const { t } = useLingui();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-export-scope=""
        showCloseButton={false}
        // Pinned to all four edges, not centred-and-sized. `inset-0` alone
        // defines the box, so there is no width or height for the browser to
        // resolve and nothing to fall back to: a fixed box that is given a
        // centre and a size shrinks to fit its own header the moment one of
        // those utilities does not reach it, which is a narrow column of
        // document in the middle of the window.
        className="inset-0 h-auto max-h-none w-auto max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 bg-background p-0"
      >
        <DialogTitle className="sr-only">{title || t`Document`}</DialogTitle>
        {/* Everything the reader needs and nothing else: what this is, a way
            to keep it, a way out. No tabs, no version picker — those are for
            working with documents, and this is for reading one. */}
        <div className="flex shrink-0 items-center gap-2 border-b border-border/60 px-3 py-1.5">
          <span className="truncate text-xs font-medium">{title}</span>
          {sub && <span className="shrink-0 text-2xs text-muted-foreground">{sub}</span>}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <ExportMenu brief={brief} className={ICON_ACTION} />
            <DialogClose asChild>
              <button
                type="button"
                title={t`Leave full screen`}
                aria-label={t`Leave full screen`}
                className={ICON_ACTION}
              >
                <Minimize2 className="size-3.5" aria-hidden="true" />
              </button>
            </DialogClose>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          <BriefPane brief={brief} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The page a written brief sits on. One surface, floor to ceiling, centred
 *  when the pane is wider than a column of text is worth. The page that is
 *  read is the page that is typed in (docs/DocEditor.jsx). */
function DocumentPage({ children }) {
  return (
    <div className="@container h-full overflow-y-auto bg-card">
      <div data-export-root="" className="mx-auto flex min-h-full w-full max-w-3xl flex-col *:flex-1">{children}</div>
    </div>
  );
}

/**
 * Every source this thread read, grouped by connector.
 *
 * The transcript says what the agent did and when; this says what it has, in
 * one place, which is the question you ask after forty turns rather than
 * during them. Both are the same rows — `dataSourceRollup` over the
 * transcript's activity cards — so the pane cannot claim a pull the chat
 * never showed.
 */
export function DataPane({ sources }) {
  const { i18n, t } = useLingui();
  if (!sources?.length) {
    return (
      // This one does get a CTA, because its most common cause is actionable:
      // the pane stays empty for a whole thread when nothing is connected, and
      // that is the state the agent spends the conversation apologising for.
      <div className="h-full overflow-y-auto p-4">
        <EmptyState
          icon={Database}
          title={t`No sources pulled yet`}
          actions={
            <Button size="sm" variant="outline" asChild>
              <Link href="/connections"><Trans>Open the Toolbox</Trans></Link>
            </Button>
          }
        >
          <Trans>
            Each source Duct reads shows up here with the period it covers, and the provider’s
            own words when a pull fails.
          </Trans>
        </EmptyState>
      </div>
    );
  }
  return (
    <div className="h-full space-y-4 overflow-y-auto p-4">
      {sources.map((group) => {
        const name = CONNECTOR_NAMES[group.source]
          ? i18n._(CONNECTOR_NAMES[group.source])
          : String(group.source || "").replace(/_/g, " ");
        return (
          // A heading and its rows, not a card: the connector is named once,
          // at the top, and each pull under it is the transcript's own row
          // with the name left off — one vocabulary, two places to meet it.
          <section key={group.source}>
            <header className="flex items-center gap-2 px-1 pb-1">
              <span className="flex size-4 items-center justify-center [&_img]:size-4 [&_svg]:size-4">
                {LOGOS[group.source] || <Database className="size-3.5" aria-hidden="true" />}
              </span>
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{name}</span>
              <span className="shrink-0 text-2xs text-muted-foreground">
                {group.failed > 0 ? (
                  <Trans>{group.ok} read · {group.failed} failed</Trans>
                ) : (
                  <Plural value={group.ok} one="# pull" other="# pulls" />
                )}
              </span>
            </header>
            <div className="border-l border-border/60 pl-2">
              {group.rows.map((row) => (
                <ActivityRow key={row.id} activity={row} named={false} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
