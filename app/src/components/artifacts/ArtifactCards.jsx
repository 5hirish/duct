"use client";

/**
 * A thread's documents as cards, when it has more than one.
 *
 * A conversation that ran for a week has several briefs behind it, and the
 * right pane can only show one. The desk's row list answers "which briefs
 * exist" but not "which one was that" — for a document, the page itself is
 * the best label. So each card is a portrait rectangle with the top of the
 * real document drawn small inside it, the way a file browser shows a
 * thumbnail, with the title, the version and how long ago it was written
 * underneath. Clicking one opens it in the pane.
 *
 * The preview is the real renderer scaled down, not a screenshot and not a
 * summary: a markdown brief goes through `MarkdownView`, an HTML brief into
 * a script-less iframe, both inside a clipped box. That costs one content
 * fetch per card, which is the price of the thumbnail being true — paid only
 * for cards near the screen. The library lists fifty, and fifty documents
 * fetched and mounted at once was the largest memory spike in the app.
 *
 * A report, dashboard or app Duct designed is a run, not a document: its
 * card reads the stored row and draws it with the artifact's own view
 * (StoredArtifactRun), the same one the canvas frames it with, inert.
 *
 * A picture or clip Duct made (a content asset, not an artifact) is its own
 * thumbnail: a gallery row carrying `asset` draws a MediaCard, which opens
 * full screen in place rather than in the document viewer.
 */

import { useEffect, useMemo, useState } from "react";
import { FileText, Play } from "lucide-react";
import { MarkdownView, svgDataUrl } from "@/components/artifacts/ArtifactRenderer";
import StoredArtifactRun from "@/components/artifacts/StoredArtifactRun";
import { Card, cardLinkClass } from "@/components/ui/card";
import { Lightbox } from "@/components/ui/lightbox";
import { Skeleton } from "@/components/ui/skeleton";
import { mediaUrl } from "@/lib/contentApi";
import { isClip, mediaTitle } from "@/lib/mediaAssets";
import { getArtifact, getArtifactContent } from "@/lib/artifactsApi";
import { FrameFormat, frameFormat } from "@/lib/canvasFrames";
import { withFramePolicy } from "@/lib/framePolicy";
import { useNearViewport } from "@/hooks/useNearViewport";
import { relativeTime } from "@/lib/format";
import { useLingui } from "@lingui/react/macro";
import { cn } from "@/lib/utils";

// How much of the document a thumbnail draws. The scale is what makes a
// page's shape recognisable; the byte cap keeps a long brief from parsing
// in full for a picture that shows its first screen.
const PREVIEW_SCALE = 0.4;
const PREVIEW_CHARS = 6_000;
// The card is the one card (ui/card), with the thumbnail running to its edges.
const TILE = "gap-0 overflow-hidden p-0 shadow-sm";

/** Whether a stored row renders as HTML; anything else is treated as markdown. */
export function isHtmlArtifact(row) {
  return (row?.content_type || "").toLowerCase().includes("html");
}

/** Whether a stored row is a vector figure, shown as a picture rather than as source. */
export function isSvgArtifact(row) {
  return (row?.content_type || "").toLowerCase() === "image/svg+xml";
}

/** Whether a stored row is a run of an artifact: drawn from its row, not its bytes. */
export function isRunArtifact(row) {
  return frameFormat(row) === FrameFormat.RUN;
}

/**
 * Whether the thumbnail can draw this row at all. A structured report or a
 * JSON table is bytes the document renderers would show as source, which
 * is a wall of braces at 40% scale; those rows get the icon instead.
 */
export function hasThumbnail(row) {
  const ct = (row?.content_type || "").toLowerCase();
  return ct === "text/markdown" || ct === "text/html" || ct === "image/svg+xml";
}

/**
 * The top of a document, drawn at thumbnail scale inside a clipped box.
 * `html` picks the renderer; `content` is the whole document or a prefix.
 */
export function DocumentThumbnail({ content, html = false, svg = false, className = "" }) {
  const { t } = useLingui();

  return (
    <div
      className={cn("relative overflow-hidden bg-card", className)}
      aria-hidden="true"
    >
      <div
        className="pointer-events-none absolute left-0 top-0 origin-top-left select-none"
        style={{ width: `${100 / PREVIEW_SCALE}%`, transform: `scale(${PREVIEW_SCALE})` }}
      >
        {html ? (
          <iframe
            title={t`Document preview`}
            srcDoc={withFramePolicy(content)}
            sandbox=""
            tabIndex={-1}
            className="block h-[60rem] w-full border-0 bg-white"
          />
        ) : svg ? (
          <img src={svgDataUrl(content)} alt="" className="block w-full bg-white p-6" />
        ) : (
          <div className="px-4 pt-3">
            <MarkdownView source={content.slice(0, PREVIEW_CHARS)} />
          </div>
        )}
      </div>
      {/* The page fades out rather than ending on a cut line, so the card
          reads as "the top of a document" instead of a broken layout. The
          fade is the document's own ground: an HTML brief is a light page
          whatever the app's theme (generated reports declare
          `color-scheme: light`), so fading it to the dark card colour drew a
          smear across it. */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t to-transparent",
          html ? "from-white" : "from-card"
        )}
      />
    </div>
  );
}

/**
 * The top of a report Duct designed, drawn by its own view at thumbnail
 * scale. `row` is the whole stored row (the list leaves the run out).
 * A page or an app draws its own ground, so only a report of sections
 * fades into the card. `scale` is how small it is drawn: a document's
 * thumbnail by default, larger where the box is wide and what is inside is a
 * tool to recognise, not a page to place (an app's card, apps/AppCard.jsx).
 *
 * A thumbnail never has a host: the row is drawn with its id taken off, as a
 * public share link's is (lib/shareLinks.js). With an id, an app that calls
 * tools would call them from a card nobody opened: a consent prompt raised
 * outside the scaled box, or a day's ideas written on the person's AI key
 * because a list scrolled past. With none every call is refused `no_host`
 * and the app draws its resting state (lib/appHost.js `createHostlessCaller`).
 */
export function RunThumbnail({ row, className = "", scale = PREVIEW_SCALE }) {
  const own = Boolean(row?.meta?.page || row?.meta?.app);
  const still = useMemo(() => (row?.id ? { ...row, id: "" } : row), [row]);
  return (
    <div className={cn("relative overflow-hidden bg-card", className)} aria-hidden="true">
      <div
        inert
        className="pointer-events-none absolute left-0 top-0 origin-top-left select-none"
        style={{ width: `${100 / scale}%`, transform: `scale(${scale})` }}
      >
        <StoredArtifactRun artifact={still} className="px-4 py-5" />
      </div>
      {!own && <div className="absolute inset-x-0 bottom-0 h-1/4 bg-gradient-to-t from-card to-transparent" />}
    </div>
  );
}

/**
 * One document. `doc` is a row from the artifacts list (the latest version
 * of its group, with `version_count`); `loadContent` fetches its bytes for
 * the thumbnail and is a prop so /preview can hand in a fixture.
 */
export function ArtifactCard({ doc, onOpen, loadContent = getArtifactContent, loadRow = getArtifact, label = "" }) {
  const [content, setContent] = useState(null);
  const [row, setRow] = useState(null);
  const [failed, setFailed] = useState(false);
  const [cardRef, near] = useNearViewport();
  const run = isRunArtifact(doc);

  useEffect(() => {
    let cancelled = false;
    setContent(null);
    setRow(null);
    setFailed(false);
    if (!run && (!doc.has_content || !hasThumbnail(doc))) {
      setFailed(true);
      return undefined;
    }
    if (!near) return undefined;
    const load = run ? loadRow(doc.id).then((full) => { if (!cancelled) setRow(full); }) : loadContent(doc.id).then((text) => { if (!cancelled) setContent(text); });
    load.catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [doc.id, doc.has_content, run, loadContent, loadRow, near]);

  const title = doc.title || doc.filename || "Untitled";
  const versionLabel = doc.version_count > 1 ? `v${doc.version} of ${doc.version_count}` : `v${doc.version}`;

  return (
    <Card ref={cardRef} variant="interactive" className={TILE}>
      <div className="aspect-[3/4] w-full border-b border-border/60">
        {row !== null ? (
          <RunThumbnail row={row} className="h-full w-full" />
        ) : content !== null ? (
          <DocumentThumbnail content={content} html={isHtmlArtifact(doc)} svg={isSvgArtifact(doc)} className="h-full w-full" />
        ) : failed ? (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground">
            <FileText className="size-6" aria-hidden="true" />
          </div>
        ) : (
          <Skeleton className="h-full w-full rounded-none" />
        )}
      </div>
      <CardCaption title={title} onOpen={() => onOpen(doc)} label={label} details={[versionLabel, relativeTime(doc.created_at)]} />
    </Card>
  );
}

/** A card's name, its pill and its small print. The whole card is the
 *  target: the button carries the name and stretches over the thumbnail,
 *  so there is one tab stop and no <div onClick>. Two lines: a phone's
 *  two-column grid cut a name to two words on one. The clamp is on a span,
 *  because WebKit ignores -webkit-box on a <button>. */
function CardCaption({ title, onOpen, label = "", details = [] }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 px-3 py-2.5">
      <button type="button" data-card-link onClick={onOpen} className={cn("text-left text-sm font-medium text-foreground", cardLinkClass)} title={title}>
        <span className="line-clamp-2">{title}</span>
      </button>
      <span className="flex items-center gap-2 text-2xs text-muted-foreground">
        {label && <span className="rounded-full border border-border px-1.5 py-px capitalize">{label}</span>}
        {details.map((detail, i) => (
          <span key={i} className="flex items-center gap-2">
            {(label || i > 0) && <span aria-hidden="true">·</span>}
            <span>{detail}</span>
          </span>
        ))}
      </span>
    </div>
  );
}

/**
 * A picture or clip Duct made, as a card the same size as a document's.
 * The picture fills the thumbnail; a clip shows its first frame and a play
 * mark. Opening one shows it whole over the page: a picture in the
 * lightbox, a clip playing.
 */
export function MediaCard({ asset, label = "" }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const clip = isClip(asset);
  const title = mediaTitle(asset) || (clip ? t`Clip` : t`Picture`);
  const src = mediaUrl(asset.url);
  const poster = asset.params?.first_frame_url ? mediaUrl(asset.params.first_frame_url) : undefined;

  return (
    <Card variant="interactive" className={TILE}>
      <div className="relative aspect-[3/4] w-full overflow-hidden border-b border-border/60 bg-muted/40" aria-hidden="true">
        {clip ? (
          <>
            {/* With no poster WebKit draws black until played; the fragment
                makes it draw a first frame (AssetMedia). */}
            <video src={poster ? src : `${src}#t=0.1`} poster={poster} muted playsInline preload="metadata" tabIndex={-1} className="h-full w-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center">
              <span className="flex size-10 items-center justify-center rounded-full bg-black/55 text-white">
                <Play className="size-4 translate-x-px fill-current" />
              </span>
            </span>
          </>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" />
        )}
      </div>
      <CardCaption title={title} onOpen={() => setOpen(true)} label={label} details={[relativeTime(asset.created_at)]} />
      <Lightbox open={open} onOpenChange={setOpen} src={open ? src : ""} alt={title} clip={clip} poster={poster} />
    </Card>
  );
}

/** The cards, on a responsive grid sized by the pane rather than the window.
 * `labelFor` gives a card its small pill (the library shows the kind; a
 * thread's pane, where every card is a brief, shows none). */
export function ArtifactGallery({ docs, onOpen, loadContent = getArtifactContent, loadRow = getArtifact, labelFor, className = "p-4" }) {
  return (
    <div className={cn("grid grid-cols-2 gap-4 @lg:grid-cols-3 @2xl:grid-cols-4", className)}>
      {docs.map((doc) => doc.asset ? (
        <MediaCard key={`asset-${doc.asset.id}`} asset={doc.asset} label={labelFor ? labelFor(doc) : ""} />
      ) : (
        <ArtifactCard
          key={doc.group_id || doc.id}
          doc={doc}
          onOpen={onOpen}
          loadContent={loadContent}
          loadRow={loadRow}
          label={labelFor ? labelFor(doc) : ""}
        />
      ))}
    </div>
  );
}
