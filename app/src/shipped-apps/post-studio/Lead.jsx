// The post that waits for her: every slide of it or its still, all its words,
// the time it would go out and why that one, and the three answers. One that
// did not go out leads the same way, with what the scheduler said.
//
// What was made for her leads and fits its width: slides are a strip that
// scrolls sideways, a picture keeps its shape, a clip sits on a stage. The
// card has three layouts, by its own width. Under 34.75rem, where the words
// no longer fit beside a slide, it is one column: the visual takes the row,
// the words fold to two lines, and the answers are a bar that stays at the
// bottom of the window while the draft is on screen. From there the words sit
// beside the visual with the answers under them, and from 59rem the answers
// have a column of their own.
//
// The filled button opens Duct's own publish dialog, which the page that holds
// this app draws. Nothing here can publish.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAsset } from "duct/host";
import { Card, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "duct/ui";
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, Play, RotateCcw } from "lucide-react";
import { REASONS } from "./posts";
import { CalendarClock, FOCUS, Glyph, ICON, NOTE, Picture, Press, Said, Small, WRAPS } from "./parts";

// A mark over a picture is dark whatever the picture and the theme, so it reads on both.
const OVER = "rounded-full bg-black/60 text-white";
const PILL = `${OVER} px-2 py-0.5 text-xs leading-4 whitespace-nowrap tabular-nums`;
// What a keyboard lands on is brought clear of the bar that stays at the bottom.
const CLEAR = `scroll-mb-36 ${FOCUS}`;
const ARROW = `pointer-events-auto flex size-11 items-center justify-center rounded-lg ${CLEAR}`;
const PARAS = "whitespace-pre-line";
// The empty lines between paragraphs, lost while folded: a fold landing on one shows "…" on a line of its own.
const GAPS = /\n\s*\n/g;
// Beside a visual the words are two lines; six where the answers have their own column.
const FOLDED = "line-clamp-2 @min-[59rem]/lead:line-clamp-6 @min-[59rem]/lead:whitespace-pre-line";
const BOX = "overflow-hidden rounded-xl bg-muted ring-1 ring-foreground/10";
// How big a slide's own words are set, by how many there are.
const SIZES = [[60, "text-2xl"], [130, "text-lg"], [Infinity, "text-sm"]];
const sizeOf = (words) => SIZES.find(([most]) => words.length <= most)[1];
// A visual's width: its own while the words (18rem, and the gap) fit beside a slide, else its whole row.
const fits = (rem) => ({ width: `clamp(${rem}rem, (34.75rem - 100%) * 999, 100%)` });


/**
 * Calls `see` when `el` changes size, a frame later: a page changed from inside
 * the observer is an error to the browser, and an app's frame closes on any error.
 * @returns What stops it.
 */
function watching(el, see) {
  let frame = 0;
  const watch = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(see);
  });
  watch.observe(el);
  return () => {
    cancelAnimationFrame(frame);
    watch.disconnect();
  };
}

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

/** The slides, in a strip as wide as it is given: one beside the words, as many as fit above them. */
function Slides({ slides, total }) {
  const strip = useRef(null);
  const [prev, next] = [useRef(null), useRef(null)];
  // The slide at the strip's left edge, and whether there is more to its right.
  const [at, setAt] = useState(0);
  const [more, setMore] = useState(slides.length > 1);
  const see = () => {
    const el = strip.current;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
    // At its end the last slide is in view, so the count says the last.
    setAt(end && el.scrollLeft > 1 ? slides.length - 1 : Math.round(el.scrollLeft / (el.scrollWidth / slides.length)));
    setMore(!end);
  };
  useLayoutEffect(() => {
    see();
    return watching(strip.current, see);
  }, []);
  // An arrow leaves at either end, and a keyboard's place on it moves to the other one.
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current && document.activeElement === document.body) (more ? next : prev).current?.focus();
  }, [at, more]);
  const go = (by) => {
    moved.current = true;
    strip.current.scrollBy({ left: by * (strip.current.scrollWidth / slides.length) });
  };
  return (
    <div className="relative shrink-0" style={fits(15)}>
      <div ref={strip} role="group" tabIndex={0} aria-label={`${total} slides. Scroll sideways to see them all.`} onScroll={see} className={`-m-px flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth rounded-xl p-px motion-reduce:scroll-auto ${FOCUS}`} style={{ scrollbarWidth: "none" }}>
        {slides.map((slide, i) => (
          <div key={i} role="img" aria-label={`Slide ${i + 1} of ${total}${slide.headline ? `: ${slide.headline}` : ""}`} className={`relative flex w-60 max-w-full shrink-0 snap-start flex-col ${BOX}`} style={{ aspectRatio: "4 / 5" }}>
            <Slide slide={slide} />
            {!slide.composed && slide.pictures?.length > 0 && <Written slide={slide} onPhoto />}
          </div>
        ))}
      </div>
      {total > 1 && (
        <div className="pointer-events-none absolute inset-x-1 bottom-1 flex items-center justify-between">
          {at > 0 ? <button type="button" ref={prev} aria-label="Previous slide" onClick={() => go(-1)} className={ARROW}><span className={`${OVER} flex size-8 items-center justify-center`}><ChevronLeft className={ICON} aria-hidden="true" /></span></button> : <span className="size-11" />}
          <span className={`${PILL} absolute bottom-3 ${more || !at ? "left-29 -translate-x-1/2" : "right-29 translate-x-1/2"}`}>{at + 1} / {total}</span>
          {more ? <button type="button" ref={next} aria-label="Next slide" onClick={() => go(1)} className={ARROW}><span className={`${OVER} flex size-8 items-center justify-center`}><ChevronRight className={ICON} aria-hidden="true" /></span></button> : <span className="size-11" />}
        </div>
      )}
    </div>
  );
}

/** One picture, at its own shape, never taller than the window is likely to be. */
function One({ lead }) {
  return (
    <div role="img" aria-label={lead.title} className={`flex min-h-40 shrink-0 justify-center ${BOX}`} style={fits(15)}>
      <Picture file={lead.picture} className="max-h-104 w-full object-contain">
        <span className="flex w-60 max-w-full flex-col bg-foreground text-background" style={{ aspectRatio: "4 / 5" }}><Written slide={{ headline: lead.title }} /></span>
      </Picture>
    </div>
  );
}

/** The clip itself, asked for only once she presses play: it is the largest thing a post holds. */
function Clip({ file, name }) {
  const { url, error, loading } = useAsset(file);
  if (url && !error) return <video src={url} controls autoPlay playsInline aria-label={name} className="size-full bg-black object-contain" />;
  return <span role="status" className="m-auto px-4 text-center text-sm text-muted-foreground">{loading ? "Getting the video…" : "The video didn’t load. Change it opens it on Canvas."}</span>;
}

/** A clip's still, upright: beside the words at its own width, else on a stage as wide as the row. */
function Movie({ lead }) {
  const [playing, setPlaying] = useState(false);
  const { video, length } = lead;
  const name = `The video${length ? `, ${length} long` : ""}`;
  const still = video?.still || lead.picture;
  return (
    <div className="flex shrink-0 justify-center rounded-xl @max-[34.75rem]/lead:bg-muted @max-[34.75rem]/lead:p-4" style={fits(11.25)}>
      <div className={`relative flex w-64 max-w-full flex-col ${BOX}`} style={{ aspectRatio: "9 / 16" }}>
        {!video && <span className="m-auto px-4 text-center text-sm text-muted-foreground">No video has been made yet.</span>}
        {video && playing && <Clip file={video.file} name={name} />}
        {video && !playing && (
          <button type="button" aria-label={`Play ${name.charAt(0).toLowerCase()}${name.slice(1)}`} onClick={() => setPlaying(true)} className={`relative size-full rounded-xl ${CLEAR}`}>
            <Picture file={still} className="absolute inset-0 size-full object-cover" />
            <span className={`${OVER} absolute inset-0 m-auto flex size-14 items-center justify-center`}><Play className="size-6" fill="currentColor" aria-hidden="true" /></span>
            {length && <span className={`${PILL} absolute bottom-4 left-4`}>{length}</span>}
          </button>
        )}
      </div>
    </div>
  );
}

function Media({ lead }) {
  if (lead.slides.length) return <Slides slides={lead.slides} total={lead.slidesTotal} />;
  if (lead.kindCode === "video") return <Movie lead={lead} />;
  return lead.picture ? <One lead={lead} /> : null;
}

/** Where it goes, its title and its words. With a visual they fold short, tags and all. */
function Words({ lead, visual }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const words = useRef(null);
  // Whether the fold hides anything depends on the width, so it is measured, and only while folded.
  useLayoutEffect(() => {
    const el = words.current;
    if (open || !el) return undefined;
    const see = () => setLong(el.scrollHeight > el.clientHeight + 1);
    see();
    return watching(el, see);
  }, [open]);
  const tags = lead.tags && <p className={`${NOTE} wrap-anywhere`}>{lead.tags}</p>;
  return (
    <div className={`flex max-w-xl flex-col gap-2 @min-[59rem]/lead:flex-1 ${WRAPS}`}>
      {lead.refused && <p><span className="inline-flex items-center gap-1.5 rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-semibold text-destructive"><AlertTriangle className="size-3 shrink-0" aria-hidden="true" />Didn’t go out</span></p>}
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        {lead.channel && <><Glyph channel={lead.channel} /><span>{lead.where}</span><span aria-hidden="true">·</span></>}
        <span>{lead.kind}</span>
      </p>
      <h1 id="lead" title={lead.title} className="line-clamp-3 text-xl leading-snug font-semibold tracking-tight text-balance wrap-anywhere">{lead.title}</h1>
      {lead.words && <p ref={words} className={`leading-relaxed wrap-anywhere ${open ? PARAS : visual ? FOLDED : `line-clamp-6 ${PARAS}`}`} style={{ fontSize: ".9375rem" }}>{open ? lead.words : lead.words.replace(GAPS, "\n")}</p>}
      {visual && (open || !long) && tags}
      {long && <button type="button" aria-expanded={open} onClick={() => setOpen((was) => !was)} className={`-my-2 min-h-11 self-start rounded-lg text-sm font-medium text-muted-foreground hover:text-foreground ${CLEAR}`}>{open ? "Show less" : "Show the rest"}</button>}
      {lead.cut && (open || !long) && <p className={NOTE}>{lead.cut}</p>}
      {!visual && tags}
    </div>
  );
}

function SkipMenu({ line, disabled, onSkip }) {
  return (
    <DropdownMenu modal={false}>
      {/* The trigger itself, not a component inside it: the menu needs the element. */}
      <DropdownMenuTrigger disabled={disabled} className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50 ${SIDE} ${FOCUS}`}>
        Skip<ChevronDown className={`${ICON} @max-[22.5rem]/lead:hidden`} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12} aria-label="Why skip this draft" style={{ width: "18rem", maxWidth: "calc(100vw - 2rem)" }}>
        <p className="px-3 pt-2 text-sm font-semibold">Skip this draft?</p>
        <p className="px-3 pt-0.5 pb-2 text-xs text-muted-foreground">{line}</p>
        {REASONS.map((reason) => <DropdownMenuItem key={reason.code} onSelect={() => onSkip(reason.code)} className="min-h-11">{reason.name}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// The answers. In the one column they are a bar that stays at the bottom of
// the window while the draft is on screen, and rests where the card ends.
const BAR = "flex flex-wrap items-center gap-2 border-border bg-card @max-[34.75rem]/lead:sticky @max-[34.75rem]/lead:bottom-0 @max-[34.75rem]/lead:z-10 @max-[34.75rem]/lead:order-last @max-[34.75rem]/lead:-mx-8 @max-[34.75rem]/lead:mt-2 @max-[34.75rem]/lead:-mb-8 @max-[34.75rem]/lead:border-t @max-[34.75rem]/lead:px-8 @max-[34.75rem]/lead:py-3 @max-[22rem]/app:-mx-4! @max-[22rem]/app:-mb-4! @max-[22rem]/app:px-4! @max-[22.5rem]/lead:gap-1";
// The filled one has its row beside the words, and in the bar the room the other two leave;
// on a phone the two quiet ones give up their air and a size.
const MAIN = "w-full @max-[34.75rem]/lead:w-auto @max-[34.75rem]/lead:grow @max-[22.5rem]/lead:px-2 @max-[18rem]/lead:w-full";
const SIDE = "grow basis-28 @max-[34.75rem]/lead:grow-0 @max-[34.75rem]/lead:basis-auto @max-[22.5rem]/lead:px-1 @max-[22.5rem]/lead:text-xs @max-[18rem]/lead:grow";
const QUIET = `@max-[22.5rem]/lead:border-transparent ${SIDE}`;

/**
 * @param lead     `postsScreen(...).lead`.
 * @param busy     Whether an answer to this post is on its way: its buttons wait.
 * @param refused  `{ at, line }` for the last press that did nothing, or null.
 * @param on       What each press does: `publish()`, `change()`, `skip(reason)`, `undo()`, `stop()`.
 * @param held     Whether Duct is working on this draft now: it says so beside its answers, which wait.
 */
export default function Lead({ lead, busy, refused, on, held }) {
  const waits = busy || held;
  const mark = `flex flex-wrap items-center gap-x-2 ${NOTE}`;
  const visual = Boolean(lead.slides.length || lead.picture || lead.kindCode === "video");
  return (
    // Clipped, never hidden: a card that scrolled would hold the bar inside it.
    <Card size="lg" role="article" aria-labelledby="lead" className="@container/lead @max-[22rem]/app:p-4! @max-[38.875rem]/app:overflow-clip">
      <div className="flex flex-wrap items-start gap-x-7 gap-y-5 @max-[34.75rem]/lead:flex-col @max-[34.75rem]/lead:items-stretch @max-[34.75rem]/lead:gap-3">
        <Media lead={lead} />
        {/* In the one column these two hold nothing: the bar stays in view as long as the card does. */}
        <div className="flex min-w-0 flex-col gap-5 @min-[59rem]/lead:flex-row @min-[59rem]/lead:gap-8 @max-[34.75rem]/lead:contents" style={{ flex: "1 1 18rem" }}>
          <Words lead={lead} visual={visual} />
          <div className="flex max-w-xl min-w-0 flex-col gap-3 @min-[59rem]/lead:w-72 @min-[59rem]/lead:shrink-0 @max-[34.75rem]/lead:contents">
            <div className="flex flex-col gap-3 @max-[34.75rem]/lead:mt-3">
              {!held && lead.edit && <p className={mark}>Changed by Duct, from your chat.<Small variant="ghost" disabled={busy} onClick={on.undo}>Undo</Small></p>}
              {lead.refused ? (
                <>
                  {lead.was && <p className={NOTE}>It was set for {lead.was}.</p>}
                  <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
                    {lead.said ? <><p className="text-xs text-muted-foreground">Your scheduler said</p><p className="wrap-anywhere">{lead.said}</p></> : <p>Your scheduler gave no reason.</p>}
                  </div>
                </>
              ) : (
                <>
                  {lead.written && <p className={NOTE}>{lead.written}</p>}
                  {/* The bar says the time, so beside it only the reason is left. */}
                  {lead.when && <p className="flex items-start gap-2 text-sm"><CalendarClock className={`${ICON} mt-0.5 text-muted-foreground`} /><span><span className="font-semibold @max-[34.75rem]/lead:hidden">{lead.when}. </span><span className="text-muted-foreground">{lead.why}</span></span></p>}
                </>
              )}
            </div>
            <div className={BAR}>
              {held ? <p role="status" className={`basis-full ${mark}`}>Duct is working on this draft.<Small variant="ghost" onClick={on.stop}>Stop</Small></p>
                : !lead.refused && lead.when && <p className="hidden basis-full text-sm font-semibold @max-[34.75rem]/lead:block">{lead.when}</p>}
              <Press className={MAIN} disabled={waits} onClick={on.publish}>{lead.refused ? <><RotateCcw className={ICON} aria-hidden="true" />Try again</> : "Approve and schedule"}</Press>
              <Press variant="outline" className={QUIET} disabled={held} onClick={on.change}>Change it</Press>
              {!lead.refused && <SkipMenu line={lead.skip} disabled={waits} onSkip={on.skip} />}
            </div>
            <Said at={lead.post} refused={refused} />
            <p className="text-xs text-muted-foreground">{lead.next}</p>
          </div>
        </div>
      </div>
    </Card>
  );
}
