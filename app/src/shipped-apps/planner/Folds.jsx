// What the two folds open: why the plan is what it is, and every post of it
// on a calendar, a box a day, or a list where a box is too narrow for a topic.

import { Card } from "duct/ui";
import { TrendingUp } from "lucide-react";
import { MAX_CHIPS, MAX_WEEKS, POST_WORDS, WEEKDAYS, channelName, wholePlan } from "./plan";
import { DayMark, Flask, Glyph, KindIcon, LIST, MEASURE, SECTION, StateIcon, Tile, WRAPS, tintOf } from "./parts";

const FACT = "flex min-w-0 flex-col gap-x-4 gap-y-0.5 text-sm @xl:flex-row";
const FACT_LABEL = "@xl:w-44 @xl:shrink-0";
/** A fact row for each part of the reasoning, channels and the bets of one: none holds more. */
const MAX_FACTS = 4;
const MAX_CHANNELS = 12;
const MAX_BETS = 5;
/** Posts listed for one day, or with no day of their own. */
const MAX_LOOSE = 30;
// A phone has room for the calendar's marks alone. Past it topics fit: in a
// list, until a day's box is wide enough for one.
const AS_CALENDAR = "@min-[27rem]:hidden @min-[50rem]:grid";
const AS_LIST = "hidden @min-[27rem]:block @min-[50rem]:hidden";

const BET_ICON = "mr-2 inline size-3.5 align-text-bottom";
const BET_ICONS = { "Leans on": <TrendingUp className={`${BET_ICON} text-success`} aria-hidden="true" />, Tries: <Flask className={`${BET_ICON} text-info`} /> };

/** What a channel is given, as one line of text that wraps as text does. */
function Bet({ bet }) {
  return (
    <span className={`text-muted-foreground ${MEASURE} ${WRAPS}`}>
      {BET_ICONS[bet.label]}
      {bet.label && <span className="mr-2">{bet.label}</span>}
      <span className="font-medium text-foreground"><KindIcon kind={bet.kind} className="mr-1 inline size-3.5 align-text-bottom" />{bet.count}</span>
      {bet.reason && `: ${bet.reason}`}
    </span>
  );
}

/** The plan's own reasoning, a row a fact, then what each channel leans on and tries. */
export function Why({ why }) {
  return (
    <Card size="sm" className="@container gap-4">
      {why.facts.length > 0 && (
        <dl className="flex flex-col gap-3">
          {why.facts.slice(0, MAX_FACTS).map((fact) => (
            <div key={fact.label} className={FACT}>
              <dt className={`text-muted-foreground ${FACT_LABEL}`}>{fact.label}</dt>
              <dd className={`font-medium ${MEASURE} ${WRAPS}`}>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {why.facts.length > 0 && why.channels.length > 0 && <hr className="border-border" />}
      {why.channels.length > 0 && (
        <ul aria-label="What each channel leans on and tries" className="flex flex-col gap-3.5 @xl:gap-2.5">
          {why.channels.slice(0, MAX_CHANNELS).map((one) => (
            <li key={one.channel} className={FACT}>
              <span className={`flex min-w-0 items-center gap-2 ${FACT_LABEL}`}>
                <Glyph channel={one.channel} className="size-4 shrink-0" />
                <span className="truncate font-medium">{one.name}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{one.posts}</span>
              </span>
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
                {one.bets.slice(0, MAX_BETS).map((bet) => <Bet key={`${bet.label} ${bet.kind}`} bet={bet} />)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** A post in a day's box: its mark and its channel always, its topic where there is room for one. */
function Chip({ chip }) {
  return (
    <span
      title={chip.title}
      className={`mt-0.5 flex flex-wrap items-center overflow-hidden rounded ${tintOf(chip.state)}`}
      // A topic that does not fit beside the marks drops to a second line, which the fixed height hides.
      style={{ alignContent: "flex-start", gap: "0.625rem 0.1875rem", height: "1.375rem", padding: "0.25rem 0.125rem 0" }}
    >
      <StateIcon state={chip.state} />
      <Tile channel={chip.channel} box="size-3.5 rounded-md" mark="size-2" />
      <span className="sr-only">{chip.title}: </span>
      <span className="truncate text-xs" style={{ flex: "1 0 4rem", lineHeight: "0.875rem" }}>{chip.topic}</span>
    </span>
  );
}

function Day({ box }) {
  return (
    <div className={`min-w-0 p-0.5 ${box.inside ? "bg-card" : "bg-muted"}`} style={{ minHeight: "5.5rem" }}>
      <p className={`mt-0.5 ml-0.5 inline-block text-xs tabular-nums ${box.isToday ? "rounded-full px-1.5 font-semibold text-brand ring-1 ring-inset ring-brand" : box.inside ? "" : "text-muted-foreground"}`}>
        {box.label}
        {box.isToday && <span className="sr-only">, today</span>}
      </p>
      {box.chips.slice(0, MAX_CHIPS).map((chip) => <Chip key={chip.number} chip={chip} />)}
      {box.more && <p className="mt-0.5 ml-0.5 text-xs text-muted-foreground">{box.more}</p>}
    </div>
  );
}

function ListedDay({ box }) {
  return (
    <li className={`flex items-center gap-3 px-4 py-3 ${box.isToday ? "bg-primary/5" : ""}`}>
      <DayMark day={box} />
      <ul className="flex min-w-0 flex-1 flex-col gap-2">
        {box.posts.slice(0, MAX_LOOSE).map((post) => (
          <li key={post.number} className="flex items-center gap-3 text-sm">
            <Tile channel={post.channel} />
            <span className={`flex-1 leading-snug font-medium ${WRAPS}`}><span className="sr-only">{channelName(post.channel)}: </span>{post.topic}</span>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"><StateIcon state={post.state} />{post.word}</span>
          </li>
        ))}
      </ul>
    </li>
  );
}

/** Every week the plan touches, Monday to Sunday, with what each mark means above it. */
export function AllPosts({ answer }) {
  const { boxes, loose, states } = wholePlan(answer);
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label="What each mark means" className="flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs text-muted-foreground @min-[27rem]:hidden @min-[50rem]:flex">
        {states.map((state) => <li key={state} className="inline-flex items-center gap-1.5"><StateIcon state={state} />{POST_WORDS[state]}</li>)}
      </ul>
      {boxes.length > 0 && (
        <div role="group" aria-label="The plan, a box a day" className={`grid grid-cols-7 gap-px overflow-hidden rounded-xl border border-border bg-border ${AS_CALENDAR}`}>
          {WEEKDAYS.map((day) => <div key={day} className="min-w-0 overflow-hidden bg-card py-1.5 text-center text-xs font-medium tracking-wide text-muted-foreground uppercase">{day.slice(0, 3)}</div>)}
          {boxes.slice(0, MAX_WEEKS * WEEKDAYS.length).map((box) => <Day key={box.day} box={box} />)}
        </div>
      )}
      {boxes.length > 0 && (
        <ul aria-label="The plan, day by day" className={`${LIST} ${AS_LIST}`}>
          {boxes.filter((box) => box.posts.length > 0).slice(0, MAX_WEEKS * WEEKDAYS.length).map((box) => <ListedDay key={box.day} box={box} />)}
        </ul>
      )}
      {loose.length > 0 && (
        <div className="px-1">
          <h3 className={SECTION}>{boxes.length ? "Not on a day above" : "No day yet"}</h3>
          <ul className="mt-1 flex flex-col gap-1">
            {loose.slice(0, MAX_LOOSE).map((chip) => (
              <li key={chip.number} className="flex min-w-0 items-center gap-2 py-1 text-sm">
                <StateIcon state={chip.state} />
                <Tile channel={chip.channel} box="size-5 rounded-md" mark="size-3" />
                <span className={WRAPS}><span className="sr-only">{chip.title}: </span>{chip.topic}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
