// What every screen of Planner is made of: a channel's mark, where a post
// stands, the button that types a request or opens a page, the row of a post,
// the fold, the ring's card and the lines said under a button.
//
// A state is never colour alone: each has an icon and a word. Everything read
// from a plan is drawn as text and wraps anywhere, because a topic or a plan's
// name may be one long word.

import { useId, useState } from "react";
import { Button, Card } from "duct/ui";
import { AlertTriangle, ArrowRight, Check, ChevronDown, Clock, FileText, Minus, Pencil, Store } from "lucide-react";
import { CANVAS_CLOSED, DO_WORDS, PAGE_CLOSED, POST, channelName } from "./plan";

export const WRAPS = "min-w-0 wrap-anywhere";
export const NOTE = "text-sm text-muted-foreground";
/** The longest line of small prose, about 80 characters. */
export const MEASURE = "max-w-[34rem] text-balance";
export const SECTION = "text-sm font-semibold";
// An icon beside a label is the label's size, said here: the frame draws an unsized one at its full 24px.
export const ICON = "size-4 shrink-0";
export const LIST = "divide-y divide-border rounded-xl border border-border";
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring";
// A finger's width, and taller when the reader's text is large enough to wrap the label.
const TARGET = "h-auto min-h-11 max-w-full py-2 whitespace-normal";
/** Rows a week shows before "Show more": two posts a day for seven days. */
const MAX_ROWS = 14;

/** A button of the app's: filled for the one thing to do next, at a finger's size. */
export const Press = ({ className = "", ...props }) => <Button className={`${TARGET} ${props.variant ? "px-3" : "px-4"} ${className}`} {...props} />;

// --- marks the kit has no icon for ---------------------------------------------------------

function Drawn({ d, className = ICON }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
export const PencilLine = (props) => <Drawn d="M13 21h8 M15 5l4 4 M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" {...props} />;
export const Branch = (props) => <Drawn d="M15 6a9 9 0 0 0-9 9V3 M21 6a3 3 0 1 1-6 0a3 3 0 1 1 6 0 M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0" {...props} />;
export const Flask = (props) => <Drawn d="M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2 M6.453 15h11.094 M8.5 2h7" {...props} />;
const KIND_PATHS = {
  text: "M15 12H3 M17 18H3 M21 6H3",
  slideshow: "M22 11l-1.296-1.296a2.4 2.4 0 0 0-3.408 0L11 16 M4 8a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2 M10 2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z",
  video: "M16 13l5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5 M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z",
  image: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M21 15l-3.086-3.086a2 2 0 0 0-2.828 0L6 21 M11 9a2 2 0 1 1-4 0a2 2 0 1 1 4 0",
};
export const KindIcon = ({ kind, className }) => (KIND_PATHS[kind] ? <Drawn d={KIND_PATHS[kind]} className={className} /> : null);

// --- channels ---------------------------------------------------------------------------------

// Each channel's own mark and colour, as the rest of Duct draws them (simple-icons, CC0).
const MARKS = {
  linkedin: { color: "#0A66C2", glyph: "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 0 1-2.063-2.065 2.064 2.064 0 1 1 2.063 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" },
  instagram: { color: "#E4405F", glyph: "M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163C8.741 0 8.333.014 7.053.072 2.695.272.273 2.69.073 7.052.014 8.333 0 8.741 0 12c0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98C8.333 23.986 8.741 24 12 24c3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98C15.668.014 15.259 0 12 0zm0 5.838a6.162 6.162 0 1 0 0 12.324 6.162 6.162 0 0 0 0-12.324zM12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8zm6.406-11.845a1.44 1.44 0 1 0 0 2.881 1.44 1.44 0 0 0 0-2.881z" },
  tiktok: { color: "#000000", glyph: "M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.08-.14 1.62.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z" },
  youtube: { color: "#FF0000", glyph: "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" },
  twitter: { color: "#000000", glyph: "M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" },
  facebook: { color: "#1877F2", glyph: "M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" },
  threads: { color: "#000000", glyph: "M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z" },
  bluesky: { color: "#0285FF", glyph: "M5.202 2.857C7.954 4.922 10.913 9.11 12 11.358c1.087-2.247 4.046-6.436 6.798-8.501C20.783 1.366 24 .213 24 3.883c0 .732-.42 6.156-.667 7.037-.856 3.061-3.978 3.842-6.755 3.37 4.854.826 6.089 3.562 3.422 6.299-5.065 5.196-7.28-1.304-7.847-2.97-.104-.305-.152-.448-.153-.327 0-.121-.05.022-.153.327-.568 1.666-2.782 8.166-7.847 2.97-2.667-2.737-1.432-5.473 3.422-6.3-2.777.473-5.899-.308-6.755-3.369C.42 10.04 0 4.615 0 3.883c0-3.67 3.217-2.517 5.202-1.026" },
  pinterest: { color: "#BD081C", glyph: "M12.017 0C5.396 0 .029 5.367.029 11.987c0 5.079 3.158 9.417 7.618 11.162-.105-.949-.199-2.403.041-3.439.219-.937 1.406-5.957 1.406-5.957s-.359-.72-.359-1.781c0-1.663.967-2.911 2.168-2.911 1.024 0 1.518.769 1.518 1.688 0 1.029-.653 2.567-.992 3.992-.285 1.193.6 2.165 1.775 2.165 2.128 0 3.768-2.245 3.768-5.487 0-2.861-2.063-4.869-5.008-4.869-3.41 0-5.409 2.562-5.409 5.199 0 1.033.394 2.143.889 2.741.099.12.112.225.085.345-.09.375-.293 1.199-.334 1.363-.053.225-.172.271-.402.165-1.495-.69-2.433-2.878-2.433-4.646 0-3.776 2.748-7.252 7.92-7.252 4.158 0 7.392 2.967 7.392 6.923 0 4.135-2.607 7.462-6.233 7.462-1.214 0-2.357-.629-2.747-1.378l-.748 2.853c-.271 1.043-1.002 2.35-1.492 3.146C9.57 23.812 10.763 24 12.017 24c6.624 0 11.99-5.367 11.99-11.987C24.007 5.367 18.641.001 12.017.001z" },
  google_business: { color: "#4285F4", glyph: "" },
  blog: { color: "#F26522", glyph: "M19.199 24C19.199 13.467 10.533 4.8 0 4.8V0c13.165 0 24 10.835 24 24h-4.801zM3.291 17.415c1.814 0 3.293 1.479 3.293 3.295 0 1.813-1.485 3.29-3.301 3.29C1.47 24 0 22.526 0 20.71s1.475-3.294 3.291-3.295zM15.909 24h-4.665c0-6.169-5.075-11.245-11.244-11.245V8.09c8.727 0 15.909 7.184 15.909 15.91z" },
  wordpress: { color: "#21759B", glyph: "M21.469 6.825c.84 1.537 1.318 3.3 1.318 5.175 0 3.979-2.156 7.456-5.363 9.325l3.295-9.527c.615-1.54.82-2.771.82-3.864 0-.405-.026-.78-.07-1.11m-7.981.105c.647-.03 1.232-.105 1.232-.105.582-.075.514-.93-.067-.899 0 0-1.755.135-2.88.135-1.064 0-2.85-.15-2.85-.15-.585-.03-.661.855-.075.885 0 0 .54.061 1.125.09l1.68 4.605-2.37 7.08L5.354 6.9c.649-.03 1.234-.1 1.234-.1.585-.075.516-.93-.065-.896 0 0-1.746.138-2.874.138-.2 0-.438-.008-.69-.015C4.911 3.15 8.235 1.215 12 1.215c2.809 0 5.365 1.072 7.286 2.833-.046-.003-.091-.009-.141-.009-1.06 0-1.812.923-1.812 1.914 0 .89.513 1.643 1.06 2.531.411.72.89 1.643.89 2.977 0 .915-.354 1.994-.821 3.479l-1.075 3.585-3.9-11.61.001.014zM12 22.784c-1.059 0-2.081-.153-3.048-.437l3.237-9.406 3.315 9.087c.024.053.05.101.078.149-1.12.393-2.325.609-3.582.609M1.211 12c0-1.564.336-3.05.935-4.39L7.29 21.709C3.694 19.96 1.212 16.271 1.211 12M12 0C5.385 0 0 5.385 0 12s5.385 12 12 12 12-5.385 12-12S18.615 0 12 0" },
};

/** A channel's mark by itself, in the colour of the words beside it. */
export function Glyph({ channel, className }) {
  const { glyph } = MARKS[channel] || {};
  if (!glyph) return <Store className={className} aria-hidden="true" />;
  return <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true"><path d={glyph} /></svg>;
}

/** The mark on its own colour. The edge keeps a black mark visible on a dark page. */
export function Tile({ channel, box = "size-6 rounded-md", mark = "size-3.5" }) {
  return (
    <span title={channelName(channel)} className={`flex shrink-0 items-center justify-center text-white ring-1 ring-foreground/15 ${box}`} style={{ backgroundColor: MARKS[channel]?.color || "var(--muted-foreground)" }}>
      <Glyph channel={channel} className={mark} />
    </span>
  );
}

// --- where a post stands -------------------------------------------------------------------------

const STATES = {
  [POST.posted]: { icon: Check, tone: "text-success", tint: "bg-success/15" },
  [POST.approved]: { icon: Clock, tone: "text-info", tint: "bg-info/15" },
  [POST.drafted]: { icon: FileText, tone: "text-foreground", tint: "bg-muted" },
  [POST.toWrite]: { icon: Pencil, tone: "text-muted-foreground", tint: "ring-1 ring-inset ring-border" },
  [POST.notOut]: { icon: AlertTriangle, tone: "text-warning", tint: "bg-warning/15" },
  [POST.skipped]: { icon: Minus, tone: "text-muted-foreground", tint: "bg-muted" },
};
export const tintOf = (state) => (STATES[state] || STATES[POST.toWrite]).tint;
export function StateIcon({ state, className = "size-3 shrink-0" }) {
  const { icon: Icon, tone } = STATES[state] || STATES[POST.toWrite];
  return <Icon className={`${className} ${tone}`} aria-hidden="true" />;
}

// --- a post, as a row ---------------------------------------------------------------------------------

export function DayMark({ day: { dow, date, isToday } }) {
  return (
    <p className="w-14 shrink-0 leading-none">
      <span className={`block text-xs font-semibold tracking-wide uppercase ${isToday ? "text-brand" : "text-muted-foreground"}`}>{dow}</span>
      <span className="mt-1 block text-sm font-semibold tabular-nums">{date}</span>
    </p>
  );
}

function Row({ row, onAct }) {
  const topic = useId();
  return (
    <li className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 ${row.isToday ? "bg-primary/5" : ""}`}>
      <div className="flex min-w-0 items-center gap-3" style={{ flex: "999 1 17rem" }}>
        <DayMark day={row} />
        <Tile channel={row.channels[0]} />
        <div className="min-w-0 flex-1">
          <p id={topic} className={`line-clamp-3 text-sm leading-snug font-medium ${WRAPS}`}>{row.topic}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <span className="min-w-0">
              {row.where}
              {row.where && row.kindWord && <span aria-hidden="true" className="mx-1.5">·</span>}
              {row.kindWord && <span className="inline-flex items-center gap-1 align-bottom whitespace-nowrap"><KindIcon kind={row.kind} className="size-3 shrink-0" />{row.kindWord}</span>}
            </span>
            {row.source && <span className={`inline-flex items-center gap-1 ${WRAPS}`}><Branch className="size-3 shrink-0" />{row.source}</span>}
            {row.changed && <span className="inline-flex items-center gap-1 font-medium text-foreground"><PencilLine className="size-3 shrink-0" />{row.changed}</span>}
          </p>
        </div>
      </div>
      {/* No wider than a state and its button need, so a day keeps to one line sooner. */}
      <div className="flex min-w-0 flex-[1_1_20.5rem] flex-wrap items-center justify-between gap-x-3 gap-y-2 @2xl:gap-x-2 @min-[48rem]:flex-[1_1_24.5rem]">
        <span className={`inline-flex min-h-6 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${tintOf(row.state)}`}><StateIcon state={row.state} />{row.status}</span>
        {row.act && (
          <Press variant={row.weight === "default" ? undefined : row.weight} className="ml-auto" aria-describedby={topic} onClick={() => onAct(row)}>
            {DO_WORDS[row.act]}
            {row.weight === "default" && <ArrowRight className={ICON} aria-hidden="true" />}
          </Press>
        )}
      </div>
    </li>
  );
}

/** A week's posts. A very full week folds its tail, never before the post to write next. */
export function Rows({ rows, plain = false, onAct }) {
  const [all, setAll] = useState(false);
  const shown = all ? rows.length : Math.max(MAX_ROWS, rows.findIndex((row) => row.weight === "default") + 1);
  return (
    <>
      <ul className={`${LIST} ${plain ? "" : "bg-card"}`}>{rows.slice(0, shown).map((row) => <Row key={row.number} row={row} onAct={onAct} />)}</ul>
      {rows.length > shown && <Press variant="ghost" className="self-start" onClick={() => setAll(true)}>Show {rows.length - shown} more</Press>}
    </>
  );
}

// --- the card, the fold and the lines -----------------------------------------------------------------------

// Ring geometry: a circle of this radius in a 120 box.
const RING_RADIUS = 52;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const RING = { cx: 60, cy: 60, r: RING_RADIUS, fill: "none", strokeWidth: 10 };

/** How many went out, drawn round the number; what did not follows it in amber. No `value` draws the empty track. */
export function Ring({ value, unit, label, posted = 0, notOut = 0 }) {
  const arc = (share) => (RING_LENGTH * share) / 100;
  return (
    <div className="relative size-36 shrink-0" role={label ? "img" : undefined} aria-label={label}>
      <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden="true">
        <circle {...RING} className="stroke-foreground/10" />
        {notOut > 0 && <circle {...RING} className="stroke-warning" strokeDasharray={`${arc(notOut)} ${RING_LENGTH}`} strokeDashoffset={-arc(posted)} />}
        {posted > 0 && <circle {...RING} strokeLinecap="round" className="stroke-success" strokeDasharray={`${arc(posted)} ${RING_LENGTH}`} />}
      </svg>
      {unit && (
        <div className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center" aria-hidden="true">
          <span className="text-4xl leading-none font-semibold tabular-nums">{value}</span>
          <span className="mt-1 text-xs text-muted-foreground">{unit}</span>
        </div>
      )}
    </div>
  );
}

/**
 * The card every plan opens on. Stacked on a phone; then the ring beside its
 * sentence with `below` under both, and on a wide card beside both.
 */
export function LeadCard({ ring, below, children }) {
  return (
    <Card className="@container gap-6 @2xl:p-8">
      <div className="grid grid-cols-1 gap-y-5 @sm:grid-cols-[auto_1fr] @sm:items-center @sm:gap-x-6 @min-[34rem]:gap-x-8">
        <div className={`mb-3 justify-self-center @sm:mb-0 ${below ? "@min-[34rem]:row-span-2" : ""}`}><Ring {...ring} /></div>
        <div className={`flex min-w-0 flex-col gap-2 text-center @sm:text-left ${below ? "@min-[34rem]:self-end" : ""}`}>{children}</div>
        {below && <div className="flex min-w-0 flex-col gap-5 @sm:col-span-2 @min-[34rem]:col-span-1 @min-[34rem]:self-start">{below}</div>}
      </div>
    </Card>
  );
}
/** Bars in one column on a phone, then so that none is on a line alone. */
export const barColumns = (count) => `grid grid-cols-1 items-start gap-x-5 gap-y-4 ${count % 3 ? "@sm:grid-cols-2" : "@sm:grid-cols-3"} @min-[34rem]:grid-cols-3`;
export const Headline = ({ children }) => <h1 className={`text-xl leading-snug font-semibold tracking-tight text-balance ${WRAPS}`}>{children}</h1>;

/** A line that opens: closed, it says what is inside. */
export function Fold({ label, note, children }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <Card variant="quiet" className="gap-0 p-0">
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((was) => !was)} className={`flex min-h-14 w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm font-medium ${FOCUS}`}>
          <span className={WRAPS}>{label}<span className="ml-2 font-normal text-muted-foreground">{note}</span></span>
          <ChevronDown className={`${ICON} text-muted-foreground ${open ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
      </Card>
      {open && <div id={id}>{children}</div>}
    </>
  );
}

/** Said under what was pressed: what a request does, or that Canvas or a page did not open (`refused`, by the button's place). */
export function Said({ at, refused, children = "" }) {
  const wrong = refused?.at === at && (refused.page ? PAGE_CLOSED : CANVAS_CLOSED);
  return <p role="status" className={`${NOTE} empty:hidden`}>{wrong || children}</p>;
}

/** Another way to start: a plan from her own work, which Content Studio holds. */
export function FromWork({ refused, onOpen }) {
  return (
    <div>
      <p className="mt-1 flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
        <Branch />
        <button type="button" onClick={onOpen} className={`min-h-11 rounded-md px-1.5 text-left text-sm font-medium text-foreground underline underline-offset-4 ${FOCUS}`}>Plan from what you released</button>
        <span>It opens in Content Studio.</span>
      </p>
      <Said at="from" refused={refused} />
    </div>
  );
}
