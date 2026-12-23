"use client";

// The Zooms tab (issue #701): the zooms Duct suggests from where the person
// clicked while recording, each one kept or skipped at a depth, and the
// recording laid out in lanes under the player so a zoom can be seen against
// the clicks it came from. A suggestion is dashed until it is decided, like a
// proposed cut; nothing zooms until the person keeps it and applies the list.

import { useEffect, useMemo, useRef } from "react";
import { Check } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { clock } from "@/lib/editor";
import { ZOOM_DEPTHS, ZoomState, zoomCounts, zoomState } from "@/lib/editorZooms";
import { formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// A recording can hold ten thousand clicks; the lane draws at most one tick per this share of its width.
const TICK_SHARE = 0.002;
const NO_SPANS = [];

const share = (sec, seconds) => `${Math.max(0, Math.min(100, (sec / seconds) * 100))}%`;

/**
 * The recording in three lanes, on its own clock: the zooms (dashed until
 * decided), the video with the cut pieces taken out, and a tick per click.
 * A click on the lanes plays from there.
 *
 * @param seconds   The recording's length.
 * @param rows      `zoomRows(…)`.
 * @param clicks    `[{ sec, x, y }]` from the helper.
 * @param cuts      `cutSpans(…)`: drawn as gaps in the video lane.
 * @param selected  The zoom picked out (its `click`), or null.
 * @param onSelect  (row) => void.
 * @param playhead  The player's (`createPlayhead`), or nothing without a player.
 */
export function ZoomLanes({ seconds, rows, clicks, cuts = NO_SPANS, selected, onSelect, playhead }) {
  const { t } = useLingui();
  const line = useRef(null);
  const ticks = useMemo(() => {
    const seen = new Set();
    return (clicks || []).filter((c) => {
      const bucket = Math.round(c.sec / seconds / TICK_SHARE);
      if (seen.has(bucket)) return false;
      seen.add(bucket);
      return true;
    });
  }, [clicks, seconds]);

  // Moved by hand: the player says where it is on every frame while it plays.
  useEffect(() => {
    if (!playhead) return undefined;
    const follow = (at) => {
      if (line.current) line.current.style.left = share(at, seconds);
    };
    follow(playhead.at);
    return playhead.listen(follow);
  }, [playhead, seconds]);

  function playFrom(event) {
    if (!playhead) return;
    const box = event.currentTarget.getBoundingClientRect();
    playhead.playFrom(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * seconds);
  }

  const lanes = [
    { key: "edits", label: t`Edits` },
    { key: "video", label: t`Video` },
    { key: "clicks", label: t`Clicks` },
  ];

  return (
    <section aria-label={t`Timeline`} className="flex flex-col gap-2 text-xs">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5">
        {lanes.map(({ key, label }) => (
          <span key={key} className="text-muted-foreground" style={{ gridColumn: 1 }}>
            {label}
          </span>
        ))}
        {/* The three lanes share one box, so the playhead is one line through them. */}
        <div className="relative col-start-2 row-span-3 row-start-1 grid h-full grid-rows-3 gap-1.5" onClick={playFrom} role="presentation">
          <div className="relative h-7 rounded-md bg-muted/50">
            {rows.map((row) => {
              const state = zoomState(row);
              const name = { [ZoomState.KEPT]: t`kept`, [ZoomState.SKIPPED]: t`skipped`, [ZoomState.SUGGESTED]: t`suggested` }[state];
              return (
                <button
                  key={row.click}
                  type="button"
                  aria-label={t`Zoom at ${clock(row.click)}, ${name}`}
                  aria-pressed={selected === row.click}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelect(row);
                  }}
                  className={cn(
                    "absolute inset-y-1 min-w-2 rounded-sm border transition-colors focus-visible:outline-2 focus-visible:outline-ring",
                    state === ZoomState.KEPT && "border-primary bg-primary",
                    state === ZoomState.SUGGESTED && "border-dashed border-primary bg-primary/15 hover:bg-primary/30",
                    state === ZoomState.SKIPPED && "border-transparent bg-muted-foreground/25",
                    selected === row.click && "ring-2 ring-foreground ring-offset-1 ring-offset-background",
                  )}
                  style={{ left: share(row.start, seconds), width: `calc(${share(row.end - row.start, seconds)})` }}
                />
              );
            })}
          </div>
          <div className="relative h-7 overflow-hidden rounded-md bg-foreground/15">
            {cuts.filter((c) => !c.off).map((c) => (
              <span key={`${c.start}-${c.end}`} className="absolute inset-y-0 bg-background/85" style={{ left: share(c.start, seconds), width: share(c.end - c.start, seconds) }} />
            ))}
          </div>
          <div className="relative h-7 rounded-md bg-muted/50">
            {ticks.map((c) => (
              <span key={c.sec} aria-hidden="true" className="absolute inset-y-1.5 w-px bg-foreground/70" style={{ left: share(c.sec, seconds) }} />
            ))}
          </div>
          {playhead && <span ref={line} aria-hidden="true" className="pointer-events-none absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground" style={{ left: 0 }} />}
        </div>
      </div>
      <p className="text-muted-foreground">
        <Trans>Dashed: suggested · orange: kept · faded: skipped · a tick on Clicks is one click</Trans>
      </p>
    </section>
  );
}

/**
 * The suggestions, one row each, and a way to keep them all.
 *
 * @param rows      `zoomRows(…)`.
 * @param clicks    How many clicks the take has.
 * @param selected  The zoom picked out (its `click`), or null.
 * @param onSelect  (row) => void: plays from where it starts.
 * @param onDecide  (row, { kept?, depth? }) => void.
 * @param onKeepAll () => void.
 * @param pending   Whether the zooms on screen differ from the ones applied.
 * @param disabled  While a step runs, or without the desktop app.
 */
export default function ZoomPanel({ rows, clicks, selected, onSelect, onDecide, onKeepAll, pending, disabled }) {
  const { t, i18n } = useLingui();
  const counts = zoomCounts(rows);
  const n = counts.all;
  const kept = counts.kept;
  const skipped = counts.skipped;
  const depthLabel = (depth) => `${formatNumber(depth, { locale: i18n.locale })}×`;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card size="sm">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="font-semibold">
            <Plural value={n} one="# zoom suggested from your clicks" other="# zooms suggested from your clicks" />
          </p>
          <p className="text-xs tabular-nums text-muted-foreground">
            {kept || skipped ? t`${kept} kept · ${skipped} skipped` : <Plural value={clicks} one="You clicked # time" other="You clicked # times" />}
          </p>
        </div>
        <p className="text-sm text-muted-foreground">
          <Trans>Each one eases in just before you click, follows your clicks while you work and eases out after. Nothing zooms until you keep it.</Trans>
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button size="sm" variant="outline" onClick={onKeepAll} disabled={disabled || kept === n}>
            <Plural value={n} one="Keep it" other="Keep all #" />
          </Button>
          {pending && (
            <p className="text-xs text-muted-foreground">
              <Trans>Apply to put the zooms you kept into the video.</Trans>
            </p>
          )}
        </div>
      </Card>

      {/* One card of rows, not a card each: they are one kind of thing. */}
      <Card size="sm" className="@container">
      <ol className="flex flex-col divide-y">
        {rows.map((row) => {
          const state = zoomState(row);
          const at = clock(row.click);
          const from = clock(row.start);
          const to = clock(row.end);
          return (
            <li
              key={row.click}
              className={cn(
                "-mx-2 flex flex-col gap-x-4 gap-y-2.5 px-2 py-3 text-sm transition-colors first:pt-1 last:pb-1 @md:flex-row @md:items-center @md:justify-between",
                selected === row.click && "rounded-md bg-muted/50",
                state === ZoomState.SKIPPED && "text-muted-foreground",
              )}
            >
              <button type="button" onClick={() => onSelect(row)} className="min-w-0 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring" aria-label={t`Play the zoom at ${at}`}>
                <span className="flex items-center gap-2 font-medium tabular-nums">
                  {t`Zoom at ${at}`}
                  {state === ZoomState.KEPT && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-brand">
                      <Check aria-hidden="true" className="size-3.5" /> <Trans>Kept</Trans>
                    </span>
                  )}
                  {state === ZoomState.SKIPPED && <span className="text-xs font-normal"><Trans>Skipped</Trans></span>}
                </span>
                <span className="block text-xs tabular-nums text-muted-foreground">
                  <Plural value={row.clicks || 1} one="# click" other="# clicks" /> · {t`${from} to ${to}`}
                </span>
              </button>
              <div className="flex flex-wrap items-center justify-between gap-2 @md:justify-end">
                <div role="radiogroup" aria-label={t`How far to zoom in at ${at}`} className="inline-flex w-fit gap-0.5 rounded-lg border p-0.5">
                  {ZOOM_DEPTHS.map((depth) => (
                    <Button
                      key={depth}
                      type="button"
                      role="radio"
                      aria-checked={row.depth === depth}
                      size="xs"
                      variant={row.depth === depth ? "secondary" : "ghost"}
                      disabled={disabled}
                      onClick={() => onDecide(row, { depth })}
                    >
                      {depthLabel(depth)}
                    </Button>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant={state === ZoomState.KEPT ? "secondary" : "outline"} aria-pressed={state === ZoomState.KEPT} disabled={disabled} onClick={() => onDecide(row, { kept: state === ZoomState.KEPT ? null : true })}>
                    <Trans>Keep</Trans>
                  </Button>
                  <Button size="sm" variant={state === ZoomState.SKIPPED ? "secondary" : "ghost"} aria-pressed={state === ZoomState.SKIPPED} disabled={disabled} onClick={() => onDecide(row, { kept: state === ZoomState.SKIPPED ? null : false })}>
                    <Trans>Skip</Trans>
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      </Card>
    </div>
  );
}
