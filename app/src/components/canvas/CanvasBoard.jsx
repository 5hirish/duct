"use client";

/**
 * The canvas's board: everything a session has written, on one page.
 *
 * The insights workspace shows one document at a time and keeps the rest on a
 * shelf of thumbnails. Here each document is a frame at reading size, in the
 * order the session wrote them, so the report, the brief that argued for it
 * and the next report sit under one scroll and a comment is one click on the
 * part it is about. Opening a frame is the workspace's own document view
 * (versions, download, the weekly refresh): this file draws no second one.
 *
 * What a frame draws depends on what it holds, and each keeps the rules its
 * renderer already had:
 *  - a report (a run of an artifact): the artifact's own layout at its full
 *    height, under a PinLayer, because pointing at a part is the canvas's
 *    whole argument;
 *  - an HTML brief: a sandboxed frame under the frame policy, at a fixed
 *    height with its own scroll (a model's page cannot be measured from out
 *    here);
 *  - a Markdown brief: clipped to the same height with a way to read on;
 *  - a content plan: Content Studio's own plan pane, its Accept, Modify and
 *    Reject included. One per session and always first, because until it is
 *    answered it is the one thing here that waits on the person;
 *  - a post: Content Studio's own post pane, so it is edited, reviewed and
 *    published here the way it is there. Newest first, under the plan;
 *  - a picture or a clip that is for no post: itself, with its name. Two side
 *    by side where there is room, because the usual question is which one;
 *  - a video in a folder on the person's computer: played from there, or the
 *    way to its cut list (VideoFrame.jsx).
 *
 * `loadFrame` fetches one document's bytes and is a prop so /preview can hand
 * in a fixture. Frames below the fold wait until someone scrolls near them.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileText, LayoutPanelTop, Maximize2 } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { MarkdownView } from "@/components/artifacts/ArtifactRenderer";
import PinLayer from "@/components/artifacts/PinLayer";
import StoredArtifactRun from "@/components/artifacts/StoredArtifactRun";
import VideoFrameBody, { videoLength } from "@/components/canvas/VideoFrame";
import PlanViewport from "@/components/content/PlanViewport";
import PostViewport from "@/components/content/PostViewport";
import PublishModal from "@/components/content/PublishModal";
import BriefWriting from "@/components/insights/BriefWriting";
import AssetMedia from "@/components/media/AssetMedia";
import EmptyState from "@/components/ui/empty-state";
import { Skeleton, SkeletonDocument } from "@/components/ui/skeleton";
import { useNearViewport } from "@/hooks/useNearViewport";
import { getArtifact, getArtifactContent } from "@/lib/artifactsApi";
import { frontMatterTitle, sniffFormat, stripFrontMatter } from "@/lib/brief";
import { FrameFormat, frameFormat, liveCovered } from "@/lib/canvasFrames";
import { PlanStatus, PostStatus } from "@/lib/contentEnums";
import { relativeTime } from "@/lib/format";
import { withFramePolicy } from "@/lib/framePolicy";
import { mediaUrl } from "@/lib/contentApi";
import { isClip, mediaTitle } from "@/lib/mediaAssets";

// One height for every document that is not drawn at its own: tall enough to
// read a screen of, short enough that the next frame is a scroll away.
const WINDOW = "h-[32rem]";
const CLIP = "max-h-[32rem]";
// A plan is answered from here, so it gets room for its bar, why it was made
// and a week of days, and scrolls inside for the rest of the month.
const PLAN_WINDOW = "h-[40rem]";
const PLAN_FRAME = "plan";
// A slide at 9:16 with its caption under it.
const POST_WINDOW = "h-[44rem]";

// The row of frame names stays on top of whatever is scrolled to.
const NAMES_HEIGHT = 48;

/** Bring a frame to the top of the board, and move nothing else. The
 *  browser's scrollIntoView also scrolls every box around the board, the app's
 *  own shell included, when the board has no room left to give: a post near
 *  the end of it pushed the header off the screen. */
function reveal(board, frame, behavior = "auto") {
  if (!board || !frame) return;
  const top = board.scrollTop + frame.getBoundingClientRect().top - board.getBoundingClientRect().top - NAMES_HEIGHT;
  board.scrollTo({ top, behavior });
}

/** One stored document, ready to draw: a run's row, or a brief's bytes. */
export async function loadStoredFrame(doc) {
  if (frameFormat(doc) === FrameFormat.RUN) {
    return { format: FrameFormat.RUN, row: await getArtifact(doc.id) };
  }
  const content = doc.has_content ? await getArtifactContent(doc.id) : "";
  const stored = frameFormat(doc);
  // The stored type is the authority; sniffing is for rows written before
  // one was recorded.
  return { format: stored === FrameFormat.OTHER ? sniffFormat(content) : stored, content };
}

export default function CanvasBoard({
  docs = [],
  writing = "",
  loading = false,
  pins = null,
  onOpen,
  // The brief this session finished writing, still in memory: drawn until
  // the stored list shows it (lib/canvasFrames.js, liveCovered).
  live = null,
  onOpenLive,
  loadFrame = loadStoredFrame,
  // The content plan this session proposed or saved (PLAN_GENERATED), the
  // session it answers to, and how a word about it reaches the agent.
  plan = null,
  sessionId = "",
  onSendMessage,
  // The posts this session wrote or opened (POST_DRAFT_UPDATED), newest
  // first; `onPostChanged` is one the person published from here. `idle` and
  // `failed` are the session's, for the post pane's own buttons.
  posts = [],
  onPostChanged,
  // The pictures and clips it made for no post (MEDIA_ADDED), newest first.
  media = [],
  // The videos it cut on this computer, or proposed cuts for (VIDEO_ADDED),
  // newest first; `openVideo` is how one is played, a prop for /preview.
  videos = [],
  openVideo,
  idle = false,
  failed = false,
}) {
  const { t } = useLingui();
  const board = useRef(null);
  const frames = useRef(new Map());
  const fresh = !writing && live?.content && !liveCovered(docs, live) ? live : null;
  const count = docs.length + (writing || fresh ? 1 : 0) + (plan ? 1 : 0) + posts.length + media.length + videos.length;

  // A plan that just arrived is why the person is looking: bring it into view.
  const proposal = plan?.proposal_id || "";
  useEffect(() => {
    if (proposal) reveal(board.current, frames.current.get(PLAN_FRAME));
  }, [proposal]);

  // Likewise a post that just appeared.
  const newestPost = posts[0]?.id || "";
  useEffect(() => {
    if (newestPost) reveal(board.current, frames.current.get(newestPost));
  }, [newestPost]);

  const newestMedia = media[0]?.id || "";
  useEffect(() => {
    if (newestMedia) reveal(board.current, frames.current.get(newestMedia));
  }, [newestMedia]);

  const newestVideo = videos[0]?.id || "";
  useEffect(() => {
    if (newestVideo) reveal(board.current, frames.current.get(newestVideo));
  }, [newestVideo]);

  if (count === 0) {
    return (
      <div className="h-full overflow-y-auto bg-muted/30 p-4">
        {loading ? (
          <FrameShell title={<Skeleton className="h-4 w-40" />}>
            <SkeletonDocument className="px-6 py-5" label={t`Loading the canvas`} />
          </FrameShell>
        ) : (
          // No button, the one case ui/empty-state allows: what fills the
          // board is the agent writing something, and the composer that asks
          // for it is already on screen beside this.
          <EmptyState icon={LayoutPanelTop} title={t`Nothing on the canvas yet`}>
            <Trans>
              Every report, brief, plan, post and picture this session makes lands here. Click any part of a report
              to comment on it, and Duct answers on that spot.
            </Trans>
          </EmptyState>
        )}
      </div>
    );
  }

  const anchorFor = (key) => (el) => {
    if (el) frames.current.set(key, el);
    else frames.current.delete(key);
  };
  const goTo = (key) => reveal(board.current, frames.current.get(key), "smooth");

  return (
    <div ref={board} className="h-full overflow-y-auto bg-muted/30">
      {count > 1 && (
        // Where everything is, when there is more than one thing: a frame
        // three scrolls down is otherwise a rumour.
        <nav
          aria-label={t`Frames on this canvas`}
          className="sticky top-0 z-10 flex gap-1.5 overflow-x-auto border-b border-border/60 bg-background/95 px-3 py-1.5 backdrop-blur"
        >
          {plan && (
            <FrameChip title={plan.name || t`Content plan`} onClick={() => goTo(PLAN_FRAME)} />
          )}
          {posts.map((post) => (
            <FrameChip key={post.id} title={post.topic || t`Post`} onClick={() => goTo(post.id)} />
          ))}
          {media.map((made) => (
            <FrameChip key={made.id} title={mediaTitle(made) || t`Picture`} onClick={() => goTo(made.id)} />
          ))}
          {videos.map((video) => (
            <FrameChip key={video.id} title={video.title || t`Video`} onClick={() => goTo(video.id)} />
          ))}
          {docs.map((doc) => {
            const title = doc.title || t`Untitled`;
            return (
              <FrameChip key={doc.group_id || doc.id} title={title} onClick={() => goTo(doc.group_id || doc.id)} />
            );
          })}
        </nav>
      )}
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-3 @md:p-4">
        {plan && (
          <PlanFrame
            plan={plan}
            sessionId={sessionId}
            onSendMessage={onSendMessage}
            anchor={anchorFor(PLAN_FRAME)}
          />
        )}
        {posts.map((post) => (
          <PostFrame
            key={post.id}
            post={post}
            named={posts.length > 1}
            onSendMessage={onSendMessage}
            onChanged={onPostChanged}
            idle={idle}
            failed={failed}
            anchor={anchorFor(post.id)}
          />
        ))}
        {media.length > 0 && (
          <div className={`grid items-start gap-4 ${media.length > 1 ? "@2xl:grid-cols-2" : ""}`}>
            {media.map((made) => <MediaFrame key={made.id} media={made} anchor={anchorFor(made.id)} />)}
          </div>
        )}
        {videos.map((video) => (
          <FrameShell key={video.id} anchor={anchorFor(video.id)} title={video.title || t`Video`} meta={videoLength(video)}>
            <VideoFrameBody video={video} open={openVideo} />
          </FrameShell>
        ))}
        {writing && <WritingFrame writing={writing} />}
        {fresh && <LiveFrame live={fresh} onOpen={onOpenLive} />}
        {docs.map((doc) => (
          <StoredFrame
            key={doc.group_id || doc.id}
            doc={doc}
            pins={pins}
            onOpen={onOpen}
            loadFrame={loadFrame}
            anchor={anchorFor(doc.group_id || doc.id)}
          />
        ))}
      </div>
    </div>
  );
}

function FrameChip({ title, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="max-w-[14rem] shrink-0 truncate rounded-full border border-border bg-card px-2.5 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      title={title}
    >
      {title}
    </button>
  );
}

/** A frame that is one of Content Studio's own panes, which brings its header
 *  and scrolls inside. */
function PaneFrame({ anchor, label, height, children }) {
  return (
    <section
      ref={anchor}
      aria-label={label}
      className={`overflow-hidden rounded-xl border border-border bg-card shadow-sm ${height}`}
    >
      {children}
    </section>
  );
}

/** The plan, in the pane Content Studio shows it in. It brings its own header
 *  (the plan's name and dates), so the frame adds none. A plan turned down has
 *  no days left to scroll, so then the frame is only as tall as its note. */
function PlanFrame({ plan, sessionId, onSendMessage, anchor }) {
  const { t } = useLingui();
  const bare = plan.status === PlanStatus.REJECTED && !plan.days?.length;
  return (
    <PaneFrame anchor={anchor} label={plan.name || t`Content plan`} height={bare ? "" : PLAN_WINDOW}>
      <PlanViewport payload={plan} sessionId={sessionId} onSendMessage={onSendMessage} />
    </PaneFrame>
  );
}

/** One post, in the pane Content Studio shows it in, its header included. What
 *  the pane says to the agent ("Feedback on slide 2: …") names the post when
 *  the board holds more than one, because the agent may have another open. */
function PostFrame({ post, named, onSendMessage, onChanged, idle, failed, anchor }) {
  const { t } = useLingui();
  const [publishing, setPublishing] = useState(null);
  const topic = post.topic || "";
  return (
    <PaneFrame anchor={anchor} label={topic || t`Post`} height={POST_WINDOW}>
      <PostViewport
        payload={post}
        onSendMessage={onSendMessage && ((text) => onSendMessage(named && topic ? `About the post "${topic}": ${text}` : text))}
        idle={idle}
        failed={failed}
        canPublish={post.status !== PostStatus.POSTED}
        onPublish={setPublishing}
      />
      {publishing && (
        <PublishModal open onClose={() => setPublishing(null)} post={publishing} onPublished={onChanged} />
      )}
    </PaneFrame>
  );
}

/** A picture or a clip by itself. Changing one is said in the chat; what is
 *  here is looking at it and taking it away. */
function MediaFrame({ media, anchor }) {
  const { t } = useLingui();
  const clip = isClip(media);
  const title = mediaTitle(media) || (clip ? t`Clip` : t`Picture`);
  const seconds = media.params?.duration_seconds;
  return (
    <FrameShell
      anchor={anchor}
      title={title}
      meta={clip && seconds ? t`${seconds} s` : null}
      action={
        <a
          href={mediaUrl(media.url)}
          download
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t`Download ${title}`}
          title={t`Download`}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <Download className="size-3.5" aria-hidden="true" />
        </a>
      }
    >
      <div className="p-3"><AssetMedia asset={media} zoom /></div>
    </FrameShell>
  );
}

/** The frame's own chrome: a name, what state it is in, a way in. No
 *  `overflow-hidden` on the card, because a pin's popover hangs over its edge. */
function FrameShell({ title, meta = null, action = null, anchor, children }) {
  return (
    <section ref={anchor} className="rounded-xl border border-border bg-card shadow-sm">
      <header className="flex min-h-10 items-center gap-2 border-b border-border/60 px-3 py-1.5">
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h3>
        {meta && <span className="shrink-0 text-2xs text-muted-foreground">{meta}</span>}
        {action}
      </header>
      {children}
    </section>
  );
}

/** The brief being written this second: the same words the workspace's pane
 *  streams, as the frame they are about to become. */
function WritingFrame({ writing }) {
  const { t } = useLingui();
  const live = useMemo(() => stripFrontMatter(writing), [writing]);
  const title = useMemo(() => frontMatterTitle(writing), [writing]);
  return (
    <FrameShell title={title || t`Writing…`} meta={t`being written`}>
      <div className={`${CLIP} overflow-y-auto rounded-b-xl`}>
        {sniffFormat(live) === "markdown" ? (
          <MarkdownView source={live} className="max-w-none px-4 py-4 @md:px-6" />
        ) : (
          <BriefWriting html={live} className="px-4 py-4 @md:px-6" />
        )}
      </div>
    </FrameShell>
  );
}

/** The brief this session just finished, from memory. */
function LiveFrame({ live, onOpen }) {
  const { t } = useLingui();
  const title = live.title || t`Growth brief`;
  const version = live.version;
  return (
    <FrameShell title={title} meta={t`v${version}`} action={<OpenAction title={title} onOpen={onOpen} />}>
      <FrameBody frame={{ format: live.format, content: live.content }} title={title} pins={null} onReadOn={onOpen} />
    </FrameShell>
  );
}

function OpenAction({ title, onOpen }) {
  const { t } = useLingui();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t`Open ${title}`}
      title={t`Open: versions, download, full screen`}
      className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      <Maximize2 className="size-3.5" aria-hidden="true" />
    </button>
  );
}

function StoredFrame({ doc, pins, onOpen, loadFrame, anchor }) {
  const { i18n, t } = useLingui();
  const [frame, setFrame] = useState(null);
  const [failed, setFailed] = useState(false);
  const [nearRef, near] = useNearViewport();

  // `doc.id` is the group's newest version, so a revision is a new id and a
  // refetch: the frame redraws itself when the agent rewrites what it holds.
  useEffect(() => {
    if (!near) return undefined;
    let cancelled = false;
    setFailed(false);
    loadFrame(doc)
      .then((loaded) => { if (!cancelled) setFrame(loaded); })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, loadFrame, near]);

  const title = doc.title || t`Untitled`;
  const version = doc.version;
  const when = relativeTime(doc.created_at, { locale: i18n.locale });

  return (
    <div ref={nearRef}>
      <FrameShell
        anchor={anchor}
        title={title}
        meta={when ? t`v${version} · ${when}` : t`v${version}`}
        action={<OpenAction title={title} onOpen={() => onOpen?.(doc)} />}
      >
        {failed ? (
          <p className="flex items-center gap-2 px-4 py-6 text-sm text-muted-foreground">
            <FileText className="size-4 shrink-0" aria-hidden="true" />
            <Trans>This one could not be loaded. Open it to try again.</Trans>
          </p>
        ) : !frame ? (
          <SkeletonDocument className="px-4 py-5 @md:px-6" label={t`Loading ${title}`} />
        ) : (
          <FrameBody frame={frame} title={title} pins={pins} onReadOn={() => onOpen?.(doc)} />
        )}
      </FrameShell>
    </div>
  );
}

function FrameBody({ frame, title, pins, onReadOn }) {
  if (frame.format === FrameFormat.RUN) {
    const report = frame.row;
    const reportId = report?.id || "";
    const body = <StoredArtifactRun artifact={report} pinnable={Boolean(pins)} className="px-4 py-5 @md:px-6" />;
    if (!pins) return body;
    return (
      <PinLayer
        threads={pins.threads.filter((th) => th.pin.artifact_id === reportId)}
        artifactId={reportId}
        title={title}
        onSend={pins.onSend}
        onResolve={pins.onResolve}
        disabled={pins.disabled}
        screen="canvas"
      >
        {body}
      </PinLayer>
    );
  }
  if (frame.format === FrameFormat.HTML) {
    return (
      <iframe
        title={title}
        srcDoc={withFramePolicy(frame.content)}
        // See ArtifactRenderer: scripts on, same-origin off, requests blocked.
        sandbox="allow-scripts allow-modals"
        className={`${WINDOW} w-full rounded-b-xl border-0 bg-white`}
      />
    );
  }
  return <ClippedMarkdown source={frame.content} onReadOn={onReadOn} />;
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
      <div ref={box} className={`${CLIP} overflow-hidden rounded-b-xl`}>
        <MarkdownView source={stripFrontMatter(source)} className="max-w-none px-4 py-4 @md:px-6" />
      </div>
      {clipped && (
        <div className="absolute inset-x-0 bottom-0 flex justify-center rounded-b-xl bg-gradient-to-t from-card via-card/90 to-transparent pb-3 pt-12">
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
