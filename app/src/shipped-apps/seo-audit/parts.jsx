// The parts both of the app's main screens are made of: the line that names
// the site, the score card (a ring, one sentence, what changed, four bars)
// and the fold that opens the twelve checks.
//
// A state is never colour alone: a ring says its number, a bar its count, a
// check carries a mark and a word a screen reader says. Everything read from
// a site or a report is drawn as text and wraps anywhere, because a title or
// an address may be one long word.

import { useId, useState } from "react";
import { Card } from "duct/ui";
import { AlertTriangle, ArrowDown, ArrowUp, Check, ChevronDown, Clock, Equal, Globe, HelpCircle, Plus, X } from "lucide-react";
import { CANVAS_CLOSED, CHECK, CHECK_NAMES, GROUPS, MAX_BARS, MAX_CHIPS, MAX_GROUP_CHECKS, QUESTIONS, STATUS_WORDS, fixWords, foldNote, foundWords, groupChecks } from "./audit";

// A finger's width, and taller when the reader's text is large enough to wrap the label.
export const TARGET = "h-auto min-h-11 px-4 py-2";
// An icon beside a label is the label's size, said here: the frame draws an unsized one at its full 24px.
export const ICON = "size-4 shrink-0";
export const WRAPS = "min-w-0 wrap-anywhere";
export const SECTION = "text-sm font-semibold";
export const NOTE = "text-sm text-muted-foreground";
/** The longest line of small prose, about 80 characters. */
export const MEASURE = "max-w-[34rem]";
/** A ring and its sentence: stacked and centred on a phone, side by side from a frame of about 460px. */
export const RING_ROW = "grid grid-cols-1 gap-y-5 @min-[27rem]:grid-cols-[auto_1fr] @min-[27rem]:items-center @min-[27rem]:gap-x-6 @3xl:gap-x-8";
/** A section's heading with a line beside it, which drops under it where there is no room. */
export const HEADING_ROW = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1";

// Ring geometry: a circle of this radius in a 120 box.
const RING_RADIUS = 52;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const STROKES = { pass: "stroke-success", warn: "stroke-warning", fail: "stroke-destructive" };
const FILLS = { pass: "bg-success", warn: "bg-warning", fail: "bg-destructive" };
const TINTS = { pass: "bg-success/15", warn: "bg-warning/20", fail: "bg-destructive/15" };

/**
 * The ring: a number, what it is out of, and that share drawn round it.
 * `share` null draws the empty track, for a site still being read.
 */
export function Ring({ value, unit, share, tone, label }) {
  return (
    <div className="relative size-36 shrink-0" role="img" aria-label={label}>
      <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden="true">
        <circle cx="60" cy="60" r={RING_RADIUS} fill="none" strokeWidth="10" className="stroke-foreground/10" />
        {share != null && (
          <circle
            cx="60" cy="60" r={RING_RADIUS} fill="none" strokeWidth="10" strokeLinecap="round"
            className={STROKES[tone] || STROKES.warn}
            strokeDasharray={RING_LENGTH}
            strokeDashoffset={RING_LENGTH * (1 - Math.max(0, Math.min(1, share)))}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center px-4 text-center" aria-hidden="true">
        {value !== "" && <span className="text-4xl leading-none font-semibold tabular-nums">{value}</span>}
        <span className="mt-1 text-xs text-muted-foreground">{unit}</span>
      </div>
    </div>
  );
}

const CHIP_ICONS = { up: ArrowUp, down: ArrowDown, same: Equal, check: Check, plus: Plus };

/** What changed since last time, a chip a fact. */
function Chips({ chips, label }) {
  if (!chips.length) return null;
  return (
    <ul aria-label={label} className="flex flex-wrap justify-center gap-1.5 @min-[27rem]:justify-start">
      {chips.slice(0, MAX_CHIPS).map((chip) => {
        const Icon = CHIP_ICONS[chip.icon] || Equal;
        return (
          <li key={chip.text} className={`inline-flex min-h-7 items-center gap-1.5 rounded-full px-2.5 py-1 text-left text-xs font-medium ${chip.good ? TINTS.pass : "bg-muted"}`}>
            <Icon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className={WRAPS}>{chip.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Four bars, each with what it measures above and its count below. */
function Bars({ bars }) {
  if (!bars.length) return null;
  return (
    // One column where two would break a label mid-word: a narrow frame, or large text in one.
    // Four across only where a label keeps to its line or nearly.
    <dl className="grid grid-cols-1 gap-x-5 gap-y-3 @xs:grid-cols-2 @3xl:grid-cols-4">
      {bars.slice(0, MAX_BARS).map((bar) => (
        <div key={bar.id} className="min-w-0 text-left">
          <dt className={`text-sm font-medium ${WRAPS}`}>{bar.name}</dt>
          <dd>
            <span className="my-1.5 block h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <span className={`block h-full rounded-full ${FILLS[bar.tone] || ""}`} style={{ width: `${bar.width}%` }} />
            </span>
            <span className="text-xs text-muted-foreground">{bar.note}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The card both screens open on. Between a phone and a wide card the bars run
 * under the ring and its sentence, the card's full width.
 *
 * @param ring      `Ring`'s props.
 * @param kinds     Small labels above the headline: `{ text, tone }`, tone for a band.
 * @param headline  The one sentence; the site's or the audit's own words, drawn as text.
 * @param sub       The count line under it.
 * @param chips     What changed since last time (`previousChips`, `sinceChips`).
 * @param bars      Four bars (`questionBars`, `areaBars`), and `barsNote` under them.
 */
export function ScoreCard({ ring, kinds, headline, sub, chips, chipsLabel, bars, barsNote }) {
  return (
    <Card className="gap-6 @3xl:p-8">
      <div className={RING_ROW}>
        <div className="mb-1 justify-self-center @min-[27rem]:mb-0 @3xl:row-span-2"><Ring {...ring} /></div>
        <div className="flex min-w-0 flex-col gap-2 text-center @min-[27rem]:text-left @3xl:self-end">
          <p className="flex flex-wrap justify-center gap-1.5 @min-[27rem]:justify-start">
            {kinds.slice(0, MAX_CHIPS).map((kind) => (
              <span key={kind.text} className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${TINTS[kind.tone] || "bg-muted"}`}>{kind.text}</span>
            ))}
          </p>
          <h1 className={`text-xl leading-snug font-semibold tracking-tight text-balance ${WRAPS}`}>{headline}</h1>
          <p className={`${NOTE} @min-[27rem]:text-pretty`}>{sub}</p>
          <Chips chips={chips} label={chipsLabel} />
        </div>
        <div className="flex min-w-0 flex-col gap-2 text-center @min-[27rem]:col-span-2 @min-[27rem]:text-left @3xl:col-span-1 @3xl:self-start">
          <Bars bars={bars} />
          {barsNote && <p className="text-xs text-muted-foreground">{barsNote}</p>}
        </div>
      </div>
    </Card>
  );
}

/** Which site this is, what was read and when, and the ways to look again. */
export function TopLine({ host, read, children }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground">
        <Globe className={ICON} aria-hidden="true" />
        <span className={`font-medium text-foreground ${WRAPS}`}>{host}</span>
        <span>{read}</span>
      </p>
      <div className="flex flex-wrap items-center gap-1">{children}</div>
    </div>
  );
}

/** Something that did not go through, said above what is still on screen. */
export function Notice({ children }) {
  return children ? <p role="status" className={`rounded-lg bg-muted px-4 py-3 text-sm ${WRAPS}`}>{children}</p> : null;
}

/** The line under a button that types a request: what it does, or that Canvas did not open. */
export function AskNote({ refused, children = "" }) {
  return <p role="status" className={`${NOTE} ${MEASURE} empty:hidden`}>{refused ? CANVAS_CLOSED : children}</p>;
}

const MARKS = { pass: Check, warn: AlertTriangle, fail: X, pending: Clock, unknown: HelpCircle };
const MARK_TONES = { pass: `${TINTS.pass} text-success`, warn: `${TINTS.warn} text-foreground`, fail: `${TINTS.fail} text-destructive` };

/** How one check fared: a mark on a tint, and the word for it for a screen reader. */
function Mark({ status }) {
  const Icon = MARKS[status] || MARKS.unknown;
  return (
    <span className={`mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md ${MARK_TONES[status] || "bg-muted text-muted-foreground"}`}>
      <Icon className="size-3.5" aria-hidden="true" />
      <span className="sr-only">{STATUS_WORDS[status] || STATUS_WORDS.unknown}</span>
    </span>
  );
}

/**
 * The twelve checks behind a fold: closed, one line that says how they
 * stand; open, the four questions with each check's mark, what it found and,
 * on her own site, the sentence that fixes one that fell short.
 */
export function AllChecks({ label, checks, own, locale }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="flex flex-col gap-3">
      <Card variant="quiet" className="gap-0 p-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((was) => !was)}
          className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className={WRAPS}>{label}<span className="ml-2 font-normal text-muted-foreground">{foldNote(checks)}</span></span>
          <ChevronDown className={`${ICON} text-muted-foreground ${open ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
      </Card>
      {open && (
        <div id={id} className="grid grid-cols-1 items-start gap-3 @2xl:grid-cols-2">
          {groupChecks(checks).slice(0, GROUPS.length).map((group) => (
            <Card key={group.id} className="gap-2">
              <div className="flex items-baseline justify-between gap-4">
                <h2 className={SECTION}>{QUESTIONS[group.id]}</h2>
                <span className="shrink-0 text-xs text-muted-foreground">{group.pass} of {group.total}</span>
              </div>
              <ul className="divide-y divide-border">
                {group.checks.slice(0, MAX_GROUP_CHECKS).map((check) => (
                  <li key={check.id} className="flex gap-3 py-2.5">
                    <Mark status={check.status} />
                    <div className={`min-w-0 ${MEASURE}`}>
                      <p className="text-sm font-medium">{CHECK_NAMES[check.id] || "Check"}</p>
                      <p className={`mt-0.5 text-sm text-muted-foreground ${WRAPS}`}>{foundWords(check, locale)}</p>
                      {own && (check.status === CHECK.warn || check.status === CHECK.fail) && (
                        <p className="mt-1.5 text-sm"><span className="font-medium">Fix:</span> {fixWords(check)}</p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
