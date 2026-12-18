"use client";

/**
 * The canvas's board: everything a session has made, as frames.
 *
 * On a computer or a tablet the board is a desk you pan, zoom and arrange
 * (CanvasDesk): every frame at once, where you put it, kept per conversation.
 * On a phone it is one column of frames scrolled top to bottom, because pan
 * and zoom fight the page's own scrolling under a thumb and a phone's width
 * holds one frame anyway. That is a question about the device, not about the
 * box the board sits in (a desktop window's half pane is narrow too and still
 * wants the desk), so it asks the window, like the sidebar's drawer does.
 *
 * What each frame draws, and the rules each keeps, are in CanvasFrames.jsx.
 * Opening a frame's versions is the workspace's own document view (versions,
 * download, the weekly refresh): this file draws no second one.
 *
 * `loadFrame` fetches one document's bytes and is a prop so /preview can hand
 * in a fixture. Frames out of sight wait until they come near.
 */

import { useEffect, useRef } from "react";
import { LayoutPanelTop, Maximize2 } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import EmptyState from "@/components/ui/empty-state";
import { Skeleton, SkeletonDocument } from "@/components/ui/skeleton";
import { useIsMobile } from "@/hooks/use-mobile";
import CanvasDesk, { DESK_DOTS } from "./CanvasDesk";
import {
  DownloadLink,
  FrameKind,
  FrameMode,
  FrameModeProvider,
  PLAN_FRAME,
  loadStoredFrame,
  useBoardFrames,
} from "./CanvasFrames";

export { loadStoredFrame };

// The row of frame names stays on top of whatever is scrolled to.
const NAMES_HEIGHT = 48;

/** Bring a frame to the top of the column, and move nothing else. The
 *  browser's scrollIntoView also scrolls every box around the board, the app's
 *  own shell included, when the board has no room left to give: a post near
 *  the end of it pushed the header off the screen. */
function reveal(board, frame, behavior = "auto") {
  if (!board || !frame) return;
  const top = board.scrollTop + frame.getBoundingClientRect().top - board.getBoundingClientRect().top - NAMES_HEIGHT;
  board.scrollTo({ top, behavior });
}

// How long a frame the person asked for is held in view while the frames
// above it are still loading, and growing, after the pane opens.
const HOLD_MS = 2500;

/** Bring a frame into view and keep it there while the column settles, until
 *  the person scrolls. Returns what stops it. */
function hold(board, frame) {
  if (!board || !frame) return () => {};
  reveal(board, frame);
  const grew = new ResizeObserver(() => reveal(board, frame));
  for (const el of frame.parentElement.children) grew.observe(el);
  const stop = () => {
    grew.disconnect();
    clearTimeout(timer);
    for (const type of HANDS) board.removeEventListener(type, stop);
  };
  const timer = setTimeout(stop, HOLD_MS);
  for (const type of HANDS) board.addEventListener(type, stop, { passive: true });
  return stop;
}
const HANDS = ["wheel", "touchstart", "pointerdown", "keydown"];

export default function CanvasBoard({
  docs = [],
  writing = "",
  // The report being written this second (lib/reportDraft.js): a frame
  // that becomes the stored report in its place.
  draft = null,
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
  // The stored conversation, which the desk keeps its layout under. Empty
  // until the first message is stored: the desk arranges itself meanwhile.
  conversationId = "",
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
  // The frame a word in the chat pointed at (`key`), and a count so pointing
  // at the same one again moves there again; `onLooked` once it has.
  look = null,
  onLooked,
  // Where the conversation's arrangement is read and kept (CanvasDesk's
  // defaults are the API); a prop so /preview can play a second device.
  layoutStore = null,
}) {
  const { t } = useLingui();
  const phone = useIsMobile();
  const frames = useBoardFrames({
    docs, writing, draft, live, onOpen, onOpenLive, loadFrame, pins, plan, sessionId, onSendMessage, posts, onPostChanged, media, videos, openVideo, idle, failed,
  });

  if (frames.length === 0) {
    return (
      <div className="h-full overflow-y-auto bg-muted/30 p-4" style={{ backgroundImage: DESK_DOTS, backgroundSize: "20px 20px" }}>
        {loading ? (
          <ColumnFrame title={<Skeleton className="h-4 w-40" />}>
            <SkeletonDocument className="px-6 py-5" label={t`Loading the canvas`} />
          </ColumnFrame>
        ) : (
          // No button, the one case ui/empty-state allows: what fills the
          // desk is the agent making something, and the composer that asks
          // for it is already on screen beside this.
          <EmptyState icon={LayoutPanelTop} title={t`Nothing on this desk yet`}>
            <Trans>
              Tell Duct what this tab is for, for example “Plan three posts for the launch on Jan 12”. Every
              report, brief, plan, post and picture it makes lands here.
            </Trans>
          </EmptyState>
        )}
      </div>
    );
  }

  if (!phone) return <CanvasDesk frames={frames} conversationId={conversationId} look={look} onLooked={onLooked} pins={pins} idle={idle} {...layoutStore} />;
  return <CanvasColumn frames={frames} look={look} onLooked={onLooked} />;
}

/** The phone's board: one column, the plan first, then posts, pictures and
 *  documents newest first, with a row of names to jump between them. */
function CanvasColumn({ frames, look = null, onLooked }) {
  const { t } = useLingui();
  const board = useRef(null);
  const anchors = useRef(new Map());

  const ordered = columnOrder(frames);
  const media = ordered.filter((f) => f.kind === FrameKind.MEDIA);
  const rest = ordered.filter((f) => f.kind !== FrameKind.MEDIA);
  const firstDoc = rest.findIndex((f) => !PANE_KINDS.has(f.kind));

  // A plan, post or picture that just arrived is why the person is looking:
  // bring it into view.
  const plan = frames.find((f) => f.key === PLAN_FRAME);
  const proposal = plan?.arrival || "";
  const newestPost = ordered.find((f) => f.kind === FrameKind.POST)?.key || "";
  const newestMedia = media[0]?.key || "";
  useEffect(() => {
    if (proposal) reveal(board.current, anchors.current.get(PLAN_FRAME));
  }, [proposal]);
  useEffect(() => {
    if (newestPost) reveal(board.current, anchors.current.get(newestPost));
  }, [newestPost]);
  useEffect(() => {
    if (newestMedia) reveal(board.current, anchors.current.get(newestMedia));
  }, [newestMedia]);

  const letGo = useRef(() => {});
  useEffect(() => {
    if (!look?.key) return;
    letGo.current();
    letGo.current = hold(board.current, anchors.current.get(look.key));
    onLooked?.();
  }, [look, onLooked]);
  useEffect(() => () => letGo.current(), []);

  const anchorFor = (key) => (el) => {
    if (el) anchors.current.set(key, el);
    else anchors.current.delete(key);
  };
  const goTo = (key) => reveal(board.current, anchors.current.get(key), "smooth");
  const draw = (frame) =>
    PANE_KINDS.has(frame.kind) ? (
      <PaneFrame key={frame.key} anchor={anchorFor(frame.key)} label={frame.title}>
        {frame.body}
      </PaneFrame>
    ) : (
      <ColumnFrame
        key={frame.key}
        anchor={anchorFor(frame.key)}
        title={frame.title}
        meta={frame.meta}
        bare={frame.bare}
        action={
          frame.download || frame.onDownload ? (
            <DownloadLink href={frame.download} onDownload={frame.onDownload} title={frame.title} />
          ) : frame.onOpen ? (
            <OpenAction title={frame.title} onOpen={frame.onOpen} />
          ) : null
        }
      >
        {frame.body}
      </ColumnFrame>
    );

  return (
    <FrameModeProvider value={FrameMode.COLUMN}>
      <div ref={board} className="h-full overflow-y-auto bg-muted/30">
        {ordered.length > 1 && (
          // Where everything is, when there is more than one thing: a frame
          // three scrolls down is otherwise a rumour.
          <nav
            aria-label={t`Frames on this canvas`}
            className="sticky top-0 z-10 flex gap-1.5 overflow-x-auto border-b border-border/60 bg-background/95 px-3 py-1.5 backdrop-blur"
          >
            {ordered.map((frame) => (
              <FrameChip key={frame.key} title={frame.title} onClick={() => goTo(frame.key)} />
            ))}
          </nav>
        )}
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-3 @md:p-4">
          {rest.slice(0, firstDoc < 0 ? rest.length : firstDoc).map(draw)}
          {media.length > 0 && (
            <div className={`grid items-start gap-4 ${media.length > 1 ? "@2xl:grid-cols-2" : ""}`}>{media.map(draw)}</div>
          )}
          {firstDoc >= 0 && rest.slice(firstDoc).map(draw)}
        </div>
      </div>
    </FrameModeProvider>
  );
}

// Content Studio's panes bring their own header, so their frame adds none.
const PANE_KINDS = new Set([FrameKind.PLAN, FrameKind.POST]);
const COLUMN_RANK = { [FrameKind.PLAN]: 0, [FrameKind.POST]: 1, [FrameKind.MEDIA]: 2, [FrameKind.WRITING]: 3 };

/** The column's order: what waits on the person, then the newest first. The
 *  desk's list is oldest first, so each group is read backwards. */
function columnOrder(frames) {
  const rank = (f) => COLUMN_RANK[f.kind] ?? (f.transient ? 3 : 4);
  return [...frames].reverse().sort((a, b) => rank(a) - rank(b));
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

/** A frame that is one of Content Studio's own panes. */
function PaneFrame({ anchor, label, children }) {
  return (
    <Card ref={anchor} role="group" aria-label={label} className="gap-0 overflow-hidden p-0 shadow-sm">
      {children}
    </Card>
  );
}

/** The column frame's chrome, as on the desk: its name, what state it is in
 *  and a way in, over what it holds. No `overflow-hidden`, because a pin's
 *  popover hangs over its edge. */
function ColumnFrame({ title, meta = null, action = null, bare = false, anchor, children }) {
  return (
    <div ref={anchor} role="group" aria-label={title}>
      <header className="flex min-h-10 items-center gap-2 px-0.5">
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium" title={title}>{title}</h3>
        {meta && <span className="shrink-0 text-2xs text-muted-foreground">{meta}</span>}
        {action}
      </header>
      {bare ? children : <Card className="gap-0 p-0 shadow-sm">{children}</Card>}
    </div>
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
