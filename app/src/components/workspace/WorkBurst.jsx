"use client";

/**
 * A burst of the agent's work: the rows while it happens, one line afterwards.
 *
 * A reply used to sit under everything it took to write it: a recall, four
 * pulls each printing the same dates, a check, a reasoning fold. Seven rows
 * and seven chevrons above the answer, on a thread nobody rereads row by row
 * (review, 2026-12-08). The rows matter while the agent works, because they
 * are what is happening; once the answer is in they are the proof, and proof
 * can wait behind one line.
 *
 * So a burst (`lib/transcript.js`) draws two ways:
 *
 *   live      every row, as it lands, with its own window and spinner
 *   settled   one line: the logos of what was read, "Read 4 sources", the
 *             dates said once, what the check found. A click opens the rows,
 *             and the reply's reasoning is the last of them.
 *
 * A failure stays on the folded line ("1 failed"), so folding never hides
 * that something went wrong. A burst of one row is that row.
 *
 * The words are picked here from `burstFacts`: a burst that read sources
 * leads with them; any other burst (a content run reading the brand, then
 * searching) says how many steps it took and names the first few, each act
 * once and a connected tool by its server, never its raw tool name ("Used
 * exec"). What Duct did to the thread meanwhile rides along as notes: a
 * memory written is counted on the line ("remembered 1 thing", its Undo one
 * click in), the model it switched to sits at the right edge, and a
 * compaction is a row inside. Each used to be a full-width row of its own,
 * and seven rows for one turn read as noise (review, 2026-12-14).
 */

import { memo, useState } from "react";
import { Cpu, ListChecks, Minimize2 } from "lucide-react";
import { plural } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { CONNECTOR_NAMES, LOGOS } from "@/components/connections/logos";
import { formatDate } from "@/lib/format";
import { ActivityKind } from "@/lib/agentEvents";
import { Notice, Row } from "@/lib/agentSession";
import { compactNumber } from "@/lib/format";
import { FOLD_MIN, burstFacts, namedSteps } from "@/lib/transcript";
import { ActivityRow, useActivityLead } from "./ActivityRow";
import { MemoryNote, MemoryRecall } from "./MemoryRows";
import { ReasoningLine } from "./Reasoning";
import { LineDetail, TEXT_EDGE, TranscriptBlock, TranscriptLine } from "./Transcript";

// Logos on the folded line. Past this the count in the words carries the rest.
const MAX_MARKS = 4;
// Rows named on a folded line that read no source.
const MAX_NAMED_STEPS = 3;

/** The connectors a burst read, as their logos, in the order they were read. */
function SourceMarks({ sources }) {
  const { i18n } = useLingui();
  const shown = sources.filter((id) => LOGOS[id]).slice(0, MAX_MARKS);
  if (!shown.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {shown.map((id) => (
        <span
          key={id}
          title={CONNECTOR_NAMES[id] ? i18n._(CONNECTOR_NAMES[id]) : id}
          className="flex size-4 items-center justify-center [&_img]:size-4 [&_svg]:size-4"
        >
          {LOGOS[id]}
        </span>
      ))}
    </span>
  );
}

/** One row's own first words, for a folded line that names its steps. A
 *  connected tool is named by its server: its tool names are the vendor's
 *  ("exec", "list_google_analytics_properties"). */
function StepLead({ entry }) {
  const lead = useActivityLead(entry);
  if (entry.kind === ActivityKind.CONNECTED_TOOL && !entry.meta?.listing) return entry.subtitle || entry.source || lead;
  return lead;
}

/** A compaction, inside the work it happened in, with the summary the
 *  thread now opens with behind it, in italic so it never reads as
 *  something the agent said to the person. */
function CompactedNote({ note }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const freed = note.before != null && note.after != null ? Math.max(0, note.before - note.after) : null;
  const detail = freed !== null ? t`${compactNumber(freed)} tokens freed` : t`older history summarised to make room`;
  const icon = <Minimize2 aria-hidden="true" />;
  if (!note.summary) return <TranscriptLine icon={icon} lead={t`Compacted`} detail={detail} />;
  return (
    <TranscriptLine icon={icon} lead={t`Compacted`} detail={detail} open={open} onToggle={() => setOpen((x) => !x)}>
      <LineDetail className="whitespace-pre-wrap italic">{note.summary}</LineDetail>
    </TranscriptLine>
  );
}

function NoteRow({ note }) {
  const { t } = useLingui();
  if (note.role === Row.MEMORY_NOTE) return <MemoryNote memories={note.memories} />;
  if (note.kind === Notice.COMPACTED) return <CompactedNote note={note} />;
  if (note.kind === Notice.MODEL) return <TranscriptLine icon={<Cpu aria-hidden="true" />} lead={t`Switched to`} detail={note.label || note.model} />;
  return null;
}

function windowWords(window, locale) {
  if (!window) return "";
  const opts = { locale, withYear: false };
  return window.to ? `${formatDate(window.from, opts)} → ${formatDate(window.to, opts)}` : formatDate(window.from, opts);
}

/** The folded line's quiet half: the window, the check, anything that failed. */
function useFoldDetail(facts) {
  const { i18n, t } = useLingui();
  const parts = [windowWords(facts.window, i18n.locale)];
  if (facts.tally) {
    const { matched, unchecked } = facts.tally;
    const total = matched + unchecked;
    parts.push(
      unchecked
        ? t`${matched} of ${total} figures checked`
        : plural(matched, { one: "the figure matches", other: "all # figures match" }),
    );
  }
  if (facts.remembered) parts.push(plural(facts.remembered, { one: "remembered # thing", other: "remembered # things" }));
  if (facts.failed) parts.push(plural(facts.failed, { one: "# failed", other: "# failed" }));
  return parts.filter(Boolean).join(" · ");
}

function Rows({ entries, reasoning, showWindow }) {
  return (
    <>
      {entries.map((entry) =>
        entry.note ? (
          <NoteRow key={entry.id} note={entry.note} />
        ) : entry.recall ? (
          <MemoryRecall key={entry.id} memories={entry.recall} />
        ) : (
          <ActivityRow key={entry.id} activity={entry} showWindow={showWindow} />
        ),
      )}
      <ReasoningLine reasoning={reasoning} />
    </>
  );
}

function Burst({ entries, settled = true, reasoning = null, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const facts = burstFacts(entries);
  const detail = useFoldDetail(facts);
  if (!entries?.length) return null;

  if (!settled || entries.length < FOLD_MIN) {
    return (
      <TranscriptBlock>
        <Rows entries={entries} reasoning={reasoning} showWindow />
      </TranscriptBlock>
    );
  }

  const named = namedSteps(entries, MAX_NAMED_STEPS);
  const hasMarks = facts.sources.some((id) => LOGOS[id]);
  return (
    <TranscriptBlock>
      <TranscriptLine
        // The logos stand where one icon would; with none to show, one glyph.
        icon={hasMarks ? false : <ListChecks aria-hidden="true" />}
        lead={
          <span className="flex items-center gap-2">
            {hasMarks && <SourceMarks sources={facts.sources} />}
            {facts.sources.length ? (
              <Plural value={facts.sources.length} one="Read # source" other="Read # sources" />
            ) : (
              <Plural value={facts.steps} one="# step" other="# steps" />
            )}
          </span>
        }
        detail={
          facts.sources.length || !named.length ? (
            detail
          ) : (
            <>
              {named.map((entry, i) => (
                <span key={entry.id}>
                  {i > 0 && " · "}
                  <StepLead entry={entry} />
                </span>
              ))}
              {detail && ` · ${detail}`}
            </>
          )
        }
        aside={facts.model || null}
        open={open}
        onToggle={() => setOpen((x) => !x)}
      >
        {/* The window is on the line above when every pull shares it. */}
        <div className={TEXT_EDGE}>
          <Rows entries={entries} reasoning={reasoning} showWindow={!facts.window} />
        </div>
      </TranscriptLine>
    </TranscriptBlock>
  );
}

/** The transcript rearranges on every streamed token, so a burst arrives as a
 *  new object each time; it is the same burst while it holds the same rows. */
function sameBurst(prev, next) {
  if (prev.settled !== next.settled || prev.defaultOpen !== next.defaultOpen) return false;
  const a = prev.reasoning;
  const b = next.reasoning;
  if (Boolean(a) !== Boolean(b)) return false;
  if (a && (a.text !== b.text || a.startedAt !== b.startedAt || a.endedAt !== b.endedAt)) return false;
  const rows = prev.entries || [];
  const other = next.entries || [];
  return rows.length === other.length && rows.every((entry, i) => entry === other[i]);
}

const WorkBurst = memo(Burst, sameBurst);
export default WorkBurst;
