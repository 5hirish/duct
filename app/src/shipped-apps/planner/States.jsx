// Every state of Planner that is not a plan: none made yet, a plan being
// read, the switch under Access turned off, a read that did not finish, and
// the cover the app shows where it has no host.
//
// Each is designed, none fallen into. No state links anywhere: an app opens
// nothing by itself, so where to go is said in words, except for the two
// pages of Duct it may ask its host to open.

import { ArrowRight, CalendarDays, Check } from "lucide-react";
import { ASK_NOTE, EXAMPLE_WEEK, channelName, failedWords, kindWord, plansFrom } from "./plan";
import { FromWork, Headline, ICON, LIST, LeadCard, NOTE, Press, SECTION, Said, Tile, WRAPS } from "./parts";

const TITLE = `text-2xl leading-tight font-semibold text-balance ${WRAPS}`;
// As many columns as fit, each at least this wide. A class cannot hold it: the frame reads classes up to a bracket or a comma.
const columns = (least) => ({ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${least}), 1fr))` });
const HEADING = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1";

function Resting({ title, alert = false, children, onRetry }) {
  return (
    <section role={alert ? "alert" : undefined} className="flex flex-col gap-4 py-6">
      <div className="flex flex-col gap-2">
        <h1 className={TITLE}>{title}</h1>
        <p className={`max-w-prose text-base text-muted-foreground ${WRAPS}`}>{children}</p>
      </div>
      {onRetry && <Press className="self-start" onClick={onRetry}>Try again</Press>}
    </section>
  );
}

/** No plan yet: what one is made from, each with whether it is there, and what a week of one looks like. */
export function NoPlan({ answer, refused, onPlan, onFromWork }) {
  const from = plansFrom(answer);
  return (
    <div className="flex flex-col gap-6 pt-4 pb-2">
      <h1 className={TITLE}>Nothing is planned yet</h1>
      <div className="grid items-start gap-6" style={columns("19rem")}>
        <section className="flex flex-col gap-3">
          <div className={HEADING}>
            <h2 className={SECTION}>What Duct plans from</h2>
            <p className={`${NOTE} tabular-nums`}>{from.note}</p>
          </div>
          <ul className={`${LIST} bg-card`}>
            {from.rows.slice(0, 3).map((row) => (
              <li key={row.id} className="flex items-start gap-3 px-4 py-3">
                <span className={`mt-px flex size-5 shrink-0 items-center justify-center rounded-full ${row.ready ? "bg-success/20" : "ring-1 ring-inset ring-control"}`} aria-hidden="true">{row.ready && <Check className="size-3" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{row.name}</span>
                  <span className={`block ${NOTE} ${WRAPS}`}>{row.note}</span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{row.ready ? "Ready" : "Missing"}</span>
              </li>
            ))}
          </ul>
          <Press className="mt-1 self-start" onClick={onPlan}>Plan the next two weeks<ArrowRight className={ICON} aria-hidden="true" /></Press>
          <Said at="plan" refused={refused}>{ASK_NOTE}</Said>
        </section>
        <section className="flex flex-col gap-3">
          <div className={HEADING}>
            <h2 className={`${SECTION} text-muted-foreground`}>An example week</h2>
            <p className={NOTE}>Yours comes from your own posts.</p>
          </div>
          <ul aria-label="An example week, not your plan" className="divide-y divide-border rounded-xl border border-dashed border-control">
            {EXAMPLE_WEEK.slice(0, 3).map((row) => (
              <li key={row.dow} className="flex items-center gap-3 px-4 py-3">
                <span className="w-9 shrink-0 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{row.dow}</span>
                <span className="opacity-60"><Tile channel={row.channel} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-snug font-medium text-muted-foreground">{row.topic}</span>
                  <span className="block text-xs text-muted-foreground">{channelName(row.channel)} · {kindWord(row.kind)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <FromWork refused={refused} onOpen={onFromWork} />
    </div>
  );
}

const Bone = ({ className, width }) => <span className={`block rounded-md bg-muted ${className}`} style={{ width }} />;

/** A plan being read: the screen's own shape, empty. */
export function Reading() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <LeadCard ring={{}}>
        <Headline>Reading your plan…</Headline>
        <div className="mt-1 grid gap-x-5 gap-y-3" style={columns("8rem")} aria-hidden="true">
          {["a", "b", "c"].map((key) => <div key={key}><Bone className="h-3" width="60%" /><Bone className="my-2 h-1.5" /><Bone className="h-2.5" width="40%" /></div>)}
        </div>
      </LeadCard>
      <div className={`${LIST} mt-3 bg-card`} aria-hidden="true">
        {["62%", "48%", "70%"].map((width) => (
          <div key={width} className="flex items-center gap-3 px-4 py-3">
            <Bone className="h-7 w-12" />
            <Bone className="size-6" />
            <span className="min-w-0 flex-1"><Bone className="h-3" width={width} /><Bone className="mt-2 h-2.5" width="30%" /></span>
            <Bone className="h-6 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** She switched off what the app reads, under Access. */
export function TurnedOff({ onRetry }) {
  return <Resting title="Planner is switched off" onRetry={onRetry}>You turned off what this app reads, so there’s no plan to show. Open Access, above this app, and switch your project’s details back on.</Resting>;
}

/** Any other refusal: her work is safe, whose side it was on, and the way to try again when trying can help. */
export function Failed({ refusal, onRetry }) {
  const { line, retry } = failedWords(refusal);
  return <Resting alert title="Your plan didn’t load" onRetry={retry ? onRetry : undefined}>{line}</Resting>;
}

/**
 * The app with no host: a card's look inside, a public share link. Its mark,
 * its name and what it is for, sized to be read at a little over half scale.
 */
export function Cover({ title, verdict }) {
  return (
    <div className="flex flex-col gap-4 py-6">
      <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-muted" aria-hidden="true"><CalendarDays className="size-6" /></span>
      <div className="flex flex-col gap-1">
        <p className="text-base font-medium text-muted-foreground">{title}</p>
        <h1 className="text-3xl leading-tight font-semibold text-balance">{verdict}</h1>
      </div>
    </div>
  );
}
