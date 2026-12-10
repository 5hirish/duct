"use client";

// The recording as its words, with the cut list drawn on them. This is where
// a person reviews what Duct proposes before anything is cut.
//
// How a word is drawn says what will happen to it:
//   struck, dashed box   Duct suggests cutting it (click to keep it)
//   struck, solid box    the person cut it themselves (click to undo)
//   dotted underline     a suggestion the person switched off (click to cut)
//   outlined             the first word of a cut being marked
// Colour never carries it alone: struck text is gone, plain text stays.
//
// Marking a cut is two clicks on kept words, first and last (the same word
// twice cuts one word). A cut is one button, so the whole list can be walked
// with Tab; marking a new one needs a pointer, and the keyboard's way to the
// same end is the summary's switches.

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { clock, paragraphs } from "@/lib/editor";
import { CutReason } from "@/lib/editorEnums";
import { cn } from "@/lib/utils";
import { REASON_LABEL } from "./copy";

const CUT_ON = "rounded-sm border border-dashed border-brand/60 bg-brand/10 px-0.5 text-muted-foreground line-through";
const CUT_YOURS = "rounded-sm border border-brand bg-brand/10 px-0.5 text-muted-foreground line-through";
const CUT_OFF = "rounded-sm border border-transparent px-0.5 underline decoration-dotted underline-offset-4";

function text(words, first, last) {
  let out = "";
  for (let i = first; i <= last; i += 1) out += (i > first ? " " : "") + words[i].text;
  return out;
}

const Paragraph = memo(function Paragraph({ paragraph, words, cuts, anchor, readOnly, labels, onToggle, onWord }) {
  return (
    <div className="flex gap-4 [content-visibility:auto]">
      <span className="w-12 shrink-0 pt-0.5 text-right text-xs tabular-nums text-muted-foreground">
        {clock(paragraph.startMs / 1000)}
      </span>
      <p className="min-w-0 flex-1 leading-7">
        {paragraph.runs.map((run) => {
          if (run.cut == null) {
            const out = [];
            for (let i = run.first; i <= run.last; i += 1) {
              out.push(
                <span
                  key={i}
                  data-word={i}
                  onClick={readOnly ? undefined : () => onWord(i)}
                  className={cn(
                    !readOnly && "cursor-pointer rounded-sm hover:bg-muted",
                    anchor === i && "outline-2 outline-offset-1 outline-brand",
                  )}
                >
                  {words[i].text}
                </span>,
                " ",
              );
            }
            return out;
          }
          const cut = cuts[run.cut];
          const mine = cut.why === CutReason.YOURS;
          const spoken = text(words, run.first, run.last);
          return (
            <span key={`cut-${run.first}`}>
              <button
                type="button"
                data-cut={run.cut}
                disabled={readOnly}
                aria-pressed={!cut.off}
                aria-label={`${labels[cut.why]}: ${spoken}`}
                title={labels[cut.why]}
                onClick={() => onToggle(run.cut)}
                className={cn(
                  "inline text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                  cut.off ? CUT_OFF : mine ? CUT_YOURS : CUT_ON,
                  !readOnly && "cursor-pointer hover:bg-brand/10",
                )}
              >
                {spoken}
              </button>{" "}
            </span>
          );
        })}
      </p>
    </div>
  );
}, same);

// A paragraph is drawn again only when something in it changed: its runs, a
// cut inside it switching, or the marked word entering or leaving it.
function same(a, b) {
  if (a.signature !== b.signature || a.readOnly !== b.readOnly || a.words !== b.words) return false;
  const inA = a.anchor != null && a.anchor >= a.paragraph.first && a.anchor <= a.paragraph.last;
  const inB = b.anchor != null && b.anchor >= b.paragraph.first && b.anchor <= b.paragraph.last;
  return inA === inB && (!inA || a.anchor === b.anchor);
}

/**
 * @param words     The transcript's words (`{ text, startMs, endMs }`).
 * @param cut       The cut list on screen.
 * @param readOnly  While a step runs, or where there is nothing to edit with.
 * @param onToggle  (index of a cut) => void.
 * @param onAdd     (first word, last word) => void.
 */
export default function CutTranscript({ words, cut, readOnly = false, onToggle, onAdd }) {
  const { i18n } = useLingui();
  const [anchor, setAnchor] = useState(null);
  const cuts = cut?.cuts || [];
  const shown = useMemo(() => paragraphs(words, cuts), [words, cuts]);
  const labels = useMemo(() => Object.fromEntries(Object.entries(REASON_LABEL).map(([why, label]) => [why, i18n._(label)])), [i18n]);

  useEffect(() => {
    if (anchor == null) return undefined;
    const onKey = (event) => {
      if (event.key === "Escape") setAnchor(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [anchor]);

  // A paragraph that did not change is not drawn again, so it keeps the
  // handlers it was first given: they read the marked word and the callers'
  // functions through refs, never from the render they were made in.
  const live = useRef({ anchor, onAdd, onToggle });
  live.current = { anchor, onAdd, onToggle };
  const onWord = useCallback((index) => {
    const first = live.current.anchor;
    if (first == null) return setAnchor(index);
    setAnchor(null);
    return live.current.onAdd(first, index);
  }, []);
  const toggle = useCallback((at) => live.current.onToggle(at), []);

  return (
    <div className="flex flex-col gap-4">
      {!readOnly && (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {anchor == null ? (
            <Trans>Click a struck phrase to keep it. To cut something yourself, click its first word, then its last.</Trans>
          ) : (
            <Trans>Now click the last word to cut, or the same word again to cut only it. Esc cancels.</Trans>
          )}
        </p>
      )}
      <div className="flex flex-col gap-4 text-sm">
        {shown.map((paragraph) => (
          <Paragraph
            key={paragraph.first}
            paragraph={paragraph}
            signature={paragraph.runs.map((r) => (r.cut == null ? `${r.first}-${r.last}` : `${r.first}-${r.last}:${cuts[r.cut].why}:${cuts[r.cut].off ? 0 : 1}:${r.cut}`)).join(",")}
            words={words}
            cuts={cuts}
            anchor={anchor}
            readOnly={readOnly}
            labels={labels}
            onToggle={toggle}
            onWord={onWord}
          />
        ))}
      </div>
    </div>
  );
}
