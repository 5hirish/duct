// Every state of Post studio that is not a list of posts: none yet, the posts
// being read, the switch under Access turned off, a reading that did not
// finish, and the cover the app shows where it has no host.
//
// Each is designed, none fallen into. No state links anywhere: an app opens
// nothing by itself, so where to go is said in words, except for the pages of
// Duct it may ask its host to open.

import { Card } from "duct/ui";
import { ArrowRight, RotateCcw, Send } from "lucide-react";
import { ASK_NOTE, failedWords } from "./posts";
import { FOCUS, Glyph, ICON, NOTE, Press, ROW, ROW_HEIGHT, Rows, Said, TITLE, WRAPS } from "./parts";

function Resting({ title, alert = false, children, onRetry }) {
  return (
    <section role={alert ? "alert" : undefined} className="flex flex-col gap-4 py-6">
      <div className="flex flex-col gap-2">
        <h1 className={TITLE}>{title}</h1>
        <p className={`max-w-prose text-base text-muted-foreground ${WRAPS}`}>{children}</p>
      </div>
      {onRetry && <Press className="self-start" onClick={onRetry}><RotateCcw className={ICON} aria-hidden="true" />Try again</Press>}
    </section>
  );
}

/** No post yet: what a draft here looks like, said to be an example, and the way to a first one. */
export function NoPosts({ refused, onFirst, onPlanner }) {
  return (
    <div className="flex flex-col gap-5 py-6">
      <h1 className={TITLE}>Drafts wait here for your yes</h1>
      <section aria-label="Example" className="max-w-lg rounded-xl border border-dashed border-border px-4 py-3">
        <p className="mb-2 text-xs font-medium text-muted-foreground">Example</p>
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="flex h-15 w-12 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
            <span className="flex w-6.5 flex-col gap-1"><span className="h-1 rounded-full bg-current" /><span className="h-1 w-2/3 rounded-full bg-current" /></span>
          </span>
          <div className="min-w-0">
            <p className="text-sm font-medium">The 12% rule for tax money</p>
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground"><Glyph channel="instagram" />Instagram · Wed, Jan 13, 9:00 AM</p>
            <p className="text-xs text-muted-foreground">You approve it, change it or skip it.</p>
          </div>
        </div>
      </section>
      <div className="flex flex-col gap-2">
        <Press className="self-start" onClick={onFirst}>Draft your first post<ArrowRight className={ICON} aria-hidden="true" /></Press>
        <Said at="first" refused={refused}>{ASK_NOTE}</Said>
      </div>
      <div>
        <p className={`flex flex-wrap items-center gap-x-1.5 ${NOTE}`}>Have a plan? Each day’s draft lands here.<button type="button" onClick={onPlanner} className={`min-h-11 rounded-lg px-1 font-medium text-foreground underline underline-offset-4 ${FOCUS}`}>Open Planner</button></p>
        <Said at="planner" refused={refused} />
      </div>
    </div>
  );
}

const Bone = ({ className = "", width }) => <span className={`block rounded-md bg-muted ${className}`} style={{ width }} />;

/** The posts being read: the screen's own shape, empty. */
export function Reading() {
  return (
    <div role="status" className="flex flex-col gap-3">
      <p className="flex min-h-11 items-center text-sm">Reading your posts…</p>
      <Card size="lg" aria-hidden="true">
        <div className="flex flex-wrap gap-x-7 gap-y-5">
          <span className="block w-60 max-w-full shrink-0 rounded-xl bg-muted" style={{ aspectRatio: "4 / 5" }} />
          <div className="flex min-w-0 max-w-lg flex-col gap-3 pt-1" style={{ flex: "1 1 16rem" }}>
            <Bone className="h-3" width="9rem" /><Bone className="h-6" width="80%" />
            {["100%", "92%", "96%", "55%"].map((width) => <Bone key={width} className="h-3.5" width={width} />)}
            <Bone className="mt-3 h-11" width="100%" />
          </div>
        </div>
      </Card>
      <Rows as="div" aria-hidden="true">
        {["46%", "38%"].map((width) => <div key={width} className={ROW} style={ROW_HEIGHT}><Bone className="size-12 shrink-0" /><span className="flex min-w-0 flex-1 flex-col gap-2"><Bone className="h-3" width={width} /><Bone className="h-2.5" width="26%" /></span></div>)}
      </Rows>
    </div>
  );
}

/** She switched off what the app reads, under Access. */
export function TurnedOff({ onRetry }) {
  return <Resting title="Post studio is switched off" onRetry={onRetry}>You turned off what this app reads, so there are no posts to show. What is scheduled still goes out. Open Access, above this app, and switch your project’s details back on.</Resting>;
}

/** Any other refusal: what is safe, whose side it was on, and the way to try again when trying can help. */
export function Failed({ refusal, onRetry }) {
  const { line, retry } = failedWords(refusal);
  return <Resting alert title="Your posts couldn’t be read" onRetry={retry ? onRetry : undefined}>{line}</Resting>;
}

/**
 * The app with no host: a card's look inside, a public share link. Its mark,
 * its name and what it is for, sized to be read at a little over half scale.
 */
export function Cover({ title, verdict }) {
  return (
    <div className="flex flex-col gap-4 py-6">
      <span className="flex size-12 items-center justify-center rounded-xl border border-border bg-muted" aria-hidden="true"><Send className="size-6" /></span>
      <div className="flex flex-col gap-1">
        <p className="text-base font-medium text-muted-foreground">{title}</p>
        <h1 className="text-3xl leading-tight font-semibold text-balance">{verdict}</h1>
      </div>
    </div>
  );
}
