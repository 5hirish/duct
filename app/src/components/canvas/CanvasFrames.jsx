"use client";

/**
 * What each frame on the canvas holds, drawn the same way wherever it sits:
 * on the desk (CanvasDesk), in the phone's column (CanvasBoard), or alone in
 * the desk's focused view.
 *
 * Each frame keeps the rules its renderer already had:
 *  - a report (a run of an artifact): the artifact's own layout at its full
 *    height, under a PinLayer, because pointing at a part is the canvas's
 *    whole argument;
 *  - the SEO audit's report (the site-audit skill): the report the SEO Audit
 *    screen draws, under the same pins, and "Draft the fix" on a fix asks the canvas
 *    agent for that one fix in this chat;
 *  - an HTML brief: a sandboxed frame under the frame policy, at a fixed
 *    height with its own scroll (a model's page cannot be measured from out
 *    here);
 *  - a Markdown brief: clipped to the same height with a way to read on;
 *  - a content plan: Content Studio's own plan pane, its Accept, Modify and
 *    Reject included. One per session and always first, because until it is
 *    answered it is the one thing here that waits on the person;
 *  - a post: Content Studio's own post pane, so it is edited, reviewed and
 *    published here the way it is there;
 *  - a picture or a clip that is for no post: itself, with its name;
 *  - a video in a folder on the person's computer: played from there, or the
 *    way to its cut list (VideoFrame.jsx);
 *  - a file the person attached or the agent wrote (kind `file`): itself,
 *    whatever its type, in FilePreview.jsx, under the same pins as a report.
 *
 *  - a report being written: its verdict, then its page as far as it goes,
 *    static, or an app's figures, under "being written"; it becomes the
 *    stored report in the same place (lib/reportDraft.js).
 *
 * A frame is `bare` when what it holds is a picture of something already (a
 * photo, a clip, a page somebody designed): no box is drawn round it.
 *
 * `useBoardFrames` turns the session's documents into one list of frames
 * (`{ key, kind, title, body, … }`), in the order the desk lays them out:
 * the plan, then what the session wrote, oldest first. A body reads where it
 * is drawn from `FrameMode`: on the desk it is laid out at its frame's
 * reading width and drawn at the desk's zoom (`ZoomBox`); in the focused view
 * it has the whole box and nothing is clipped.
 */

import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChartColumn, Download, FileText, Film, Image as ImageIcon, LayoutTemplate, PenLine } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { ErrorCard } from "@/components/ui/error-card";
import { onConnectionRecovered } from "@/lib/connection";
import { MarkdownView } from "@/components/artifacts/ArtifactRenderer";
import PinLayer from "@/components/artifacts/PinLayer";
import StoredArtifactRun from "@/components/artifacts/StoredArtifactRun";
import DraftView from "@/components/artifacts/host/DraftView";
// A static import on purpose: what it draws with (the artifact host and its
// blocks) is already here through StoredArtifactRun, so there is nothing
// heavy left to load late.
import SiteHealthReport from "@/components/audit/SiteHealthReport";
import SealedHtmlFrame from "@/components/artifacts/host/SealedHtmlFrame";
import PlanViewport from "@/components/content/PlanViewport";
import PostViewport from "@/components/content/PostViewport";
import PublishModal from "@/components/content/PublishModal";
import BriefWriting from "@/components/insights/BriefWriting";
import AssetMedia from "@/components/media/AssetMedia";
import VideoFrameBody, { videoLength } from "@/components/canvas/VideoFrame";
import { SkeletonDocument } from "@/components/ui/skeleton";
import { useNearViewport } from "@/hooks/useNearViewport";
import { artboardOf } from "@/lib/artboards";
import { downloadArtifact, getArtifact, getArtifactBlob, getArtifactContent } from "@/lib/artifactsApi";
import { frontMatterTitle, sniffFormat, stripFrontMatter } from "@/lib/brief";
import { FrameFormat, frameFormat, liveCovered } from "@/lib/canvasFrames";
import { canShare } from "@/lib/shareLinks";
import { frameKeyOf } from "@/lib/frameLinks";
import { CACHED_ENTRY_MAX_BYTES } from "@/lib/offlineCache";
import { PlanStatus, PostStatus } from "@/lib/contentEnums";
import { mediaUrl } from "@/lib/contentApi";
import { Preview, fetchesBytes, fileFrame, previewKind } from "@/lib/filePreview";
import { formatBytes, relativeTime } from "@/lib/format";
import { LoadError, canRetry, loadError } from "@/lib/loadError";
import { isClip, mediaTitle } from "@/lib/mediaAssets";
import { draftReady, draftRevises, draftStoredAs } from "@/lib/reportDraft";
import { boardFixAsk } from "@/lib/siteHealth";
import { cn } from "@/lib/utils";
import FilePreview, { fileIcon, fileLabel } from "./FilePreview";

// One height for every document that is not drawn at its own: tall enough to
// read a screen of, short enough that the next frame is a scroll away.
const WINDOW = "h-[32rem]";
const CLIP = "max-h-[32rem]";
// A plan is answered from here, so it gets room for its bar, why it was made
// and a week of days, and scrolls inside for the rest of the month.
const PLAN_WINDOW = "h-[40rem]";
// A slide at 9:16 with its caption under it.
const POST_WINDOW = "h-[44rem]";

export const PLAN_FRAME = "plan";
const WRITING_FRAME = "writing";
const LIVE_FRAME = "live";
/** A report being written (lib/reportDraft.js). Its stored frame names it as
 *  `succeeds`, and the desk gives it this one's place. */
export const DRAFT_FRAME = "draft";
/** Frames drawn from memory, replaced by a stored frame later: placed on the
 *  desk, never saved there. */
export const TRANSIENT_FRAMES = new Set([WRITING_FRAME, LIVE_FRAME, DRAFT_FRAME]);

/** What a frame is, which sets its reading width on the desk
 *  (lib/canvasLayout.js FRAME_WIDTH) and its icon. */
export const FrameKind = Object.freeze({
  RUN: "run",
  HTML: "html",
  MARKDOWN: "markdown",
  DOC: "doc",
  WRITING: "writing",
  PLAN: "plan",
  POST: "post",
  MEDIA: "media",
  FILE: "file",
  VIDEO: "video",
});

export const FrameMode = Object.freeze({ COLUMN: "column", DESK: "desk", FOCUS: "focus" });
const FrameModeContext = createContext(FrameMode.COLUMN);
export const FrameModeProvider = FrameModeContext.Provider;
export function useFrameMode() {
  return useContext(FrameModeContext);
}

// On the desk, "read all of it" opens the frame's focused view; elsewhere it
// is the workspace's document view, as before the desk.
const FocusFrameContext = createContext(null);
export const FocusFrameProvider = FocusFrameContext.Provider;

const KIND_ICON = {
  [FrameKind.RUN]: ChartColumn,
  [FrameKind.HTML]: FileText,
  [FrameKind.MARKDOWN]: FileText,
  [FrameKind.DOC]: FileText,
  [FrameKind.WRITING]: PenLine,
  [FrameKind.PLAN]: CalendarDays,
  [FrameKind.POST]: PenLine,
  [FrameKind.VIDEO]: Film,
};

export function frameIcon(frame) {
  if (frame.kind === FrameKind.MEDIA) return frame.clip ? Film : ImageIcon;
  if (frame.kind === FrameKind.FILE) return fileIcon(frame.preview);
  if (frame.writing) return PenLine;
  if (frame.artboard) return LayoutTemplate;
  return KIND_ICON[frame.kind] || FileText;
}

// Drawn from the stored row's data (structured_json), which the list leaves
// out, never from bytes to sniff: a report, and the SEO audit's report.
const ROW_FORMATS = new Set([FrameFormat.RUN, FrameFormat.AUDIT]);

/** One stored document, ready to draw: a report's row, or a brief's bytes. */
export async function loadStoredFrame(doc) {
  if (ROW_FORMATS.has(frameFormat(doc))) {
    return { format: frameFormat(doc), row: await getArtifact(doc.id) };
  }
  if (frameFormat(doc) === FrameFormat.FILE) {
    // Too big or of a kind nothing draws: a card, and nothing is fetched.
    return { format: FrameFormat.FILE, file: await fileFrame(doc, fetchesBytes(doc) ? await getArtifactBlob(doc) : null) };
  }
  const content = doc.has_content ? await getArtifactContent(doc.id) : "";
  const stored = frameFormat(doc);
  // The stored type is the authority; sniffing is for rows written before
  // one was recorded.
  return { format: stored === FrameFormat.OTHER ? sniffFormat(content) : stored, content };
}

/** `load`, asked once per document version: the desk and its focused view
 *  draw the same frame, and the second should not fetch it again. A failed
 *  load is forgotten, so opening the frame tries again. */
export function cacheLoads(load) {
  const seen = new Map();
  return (doc) => {
    const key = doc?.id;
    if (!seen.has(key)) {
      const pending = Promise.resolve().then(() => load(doc));
      pending.catch(() => seen.delete(key));
      seen.set(key, pending);
    }
    return seen.get(key);
  };
}

const KIND_OF_FORMAT = {
  [FrameFormat.RUN]: FrameKind.RUN,
  // A report like any other on the desk: its width, its icon, its pins.
  [FrameFormat.AUDIT]: FrameKind.RUN,
  [FrameFormat.HTML]: FrameKind.HTML,
  [FrameFormat.MARKDOWN]: FrameKind.MARKDOWN,
};

const byOldest = (a, b) => String(a.created_at || "").localeCompare(String(b.created_at || ""));

/**
 * Every frame the board draws, in desk order. Props are CanvasBoard's.
 * Each frame: `key` (stable across reloads, the saved layout's key), `kind`,
 * `title`, `meta`, `onOpen` (the workspace's document view), `download`,
 * `buildsOn` (the keys of the frames it rests on), `transient` (drawn from
 * memory and replaced by a stored frame later, so never saved), and `body`, an element that draws the same in every mode.
 */
export function useBoardFrames({
  docs, writing, draft = null, live, onOpen, onOpenLive, loadFrame, pins, plan, sessionId, onSendMessage, posts, onPostChanged, media, videos = [], openVideo, idle, failed,
}) {
  const { i18n, t } = useLingui();
  const fresh = !writing && live?.content && !liveCovered(docs, live) ? live : null;
  const load = useMemo(() => cacheLoads(loadFrame), [loadFrame]);

  // Pre-warm offscreen board frames gently (concurrency 2) so persistent
  // IndexedDB cache already holds their contents before the server goes away.
  useEffect(() => {
    const targets = [...docs]
      .sort(byOldest)
      // A file too big to keep would be downloaded for nothing: it waits
      // until it is looked at.
      .filter((doc) => doc?.id && (frameFormat(doc) !== FrameFormat.FILE
        || (fetchesBytes(doc) && (doc.size_bytes ?? 0) <= CACHED_ENTRY_MAX_BYTES)));
    if (targets.length === 0) return undefined;
    let cancelled = false;
    let cursor = 0;
    const CONCURRENCY = 2;
    const worker = async () => {
      while (!cancelled && cursor < targets.length) {
        const doc = targets[cursor];
        cursor += 1;
        await load(doc).catch(() => {});
      }
    };
    const workers = Math.min(CONCURRENCY, targets.length);
    for (let i = 0; i < workers; i += 1) {
      void worker();
    }
    return () => { cancelled = true; };
  }, [docs, load]);

  return useMemo(() => {
    const out = [];
    if (plan) {
      const name = plan.name || t`Content plan`;
      out.push({
        key: PLAN_FRAME,
        kind: FrameKind.PLAN,
        title: name,
        // A new proposal is a new arrival, though the frame is the same one.
        arrival: plan.proposal_id || "",
        body: <PlanBody plan={plan} sessionId={sessionId} onSendMessage={onSendMessage} />,
      });
    }
    // The report being written: its own frame until the stored list has it,
    // then the stored frame, in its place. A revision of a report already
    // here is that report's frame, marked, until its new version lands.
    const storedAs = draftStoredAs(draft, docs);
    const revises = draftRevises(draft, docs);
    for (const doc of [...docs].sort(byOldest)) {
      const title = doc.title || t`Untitled`;
      const version = doc.version;
      const when = relativeTime(doc.created_at, { locale: i18n.locale });
      const format = frameFormat(doc);
      if (format === FrameFormat.FILE) {
        out.push(fileDocFrame(doc, { pins, load, i18n, t }));
        continue;
      }
      out.push({
        key: doc.group_id || doc.id,
        kind: KIND_OF_FORMAT[format] || FrameKind.DOC,
        artboard: artboardOf(doc),
        bare: Boolean(artboardOf(doc)),
        buildsOn: doc.builds_on,
        // A report takes comment pins; on the desk their toggle is in the
        // frame's title bar rather than over the shrunken report.
        commentable: Boolean(pins) && ROW_FORMATS.has(format),
        title,
        meta: doc === revises ? t`being revised` : when ? t`v${version} · ${when}` : t`v${version}`,
        succeeds: doc === storedAs ? DRAFT_FRAME : undefined,
        // The workspace's document view reads a brief's bytes or a run, and
        // would open the audit's report as an empty page: no way there yet.
        onOpen: onOpen && format !== FrameFormat.AUDIT ? () => onOpen(doc) : null,
        // The stored row a public link is made of (#838), where one can be.
        share: canShare(doc) ? doc : null,
        // Whoever a fix would be handed to is working unless the session is
        // idle, so the audit's "Draft the fix" buttons wait, as its own screen's do.
        body: <StoredBody doc={doc} title={title} pins={pins} onOpen={onOpen} loadFrame={load} onSendMessage={onSendMessage} busy={!idle} />,
      });
    }
    if (!storedAs && !revises && draftReady(draft)) {
      out.push({
        key: DRAFT_FRAME,
        // A run's width, so the stored report lands in the same box.
        kind: FrameKind.RUN,
        artboard: draft.artboard,
        bare: Boolean(draft.artboard),
        // Named by the ids the agent was given, which are the frames' own.
        buildsOn: (draft.buildsOn || []).map((id) => frameKeyOf(docs, id)).filter(Boolean),
        writing: true,
        transient: true,
        title: draft.title,
        meta: t`being written`,
        body: <DraftBody draft={draft} />,
      });
    }
    if (writing) {
      out.push({
        key: WRITING_FRAME,
        kind: FrameKind.WRITING,
        transient: true,
        title: frontMatterTitle(writing) || t`Writing…`,
        meta: t`being written`,
        body: <WritingBody writing={writing} />,
      });
    } else if (fresh) {
      const title = fresh.title || t`Growth brief`;
      const version = fresh.version;
      out.push({
        key: LIVE_FRAME,
        kind: KIND_OF_FORMAT[fresh.format] || FrameKind.DOC,
        transient: true,
        title,
        meta: t`v${version}`,
        onOpen: onOpenLive || null,
        body: <FrameBody frame={{ format: fresh.format, content: fresh.content }} title={title} pins={null} onReadOn={onOpenLive} />,
      });
    }
    const named = posts.length > 1;
    for (const post of [...posts].reverse()) {
      out.push({
        key: post.id,
        kind: FrameKind.POST,
        title: post.topic || t`Post`,
        body: <PostBody post={post} named={named} onSendMessage={onSendMessage} onChanged={onPostChanged} idle={idle} failed={failed} />,
      });
    }
    for (const made of [...media].reverse()) {
      const clip = isClip(made);
      const title = mediaTitle(made) || (clip ? t`Clip` : t`Picture`);
      const seconds = made.params?.duration_seconds;
      out.push({
        key: made.id,
        kind: FrameKind.MEDIA,
        bare: true,
        clip,
        title,
        meta: clip && seconds ? t`${seconds} s` : null,
        download: mediaUrl(made.url),
        body: <MediaBody media={made} />,
      });
    }
    // A video in a folder on the person's computer: played from there, or the
    // way to its cut list. The board holds a card about it, never the file.
    for (const video of [...videos].reverse()) {
      out.push({
        key: video.id,
        kind: FrameKind.VIDEO,
        bare: true,
        title: video.title || t`Video`,
        meta: videoLength(video),
        body: <VideoFrameBody video={video} open={openVideo} />,
      });
    }
    return out;
    // `t` and `i18n` change with the language, which is all they carry here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, writing, draft, fresh, onOpen, onOpenLive, load, pins, plan, sessionId, onSendMessage, posts, onPostChanged, media, videos, openVideo, idle, failed, i18n.locale]);
}

const BARE_PREVIEWS = new Set([Preview.IMAGE, Preview.VIDEO]);

/** A file's frame: its name, what it is and how big, a download, and the
 *  same pins a report takes. The workspace's document view is for briefs,
 *  so a file opens alone on the desk and has no versions button. */
function fileDocFrame(doc, { pins, load, i18n, t }) {
  const title = doc.filename || doc.title || t`File`;
  const version = doc.version;
  const facts = [fileLabel(title, doc.content_type || ""), formatBytes(doc.size_bytes, { locale: i18n.locale })].filter(Boolean).join(" · ");
  return {
    key: doc.group_id || doc.id,
    kind: FrameKind.FILE,
    preview: previewKind(doc.content_type, title),
    bare: BARE_PREVIEWS.has(previewKind(doc.content_type, title)),
    commentable: Boolean(pins),
    title,
    meta: version > 1 ? t`v${version} · ${facts}` : facts,
    onDownload: () => downloadArtifact(doc).catch(() => {}),
    body: <StoredBody doc={doc} title={title} pins={pins} loadFrame={load} />,
  };
}

/**
 * On the desk: lay `children` out at the frame's reading width and draw them
 * at the desk's zoom (`--desk-z`, set on the desk by CanvasDesk). The box
 * takes the drawn height, measured, so the frame's border fits what is in
 * it. Elsewhere it is nothing at all.
 *
 * The scale is on the inside of this box and never on the frame or a
 * PinLayer above it: PinLayer places a pin by subtracting two measured
 * boxes, which is only right when its own box is drawn at the size it is
 * laid out. So a report's pins land on the part they name at any zoom.
 */
export function ZoomBox({ clip = false, children }) {
  const mode = useFrameMode();
  if (mode !== FrameMode.DESK) return children;
  return <Zoomed clip={clip}>{children}</Zoomed>;
}

function Zoomed({ clip, children }) {
  const outer = useRef(null);
  const inner = useRef(null);
  useLayoutEffect(() => {
    const box = outer.current;
    const content = inner.current;
    if (!box || !content) return undefined;
    // Written to the element rather than held in state: it changes with
    // every zoom step and nothing else needs to hear of it.
    const fit = () => {
      box.style.height = `calc(var(--desk-z) * ${content.offsetHeight}px)`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(fit);
    watch.observe(content);
    return () => watch.disconnect();
  }, []);
  return (
    <div ref={outer} className={cn("relative", clip && "overflow-hidden rounded-xl")}>
      <div
        ref={inner}
        className="@container absolute left-0 top-0 origin-top-left"
        style={{ width: "calc(100% / var(--desk-z))", transform: "scale(var(--desk-z))" }}
      >
        {children}
      </div>
    </div>
  );
}

/** The plan, in the pane Content Studio shows it in. A plan turned down has
 *  no days left to scroll, so then it is only as tall as its note. */
function PlanBody({ plan, sessionId, onSendMessage }) {
  const focused = useFrameMode() === FrameMode.FOCUS;
  const bare = plan.status === PlanStatus.REJECTED && !plan.days?.length;
  return (
    <ZoomBox clip>
      <div className={bare ? "" : focused ? "h-full" : PLAN_WINDOW}>
        <PlanViewport payload={plan} sessionId={sessionId} onSendMessage={onSendMessage} />
      </div>
    </ZoomBox>
  );
}

/** One post, in the pane Content Studio shows it in, its header included. What
 *  the pane says to the agent ("Feedback on slide 2: …") names the post when
 *  the board holds more than one, because the agent may have another open. */
function PostBody({ post, named, onSendMessage, onChanged, idle, failed }) {
  const focused = useFrameMode() === FrameMode.FOCUS;
  const [publishing, setPublishing] = useState(null);
  const topic = post.topic || "";
  return (
    <ZoomBox clip>
      <div className={focused ? "h-full" : POST_WINDOW}>
        <PostViewport
          payload={post}
          onSendMessage={onSendMessage && ((text) => onSendMessage(named && topic ? `About the post "${topic}": ${text}` : text))}
          idle={idle}
          failed={failed}
          canPublish={post.status !== PostStatus.POSTED}
          onPublish={setPublishing}
        />
      </div>
      {publishing && <PublishModal open onClose={() => setPublishing(null)} post={publishing} onPublished={onChanged} />}
    </ZoomBox>
  );
}

/** A picture or a clip by itself. Changing one is said in the chat; what is
 *  here is looking at it and taking it away. */
function MediaBody({ media }) {
  const focused = useFrameMode() === FrameMode.FOCUS;
  return (
    <ZoomBox>
      <div className={focused ? "mx-auto w-full max-w-3xl p-6" : undefined}>
        <AssetMedia asset={media} zoom className={focused ? undefined : "max-h-none w-full rounded-xl"} />
      </div>
    </ZoomBox>
  );
}

/** The report being written this second, as the frame it is about to
 *  become (host/DraftView.jsx). In the focused view, at a report's measure. */
function DraftBody({ draft }) {
  const focused = useFrameMode() === FrameMode.FOCUS;
  return (
    <ZoomBox>
      <div className={focused ? "mx-auto w-full max-w-3xl" : undefined}>
        <DraftView draft={draft} className="px-4 py-5 @md:px-6" />
      </div>
    </ZoomBox>
  );
}

/** The brief being written this second: the same words the workspace's pane
 *  streams, as the frame they are about to become. */
function WritingBody({ writing }) {
  const focused = useFrameMode() === FrameMode.FOCUS;
  const live = useMemo(() => stripFrontMatter(writing), [writing]);
  return (
    <ZoomBox>
      <div className={focused ? "mx-auto w-full max-w-3xl" : `${CLIP} overflow-y-auto rounded-xl`}>
        {sniffFormat(live) === "markdown" ? (
          <MarkdownView source={live} className="max-w-none px-4 py-4 @md:px-6" />
        ) : (
          <BriefWriting html={live} className="px-4 py-4 @md:px-6" />
        )}
      </div>
    </ZoomBox>
  );
}

function StoredBody({ doc, title, pins, onOpen, loadFrame, onSendMessage, busy }) {
  const { t } = useLingui();
  const focusFrame = useContext(FocusFrameContext);
  const readOn = () => (focusFrame ? focusFrame(doc.group_id || doc.id) : onOpen?.(doc));
  const [frame, setFrame] = useState(null);
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [nearRef, near] = useNearViewport();
  const frameRef = useRef({ docId: null, value: null });

  // Automatically retry stalled frames as soon as connectivity or local backend recovers.
  useEffect(() => {
    if (!failed) return undefined;
    return onConnectionRecovered(() => setAttempt((n) => n + 1));
  }, [failed]);

  // `doc.id` is the group's newest version, so a revision is a new id and a
  // refetch: the frame redraws itself when the agent rewrites what it holds.
  useEffect(() => {
    if (!near) return undefined;
    let cancelled = false;
    setFailed("");
    loadFrame(doc)
      .then((loaded) => {
        if (cancelled) return;
        frameRef.current = { docId: doc.id, value: loaded };
        setFrame(loaded);
      })
      .catch((err) => {
        if (cancelled) return;
        const alreadyLoaded = frameRef.current.docId === doc.id && frameRef.current.value != null;
        if (!alreadyLoaded) setFailed(loadError(err));
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, loadFrame, near, attempt]);

  return (
    <div ref={nearRef} className="h-full">
      {failed ? (
        // At its own size whatever the zoom: a failure that cannot be read
        // is a blank frame.
        <FrameError code={failed} onRetry={() => setAttempt((n) => n + 1)} />
      ) : !frame ? (
        <ZoomBox>
          <SkeletonDocument className="px-4 py-5 @md:px-6" label={t`Loading ${title}`} />
        </ZoomBox>
      ) : (
        <FrameBody frame={frame} title={title} pins={pins} onReadOn={readOn} doc={doc} onSendMessage={onSendMessage} busy={busy} />
      )}
    </div>
  );
}

const FAILED_WHY = {
  [LoadError.OFFLINE]: msg`You’re offline. Nothing is lost, and it opens by itself once you’re back.`,
  [LoadError.UNREACHABLE]: msg`Duct isn’t answering right now. Nothing is lost, and it opens by itself once Duct is back.`,
  [LoadError.GONE]: msg`It was deleted, or it’s in a project you’re no longer in.`,
  [LoadError.MISSING]: msg`Its file can’t be found. It may have been made in another copy of Duct, on another computer.`,
  [LoadError.NO_ACCESS]: msg`Your account can’t open it. Ask someone in the project to check your access.`,
  [LoadError.FAILED]: msg`Something went wrong on Duct’s side. Nothing is lost.`,
};

function FrameError({ code, onRetry }) {
  const { i18n } = useLingui();
  return (
    <ErrorCard
      className="border-transparent"
      title={<Trans>This didn’t open</Trans>}
      action={
        canRetry(code) && (
          <Button type="button" variant="outline" size="sm" className="pointer-coarse:h-11" onClick={onRetry}>
            <Trans>Try again</Trans>
          </Button>
        )
      }
    >
      {i18n._(FAILED_WHY[code])}
    </ErrorCard>
  );
}

// On the desk and in the focused view PinLayer's own Comment bar (its first
// child) is hidden: the frame's title bar presses it instead (CanvasDesk.jsx,
// usePinToggle). Left in the focused view, it floated over the report's first
// lines as a see-through button with the text running under it.
const DESK_PINS = "[&>[data-pin-ui]:first-child]:hidden";
const barOwnsPins = (mode) => mode === FrameMode.DESK || mode === FrameMode.FOCUS;

/** The SEO audit's report, drawn as the SEO Audit screen draws it. "Draft the fix"
 *  asks for that one fix in this chat, by its number and with none of the
 *  report's words (`boardFixAsk` says why); with nobody to ask, the cards
 *  have no button. */
function AuditBody({ row, pinnable, onSendMessage, busy }) {
  const onFix = useMemo(() => onSendMessage && ((fix) => onSendMessage(boardFixAsk(fix))), [onSendMessage]);
  return <SiteHealthReport data={row?.structured_json?.structured_data} onFix={onFix} busy={busy} pinnable={pinnable} />;
}

/** `onSendMessage` and `busy` are for a frame with a button that asks the
 *  agent for something (the audit's fixes); the others take neither. */
export function FrameBody({ frame, title, pins, onReadOn, doc = null, onSendMessage, busy = false }) {
  const mode = useFrameMode();
  const focused = mode === FrameMode.FOCUS;
  if (frame.format === FrameFormat.FILE) return <FileBody file={frame.file} doc={doc} title={title} pins={pins} onReadOn={onReadOn} />;
  if (ROW_FORMATS.has(frame.format)) {
    const report = frame.row;
    const reportId = report?.id || "";
    const audit = frame.format === FrameFormat.AUDIT;
    const body = audit ? (
      <AuditBody row={report} pinnable={Boolean(pins)} onSendMessage={onSendMessage} busy={busy} />
    ) : (
      <StoredArtifactRun artifact={report} pinnable={Boolean(pins)} className="px-4 py-5 @md:px-6" />
    );
    // Edge to edge, so the frame's rounded corners have to cut it.
    const edge = Boolean(artboardOf(report));
    if (!pins) return <ZoomBox clip={edge}>{body}</ZoomBox>;
    const layer = (
      <PinLayer
        threads={pins.threads.filter((th) => th.pin.artifact_id === reportId)}
        artifactId={reportId}
        title={title}
        onSend={pins.onSend}
        onResolve={pins.onResolve}
        disabled={pins.disabled}
        screen="canvas"
        className={barOwnsPins(mode) ? DESK_PINS : undefined}
      >
        <ZoomBox clip={edge}>{body}</ZoomBox>
      </PinLayer>
    );
    // The audit's report centres itself at its own measure (SiteHealthReport).
    if (!focused || audit) return layer;
    return <div className={cn("mx-auto w-full", edge ? "max-w-7xl py-4 @md:py-6" : "max-w-3xl")}>{layer}</div>;
  }
  if (frame.format === FrameFormat.HTML) {
    return (
      <ZoomBox clip>
        <SealedHtmlFrame
          title={title}
          html={frame.content}
          className={cn("w-full rounded-xl border-0 bg-white", focused ? "h-full" : WINDOW)}
        />
      </ZoomBox>
    );
  }
  if (focused) {
    return <MarkdownView source={stripFrontMatter(frame.content)} className="mx-auto max-w-3xl px-4 py-6 @md:px-6" />;
  }
  return (
    <ZoomBox>
      <ClippedMarkdown source={frame.content} onReadOn={onReadOn} />
    </ZoomBox>
  );
}

/** A file, drawn as itself. Markdown and HTML go through the brief renderers
 *  above (HTML in the sealed frame); the rest is FilePreview's. Pins as on a
 *  report: on the desk the title bar holds the toggle. */
function FileBody({ file, doc, title, pins, onReadOn }) {
  const mode = useFrameMode();
  const onDownload = doc ? () => downloadArtifact(doc).catch(() => {}) : null;
  const body =
    file.kind === "markdown" || file.kind === "html" ? (
      <div data-pin-block="file" data-pin-label={file.name} className="relative">
        <FrameBody frame={{ format: file.kind, content: file.text }} title={title} pins={null} onReadOn={onReadOn} />
        {file.kind === "html" && <div aria-hidden="true" className="absolute inset-0 hidden in-[.cursor-crosshair]:block" />}
      </div>
    ) : (
      <FilePreview file={file} onDownload={onDownload} />
    );
  if (!pins || !doc) return body;
  const layer = (
    <PinLayer
      threads={pins.threads.filter((th) => th.pin.artifact_id === doc.id)}
      artifactId={doc.id}
      title={title}
      onSend={pins.onSend}
      onResolve={pins.onResolve}
      disabled={pins.disabled}
      screen="canvas"
      className={cn(barOwnsPins(mode) && DESK_PINS, mode === FrameMode.FOCUS && "flex h-full flex-col")}
    >
      {mode === FrameMode.FOCUS ? <div className="min-h-0 flex-1">{body}</div> : body}
    </PinLayer>
  );
  return layer;
}

/** A Markdown brief, a screen of it. The fade and the way on appear only when
 *  there is more than fits, which a short note never has. */
function ClippedMarkdown({ source, onReadOn }) {
  const box = useRef(null);
  const [clipped, setClipped] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [source]);

  return (
    <div className="relative">
      <div ref={box} className={`${CLIP} overflow-hidden rounded-xl`}>
        <MarkdownView source={stripFrontMatter(source)} className="max-w-none px-4 py-4 @md:px-6" />
      </div>
      {clipped && (
        <div className="absolute inset-x-0 bottom-0 flex justify-center rounded-xl bg-gradient-to-t from-card via-card/90 to-transparent pb-3 pt-12">
          <button
            type="button"
            onClick={onReadOn}
            className="rounded-full border border-border bg-card px-3 py-1 text-xs font-medium shadow-sm transition-colors hover:bg-muted"
          >
            <Trans>Read all of it</Trans>
          </button>
        </div>
      )}
    </div>
  );
}

/** A frame's download control, the same in every frame header: a link for
 *  a picture at its own address (`href`), a button for a file the app has
 *  to fetch as a member (`onDownload`). */
export function DownloadLink({ href, onDownload, title, className, style, iconStyle }) {
  const { t } = useLingui();
  const look = cn(
    "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring outline-none",
    className,
  );
  const icon = <Download className="size-4" style={iconStyle} aria-hidden="true" />;
  if (onDownload) {
    return (
      <button type="button" onClick={onDownload} aria-label={t`Download ${title}`} title={t`Download`} style={style} className={look}>
        {icon}
      </button>
    );
  }
  return (
    <a href={href} download target="_blank" rel="noopener noreferrer" aria-label={t`Download ${title}`} title={t`Download`} style={style} className={look}>
      {icon}
    </a>
  );
}
