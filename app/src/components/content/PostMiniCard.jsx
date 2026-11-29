"use client";

import Link from "next/link";
import { Images, Video, Image as ImageIcon, Clock, Type, ChevronRight, Target, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { Trans, useLingui } from "@lingui/react/macro";
import { mediaUrl } from "@/lib/contentApi";
import { POST_TYPE_LABELS, PostStatus } from "@/lib/contentEnums";
import { SCHEDULED_META, firstImageSrc, statusMeta } from "@/lib/contentStatus";
import { KIND_LABEL } from "@/lib/contentSchedule";
import { PlatformGlyph, platformMeta } from "@/components/content/platformGlyphs";
import { ClipStill } from "@/components/content/PostVideo";
import { Badge } from "@/components/ui/badge";
import { titleCase } from "@/lib/format";
import SourceChips from "./SourceChips";
import { dayIdea } from "@/lib/contentFeed";

// Shared with PlanStrategy, so a post type has one icon wherever it appears.
export const TYPE_ICON = { slideshow: Images, video: Video, image: ImageIcon, text: Type };

const KIND_BADGE = {
  published: "bg-success/15 text-success",
  scheduled: "bg-info/15 text-info",
  proposed: "bg-muted text-muted-foreground",
};

// A pillar is the person's own word for a theme, so it gets a colour of its
// own rather than the brand orange, which marks the page's one primary
// action. The same pillar is the same colour in every view.
const PILLAR_DOTS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
function pillarColour(pillar) {
  let h = 0;
  for (const ch of String(pillar)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PILLAR_DOTS[h % PILLAR_DOTS.length];
}

function PillarChip({ pillar }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-2xs font-medium text-muted-foreground">
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: pillarColour(pillar) }} aria-hidden />
      <span className="truncate">{titleCase(pillar)}</span>
    </span>
  );
}

/**
 * One modular post card, shared by every plan view via `variant`:
 *   - "full"    : thumbnail banner with overlaid type/via-Duct/platforms, plus
 *                 schedule + title + pillar/format below. Used by the Kanban
 *                 lanes (the lane already encodes status, so no status marker).
 *   - "compact" : no thumbnail; a status dot + inline meta/chips. Used by the
 *                 Week calendar where a single day mixes statuses.
 *   - "chip"    : a single status-tinted line (type icon + title + primary
 *                 platform). Used by the Month calendar cells.
 *   - "row"     : one agenda line — weekday and date, a cover tile, title,
 *                 type · pillar · goal, then the status. Used by PlanList.
 *                 A pending row carries no badge: on a fresh plan that would
 *                 be thirty identical pills, so only the rows that moved say
 *                 so and the rest offer to be drafted.
 *
 * Props:
 *   - day      : plan.days[] entry (topic, pillar, post_type, platforms, ...)
 *   - post     : linked full post (or null)
 *   - schedule : effectiveSchedule(...) result ({ kind, label, time, ... })
 *   - onRevise : () => void  — drafting affordance when there's no post yet
 *   - variant  : "full" | "compact" | "chip" | "row" (default "full")
 *   - updated  : row only — this day changed in the revision just accepted
 */
export default function PostMiniCard({ day, post, schedule, onRevise, variant = "full", updated = false }) {
  const { t, i18n } = useLingui();
  const postId = post?.id || day?.post_id || null;
  const postType = post?.post_type || day?.post_type || "slideshow";
  const TypeIcon = TYPE_ICON[postType] || Images;
  const title = post?.hook_text || day?.hook_text || day?.topic || post?.topic || t`(untitled)`;
  const pillar = day?.pillar || post?.pillar || "";
  const format = post?.format_name || titleCase(day?.format_slug || "");
  const platforms = (Array.isArray(post?.platforms) && post.platforms.length
    ? post.platforms
    : Array.isArray(day?.platforms) ? day.platforms : []);
  const thumb = mediaUrl(post?.thumbnail_url) || firstImageSrc(post?.slides_html);
  const viaDuct = post?.published_via === "duct";
  const kind = schedule?.kind || "proposed";
  const status = post?.status || day?.status || "pending";
  const sMeta = statusMeta(status);

  // The preview is the post's own media. A planned post has none yet, and a
  // 16:9 grey box with an image icon in it was most of every Kanban card:
  // thirty of them stacked to about 15,000px. Without media the card is its
  // words, with the type as a small tile.
  const hasMedia = Boolean(thumb || post?.video?.url || (postType === "text" && post?.caption));
  const showThumb = variant === "full" && hasMedia;
  const compactFull = variant === "full" && !hasMedia;
  // In Week/Month the card sits under its day column, so the date is redundant —
  // show only the time. The Kanban has no date context, so show the full date.
  const dateText = variant === "full" ? (schedule?.dateLabel || "") : (schedule?.time || "");

  const platformBadges = platforms.slice(0, 4).map((p) => {
    const meta = platformMeta(p);
    return (
      <span
        key={p}
        title={meta.label}
        className="flex size-[18px] items-center justify-center rounded-md text-white shadow-sm"
        style={{ backgroundColor: meta.color }}
      >
        <PlatformGlyph platform={p} className="size-2.5" />
      </span>
    );
  });

  let inner;
  if (variant === "row") {
    const date = schedule?.date || null;
    const typeLabel = POST_TYPE_LABELS[postType];
    const objective = day?.objective || "";
    const badge = schedule?.kind === "scheduled" ? SCHEDULED_META : sMeta;
    const typeName = typeLabel ? i18n._(typeLabel) : titleCase(postType);
    // Rendered twice, one copy hidden by width: at the side from @md, on the
    // meta line below it. A narrow row (a phone, a squeezed pane) that kept
    // its side column left the title three words a line.
    const statusEl = schedule?.missed ? (
      <Badge variant="warning"><Trans>Missed</Trans></Badge>
    ) : status === PostStatus.PENDING ? (
      (postId || onRevise) && (
        <span className="flex items-center gap-0.5 text-xs text-muted-foreground group-hover/row:text-foreground group-focus-visible/row:text-foreground">
          <span className="hidden opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100 @md:inline">
            {postId ? <Trans>Open post</Trans> : <Trans>Draft post</Trans>}
          </span>
          <ChevronRight className="size-4" aria-hidden />
        </span>
      )
    ) : (
      <Badge variant={badge.badgeVariant}>{i18n._(badge.label)}</Badge>
    );
    // On the narrow meta line a scheduled post's pill carries its time
    // (clock, time, the Scheduled blue) instead of the word: the two said one
    // thing twice and left the pillar a letter.
    const timeInPill = Boolean(
      !schedule?.missed && status !== PostStatus.PENDING && schedule?.kind === "scheduled" && schedule?.time
    );
    const narrowStatus = timeInPill ? (
      <Badge variant={SCHEDULED_META.badgeVariant}>
        <Clock className="size-2.5" aria-hidden />
        {schedule.time}
        <span className="sr-only">{i18n._(SCHEDULED_META.label)}</span>
      </Badge>
    ) : statusEl;
    inner = (
      <div
        className={cn(
          "flex items-start gap-2.5 rounded-lg px-2 py-2 transition-colors group-hover/row:bg-muted/60 @md:items-center @md:gap-3",
          updated && "bg-primary/5"
        )}
      >
        {/* The agenda's spine: weekday over day number, the way a calendar's
            schedule view reads. The week header above carries the month. */}
        <div className="w-9 shrink-0 pt-0.5 text-center leading-none @md:pt-0">
          {date && (
            <>
              <p className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                {date.toLocaleDateString(i18n.locale, { weekday: "short" })}
              </p>
              <p className="mt-1 text-base font-semibold tabular-nums">{date.getDate()}</p>
            </>
          )}
        </div>

        {/* The cover once there is one; the post type until then. Below @md
            the title needs the room more, and the type moves into the meta. */}
        <div className="hidden size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border/60 bg-muted/40 text-muted-foreground @md:flex">
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumb} alt="" className="size-full object-cover" />
          ) : (
            <TypeIcon className="size-4" aria-hidden />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm font-medium leading-snug">{title}</p>
          {/* One line below @md, where the words that can be long (pillar,
              goal) truncate and the status closes the line; wrapping there
              stacked one fact per line with a dot dangling off each. */}
          <div className="mt-1 flex min-w-0 items-center gap-x-1.5 overflow-hidden whitespace-nowrap text-2xs text-muted-foreground @md:mt-0.5 @md:flex-wrap @md:overflow-visible @md:whitespace-normal">
            {/* Said in words as well as the tint, so it survives greyscale
                and a screen reader. */}
            {updated && (
              <>
                {/* The word below @md is the icon alone (and still read
                    aloud): on a crowded phone line it took the pillar's room. */}
                <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-brand" title={t`Updated`}>
                  <RefreshCw className="size-2.5" aria-hidden />
                  <span className="sr-only @md:not-sr-only"><Trans>Updated</Trans></span>
                </span>
                <span aria-hidden>·</span>
              </>
            )}
            <span className="shrink-0" title={typeName}>
              <TypeIcon className="size-3 @md:hidden" aria-hidden />
              <span className="sr-only @md:not-sr-only">{typeName}</span>
            </span>
            {pillar && <><span aria-hidden className="hidden @md:inline">·</span><span className="min-w-0 truncate">{titleCase(pillar)}</span></>}
            {objective && (
              <>
                <span aria-hidden>·</span>
                {/* A goal is a word or two, so the pillar gives way first
                    and the goal after it, before the status is pushed out. */}
                <span className="inline-flex min-w-0 shrink-[0.25] items-center gap-1">
                  <Target className="size-2.5 shrink-0" aria-hidden />
                  <span className="sr-only"><Trans>Goal:</Trans></span>
                  <span className="truncate">{titleCase(objective)}</span>
                </span>
              </>
            )}
            {schedule?.time && (
              <>
                <span aria-hidden className={cn(timeInPill && "hidden @md:inline")}>·</span>
                <span className={cn("inline-flex shrink-0 items-center gap-1", timeInPill && "hidden @md:inline-flex")}>
                  <Clock className="size-2.5" aria-hidden />{schedule.time}
                </span>
              </>
            )}
            {narrowStatus && <span className="ml-auto shrink-0 pl-1 @md:hidden">{narrowStatus}</span>}
          </div>
          {/* A day planned from shipped work says what it teaches and what it stands on. */}
          {dayIdea(day) && (
            <p className="mt-0.5 line-clamp-2 text-2xs leading-snug text-muted-foreground">{dayIdea(day)}</p>
          )}
          <SourceChips day={day} size="xs" max={2} className="mt-1" />
        </div>

        {/* Platforms only where there is room; the title outranks them. */}
        <div className="hidden shrink-0 items-center gap-2 @md:flex">
          {platformBadges.length > 0 && <span className="flex items-center gap-1">{platformBadges}</span>}
          {statusEl}
        </div>
      </div>
    );
  } else if (variant === "chip") {
    // Single-line month chip: status carried by the tinted background; the
    // leading type icon and trailing primary-platform glyph add format + reach.
    const primary = platforms[0] || null;
    const pMeta = primary ? platformMeta(primary) : null;
    inner = (
      <span
        className={`flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-2xs leading-tight transition-opacity hover:opacity-80 ${sMeta.softClass}`}
      >
        <TypeIcon className="size-3 shrink-0 opacity-80" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        {pMeta && (
          <span
            title={pMeta.label}
            className="flex size-3.5 shrink-0 items-center justify-center rounded-sm text-white"
            style={{ backgroundColor: pMeta.color }}
          >
            <PlatformGlyph platform={primary} className="size-2" />
          </span>
        )}
      </span>
    );
  } else {
    inner = (
      <article className="group relative flex overflow-hidden rounded-xl border border-border bg-card shadow-xs transition-all hover:-translate-y-px hover:border-primary/40 hover:shadow-sm">
        <div className="flex min-w-0 flex-1 flex-col">
          {showThumb && (
            <div className="relative aspect-video w-full overflow-hidden border-b border-border/60 bg-muted/40">
              {thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={thumb} alt="" className="size-full object-cover" />
              ) : post?.video?.url ? (
                <ClipStill url={post.video.url} className="size-full object-cover" />
              ) : postType === "text" && post?.caption ? (
                // A text post's preview is its opening words.
                <p className="line-clamp-4 size-full whitespace-pre-line px-3 py-2 text-2xs leading-snug">{post.caption}</p>
              ) : (
                <div className="flex size-full items-center justify-center text-muted-foreground">
                  <ImageIcon className="size-7" />
                </div>
              )}

              {/* top-left: content type */}
              <span className="absolute left-2 top-2 flex items-center justify-center rounded-md bg-black/55 p-1 text-white backdrop-blur-sm">
                <TypeIcon className="size-3.5" />
              </span>

              {/* bottom-left: via Duct — subtle brand-orange glass */}
              {viaDuct && (
                <span
                  className="absolute bottom-2 left-2 rounded-md px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wide text-white shadow-sm backdrop-blur-sm"
                  style={{ backgroundColor: "color-mix(in srgb, var(--orange) 45%, rgba(0,0,0,0.65))" }}
                >
                  <Trans>via Duct</Trans>
                </span>
              )}

              {/* bottom-right: platforms */}
              {platformBadges.length > 0 && (
                <span className="absolute bottom-2 right-2 flex items-center gap-1">{platformBadges}</span>
              )}
            </div>
          )}

          <div className="min-w-0 flex-1 space-y-1.5 p-2.5">
            {/* meta row — color-coded kind pill carries the state; muted date keeps the title the hero */}
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              {compactFull && (
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground" aria-hidden>
                  <TypeIcon className="size-3.5" />
                </span>
              )}
              {/* "Planned" on every card in the Pending lane repeated the
                  lane; on a lane card only a state the lane does not already
                  say is shown. The week view mixes states, so it keeps all. */}
              {schedule?.missed ? (
                <span className="rounded-md bg-warning/15 px-1.5 py-0.5 text-2xs font-medium text-warning">
                  <Trans>Missed</Trans>
                </span>
              ) : (kind !== "proposed" || variant !== "full") && (
                <span className={`rounded-md px-1.5 py-0.5 text-2xs font-medium ${KIND_BADGE[kind]}`}>
                  {KIND_LABEL[kind] ? i18n._(KIND_LABEL[kind]) : titleCase(kind)}
                </span>
              )}
              {dateText && (
                <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
                  {schedule?.time && <Clock className="size-2.5" />}
                  {dateText}
                </span>
              )}
              {/* without a thumbnail (Week view) these stay inline */}
              {variant !== "full" && viaDuct && (
                <span
                  className="rounded-md px-1.5 py-0.5 text-2xs font-semibold uppercase tracking-wide"
                  style={{ backgroundColor: "color-mix(in oklch, var(--orange) 15%, transparent)", color: "var(--orange)" }}
                >
                  <Trans>via Duct</Trans>
                </span>
              )}
              {variant !== "full" && <TypeIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground" />}
              {compactFull && platformBadges.length > 0 && (
                <span className="ml-auto flex items-center gap-1">{platformBadges}</span>
              )}
            </div>

            <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">{title}</p>

            {/* chips */}
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              {pillar && <PillarChip pillar={pillar} />}
              {format && (
                <span className="rounded-full border border-border/70 px-2 py-0.5 text-2xs text-muted-foreground">{format}</span>
              )}
              {variant !== "full" && platformBadges.length > 0 && (
                <span className="ml-auto flex items-center gap-1">{platformBadges}</span>
              )}
            </div>
            {variant === "full" && dayIdea(day) && (
              <p className="line-clamp-2 text-2xs leading-snug text-muted-foreground">{dayIdea(day)}</p>
            )}
            {variant === "full" && <SourceChips day={day} size="xs" max={1} />}
          </div>
        </div>
      </article>
    );
  }

  // Shared interaction: link to the post (status-aware) or the create flow.
  // stopPropagation keeps a Month chip's click from also firing the day cell.
  // `group/row` is what the row variant's hover and focus styles key off.
  if (postId) {
    // The plain URL: the post page opens a draft in its workspace and a
    // published post read-only. Reopening a saved draft reviews it and asks
    // (backend run_draft); it no longer drafts over it.
    const href = `/content/posts/${postId}`;
    return (
      <Link
        href={href}
        title={variant === "chip" ? title : undefined}
        className="group/row block rounded-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {inner}
      </Link>
    );
  }
  if (onRevise) {
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onRevise(); }}
        title={variant === "chip" ? title : undefined}
        className="group/row block w-full rounded-lg text-left"
      >
        {inner}
      </button>
    );
  }
  return inner;
}
