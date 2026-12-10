"use client";

// The cut list in numbers, beside the transcript: how many cuts, how much
// talking they take out, and each reason with a switch, so "keep all my
// habit words" is one click and not forty. Before Apply the time is the
// words' own; the pauses Duct also shortens are measured on the audio, so the
// finished length appears once the list is applied.

import { Trans, Plural, useLingui } from "@lingui/react/macro";
import { clock, cutTotals } from "@/lib/editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import LevelPicker from "./LevelPicker";
import { REASON_ROWS } from "./copy";

/**
 * @param video       The video (its `cut`, `transcript`, `applied`).
 * @param applied     Whether the list on screen is the one applied.
 * @param level       The level the picker shows.
 * @param onLevel     (level) => void.
 * @param onPropose   Asks for a new list at `level`; replaces this one.
 * @param onReason    (reason, off) => void: switch a whole reason.
 * @param disabled    While a step runs.
 */
export default function CutPanel({ video, applied, level, onLevel, onPropose, onReason, disabled }) {
  const { i18n, t } = useLingui();
  const cut = video.cut;
  const totals = cutTotals(cut, video.transcript?.captions);
  const lengths = applied ? video.applied.compiled.seconds : null;
  const all = (cut?.cuts || []).reduce((by, c) => ({ ...by, [c.why]: (by[c.why] || 0) + 1 }), {});
  const cuts = totals.on;

  return (
    <Card size="sm">
      <div className="flex items-center justify-between gap-3">
        <p className="font-semibold">
          <Plural value={cuts} one="# cut" other="# cuts" />
        </p>
        {applied ? <Badge variant="success"><Trans>Applied</Trans></Badge> : <Badge variant="outline"><Trans>Proposed</Trans></Badge>}
      </div>

      {lengths ? (
        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-xs text-muted-foreground"><Trans>Kept</Trans></dt>
            <dd className="text-base font-semibold tabular-nums">{clock(lengths.cut)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground"><Trans>Removed</Trans></dt>
            <dd className="text-base font-semibold tabular-nums">{clock(lengths.source - lengths.cut)}</dd>
          </div>
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t`About ${clock(totals.spokenSeconds)} of talking, plus the long pauses.`}
        </p>
      )}

      <ul className="flex flex-col gap-2">
        {REASON_ROWS.filter(([why]) => all[why]).map(([why, label]) => {
          const on = totals.byReason[why] || 0;
          const name = i18n._(label);
          return (
            <li key={why} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate">{name}</span>
              <span className="flex shrink-0 items-center gap-3">
                <span className="text-xs tabular-nums text-muted-foreground">
                  {on === all[why] ? on : t`${on} of ${all[why]}`}
                </span>
                <Switch
                  size="sm"
                  checked={on > 0}
                  disabled={disabled}
                  aria-label={t`Cut ${name}`}
                  onCheckedChange={(checked) => onReason(why, !checked)}
                />
              </span>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-3 border-t pt-4">
        <LevelPicker value={level} onChange={onLevel} label={t`How hard to cut`} disabled={disabled} />
        <div>
          <Button size="sm" variant="outline" disabled={disabled} onClick={onPropose}>
            <Trans>Propose again</Trans>
          </Button>
        </div>
      </div>
    </Card>
  );
}

/** The chapters that came with the list: where each starts once it is applied. */
export function ChapterList({ video, applied }) {
  const chapters = video.cut?.chapters || [];
  const lines = applied ? video.applied.compiled.chapters : null;
  const problem = applied ? video.applied.compiled.chapterProblem : null;
  if (!chapters.length) return null;
  return (
    <Card size="sm">
      <p className="font-semibold"><Trans>Chapters</Trans></p>
      {lines ? (
        <ol className="flex flex-col gap-1 text-sm tabular-nums">
          {lines.map((line) => <li key={line}>{line}</li>)}
        </ol>
      ) : (
        <ol className="flex flex-col gap-1 text-sm">
          {chapters.map((c) => <li key={c.word}>{c.title}</li>)}
        </ol>
      )}
      {problem && (
        <p className="text-xs text-muted-foreground">
          <Trans>YouTube would not take these as chapters. It needs three or more, at least ten seconds apart, none starting on a cut word. The cut itself is fine.</Trans>
        </p>
      )}
      {!applied && (
        <p className="text-xs text-muted-foreground"><Trans>Their times appear once the cuts are applied.</Trans></p>
      )}
    </Card>
  );
}
