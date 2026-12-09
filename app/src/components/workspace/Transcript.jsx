"use client";

/**
 * The transcript kit: the few parts every row of an agent's chat is built from.
 *
 * A chat is the same four things in every workspace: the person's words, the
 * agent's prose, quiet lines saying what the agent did, and cards that ask or
 * record a decision. They used to be styled where they were written, and the
 * transcript showed it: five left edges (272, 276, 297, 304 and 306 px in one
 * reply), four text sizes, a 47px gap above a card and 10px below it, prose
 * 86 characters to the line. A new row copied whichever neighbour it saw.
 *
 * So the layout is decided once, here:
 *
 *   one text edge   An icon sits in a 1rem slot at the column's left; every
 *                   word starts 1.5rem in (`TEXT_EDGE`), whether it is a
 *                   line's label, a paragraph or a card.
 *   one gap         1rem between blocks (`TranscriptBlock`). A card carries
 *                   no outer margin of its own.
 *   one measure     28rem (`MEASURE`) for prose and cards: about 68
 *                   characters of DM Sans at 14px. Tables and code may run
 *                   wider; sentences may not.
 *   two sizes       14px for what is said, 12px for what was done. Nothing
 *                   in a transcript is smaller.
 *
 * And the parts:
 *
 *   TranscriptBlock   one item in the column, with the gap and the edge
 *   TranscriptLine    a quiet one-line row: icon, label, detail, aside, and
 *                     a panel behind a chevron when it has one
 *   LineDetail        that panel
 *   TranscriptCard    a card in the column (`ui/card`, at the measure)
 *   CardStrip         the tinted strip a card ends on
 *
 * A new kind of row is a `TranscriptLine`; a new card is a `TranscriptCard`.
 * Neither picks a size, an indent or a margin. That is what lets the next
 * workspace's chat look like this one without copying it
 * (docs/engineering/app-agent-workspace.md, "The transcript kit").
 */

import { ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** Where words start: past the icon slot (1rem) and its gap (0.5rem). */
export const TEXT_EDGE = "pl-6";
/** How wide a sentence or a card may run. */
export const MEASURE = "max-w-md";

/** One item in the transcript's column. `indent` puts it on the text edge:
 *  prose and cards take it, a line brings its own icon and does not. */
export function TranscriptBlock({ indent = false, className = "", children, ...rest }) {
  return (
    <div className={cn("mb-4", indent && TEXT_EDGE, className)} {...rest}>
      {children}
    </div>
  );
}

/** The 1rem slot a line's icon sits in, so every label starts on one edge
 *  whether the mark is a logo, a glyph, a spinner or a dot. */
export function LineIcon({ className = "", children }) {
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center text-muted-foreground [&_img]:size-4 [&_svg]:size-3.5",
        className,
      )}
    >
      {children}
    </span>
  );
}

const LINE = "flex w-full items-center gap-2 rounded-md py-1 text-left text-xs";

/**
 * A quiet line: what the agent did, in one row.
 *
 * `lead` is the two or three words that carry it, `detail` the rest (it
 * truncates), `aside` a short fact held at the right edge, `mark` a status
 * glyph after it; `icon={false}` drops the slot, for a row under a heading
 * that already carries the mark. With `onToggle` the whole line is a button with a chevron
 * and `children` is what it opens, drawn in a `LineDetail`. `wrap` lets the
 * detail run on (a line of links, say) instead of truncating.
 */
export function TranscriptLine({
  icon = null,
  lead,
  detail = null,
  aside = null,
  mark = null,
  open = false,
  onToggle,
  wrap = false,
  className = "",
  children = null,
}) {
  const body = (
    <>
      {icon !== false && <LineIcon className={wrap ? "self-start" : ""}>{icon}</LineIcon>}
      {/* What gives way on a narrow row, in order: the detail (it starts from
          nothing and takes what is left), then the aside, then the label. All
          three clip inside the row: at 150% text on a phone a label and a
          date range that would not shrink pushed the chevron out of line.
          The aside's weight is that large so the label's share of the
          squeeze rounds to nothing: one lost pixel already costs it two
          letters and an ellipsis. */}
      {lead && <span className="min-w-0 truncate font-medium text-foreground/80">{lead}</span>}
      {/* The flexible middle, even when empty: without it the aside and the
          chevron bunch against the label instead of holding the right edge. */}
      <span className={cn("min-w-0 flex-1 text-muted-foreground", wrap ? "break-words" : "truncate")}>{detail}</span>
      {aside && <span className="min-w-0 shrink-[99999] truncate text-muted-foreground">{aside}</span>}
      {mark}
    </>
  );
  if (!onToggle) {
    return <div className={cn(LINE, wrap && "items-start", className)}>{body}</div>;
  }
  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        // A finger needs more than the 1.5rem a pointer does (HIG: 44pt).
        className={cn(LINE, "transition-colors hover:bg-muted/50 [@media(pointer:coarse)]:min-h-11", className)}
      >
        {body}
        <ChevronRight
          className={cn("size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")}
          aria-hidden="true"
        />
      </button>
      {open && children}
    </>
  );
}

/** What a line opens: on the text edge, at the measure, in the quiet voice. */
export function LineDetail({ className = "", children }) {
  return (
    <div className={cn(MEASURE, TEXT_EDGE, "space-y-2 pb-2 text-xs leading-relaxed text-muted-foreground", className)}>
      {children}
    </div>
  );
}

/**
 * A card in the transcript: a question, a proposal, a record of a decision.
 * `ui/card` at the measure, with its padding left to the card's own parts so
 * a list or a strip can run edge to edge. `tint` is the ground a card wears
 * while it waits on the person; none once it is a record.
 */
export function TranscriptCard({ tint = "", className = "", children, ...rest }) {
  return (
    <Card className={cn(MEASURE, "gap-0 overflow-hidden p-0", tint, className)} {...rest}>
      {children}
    </Card>
  );
}

/**
 * The strip a card ends on: one muted line under a rule, for what is true of
 * the card as a whole (who decided, what was left out). `icon` is a lucide
 * component.
 */
export function CardStrip({ icon: Icon, iconClassName = "", className = "", children }) {
  return (
    <p className={cn("flex items-start gap-2 border-t border-border/60 bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground", className)}>
      {Icon && <Icon className={cn("mt-px size-3.5 shrink-0", iconClassName)} aria-hidden="true" />}
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}
