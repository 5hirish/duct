"use client";

import { useState } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { formatDate } from "@/lib/format";

const BAND = {
  healthy: msg`Healthy`,
  good: msg`Good`,
  needs_work: msg`Needs work`,
  critical: msg`Needs attention`,
};

// What the score means when the report wrote no sentence of its own (an
// older report, or a site with nothing to say about). One line per band,
// so the top of the page never stands empty beside its number.
const PLAIN_VERDICT = {
  healthy: msg`Nothing urgent. This site is in good shape for search.`,
  good: msg`In good shape, with a few things worth tidying.`,
  needs_work: msg`A few things are holding this site back in search.`,
  critical: msg`Something here is stopping this site being found.`,
};

/**
 * The top of a report: the score, the picture that explains it, and one
 * sentence on what it means.
 *
 * The picture is the artifact's own block (`block.picture`), drawn in a
 * frame. Every word and the number itself are the host's: they are text, a
 * screen reader reads them, they take the app's type, and they are still
 * there when the frame is not. If the picture fails or never loads, the same
 * areas are listed in its place, so the report loses a drawing and nothing
 * it says.
 */
export default function Overview({ block, ctx }) {
  const { i18n } = useLingui();
  const { score, signals = [], site, run } = block;
  const [area, setArea] = useState(null);
  const [broken, setBroken] = useState(false);
  const areas = [...ctx.run.areas]
    .map((a) => ({ id: a.id, label: ctx.names.areas?.[a.id] ? i18n._(ctx.names.areas[a.id]) : a.label, score: a.score }))
    .sort((a, b) => a.score - b.score);
  const shown = areas.find((a) => a.id === area);
  const weakest = areas[0];
  const pagesRead = run?.pages_read ?? 0;
  const date = run?.at ? formatDate(run.at, { locale: i18n.locale }) : "";

  return (
    // Three shapes, by the room the report has, not the window's: stacked on
    // a phone, a small wheel beside the words in a pane next to the chat,
    // and the full wheel with every area named once there is width for it.
    <Card className="gap-6 @md:flex-row @md:items-center">
      <div className="mx-auto flex w-60 shrink-0 flex-col items-center gap-1 @md:mx-0 @md:w-40 @3xl:w-[26rem] @5xl:w-[28.75rem]">
        {broken ? (
          <ul className="w-full divide-y divide-border/60 text-sm">
            {areas.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0 truncate">{a.label}</span>
                <span className="font-medium tabular-nums">{a.score}</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="relative aspect-square w-full @3xl:aspect-[460/300]">
            {ctx.own(block.picture, {
              input: { areas },
              className: "h-full",
              onPick: setArea,
              onFailure: () => setBroken(true),
            })}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <p className="text-5xl font-semibold leading-none tracking-tight tabular-nums @md:text-4xl @3xl:text-5xl">{score.value}</p>
              <p className="mt-1 text-xs text-muted-foreground"><Trans>out of 100</Trans></p>
            </div>
          </div>
        )}
        {/* Until the wheel has room for names, the caption carries the one that matters. */}
        {!broken && weakest && (
          <p className="min-h-4 text-center text-xs text-muted-foreground @3xl:sr-only" aria-live="polite">
            {shown ? (
              <>{shown.label} · {shown.score}</>
            ) : (
              <Trans>Weakest: {weakest.label}, {weakest.score}</Trans>
            )}
          </p>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <div className="flex flex-col gap-2.5">
          <Badge variant="outline" className="w-fit font-normal">{i18n._(BAND[score.band] || BAND.needs_work)}</Badge>
          <p className="max-w-[28ch] text-2xl font-semibold leading-tight tracking-tight text-balance @md:text-xl @3xl:text-2xl @5xl:text-3xl">
            {score.verdict || i18n._(PLAIN_VERDICT[score.band] || PLAIN_VERDICT.needs_work)}
          </p>
        </div>
        {signals.length > 0 && (
          <ul className="flex flex-col gap-1.5 text-sm">
            {signals.map((s) => (
              <li key={s} className="flex gap-2.5">
                <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                <span className="min-w-0">{s}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {site && <span>{site}</span>}
          {pagesRead > 0 && (
            <>
              <span aria-hidden>·</span>
              <span><Plural value={pagesRead} one="# page read" other="# pages read" /></span>
            </>
          )}
          {date && (
            <>
              <span aria-hidden>·</span>
              <span>{date}</span>
            </>
          )}
        </p>
      </div>
    </Card>
  );
}
