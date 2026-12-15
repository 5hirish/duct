"use client";

/**
 * The model's reasoning, folded, with how long it took on the fold.
 *
 * "Thought for 6s" is measured on this client between the first reasoning
 * token and the first token of prose, a number the reader can trust rather
 * than a token count the client would have to estimate. While it runs the
 * clock ticks; a row rebuilt from history has no clock and says "Reasoning".
 * The text stays behind the fold either way: reasoning is there to be
 * checked, not read by default.
 *
 * Two shapes of the same thing. `ThinkingBlock` sits in the reply while the
 * thinking is live, or when nothing came before the reply. `ReasoningLine` is
 * a line in the burst above the reply (workspace/WorkBurst), which is where a
 * finished reasoning goes when the agent also read something: one place to
 * look for how the answer was reached.
 */

import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { Spinner } from "@/components/ui/spinner";
import { ThinkingMarkdown } from "./ChatMarkdown";
import { LineDetail, TranscriptLine } from "./Transcript";

/** A clock that ticks only while something is being timed. */
function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function seconds(startedAt, endedAt, now) {
  return startedAt ? Math.max(0, Math.round(((endedAt || now) - startedAt) / 1000)) : null;
}

function ReasoningLabel({ running, took }) {
  if (running) return took !== null ? <Trans>Thinking · {took}s</Trans> : <Trans>Thinking…</Trans>;
  return took ? <Trans>Thought for {took}s</Trans> : <Trans>Reasoning</Trans>;
}

export function ThinkingBlock({ thinking, streaming, startedAt, endedAt }) {
  const [expanded, setExpanded] = useState(false);
  const now = useNow(Boolean(streaming && startedAt && !endedAt));
  if (!thinking) return null;
  const running = streaming && !endedAt;
  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setExpanded((x) => !x)}
        aria-expanded={expanded}
        className="flex items-center gap-1.5 rounded-md py-0.5 pr-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        {running && <Spinner className="size-3" />}
        <span><ReasoningLabel running={running} took={running || endedAt ? seconds(startedAt, endedAt, now) : null} /></span>
        <ChevronRight
          className={`size-3 transition-transform ${expanded ? "rotate-90" : ""}`}
          aria-hidden="true"
        />
      </button>
      {expanded && (
        <div className="mt-1.5 max-w-md rounded-lg border border-border/40 bg-muted/40 px-3.5 py-3">
          <ThinkingMarkdown source={thinking} />
          {running && <span className="ml-0.5 inline-block h-3 w-0.5 animate-pulse bg-muted-foreground/60 align-middle" />}
        </div>
      )}
    </div>
  );
}

/** A finished reasoning as a line among the rows it followed. */
export function ReasoningLine({ reasoning }) {
  const [open, setOpen] = useState(false);
  if (!reasoning?.text) return null;
  return (
    <div>
      <TranscriptLine
        // A dot, not a glyph: reasoning is not a tool the agent used.
        icon={<span className="size-1.5 rounded-full bg-muted-foreground/50" aria-hidden="true" />}
        lead={<ReasoningLabel running={false} took={seconds(reasoning.startedAt, reasoning.endedAt, 0)} />}
        open={open}
        onToggle={() => setOpen((x) => !x)}
      >
        <LineDetail className="[&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
          <ThinkingMarkdown source={reasoning.text} />
        </LineDetail>
      </TranscriptLine>
    </div>
  );
}
