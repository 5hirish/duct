"use client";

// The project-memory rows in a transcript: what a turn remembered (with undo)
// and what it was primed with (with forget). Agent-neutral — memory belongs to
// the project, not to the agent that wrote it — so every chat shell renders
// the same two.
//
// There is deliberately no "remember this" button under a reply. The agent
// decides what is durable (RememberFact, under the discipline in
// agents/core/prompts.py) and the row below says what it kept, with undo —
// the same shape ChatGPT's "Memory updated" takes. A per-reply save button
// asked the user to do the agent's job and, once pressed, sat under every
// answer as a permanent link.

import { useState } from "react";
import { Brain } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { formatDate } from "@/lib/format";
import { MEMORY_KIND_ICONS, deleteMemory } from "@/lib/memoryApi";
import { getActiveProject } from "@/lib/projects";
import { LineDetail, TranscriptLine } from "./Transcript";

/** Deep link to one entry in the project timeline, which fetches and highlights
 * it regardless of the filters in force there. */
function memoryHref(projectId, memory) {
  return `/project/${projectId}/memory?m=${encodeURIComponent(memory.memory_id)}`;
}

/** The quiet "Remembered …" line under a turn that wrote project memory.
 * Deliberately understated — memory should feel like a side effect the user can
 * see and undo, not an announcement. Each entry links to its timeline row, and
 * Undo deletes what this turn just wrote: the cheapest possible off-ramp, right
 * where the surprise happens. */
export function MemoryNote({ memories }) {
  const projectId = getActiveProject()?.id;
  const [undone, setUndone] = useState(() => new Set());

  async function undo(memory) {
    try {
      await deleteMemory({ projectId, memoryId: memory.memory_id });
    } catch {
      /* Already gone, or offline — either way it should stop claiming it. */
    }
    setUndone((prev) => new Set(prev).add(memory.memory_id));
  }

  const live = (memories || []).filter((m) => !undone.has(m.memory_id));
  if (!memories?.length) return null;

  if (live.length === 0) {
    return <TranscriptLine icon={<Brain aria-hidden="true" />} lead={<Trans>Forgotten</Trans>} />;
  }
  return (
    <TranscriptLine
      icon={<Brain aria-hidden="true" />}
      lead={<Trans>Remembered</Trans>}
      // Titles are sentences and there can be three: they wrap, not truncate.
      wrap
      detail={
        // The titles are what was kept, so they read as text, underlined only
        // under the pointer; Undo is the one action, set apart by a dot. Both
        // underlined, they ran together as one long link ending in "Undo".
        <>
          {live.map((m, i) => (
            <span key={m.memory_id || m.id || i}>
              {projectId && m.memory_id ? (
                <a
                  href={memoryHref(projectId, m)}
                  className="underline-offset-2 hover:text-foreground hover:underline"
                >
                  {m.title}
                </a>
              ) : (
                m.title
              )}
              {i < live.length - 1 ? "; " : ""}
            </span>
          ))}
          {projectId && live.some((m) => m.memory_id) && (
            <>
              <span aria-hidden="true"> · </span>
              <button
                type="button"
                onClick={() => live.forEach((m) => m.memory_id && undo(m))}
                className="font-medium text-foreground underline-offset-2 hover:underline"
              >
                <Trans>Undo</Trans>
              </button>
            </>
          )}
        </>
      }
    />
  );
}

/** "as of 14 Aug" beside a remembered state that can change outside Duct (a
 * campaign's status, a budget, a redirect), and "may have changed" once it is
 * past its shelf life. The agent is told to re-read those before calling them
 * current; the reader gets the same caveat, in words rather than colour alone.
 * Targets, decisions and dated metrics cannot drift and carry no date here
 * (the backend sends `seen_at` only for what can). */
function SeenAt({ memory }) {
  const { i18n } = useLingui();
  const seen = memory.seen_at ? new Date(memory.seen_at) : null;
  if (!seen || Number.isNaN(seen.getTime())) return null;
  const date = formatDate(seen, {
    withYear: seen.getFullYear() !== new Date().getFullYear(),
    locale: i18n.locale,
  });
  if (memory.freshness === "verify") {
    return (
      <span className="shrink-0 text-warning">
        <Trans>as of {date} · may have changed</Trans>
      </span>
    );
  }
  return (
    <span className="shrink-0 opacity-70">
      <Trans>as of {date}</Trans>
    </span>
  );
}

/** "Recalled N memories" — what this turn was primed with, opening to a chip per
 * entry: what it remembered, a link to its row, and Forget. An answer should
 * always be traceable to the facts behind it, and forgetting one should not
 * require going looking for it. */
export function MemoryRecall({ memories, open: startOpen = false }) {
  const { t } = useLingui();
  const projectId = getActiveProject()?.id;
  const [open, setOpen] = useState(startOpen);
  const [forgotten, setForgotten] = useState(() => new Set());
  const { confirm, dialog } = useConfirm();
  if (!memories?.length) return null;
  const recalledCount = memories.length;

  async function forget(memory) {
    const title = memory.title;
    const ok = await confirm({
      title: t`Forget "${title}"?`,
      description: t`The agents stop seeing it from the next turn.`,
      action: t`Forget`,
      destructive: true,
    });
    if (!ok) return;
    try {
      await deleteMemory({ projectId, memoryId: memory.memory_id });
      setForgotten((prev) => new Set(prev).add(memory.memory_id));
    } catch {
      /* Leave the chip in place — a failed delete should not look like one. */
    }
  }

  return (
    <div>
      {dialog}
      <TranscriptLine
        icon={<Brain aria-hidden="true" />}
        lead={<Plural value={recalledCount} one="Recalled # memory" other="Recalled # memories" />}
        open={open}
        onToggle={() => setOpen((x) => !x)}
      >
      <LineDetail>
      <ul className="flex flex-col gap-1">
        {memories.map((m) => (
          <li
            key={m.memory_id || m.id}
            className={`flex items-start gap-1.5 ${forgotten.has(m.memory_id) ? "opacity-50 line-through" : ""}`}
          >
            <span aria-hidden="true">{MEMORY_KIND_ICONS[m.kind] || "•"}</span>
            {/* Title and date share a wrapping row, so on a phone the date
                drops under the title instead of squeezing it a word per line. */}
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
              {projectId && m.memory_id ? (
                <a
                  href={memoryHref(projectId, m)}
                  className="min-w-0 underline underline-offset-2 hover:text-foreground"
                >
                  {m.title}
                </a>
              ) : (
                <span className="min-w-0">{m.title}</span>
              )}
              <SeenAt memory={m} />
            </span>
            <span className="font-mono opacity-70">{m.id}</span>
            {projectId && m.memory_id && !forgotten.has(m.memory_id) && (
              <button
                type="button"
                onClick={() => forget(m)}
                className="shrink-0 underline underline-offset-2 hover:text-foreground"
              >
                <Trans>Forget</Trans>
              </button>
            )}
          </li>
        ))}
      </ul>
      {projectId && (
        <a href={`/project/${projectId}/memory`} className="inline-block underline underline-offset-2 hover:text-foreground">
          <Trans>Open the project timeline</Trans>
        </a>
      )}
      </LineDetail>
      </TranscriptLine>
    </div>
  );
}
