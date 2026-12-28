// The homepage check: twelve free checks of one page, as a count and not a
// score, the three worth fixing first, and the way on to the full audit.
//
// Her own site gets a "Draft the fix" on each of the three and the full-audit
// card. A competitor's gets neither: it is not hers to fix, so the same three
// say what was found, in the check's own name, and nothing is typed anywhere.

import { Button, Card } from "duct/ui";
import { ArrowLeft, ArrowRight, Check as Tick, RotateCcw } from "lucide-react";
import {
  ASK_NOTE, CHECK_NAMES, MAX_FIRST, STATUS_WORDS, THEIR_WORDS,
  checksOf, countLine, fixWords, foundWords, fullTitle, headline, numberWords, pagesListed, previousChips, problemTitle, questionBars, readWords, ringTone, tally, topFixes,
} from "./audit";
import { AllChecks, AskNote, HEADING_ROW, ICON, MEASURE, NOTE, Notice, SECTION, ScoreCard, TARGET, TopLine, WRAPS } from "./parts";

// The page stones beside the full-audit offer: enough to read as "many", few
// enough to stay a picture and not a count.
const PAGE_STONES_MAX = 48;
const PAGE_STONES_UNKNOWN = 24;

const Rank = ({ n }) => (
  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground tabular-nums" aria-hidden="true">{n}</span>
);

/** Up to three checks that fell short, failures first: a row each, until three fit side by side. */
function FixFirst({ fixes, own, locale, refusedAt, onFix }) {
  if (!fixes.length) return null;
  return (
    <section className="mt-3 flex flex-col gap-3" aria-labelledby="first">
      <div className={HEADING_ROW}>
        <h2 id="first" className={SECTION}>{own ? "Fix these first" : "Where this site falls short"}</h2>
        <p className={NOTE}>{own ? "Duct drafts each one and tells you where it goes. Your site is never changed for you." : "A competitor's site is not yours to fix, so there is nothing to draft."}</p>
      </div>
      <ol className="grid grid-cols-1 gap-3 @3xl:grid-cols-3">
        {fixes.slice(0, MAX_FIRST).map((check, i) => (
          <li key={check.id}>
            <Card size="sm" className="h-full">
              <p className="flex items-center justify-between gap-2">
                <Rank n={i + 1} />
                <span className="text-xs text-muted-foreground">{own ? STATUS_WORDS[check.status] : THEIR_WORDS[check.status]}</span>
              </p>
              <div className="flex grow flex-col gap-4 @xl:flex-row @xl:items-end @xl:justify-between @xl:gap-6 @3xl:flex-col @3xl:items-stretch @3xl:gap-4">
                <div className={`flex min-w-0 flex-col gap-3 ${MEASURE}`}>
                  <h3 className={`text-base leading-snug font-semibold text-balance ${WRAPS}`}>{own ? problemTitle(check) : CHECK_NAMES[check.id]}</h3>
                  <p className={`${NOTE} ${WRAPS}`}>{own ? fixWords(check) : foundWords(check, locale)}</p>
                </div>
                {own && (
                  <Button variant="outline" className={`${TARGET} mt-auto self-end`} onClick={() => onFix(check.id)}>
                    Draft the fix
                    <ArrowRight className={ICON} aria-hidden="true" />
                  </Button>
                )}
              </div>
              <AskNote refused={refusedAt === `check:${check.id}`} />
            </Card>
          </li>
        ))}
      </ol>
    </section>
  );
}

const Bullet = ({ children }) => (
  <li className="flex gap-2.5">
    <Tick className={`mt-0.5 ${ICON} text-brand`} aria-hidden="true" />
    <span className="min-w-0">{children}</span>
  </li>
);

/** The way on: what one page could not show, then the screen's one filled button. */
function FullAudit({ pages, locale, refused, onFull }) {
  const stones = Math.min(PAGE_STONES_MAX, pages > 1 ? pages : PAGE_STONES_UNKNOWN);
  return (
    <Card variant="hero" className="mt-3 @2xl:p-8">
      <div className="flex flex-col gap-8 @2xl:flex-row @2xl:items-center">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <p className="text-xs font-semibold tracking-wide text-brand uppercase">The full audit</p>
          <h2 className="text-xl leading-snug font-semibold tracking-tight text-balance">{fullTitle(pages, locale)}</h2>
          <p className={`${NOTE} ${MEASURE} @2xl:text-pretty`}>The full audit reads the rest, then hands you the fixes in the order they bring visitors.</p>
          <ul className="my-1 grid gap-2 text-sm">
            <Bullet>The searches you could show up for</Bullet>
            <Bullet>Where you stand against the competitors in your project</Bullet>
          </ul>
          <Button size="lg" className={`${TARGET} self-start`} onClick={onFull}>
            Run the full audit
            <ArrowRight className={ICON} aria-hidden="true" />
          </Button>
          <AskNote refused={refused}>{ASK_NOTE}</AskNote>
        </div>
        {/* A picture of the count, not the count: on a phone it says nothing the headline doesn't. */}
        <div className="mx-auto hidden shrink-0 flex-col items-center gap-3 @2xl:flex" aria-hidden="true">
          <div className="grid grid-cols-8 gap-1.5">
            {Array.from({ length: stones }, (_, i) => (
              <span key={i} className={`size-5 rounded-md ${i === 0 ? "bg-primary ring-2 ring-primary/25" : "bg-muted-foreground/20"}`} />
            ))}
          </div>
          {pages > 1 && <p className="text-xs text-muted-foreground">1 of {numberWords(pages, locale)} checked</p>}
        </div>
      </div>
    </Card>
  );
}

/**
 * @param answer    A `checked` answer with no stored audit to lead with.
 * @param today     The reader's day, to say "today" only when it is.
 * @param notice    Why the last fresh read did not land, when this is the earlier result.
 * @param form      The competitor field, when it is open.
 * @param refusedAt Which button's request did not reach Canvas ("full", "check:<id>"), or "".
 */
export default function Check({ answer, today, locale, notice, form, refusedAt, onAgain, onOther, onOwn, onFull, onFix }) {
  const site = answer.site || {};
  const own = site.own === true;
  const checks = checksOf(answer);
  const { pass, total } = tally(checks);
  const passed = Number.isInteger(answer.passed) ? answer.passed : pass;
  const of = Number.isInteger(answer.total) && answer.total > 0 ? answer.total : total;
  return (
    <>
      <TopLine host={site.host} read={readWords(answer, today, locale)}>
        {!own && (
          <Button variant="ghost" className={TARGET} onClick={onOwn}>
            <ArrowLeft className={ICON} aria-hidden="true" />
            Back to your site
          </Button>
        )}
        <Button variant="ghost" className={TARGET} onClick={onAgain}>
          <RotateCcw className={ICON} aria-hidden="true" />
          {own ? "Check the homepage again" : "Check again"}
        </Button>
        <Button variant="ghost" className={TARGET} onClick={onOther}>{own ? "Check a competitor" : "Check another competitor"}</Button>
      </TopLine>
      <Notice>{notice}</Notice>
      {form}
      <ScoreCard
        // The ring is a count, so it takes the colour of the count: the bars' own rule, not the band of a score this screen never shows.
        ring={{ value: passed, unit: `of ${of} pass`, share: of ? passed / of : 0, tone: ringTone(checks), label: `${passed} of ${of} checks pass` }}
        kinds={[{ text: "Homepage check" }, ...(own ? [] : [{ text: "A competitor" }])]}
        headline={headline(checks, site.host)}
        sub={countLine(answer)}
        chips={previousChips(answer.previous, checks, own)}
        chipsLabel="Since your last visit"
        bars={questionBars(checks)}
      />
      <FixFirst fixes={topFixes(checks)} own={own} locale={locale} refusedAt={refusedAt} onFix={onFix} />
      {own && <FullAudit pages={pagesListed(checks)} locale={locale} refused={refusedAt === "full"} onFull={onFull} />}
      <AllChecks label={`All ${checks.length} checks`} checks={checks} own={own} locale={locale} />
    </>
  );
}
