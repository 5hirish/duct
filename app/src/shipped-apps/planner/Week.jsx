// One plan, drawn: which plan and the ways to change it, the card that says
// how it is going with a bar a channel, what an earlier week left, this week
// with the one post to write next, next week or where the plan ends, and the
// two folds.
//
// One button on the screen is filled: the next post to write, or the way on
// from a plan that ended.

import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger, Card } from "duct/ui";
import { ArrowRight, CalendarDays, Check, ChevronDown, Plus, X } from "lucide-react";
import { ASK_NOTE, DO, channelName, planMenu, planScreen, whyOf } from "./plan";
import { AllPosts, Why } from "./Folds";
import { Fold, FromWork, Headline, ICON, LeadCard, MEASURE, NOTE, PencilLine, Press, Rows, SECTION, Said, Tile, WRAPS, barColumns } from "./parts";

const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** Plans the menu lists (Duct answers with no more), and channels a card draws (there are no more). */
const MAX_PLANS = 24;
const MAX_CHANNELS = 12;

/** More than one plan: its name is a menu of them, the open one ticked. */
function PlanMenu({ menu, name, onPick }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className={`-mx-1.5 inline-flex min-h-11 min-w-0 items-center gap-1 rounded-md px-1.5 text-left text-sm font-medium text-foreground hover:bg-muted ${FOCUS}`}>
        <span className={WRAPS}>{name}</span>
        <ChevronDown className={`${ICON} text-muted-foreground`} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={12} aria-label="Your plans" style={{ width: "24rem", maxWidth: "calc(100vw - 2rem)", maxHeight: "26rem", overflowY: "auto" }}>
        {menu.lines.slice(0, MAX_PLANS).map((plan) => (
          // One of them is open at a time, so each is a choice and not a tick box.
          <DropdownMenuCheckboxItem key={plan.id} role="menuitemradio" checked={plan.id === menu.open} onSelect={() => plan.id !== menu.open && onPick(plan.id)} className="min-h-11">
            <span className="min-w-0 flex-1">
              <span className={`block text-sm leading-snug font-medium ${WRAPS}`}>{plan.name}</span>
              <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                <span className="font-medium text-foreground">{plan.state}</span>
                {plan.period && ` · ${plan.period}`} · {plan.progress}
              </span>
              <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true"><span className="block h-full bg-success" style={{ width: `${plan.share}%` }} /></span>
            </span>
          </DropdownMenuCheckboxItem>
        ))}
        {menu.more && <p className="px-3 py-2 text-xs text-muted-foreground">{menu.more}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TopBar({ screen, menu, canRevise, onPick, onRevise, onNew }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground">
        <CalendarDays className={`${ICON} mt-3.5`} aria-hidden="true" />
        <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2">
          {menu.lines.length > 1 ? <PlanMenu menu={menu} name={screen.name} onPick={onPick} /> : <span className={`font-medium text-foreground ${WRAPS}`}>{screen.name}</span>}
          <span className="whitespace-nowrap">{screen.period}</span>
        </div>
      </div>
      {screen.live && (
        <div className="flex flex-wrap items-center gap-1">
          {canRevise && <Press variant="ghost" onClick={onRevise}><PencilLine />Revise the plan</Press>}
          <Press variant="ghost" onClick={onNew}><Plus className={ICON} aria-hidden="true" />New plan</Press>
        </div>
      )}
    </div>
  );
}

/** A channel's posts as a bar. Pressing it narrows the rows below to that channel, and pressing it again shows them all. */
function ChannelBar({ bar, on, onPick }) {
  const inside = (
    <>
      <span className="flex items-center gap-2 text-sm font-medium">
        <Tile channel={bar.channel} box="size-5 rounded-md" mark="size-3" />
        <span className={WRAPS}>{bar.name}</span>
        {on && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
      </span>
      <span className="my-1.5 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <span className="block h-full bg-success" style={{ width: `${bar.posted}%` }} />
        <span className="block h-full bg-warning" style={{ width: `${bar.notOut}%` }} />
      </span>
      <span className="block text-xs text-balance text-muted-foreground">{bar.note}</span>
    </>
  );
  if (!onPick) return <div className="min-w-0 text-left">{inside}</div>;
  return (
    <button type="button" aria-pressed={on} onClick={onPick} className={`-mx-2.5 -my-2 min-w-0 rounded-lg border px-2.5 py-2 text-left ${on ? "border-control bg-muted" : "border-transparent hover:bg-muted/50"} ${FOCUS}`}>
      {inside}
    </button>
  );
}

function Lead({ screen, channel, onChannel, children }) {
  const { pill, headline, sub, ring } = screen.lead;
  // A bar narrows rows, so it is a button only where there are rows of more than one channel.
  const narrows = screen.live && screen.channels.length > 1;
  const bars = screen.channels.slice(0, MAX_CHANNELS);
  const below = (bars.length > 0 || children) && (
    <>
      {bars.length > 0 && (
        <div role="group" aria-label="Posts by channel" className={barColumns(bars.length)}>
          {bars.map((bar) => (
            <ChannelBar key={bar.channel} bar={bar} on={bar.channel === channel} onPick={narrows ? () => onChannel(bar.channel === channel ? "" : bar.channel) : undefined} />
          ))}
        </div>
      )}
      {children}
    </>
  );
  return (
    <LeadCard ring={ring} below={below}>
      <p><span className="inline-flex rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold">{pill}</span></p>
      <Headline>{headline}</Headline>
      <p className={`${NOTE} @sm:text-balance`}>{sub}</p>
    </LeadCard>
  );
}

const Quiet = ({ children }) => <Card variant="quiet" size="sm" className="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-2">{children}</Card>;

/**
 * @param answer    A `plan` answer of read_plans.
 * @param channel   The channel the rows are narrowed to, or "".
 * @param refused   `{ at, page }` for the last press that opened nothing, or null.
 * @param on        What each press does: `pick(id)`, `channel(code)`, `revise()`,
 *                  `fresh(at)`, `act(row, at)`, `fromWork()`.
 */
export default function Week({ answer, channel, refused, canRevise, on }) {
  const screen = planScreen(answer, channel);
  const why = whyOf(answer.plan);
  const { left, week, after, followed } = screen;
  // Said once, by the rows whose buttons do it.
  const types = [...left.rows, ...week.rows].some((row) => row.act && row.act !== DO.open);
  return (
    <>
      <TopBar screen={screen} menu={planMenu(answer)} canRevise={canRevise} onPick={on.pick} onRevise={on.revise} onNew={() => on.fresh("bar")} />
      <Said at="bar" refused={refused} />
      <Lead screen={screen} channel={channel} onChannel={on.channel}>
        {screen.ended && (
          <div className="flex flex-col items-center gap-2 @sm:items-start">
            {followed && <p className="text-sm">{followed.line}</p>}
            {followed
              ? <Press onClick={() => on.pick(followed.id)}>Open that plan<ArrowRight className={ICON} aria-hidden="true" /></Press>
              : <Press onClick={() => on.fresh("lead")}>Plan the next two weeks<ArrowRight className={ICON} aria-hidden="true" /></Press>}
            {!followed && <Said at="lead" refused={refused}>{ASK_NOTE}</Said>}
          </div>
        )}
      </Lead>
      {left.rows.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className={SECTION}>{left.title}</h2>
            {left.older && <p className={NOTE}>{left.older}</p>}
          </div>
          <Rows rows={left.rows} onAct={(row) => on.act(row, "left")} />
          <Said at="left" refused={refused} />
        </section>
      )}
      {screen.live && (
        <section className="flex flex-col gap-3">
          <div className="mt-3 flex flex-col gap-1">
            <h2 className={SECTION}>{week.title}</h2>
            <p className={`${NOTE} ${MEASURE}`}>Duct writes each post on Canvas, on the AI you connected. A post goes out only after you approve it.</p>
          </div>
          {channel && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span role="status">Only {channelName(channel)} is showing.</span>
              <Press variant="outline" onClick={() => on.channel("")}><X className={ICON} aria-hidden="true" />Show every channel</Press>
            </p>
          )}
          {week.rows.length > 0 ? <Rows rows={week.rows} onAct={(row) => on.act(row, "week")} /> : <Quiet><p className={NOTE}>{week.empty}</p></Quiet>}
          <Said at="week" refused={refused}>{types ? ASK_NOTE : ""}</Said>
        </section>
      )}
      {(after.any || after.ending) && (
        <section className="flex flex-col gap-3">
          <h2 className={`mt-3 ${SECTION}`}>{after.title}</h2>
          {after.rows.length > 0 && <Rows plain rows={after.rows} onAct={(row) => on.act(row, "after")} />}
          {after.any && !after.rows.length && <Quiet><p className={NOTE}>{after.empty}</p></Quiet>}
          {after.ending && (
            <Quiet>
              <p className="min-w-0 flex-1 basis-60 text-sm @lg:text-pretty">{after.ending.line} <span className="text-muted-foreground">{after.ending.more}</span></p>
              {after.ending.next
                ? <Press variant="outline" onClick={() => on.pick(after.ending.next)}>Open that plan</Press>
                : <Press variant="outline" onClick={() => on.fresh("after")}>Plan the next two weeks</Press>}
            </Quiet>
          )}
          <Said at="after" refused={refused} />
        </section>
      )}
      <div className="mt-3 flex flex-col gap-3">
        {why && <Fold label="Why this plan" note={why.note}><Why why={why} /></Fold>}
        <Fold label="The whole plan" note={screen.wholeNote}><AllPosts answer={answer} /></Fold>
      </div>
      <FromWork refused={refused} onOpen={on.fromWork} />
    </>
  );
}
