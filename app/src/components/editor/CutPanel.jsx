"use client";

// The cut list in numbers: how many cuts, how much talking they take out, and
// each reason with a switch, so "keep all my habit words" is one click and not
// forty. A reason's square is the colour its cuts have on the player's bar and
// around the struck words; pointing at a row picks its cuts out on the bar.
// The finished length is measured on the audio, pauses and all. Until the
// helper has (a second after a click), the time is the words' own. A wait
// the helper kept (a page loading, an agent answering) is said apart: it is
// not cut, it plays fast, and the person should know where the time went.

import { plural } from "@lingui/core/macro";
import { Trans, Plural, useLingui } from "@lingui/react/macro";
import { useMemo, useState } from "react";
import { FastForward, Flag, X } from "lucide-react";
import { CHAPTER_TITLE_MAX, chapterWord, chaptersOf, clock, cutTotals, waitTotals } from "@/lib/editor";
import { momentWords } from "@/lib/recordingPlayer";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
  const measured = applied ? video.applied.compiled : compiled;
  const lengths = measured?.seconds;
  const waits = waitTotals(measured);
  const was = clock(waits.seconds);
  const plays = clock(waits.plays);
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

      {waits.count > 0 && (
        <p className="flex items-center gap-2 text-xs tabular-nums text-muted-foreground">
          <FastForward aria-hidden="true" fill="currentColor" className="size-3.5 shrink-0" />
          {plural(waits.count, { one: `# wait sped up: ${was} of waiting plays in ${plays}`, other: `# waits sped up: ${was} of waiting plays in ${plays}` })}
        </p>
      )}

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

// One chapter: its time once the helper has it, a flag when it starts on a moment the person marked,
// and its name, which is a field where the list can be edited. A name is kept on Enter or on leaving
// the field, and Esc puts the old one back.
function ChapterRow({ chapter, time, marked, gutter, onRename, onRemove }) {
  const { t } = useLingui();
  const [draft, setDraft] = useState(null);
  const title = chapter.title;
  const keep = () => {
    if (draft != null && draft.trim() && draft.trim() !== title) onRename(chapter.word, draft);
    setDraft(null);
  };
  return (
    <li className="group/chapter -mx-1.5 flex min-h-8 items-center gap-2 rounded-md px-1.5 hover:bg-muted focus-within:bg-muted">
      {time && <span className="w-9 shrink-0 tabular-nums text-muted-foreground">{time}</span>}
      {marked ? (
        <Flag className="size-3 shrink-0 fill-current" role="img" aria-label={t`Starts on a moment you marked`} />
      ) : (
        // Where another chapter wears a flag, the same room here, so the names stay in one column.
        gutter && <span className="size-3 shrink-0" aria-hidden="true" />
      )}
      {onRename ? (
        <Input
          value={draft ?? title}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={keep}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key !== "Escape") return;
            // Before the blur that follows, so the old name is what is kept.
            setDraft(null);
            event.stopPropagation();
          }}
          maxLength={CHAPTER_TITLE_MAX}
          aria-label={t`Chapter name`}
          autoComplete="off"
          className="-mx-1 h-7 flex-1 truncate border-transparent bg-transparent px-1 text-sm md:text-sm"
        />
      ) : (
        <span className="min-w-0 flex-1 truncate">{title}</span>
      )}
      {onRemove && (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={t`Remove the chapter “${title}”`}
          title={t`Remove`}
          onClick={() => onRemove(chapter.word)}
          className="shrink-0 text-muted-foreground opacity-0 group-focus-within/chapter:opacity-100 group-hover/chapter:opacity-100 focus-visible:opacity-100"
        >
          <X aria-hidden="true" />
        </Button>
      )}
    </li>
  );
}

/**
 * The chapters of the list on screen, and where each starts once `compiled` says.
 *
 * @param moments   Seconds the person marked while they recorded: a chapter that starts on one wears its flag.
 * @param onRename  (word, title) => void, and
 * @param onRemove  (word) => void: where the list can be edited. A chapter is started from a flag in the words.
 */
export function ChapterList({ video, compiled, moments, onRename, onRemove }) {
  const chapters = chaptersOf(video);
  const words = video.transcript?.captions;
  // The words a chapter started from a flag would be on: a flag's chapter starts with its sentence
  // (`chapterWord`), so that is the word to look for, not the one the flag sits before.
  const flagged = useMemo(() => new Set([...momentWords(moments, words).keys()].map((at) => chapterWord(video.cut, at, words))), [moments, words, video.cut]);
  const lines = compiled?.chapters;
  const problem = compiled?.chapterProblem;
  if (!chapters.length) return null;
  // The helper's lines are these chapters in this order, each with its time in front. Just after an
  // edit they are still the list before it, and then no time is better than the wrong one.
  const times = lines?.length === chapters.length ? lines.map((line) => line.slice(0, line.indexOf(" "))) : null;
  const gutter = chapters.some((c) => flagged.has(c.word));
  return (
    <section className="flex flex-col gap-2 border-t pt-4 text-sm">
      <h2 className="font-semibold"><Trans>Chapters</Trans></h2>
      <ol className="flex flex-col">
        {chapters.map((c, n) => (
          <ChapterRow key={c.word} chapter={c} time={times?.[n]} marked={flagged.has(c.word)} gutter={gutter} onRename={onRename} onRemove={onRemove} />
        ))}
      </ol>
      {onRename && (
        <p className="text-xs text-muted-foreground">
          {flagged.size > 0 ? <Trans>Click a name to change it. Start a new one from a flag.</Trans> : <Trans>Click a name to change it.</Trans>}
        </p>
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
