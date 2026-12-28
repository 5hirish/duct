// Once a full audit is stored, the app leads with it: its score out of 100,
// its own headline, what changed since the audit before, the four weakest
// areas, and up to five fixes in the order to do them. Today's homepage
// check folds under it, and the scores of earlier audits close the page.
//
// The audit's sentences (its headline, a fix's title and reason) were
// written by a model from a crawled site: they are drawn as text and are
// never put in a request. A fix is asked for by its number.

import { Button, Card } from "duct/ui";
import { ArrowRight, RotateCcw } from "lucide-react";
import {
  BAND_NAMES, BAND_TONES, CHECK, EFFORT, EFFORT_STEPS, IMPACT, MAX_FIXES, MAX_RUNS,
  areaBars, areasNote, auditHeadline, auditReadWords, checksOf, findingsLine, fixesOf, numberWords, runsOf, sinceChips,
} from "./audit";
import { AllChecks, AskNote, HEADING_ROW, ICON, MEASURE, NOTE, Notice, SECTION, ScoreCard, TARGET, TopLine, WRAPS } from "./parts";

const FILLS = { pass: "bg-success", warn: "bg-warning", fail: "bg-destructive" };
// A finger's height with less at the sides: a small card holds its impact beside the button.
const TARGET_NARROW = "h-auto min-h-11 px-3 py-2";
const STEPS = [1, 2, 3];
// The three bars of "how much work", each a step taller than the last.
const STEP_HEIGHTS = { 1: "h-1.5", 2: "h-2.5", 3: "h-3.5" };

/** How much work a fix is, as three bars and the words: never the bars alone. */
function Effort({ level }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="flex items-end gap-0.5" aria-hidden="true">
        {STEPS.map((n) => <span key={n} className={`w-1 rounded-full ${STEP_HEIGHTS[n]} ${n <= EFFORT_STEPS[level] ? "bg-foreground/70" : "bg-border"}`} />)}
      </span>
      {EFFORT[level]}
    </span>
  );
}

const Rank = ({ n, large = false }) => (
  <span className={`flex shrink-0 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground tabular-nums ${large ? "size-7 text-sm" : "size-6 text-xs"}`} aria-hidden="true">{n}</span>
);

/**
 * Up to five things to do, in order: the first large, in a row of its own so
 * nothing stretches it, with the screen's one filled button.
 */
function Fixes({ fixes, locale, refusedAt, onFix }) {
  if (!fixes.length) return null;
  const [first, ...rest] = fixes;
  return (
    <section className="mt-3 flex flex-col gap-3" aria-labelledby="next">
      <div className={HEADING_ROW}>
        <h2 id="next" className={SECTION}>Do these next</h2>
        <p className={NOTE}>Duct drafts each fix and tells you where it goes. Your site is never changed for you.</p>
      </div>
      <ol className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @5xl:grid-cols-4">
        <li className="@lg:col-span-2 @5xl:col-span-4">
          <Card className="gap-5 border-primary/40">
            <p className="flex items-center gap-2.5">
              <Rank n={first.rank} large />
              <span className="text-sm font-medium text-brand">Start here</span>
            </p>
            <div className="flex flex-col gap-2">
              <h3 className={`max-w-[26ch] text-2xl leading-tight font-semibold tracking-tight text-balance ${WRAPS}`}>{first.title}</h3>
              {first.why && <p className={`${MEASURE} ${NOTE} ${WRAPS}`}>{first.why}</p>}
            </div>
            <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
              <div className="flex flex-col gap-2">
                <span className="text-2xl leading-none font-semibold tracking-tight">{IMPACT[first.impact]}</span>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Effort level={first.effort} />
                  {first.pages > 0 && <span className="text-xs text-muted-foreground">{numberWords(first.pages, locale)} {first.pages === 1 ? "page" : "pages"}</span>}
                </p>
              </div>
              <Button size="lg" className={TARGET} onClick={() => onFix(first.rank)}>
                Draft the fix
                <ArrowRight className={ICON} aria-hidden="true" />
              </Button>
            </div>
            <AskNote refused={refusedAt === `fix:${first.rank}`} />
          </Card>
        </li>
        {rest.slice(0, MAX_FIXES - 1).map((fix) => (
          <li key={fix.rank}>
            <Card size="sm" className="h-full">
              <p className="flex items-center justify-between gap-2">
                <Rank n={fix.rank} />
                <Effort level={fix.effort} />
              </p>
              <h3 className={`text-sm leading-snug font-medium ${WRAPS}`}>{fix.title}</h3>
              <div className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-1">
                <span className="text-sm font-semibold">{IMPACT[fix.impact]}</span>
                {/* Kept to the right where the card is too narrow for both on one line. */}
                <Button variant="outline" className={`${TARGET_NARROW} ml-auto`} aria-label={`Draft the fix, number ${fix.rank}`} onClick={() => onFix(fix.rank)}>
                  Draft the fix
                  <ArrowRight className={ICON} aria-hidden="true" />
                </Button>
              </div>
              <AskNote refused={refusedAt === `fix:${fix.rank}`} />
            </Card>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** This audit's score and the ones before it, newest first. */
function History({ runs }) {
  return (
    <section className="mt-3 flex flex-col gap-2" aria-labelledby="moved">
      <h2 id="moved" className={SECTION}>How the score has moved</h2>
      <Card className="gap-0 p-0">
        <ul className="divide-y divide-border">
          {runs.slice(0, MAX_RUNS).map((run) => (
            <li key={run.key} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
              <span className="min-w-20 text-sm font-medium tabular-nums">{run.when}</span>
              <span className="flex min-w-0 flex-1 basis-40 items-center gap-3">
                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <span className={`block h-full rounded-full ${FILLS[run.tone]}`} style={{ width: `${run.score}%` }} />
                </span>
                <span className="text-sm font-semibold tabular-nums">{run.score}</span>
              </span>
              <span className="min-w-16 text-right text-sm text-muted-foreground">{run.note}</span>
            </li>
          ))}
        </ul>
      </Card>
      <p className="text-xs text-muted-foreground">The whole report, with every finding, is in Documents, in the menu on the left.</p>
    </section>
  );
}

/**
 * @param answer    A `checked` answer of her own site that carries a stored audit.
 * @param notice    Why the last fresh read did not land, when this is the earlier result.
 * @param form      The competitor field, when it is open.
 * @param refusedAt Which button's request did not reach Canvas ("again", "fix:<rank>"), or "".
 */
export default function Audited({ answer, locale, notice, form, refusedAt, onAgain, onOther, onFix }) {
  const { audit, site } = answer;
  const checks = checksOf(answer);
  const score = Math.max(0, Math.min(100, Math.round(Number(audit.score) || 0)));
  const band = audit.band in BAND_NAMES ? audit.band : "needs_work";
  return (
    <>
      <TopLine host={site.host} read={auditReadWords(audit, locale)}>
        <Button variant="ghost" className={TARGET} onClick={onAgain}>
          <RotateCcw className={ICON} aria-hidden="true" />
          Run the audit again
        </Button>
        <Button variant="ghost" className={TARGET} onClick={onOther}>Check a competitor</Button>
      </TopLine>
      <AskNote refused={refusedAt === "again"} />
      <Notice>{notice}</Notice>
      {form}
      <ScoreCard
        ring={{ value: score, unit: "out of 100", share: score / 100, tone: BAND_TONES[band] || CHECK.warn, label: `${score} out of 100, ${BAND_NAMES[band]}` }}
        kinds={[{ text: "Full audit" }, { text: BAND_NAMES[band], tone: BAND_TONES[band] }]}
        headline={auditHeadline(audit)}
        sub={findingsLine(audit)}
        chips={sinceChips(audit.since)}
        chipsLabel="Since the audit before"
        bars={areaBars(audit)}
        barsNote={areasNote(audit)}
      />
      <Fixes fixes={fixesOf(audit)} locale={locale} refusedAt={refusedAt} onFix={onFix} />
      <div className="mt-3">
        <AllChecks label={`Homepage today · all ${checks.length} checks`} checks={checks} own locale={locale} />
      </div>
      <History runs={runsOf(audit)} />
    </>
  );
}
