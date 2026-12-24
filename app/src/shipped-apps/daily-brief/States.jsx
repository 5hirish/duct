// Every state of the Daily brief that is not an idea: waiting, the end of
// the day's ideas, a quiet day, nothing connected, no key, switched off, a
// failure, and the cover the app shows where it has no host.
//
// Each is designed, none fallen into, and they share one anatomy (`Resting`):
// a headline that says what is true, a line or two on what follows from it,
// and at most one button. No state links anywhere: an app opens nothing by
// itself, so where to go next is said in words.

import { useEffect, useState } from "react";
import { Button, Skeleton } from "duct/ui";
import { Lightbulb } from "lucide-react";
import { MAX_SOURCES, doneTitle, failureLine, sourceLine } from "./brief";

const HEADLINE = "text-2xl leading-tight font-semibold text-balance";
const LABEL = "text-sm font-medium text-muted-foreground";
const TARGET = "h-auto min-h-11 px-4 py-2";
/** After this long the wait is the model writing, and the line says so. */
const SLOW_AFTER_MS = 8000;

function Resting({ title, alert = false, children, action }) {
  return (
    <section role={alert ? "alert" : undefined} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h1 className={HEADLINE}>{title}</h1>
        {children}
      </div>
      {action}
    </section>
  );
}

const Lead = ({ children }) => <p className="max-w-prose text-base text-muted-foreground">{children}</p>;
const Small = ({ children }) => <p className="max-w-prose text-sm text-muted-foreground">{children}</p>;

/** What Duct read for the day, a row a source, each with how it fared. */
function Sources({ sources, label }) {
  if (!sources.length) return null;
  return (
    <section aria-labelledby="read" className="flex flex-col gap-2">
      <h2 id="read" className={LABEL}>{label}</h2>
      <ul className="flex flex-col gap-2">
        {sources.slice(0, MAX_SOURCES).map((source) => (
          <li key={source.label} className="flex flex-wrap gap-x-3 text-base">
            <span className="min-w-52 font-medium wrap-anywhere">{source.label}</span>
            <span className="min-w-0 flex-1 basis-40 text-muted-foreground wrap-anywhere">{sourceLine(source)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Waiting for the day's answer: the idea's own shape, and a line that says what Duct is doing. */
export function Loading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" className="flex flex-col gap-6">
      <p className="text-sm text-muted-foreground">{slow ? "Writing up what's worth posting. This can take a minute." : "Reading the week"}</p>
      <div aria-hidden="true" className="flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-48 max-w-full" />
          <Skeleton className="h-7 w-11/12" />
          <Skeleton className="h-7 w-2/3" />
        </div>
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-5 w-full" />
          <Skeleton className="h-5 w-4/5" />
        </div>
        <Skeleton className="h-20 w-full rounded-xl" />
        <div className="flex flex-wrap gap-2">
          <Skeleton className="h-11 flex-1 basis-44" />
          <Skeleton className="h-11 flex-1 basis-44" />
        </div>
      </div>
    </div>
  );
}

/** Every idea was passed on. The way back is to the first. */
export function Done({ total, onAgain }) {
  return (
    <Resting
      title={doneTitle(total)}
      action={<Button variant="outline" className={`${TARGET} self-start`} onClick={onAgain}>{total > 1 ? "See today's ideas again" : "See today's idea again"}</Button>}
    >
      <Lead>Duct looks again tomorrow. If you already know what you want to post, ask for it on Canvas.</Lead>
    </Resting>
  );
}

/** Something is connected, and nothing new is worth a post. */
export function Quiet({ sources, read }) {
  return (
    <>
      <Resting title="Nothing new worth posting today">
        <Lead>Duct read your week{read ? ` (${read})` : ""} and found nothing new. It would rather say so than make something up.</Lead>
        <Small>Looking cost you nothing. Your AI key is used only when there's an idea to write up.</Small>
      </Resting>
      <Sources sources={sources} label="What Duct read" />
    </>
  );
}

/** Nothing to read at all: what to connect, in words. */
export function Empty({ sources }) {
  return (
    <>
      <Resting title="Give Duct something to read">
        <Lead>Daily brief finds post ideas in what happened in your business this week. Connect GitHub or add your blog's feed in the Toolbox, in the sidebar, and the first idea shows up here.</Lead>
        <Small>It costs nothing until there's an idea to write up.</Small>
      </Resting>
      <Sources sources={sources} label="What Duct looked for" />
    </>
  );
}

const TryAgain = ({ onRetry }) => <Button className={`${TARGET} self-start`} onClick={onRetry}>Try again</Button>;

/** The person has no AI key for Duct to write the idea with. */
export function NoKey({ onRetry }) {
  return (
    <Resting title="Today's idea needs an AI key" action={<TryAgain onRetry={onRetry} />}>
      <Lead>Duct writes the idea with your own AI key, and there isn't one yet. Add a key under Models &amp; providers, in the menu by your name, then try again.</Lead>
    </Resting>
  );
}

/** The person switched off what the app reads, under Access. */
export function TurnedOff({ onRetry }) {
  return (
    <Resting title="Daily brief is switched off" action={<TryAgain onRetry={onRetry} />}>
      <Lead>You turned off what this app reads, so there's no idea today. Open Access, above this app, and switch your connected data back on.</Lead>
    </Resting>
  );
}

/** Any other refusal: what happened in one line, and the way to try again. */
export function Failed({ refusal, onRetry }) {
  return (
    <Resting alert title="Today's idea didn't arrive" action={<TryAgain onRetry={onRetry} />}>
      <Lead>{failureLine(refusal)}</Lead>
    </Resting>
  );
}

/**
 * The app with no host: a card's look inside, a public share link. Its mark,
 * its name and what it is for, sized to be read at a little over half scale.
 */
export function Cover({ title, verdict }) {
  return (
    <div className="flex flex-col gap-4">
      <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-muted" aria-hidden="true">
        <Lightbulb className="size-6" />
      </span>
      <div className="flex flex-col gap-1">
        <p className="text-base font-medium text-muted-foreground">{title}</p>
        <h1 className="text-3xl leading-tight font-semibold text-balance">{verdict}</h1>
      </div>
    </div>
  );
}
