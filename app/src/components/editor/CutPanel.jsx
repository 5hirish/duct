"use client";

// The cut list in numbers: how many cuts, how much talking they take out, and
// each reason with a switch, so "keep all my habit words" is one click and not
// forty. A reason's square is the colour its cuts have on the player's bar and
// around the struck words; pointing at a row picks its cuts out on the bar.
// The finished length is measured on the audio, pauses and all. Until the
// helper has (a second after a click), the time is the words' own.

import { Trans, Plural, useLingui } from "@lingui/react/macro";
import { chaptersOf, clock, cutTotals } from "@/lib/editor";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import LevelPicker from "./LevelPicker";
import { REASON_ROWS, cutColor } from "./copy";

/**
 * @param video     The video (its `cut`, `transcript`, `applied`).
 * @param applied   Whether the list on screen is the one applied.
 * @param compiled  What the helper says the list on screen comes to, applied or not; null until it has.
 * @param onReason  (reason, off) => void: switch a whole reason.
 * @param onLight   (reason or null) => void: the row being pointed at; omit with no player.
 * @param disabled  While a step runs.
 * @param children  The foot of the card: `ProposeAgain`, where the list can be replaced.
 */
export default function CutPanel({ video, applied, compiled, onReason, onLight, disabled, children }) {
  const { i18n, t } = useLingui();
  const cut = video.cut;
  const totals = cutTotals(cut, video.transcript?.captions);
  const lengths = applied ? video.applied.compiled.seconds : compiled?.seconds;
  const all = (cut?.cuts || []).reduce((by, c) => ({ ...by, [c.why]: (by[c.why] || 0) + 1 }), {});
  const cuts = totals.on;
  const found = cut?.cuts?.length || 0;

  return (
    <Card size="sm" className="@container">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="font-semibold">
          {!found ? (
            <Trans>Nothing to cut here</Trans>
          ) : cuts === 0 ? (
            <Trans>Every cut is off</Trans>
          ) : applied ? (
            <Plural value={cuts} one="# cut applied" other="# cuts applied" />
          ) : (
            <Plural value={cuts} one="# cut proposed" other="# cuts proposed" />
          )}
        </p>
        {(lengths || cuts > 0) && (
          <p className="text-xs tabular-nums text-muted-foreground">
            {lengths
              ? t`${clock(lengths.cut)} kept, ${clock(lengths.source - lengths.cut)} removed`
              : t`About ${clock(totals.spokenSeconds)} of talking, plus the long pauses`}
          </p>
        )}
      </div>

      {found > 0 && <ul className="grid gap-x-6 gap-y-2 @md:grid-cols-2">
        {REASON_ROWS.filter(([why]) => all[why]).map(([why, label]) => {
          const on = totals.byReason[why] || 0;
          const name = i18n._(label);
          return (
            <li
              key={why}
              className="flex items-center justify-between gap-3"
              onPointerEnter={() => onLight?.(why)}
              onPointerLeave={() => onLight?.(null)}
              onFocus={() => onLight?.(why)}
              onBlur={() => onLight?.(null)}
            >
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="size-3 shrink-0 rounded-xs" style={{ background: cutColor(why) }} />
                <span className="min-w-0 truncate">{name}</span>
              </span>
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
      </ul>}

      {cuts === 0 && (
        <p className="text-xs text-muted-foreground">
          {found ? (
            <Trans>The video keeps every word. Long pauses still get shorter.</Trans>
          ) : (
            <Trans>No ums, retakes or false starts at this level. Long pauses still get shorter.</Trans>
          )}
        </p>
      )}
      {children}
    </Card>
  );
}

/** Another list, at another level: the foot of the list it would replace. */
export function ProposeAgain({ level, onLevel, onPropose, disabled }) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="font-semibold"><Trans>How hard to cut</Trans></p>
        <Button size="sm" variant="outline" disabled={disabled} onClick={onPropose}>
          <Trans>Propose again</Trans>
        </Button>
      </div>
      <LevelPicker value={level} onChange={onLevel} label={t`How hard to cut`} disabled={disabled} layout="row" />
    </div>
  );
}

/** The chapters that came with the list, and where each starts once `compiled` says. */
export function ChapterList({ video, compiled }) {
  const chapters = chaptersOf(video);
  const lines = compiled?.chapters;
  const problem = compiled?.chapterProblem;
  if (!chapters.length) return null;
  return (
    <section className="flex flex-col gap-2 border-t pt-4 text-sm">
      <h2 className="font-semibold"><Trans>Chapters</Trans></h2>
      {lines ? (
        <ol className="flex flex-col gap-1 tabular-nums">
          {lines.map((line) => <li key={line}>{line}</li>)}
        </ol>
      ) : (
        <ol className="flex flex-col gap-1">
          {chapters.map((c) => <li key={c.word}>{c.title}</li>)}
        </ol>
      )}
      {problem && (
        <p className="text-xs text-muted-foreground">
          <Trans>YouTube would not take these as chapters. It needs three or more, at least ten seconds apart, none starting on a cut word. The cut itself is fine.</Trans>
        </p>
      )}
      {!compiled && (
        <p className="text-xs text-muted-foreground"><Trans>Their times appear once the cuts are applied.</Trans></p>
      )}
    </section>
  );
}
