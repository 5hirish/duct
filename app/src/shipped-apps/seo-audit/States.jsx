// Every state of the SEO audit app that is not a result: reading a site, a
// project with no website, a site that turned the reader away, the switch
// under Access turned off, a check that did not finish, and the cover the app
// shows where it has no host.
//
// Each is designed, none fallen into, and they share one anatomy (`Resting`):
// a headline that says what is true, a line or two on what follows from it,
// and the buttons that can change it. No state links anywhere: an app opens
// nothing by itself, so where to go next is said in words.

import { useEffect, useState } from "react";
import { Button, Card } from "duct/ui";
import { ArrowLeft, ArrowRight, RotateCcw, Search } from "lucide-react";
import { ASK_NOTE, GROUPS, QUESTIONS, REASON, canRetry, refusalLine } from "./audit";
import { AskNote, ICON, MEASURE, NOTE, RING_ROW, Ring, TARGET, WRAPS } from "./parts";

const HEADLINE = `text-2xl leading-tight font-semibold text-balance ${WRAPS}`;
/** After this long a site is slow, and the line says how long it can take. */
const SLOW_AFTER_MS = 8000;
const CHECKS = 12;

function Resting({ title, alert = false, children, action }) {
  return (
    <section role={alert ? "alert" : undefined} className="flex flex-col gap-4 py-6">
      <div className="flex flex-col gap-2">
        <h1 className={HEADLINE}>{title}</h1>
        {children}
      </div>
      {action}
    </section>
  );
}

const Lead = ({ children }) => <p className={`max-w-[38rem] text-base text-muted-foreground ${WRAPS}`}>{children}</p>;
const TryAgain = ({ onRetry }) => <Button className={`${TARGET} self-start`} onClick={onRetry}>Try again</Button>;

/** A site being read: the score card's own shape, empty, and a line that says what is happening. */
export function Reading({ host }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status">
      <Card className="gap-6 @3xl:p-8">
        <div className={RING_ROW}>
          <div className="mb-1 justify-self-center @min-[27rem]:mb-0"><Ring value="" unit={`${CHECKS} checks`} share={null} label="Reading" /></div>
          <div className="flex min-w-0 flex-col gap-3 text-center @min-[27rem]:text-left">
            <h1 className={`text-xl leading-snug font-semibold tracking-tight text-balance ${WRAPS}`}>{host ? `Reading ${host}` : "Reading your homepage"}</h1>
            <p className={`${NOTE} ${MEASURE}`}>
              {slow ? "Still reading. A slow site can take up to half a minute." : "Twelve checks, the way a search engine makes them. About ten seconds, and no AI is used."}
            </p>
            <div className="flex flex-wrap justify-center gap-1.5 @min-[27rem]:justify-start" aria-hidden="true">
              {Array.from({ length: CHECKS }, (_, i) => <span key={i} className="size-5 animate-pulse rounded-md bg-foreground/10 motion-reduce:animate-none" />)}
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}

/** The project has no website: what the check would answer, and where to add one. Nothing to press. */
export function NoSite() {
  return (
    <Resting title="How does Google see your site?">
      <Lead>A free check in about ten seconds, with no AI. This project has no website yet. Add one under Manage projects, in the project menu at the top of the sidebar, and the check runs the next time you open this app.</Lead>
      <ul aria-label="What the check answers" className="mt-2 flex flex-wrap gap-2">
        {GROUPS.slice(0, GROUPS.length).map((id) => <li key={id} className="inline-flex items-center rounded-full bg-muted px-3.5 py-2 text-sm">{QUESTIONS[id]}</li>)}
      </ul>
    </Resting>
  );
}

/**
 * The site answered with a wall. Her own: a search engine may be meeting the
 * same wall, and the full audit can still try. A competitor's: the ways back.
 */
export function Blocked({ host, own, refused, onFull, onAgain, onOwn }) {
  return (
    <Resting
      title={`${host || "The site"} turned Duct's reader away`}
      action={(
        <>
          <div className="flex flex-wrap gap-2">
            {own ? (
              <Button className={TARGET} onClick={onFull}>
                Try the full audit
                <ArrowRight className={ICON} aria-hidden="true" />
              </Button>
            ) : (
              <Button variant="outline" className={TARGET} onClick={onOwn}>
                <ArrowLeft className={ICON} aria-hidden="true" />
                Back to your site
              </Button>
            )}
            <Button variant="ghost" className={TARGET} onClick={onAgain}>
              <RotateCcw className={ICON} aria-hidden="true" />
              Check again
            </Button>
          </div>
          {own && <AskNote refused={refused}>{ASK_NOTE}</AskNote>}
        </>
      )}
    >
      <Lead>
        {own
          ? "A bot wall or a sign-in page answered instead of your site, so there is nothing fair to score. A search engine may be getting the same wall. The full audit reads the site another way and can still try."
          : "A bot wall or a sign-in page answered instead of the site, so there is nothing fair to score."}
      </Lead>
    </Resting>
  );
}

/** She switched off what the app reads, under Access. */
export function TurnedOff({ onRetry }) {
  return (
    <Resting title="SEO audit is switched off" action={<TryAgain onRetry={onRetry} />}>
      <Lead>You turned off what this app reads, so there's no check today. Open Access, above this app, and switch the web back on.</Lead>
    </Resting>
  );
}

/** Any other refusal: what happened in one line, and the way to try again when trying can help. */
export function Failed({ refusal, host, onRetry }) {
  return (
    <Resting alert title="Today's check didn't finish" action={canRetry(refusal) ? <TryAgain onRetry={onRetry} /> : null}>
      <Lead>{refusalLine(refusal, host)}</Lead>
      {refusal?.reason === REASON.notPublic && <Lead>Change your project's website to its public address, under Manage projects in the project menu, then open this app again.</Lead>}
    </Resting>
  );
}

/**
 * The app with no host: a card's look inside, a public share link. Its mark,
 * its name and what it is for, sized to be read at a little over half scale.
 */
export function Cover({ title, verdict }) {
  return (
    <div className="flex flex-col gap-4 py-6">
      <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-muted" aria-hidden="true">
        <Search className="size-6" />
      </span>
      <div className="flex flex-col gap-1">
        <p className="text-base font-medium text-muted-foreground">{title}</p>
        <h1 className="text-3xl leading-tight font-semibold text-balance">{verdict}</h1>
      </div>
    </div>
  );
}
