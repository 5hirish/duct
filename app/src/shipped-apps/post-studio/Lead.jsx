// The post that waits for her: every slide of it or its still, all its words,
// the time it would go out and why that one, and the three answers. One that
// did not go out leads the same way, with what the scheduler said.
//
// The filled button opens Duct's own publish dialog, which the page that holds
// this app draws and answers. Nothing here can publish.

import { useEffect, useRef, useState } from "react";
import { useAsset } from "duct/host";
import { Card, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "duct/ui";
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, Play, RotateCcw } from "lucide-react";
import { REASONS } from "./posts";
import { CalendarClock, FOCUS, Glyph, ICON, NOTE, Picture, Press, Said, WRAPS } from "./parts";

// A mark over a picture is dark whatever the picture and the theme, so it reads on both.
const OVER = "rounded-full bg-black/60 text-white";
const PILL = `${OVER} px-2 py-0.5 text-xs leading-4 whitespace-nowrap tabular-nums`;
const ARROW = `flex size-11 items-center justify-center rounded-lg ${FOCUS}`;
// How big a slide's own words are set, by how many there are.
const SIZES = [[60, "text-2xl"], [130, "text-lg"], [Infinity, "text-sm"]];
const sizeOf = (words) => SIZES.find(([most]) => words.length <= most)[1];

/** A slide that has no finished picture: its words on a plain ground, or over the photos it has. */
function Written({ slide, onPhoto }) {
  if (!slide.headline && !slide.line) return onPhoto ? null : <span className="m-auto px-6 text-center text-sm">This slide is drawn on Canvas. Change it opens it there.</span>;
  return (
    <span className={`relative flex max-h-full flex-col gap-2 overflow-hidden px-5 ${onPhoto ? "mt-auto bg-black/60 pt-4 pb-14 text-white" : "my-auto py-5 pb-14"}`}>
      {slide.headline && <span className={`leading-tight font-bold text-balance wrap-anywhere ${sizeOf(slide.headline)}`}>{slide.headline}</span>}
      {slide.line && <span className="text-sm leading-snug wrap-anywhere">{slide.line}</span>}
    </span>
  );
}

/** One slide: its finished picture whole, else its photos with its words over them, else its words. */
function Slide({ slide }) {
  const files = (Array.isArray(slide.pictures) ? slide.pictures : []).slice(0, 4);
  const words = <span className="flex size-full flex-col bg-foreground text-background"><Written slide={slide} /></span>;
  if (!files.length) return words;
  // Whole and never cropped: its words are drawn into it, and she is about to approve them.
  if (slide.composed) return <Picture file={files[0]} className="size-full object-contain">{words}</Picture>;
  if (files.length === 1) return <Picture file={files[0]} className="absolute inset-0 size-full object-cover">{words}</Picture>;
  return <span className="absolute inset-0 grid grid-cols-2 gap-px">{files.map((file) => <span key={file} className="min-h-0 overflow-hidden bg-muted"><Picture file={file} className="size-full object-cover" /></span>)}</span>;
}

/** The slides, one at a time. */
function Slides({ slides, total }) {
  const [at, setAt] = useState(0);
  const [prev, next] = [useRef(null), useRef(null)];
  const slide = slides[at];
  const last = slides.length - 1;
  // An arrow leaves at either end, and a keyboard's place on it moves to the other one.
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current && at === last) prev.current?.focus();
    if (moved.current && at === 0) next.current?.focus();
  }, [at, last]);
  const go = (to) => {
    moved.current = true;
    setAt(to);
  };
  const photo = !slide.composed && slide.pictures?.length > 0;
  return (
    <div className="relative w-60 max-w-full shrink-0">
      <div role="img" aria-label={`Slide ${at + 1} of ${total}${slide.headline ? `: ${slide.headline}` : ""}`} className="relative flex w-full flex-col overflow-hidden rounded-xl bg-muted ring-1 ring-foreground/10" style={{ aspectRatio: "4 / 5" }}>
        <Slide key={at} slide={slide} />
        {photo && <Written slide={slide} onPhoto />}
      </div>
      {total > 1 && (
        <div className="absolute inset-x-1 bottom-1 flex items-center justify-between">
          {at > 0 ? <button type="button" ref={prev} aria-label="Previous slide" onClick={() => go(at - 1)} className={ARROW}><span className={`${OVER} flex size-8 items-center justify-center`}><ChevronLeft className={ICON} aria-hidden="true" /></span></button> : <span className="size-11" />}
          <span className={PILL}>{at + 1} / {total}</span>
          {at < last ? <button type="button" ref={next} aria-label="Next slide" onClick={() => go(at + 1)} className={ARROW}><span className={`${OVER} flex size-8 items-center justify-center`}><ChevronRight className={ICON} aria-hidden="true" /></span></button> : <span className="size-11" />}
        </div>
      )}
    </div>
  );
}

/** The clip itself, asked for only once she presses play: it is the largest thing a post holds. */
function Clip({ file, name }) {
  const { url, error, loading } = useAsset(file);
  if (url && !error) return <video src={url} controls autoPlay playsInline aria-label={name} className="size-full bg-black object-contain" />;
  return <span role="status" className="m-auto px-4 text-center text-sm text-muted-foreground">{loading ? "Getting the video…" : "The video didn’t load. Change it opens it on Canvas."}</span>;
}

function Movie({ lead }) {
  const [playing, setPlaying] = useState(false);
  const { video, length } = lead;
  const name = `The video${length ? `, ${length} long` : ""}`;
  const still = video?.still || lead.picture;
  return (
    <div className="relative flex w-45 max-w-full shrink-0 flex-col overflow-hidden rounded-xl bg-muted ring-1 ring-foreground/10" style={{ aspectRatio: "9 / 16" }}>
      {!video && <span className="m-auto px-4 text-center text-sm text-muted-foreground">No video has been made yet.</span>}
      {video && playing && <Clip file={video.file} name={name} />}
      {video && !playing && (
        <button type="button" aria-label={`Play ${name.charAt(0).toLowerCase()}${name.slice(1)}`} onClick={() => setPlaying(true)} className={`relative size-full rounded-xl ${FOCUS}`}>
          <Picture file={still} className="absolute inset-0 size-full object-cover" />
          <span className={`${OVER} absolute inset-0 m-auto flex size-14 items-center justify-center`}><Play className="size-6" fill="currentColor" aria-hidden="true" /></span>
          {length && <span className={`${PILL} absolute bottom-4 left-4`}>{length}</span>}
        </button>
      )}
    </div>
  );
}

function Media({ lead }) {
  if (lead.slides.length) return <Slides slides={lead.slides} total={lead.slidesTotal} />;
  if (lead.kindCode === "video") return <Movie lead={lead} />;
  if (!lead.picture) return null;
  return <Slides slides={[{ pictures: [lead.picture], composed: true, headline: lead.title }]} total={1} />;
}

function Words({ lead }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`flex max-w-xl flex-col gap-2 ${WRAPS}`} style={{ flex: "1 1 18rem" }}>
      {lead.refused && <p><span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive"><AlertTriangle className="size-3 shrink-0" aria-hidden="true" />Didn’t go out</span></p>}
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        {lead.channel && <><Glyph channel={lead.channel} /><span>{lead.where}</span><span aria-hidden="true">·</span></>}
        <span>{lead.kind}</span>
      </p>
      <h1 id="lead" title={lead.title} className="line-clamp-3 text-xl leading-snug font-semibold tracking-tight text-balance wrap-anywhere">{lead.title}</h1>
      {lead.words && <p className={`leading-relaxed whitespace-pre-line wrap-anywhere ${lead.folds && !open ? "line-clamp-6" : ""}`} style={{ fontSize: ".9375rem" }}>{lead.words}</p>}
      {lead.folds && <button type="button" aria-expanded={open} onClick={() => setOpen((was) => !was)} className={`-my-2 min-h-11 self-start rounded-lg text-sm font-medium text-muted-foreground hover:text-foreground ${FOCUS}`}>{open ? "Show less" : "Show the rest"}</button>}
      {lead.cut && (open || !lead.folds) && <p className={NOTE}>{lead.cut}</p>}
      {lead.tags && <p className={`${NOTE} wrap-anywhere`}>{lead.tags}</p>}
    </div>
  );
}

function SkipMenu({ line, disabled, onSkip }) {
  return (
    <DropdownMenu modal={false}>
      {/* The trigger itself, not a component inside it: the menu needs the element, and a function component has no ref to give. */}
      <DropdownMenuTrigger disabled={disabled} className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50 ${FOCUS}`} style={{ flex: "1 1 7rem" }}>
        Skip<ChevronDown className={ICON} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12} aria-label="Why skip this draft" style={{ width: "18rem", maxWidth: "calc(100vw - 2rem)" }}>
        <p className="px-3 pt-2 text-sm font-semibold">Skip this draft?</p>
        <p className="px-3 pt-0.5 pb-2 text-xs text-muted-foreground">{line}</p>
        {REASONS.map((reason) => <DropdownMenuItem key={reason.code} onSelect={() => onSkip(reason.code)} className="min-h-11">{reason.name}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * @param lead     `postsScreen(...).lead`.
 * @param busy     Whether an answer to this post is on its way: its buttons wait.
 * @param refused  `{ at, line }` for the last press that did nothing, or null.
 * @param on       What each press does: `publish()`, `change()`, `skip(reason)`.
 */
export default function Lead({ lead, busy, refused, on }) {
  return (
    <Card size="lg" role="article" aria-labelledby="lead" className="@container">
      <div className="flex flex-wrap items-start gap-x-8 gap-y-6">
        <div className="flex min-w-0 flex-wrap items-start gap-x-7 gap-y-5" style={{ flex: "6 1 min(34rem, 100%)" }}>
          <Media lead={lead} />
          <Words lead={lead} />
        </div>
        <div className="flex min-w-0 flex-col gap-3" style={{ flex: "1 1 min(17rem, 100%)", maxWidth: "24rem" }}>
          {lead.refused ? (
            <>
              {lead.was && <p className={NOTE}>It was set for {lead.was}.</p>}
              <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
                {lead.said ? <><p className="text-xs text-muted-foreground">Your scheduler said</p><p className="wrap-anywhere">{lead.said}</p></> : <p>Your scheduler gave no reason.</p>}
              </div>
              <Press className="w-full" disabled={busy} onClick={on.publish}><RotateCcw className={ICON} aria-hidden="true" />Try again</Press>
              <Press variant="outline" className="-mt-1 w-full" onClick={on.change}>Change it</Press>
            </>
          ) : (
            <>
              {lead.written && <p className={NOTE}>{lead.written}</p>}
              {lead.when && <p className="flex items-start gap-2 text-sm"><CalendarClock className={`${ICON} mt-0.5 text-muted-foreground`} /><span><span className="font-semibold">{lead.when}.</span> <span className="text-muted-foreground">{lead.why}</span></span></p>}
              <Press className="w-full" disabled={busy} onClick={on.publish}>Approve and schedule</Press>
              <div className="-mt-1 flex flex-wrap gap-2">
                <Press variant="outline" style={{ flex: "1 1 7rem" }} onClick={on.change}>Change it</Press>
                <SkipMenu line={lead.skip} disabled={busy} onSkip={on.skip} />
              </div>
            </>
          )}
          <Said at={lead.post} refused={refused} />
          <p className="text-xs text-muted-foreground">{lead.next}</p>
        </div>
      </div>
    </Card>
  );
}
