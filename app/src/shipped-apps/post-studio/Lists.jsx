// What is under the lead: the drafts also waiting, what she approved and is
// going out, and what went out with its numbers. And the bar above it: how
// many of each, one chip a channel, and a new post.

import { useState } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "duct/ui";
import { ChevronDown, Eye, Heart, MessageCircle, Plus, RotateCcw, Share2 } from "lucide-react";
import { ASK_NOTE, CUT, channelName } from "./posts";
import { FOCUS, Glyph, ICON, NOTE, ROW, ROW_HEIGHT, Rows, Said, Small, TARGET, Thumb, WRAPS, smallLook } from "./parts";

/** The most channels a bar or a menu shows: there are no more. */
const MAX_CHANNELS = 12;
/** Marks beside a row; the rest are in its spoken name. */
const MAX_MARKS = 5;

function Chip({ name, pressed, mark, onPick }) {
  return (
    <button type="button" aria-pressed={pressed} aria-label={mark ? `Only ${name}` : "All channels"} title={name} onClick={onPick} className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg px-0.5 ${FOCUS}`}>
      <span className={`inline-flex min-h-8 min-w-10 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium ${pressed ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:text-foreground"}`}>
        {mark && <Glyph channel={mark} />}
        <span className={mark ? "hidden @md:inline" : ""}>{name}</span>
      </span>
    </button>
  );
}

function NewPost({ channels, onNew }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className={TARGET}>
        <span className={smallLook()}><Plus className={ICON} aria-hidden="true" />New post<ChevronDown className={ICON} aria-hidden="true" /></span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={12} aria-label="New post" style={{ width: "17rem", maxWidth: "calc(100vw - 2rem)" }}>
        {channels.slice(0, MAX_CHANNELS).map((code) => <DropdownMenuItem key={code} onSelect={() => onNew(code)} className="min-h-11"><Glyph channel={code} className={ICON} />{channelName(code)}</DropdownMenuItem>)}
        <p className="px-3 py-2 text-xs text-muted-foreground">{ASK_NOTE}</p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** How many of each, the channels to choose between, and a new post. */
export function TopBar({ screen, refused, onChannel, onNew }) {
  const { top, chips, channel } = screen;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <p className="flex min-h-11 flex-wrap items-center gap-x-2 text-sm">
          {top.parts.map((part, i) => (
            <span key={part} className={i === 0 && top.strong ? "font-semibold" : "text-muted-foreground"}>{part}{i < top.parts.length - 1 && <span aria-hidden="true" className="ml-2 font-normal text-muted-foreground">·</span>}</span>
          ))}
        </p>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-2">
          {(chips.length > 1 || channel) && (
            <div role="group" aria-label="Show one channel" className="flex flex-wrap items-center justify-end">
              <Chip name="All" pressed={!channel} onPick={() => onChannel("")} />
              {chips.slice(0, MAX_CHANNELS).map((code) => <Chip key={code} name={channelName(code)} mark={code} pressed={channel === code} onPick={() => onChannel(code)} />)}
            </div>
          )}
          {chips.length > 0 && <NewPost channels={chips} onNew={onNew} />}
        </div>
      </div>
      <Said at="top" refused={refused} />
    </>
  );
}

function Marks({ row }) {
  if (!row.marks.length) return null;
  return <span role="img" aria-label={row.where} className="flex shrink-0 items-center gap-1.5">{row.marks.slice(0, MAX_MARKS).map((code) => <Glyph key={code} channel={code} />)}</span>;
}

/** The line under a row's title: the channel's mark, its name where there is room, and what is known. */
function Meta({ row, named = true }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      <Marks row={row} />
      {named && row.where && <span aria-hidden="true" className="hidden shrink-0 @md:inline">{row.where}{row.sub && " ·"}</span>}
      <span className="min-w-0">{row.sub}</span>
    </span>
  );
}

const ROW_TITLE = "line-clamp-2 text-sm font-medium wrap-anywhere @md:line-clamp-1";
const BODY = "flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5";
/** Room for a row's words before what is beside them drops under. */
const wide = (least) => ({ flex: `1 1 ${least}` });

/** A row that opens its post's own page. */
function Opens({ row, named, onOpen }) {
  return (
    <button type="button" aria-label={`Open ${row.title}`} onClick={() => onOpen(row.post)} className={`block min-h-11 min-w-0 rounded-lg text-left hover:underline ${FOCUS}`} style={wide("12rem")}>
      <span className={ROW_TITLE}>{row.title}</span>
      <Meta row={row} named={named} />
    </button>
  );
}

/** A list with its heading: it opens on its first rows, says how many there are, and what it cannot list. */
function Section({ id, title, note = "", list, cut, all, onAll, waiting = false, children }) {
  const { rows, total, more } = list;
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, cut);
  const folded = total > shown.length && (!all || waiting);
  return (
    <section className="flex flex-col gap-2" aria-labelledby={id}>
      <div className="mt-3 flex flex-wrap items-baseline gap-x-2">
        <h2 id={id} className="text-sm font-semibold">{title}</h2>
        {note && <p className={NOTE}>{note}</p>}
      </div>
      <Rows>
        {shown.map(children)}
        {folded && <li className="flex px-2"><Small variant="ghost" disabled={waiting} onClick={onAll}>See all {total}<ChevronDown className={ICON} aria-hidden="true" /></Small></li>}
        {!folded && more > 0 && <li className={`px-4 py-3 ${NOTE}`}>and {more} more</li>}
      </Rows>
    </section>
  );
}

const NUMBER_ICON = { views: Eye, likes: Heart, comments: MessageCircle, shares: Share2 };

function Numbers({ numbers }) {
  if (!numbers.length) return <p className="max-w-full text-xs text-muted-foreground" style={{ width: "15.5rem" }}>No numbers yet</p>;
  return (
    <ul className="grid max-w-full gap-x-0.5 text-xs text-muted-foreground" style={{ width: "15.5rem", gridTemplateColumns: "repeat(auto-fill, minmax(3.5rem, 1fr))" }}>
      {numbers.map(({ name, value }) => {
        const Icon = NUMBER_ICON[name];
        return <li key={name} title={name} className="inline-flex items-center gap-1 tabular-nums"><Icon className="size-3.5 shrink-0" aria-hidden="true" /><span>{value}</span><span className="sr-only">{name}</span></li>;
      })}
    </ul>
  );
}

const Row = ({ row, children }) => <li className={ROW} style={ROW_HEIGHT}><Thumb row={row} /><div className={BODY}>{children}</div></li>;

/** She approved it: when it goes out, and the way to stop it. */
function GoingRow({ row, busy, refused, on }) {
  return (
    <Row row={row}>
      <Opens row={row} named={false} onOpen={on.open} />
      <div className="flex flex-wrap items-center gap-x-3">
        <span className="text-sm font-medium tabular-nums">{row.at}</span>
        <Small aria-label={`Take it back: ${row.title}`} disabled={busy} onClick={() => on.take(row)}>Take it back</Small>
      </div>
      {row.why && <p className="w-full text-xs text-muted-foreground">{row.why}</p>}
      <Said at={row.post} refused={refused} />
    </Row>
  );
}

function RefusedRow({ row, busy, refused, on }) {
  return (
    <Row row={row}>
      <div className="min-w-0" style={wide("12rem")}>
        <p className={ROW_TITLE}>{row.title}</p>
        <p className={`text-xs text-destructive ${WRAPS}`}>{row.refused}</p>
      </div>
      <Small aria-label={`Try again: ${row.title}`} disabled={busy} onClick={() => on.publish(row.post)}><RotateCcw className={ICON} aria-hidden="true" />Try again</Small>
      <Said at={row.post} refused={refused} />
    </Row>
  );
}

/**
 * @param screen   `postsScreen(...)`.
 * @param busy     The post an answer is on its way for, or "".
 * @param refused  `{ at, line }` for the last press that did nothing, or null.
 * @param wentAll  Whether every post that went out was asked for, and `wentWaiting` whether that is still on its way.
 * @param on       What each press does: `lead(post)`, `open(post)`, `take(row)`, `publish(post)`, `went()`.
 */
export default function Lists({ screen, busy, refused, wentAll, wentWaiting, on }) {
  const [all, setAll] = useState({});
  const show = (key) => ({ all: Boolean(all[key]), cut: CUT[key], onAll: () => setAll((was) => ({ ...was, [key]: true })) });
  return (
    <>
      <Section id="also" title="Also waiting" list={screen.also} {...show("also")}>
        {(row) => (
          <Row key={row.post} row={row}>
            <div className="min-w-0" style={wide("8rem")}>
              <p className={ROW_TITLE}>{row.first}</p>
              <Meta row={row} />
            </div>
            <Small aria-label={`Read it: ${row.title}`} onClick={() => on.lead(row.post)}>Read it</Small>
          </Row>
        )}
      </Section>
      <Section id="going" title="Going out" note="you approved these" list={screen.going} {...show("going")}>
        {(row) => {
          const One = row.refused ? RefusedRow : GoingRow;
          return <One key={row.post} row={row} busy={busy === row.post} refused={refused} on={on} />;
        }}
      </Section>
      <Section id="went" title="Went out" note="none went out without your yes" list={screen.went} cut={CUT.went} all={wentAll} waiting={wentWaiting} onAll={on.went}>
        {(row) => <Row key={row.post} row={row}><Opens row={row} onOpen={on.open} /><Numbers numbers={row.numbers} /></Row>}
      </Section>
      <Said at="page" refused={refused} />
    </>
  );
}
