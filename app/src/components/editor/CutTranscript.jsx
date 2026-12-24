"use client";

// The recording as its words, with the cut list drawn on them. This is where
// a person reviews what Duct proposes before anything is cut.
//
// How a word is drawn says what will happen to it:
//   struck, dashed box   Duct suggests cutting it (click to keep it)
//   struck, solid box    the person cut it themselves (click to undo)
//   dotted underline     a suggestion the person switched off (click to cut)
//   outlined             the first word of a cut being marked
//   shaded               the word being said, while the recording plays
//   a flag before it     a moment the person marked while they recorded
// A struck phrase wears its reason's colour, the one it has on the player's
// bar. Colour never carries it alone: struck text is gone, plain text stays,
// and the reason is on the phrase's name.
//
// Where the recording can be played, each paragraph's time plays from there.
//
// A click on a kept word offers what can be done with it (`WordMenu`): cut
// it, or fix its spelling. A second click on another word cuts from one to the
// other, and on the same word cuts it alone. A cut is one button, so the whole list can be walked
// with Tab; marking a new one needs a pointer, and the keyboard's way to the
// same end is the summary's switches.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Flag } from "lucide-react";
import { Trans, useLingui } from "@lingui/react/macro";
import { clock, paragraphs } from "@/lib/editor";
import { CutReason } from "@/lib/editorEnums";
import { momentWords, wordAt } from "@/lib/recordingPlayer";
import { cn } from "@/lib/utils";
import WordMenu from "./WordMenu";
import { REASON_LABEL, cutColor } from "./copy";

// The word menu at its widest (`w-64` and its border), to keep it inside the column.
const MENU_WIDTH = 258;

const CUT_ON = "rounded-sm border border-dashed border-(--cut) bg-(--cut)/12 px-0.5 text-muted-foreground line-through hover:bg-(--cut)/20";
const CUT_YOURS = "rounded-sm border border-(--cut) bg-(--cut)/8 px-0.5 text-muted-foreground line-through hover:bg-(--cut)/15";
const CUT_OFF = "rounded-sm border border-transparent px-0.5 underline decoration-dotted underline-offset-4 hover:bg-muted";
// Set on the element itself as the recording plays (`data-now`): see the effect below.
const NOW = "data-now:bg-foreground/15";

function text(words, first, last) {
  let out = "";
  for (let i = first; i <= last; i += 1) out += (i > first ? " " : "") + words[i].text;
  return out;
}

// A moment the person marked while they recorded: a flag before what was being said then (`children`,
// a word or a cut), held on one line with it. Where the recording can be played, the flag plays from there.
function Moment({ at, onPlay, hold, children }) {
  const { t } = useLingui();
  const time = clock(at);
  const flag = <Flag className="size-3 fill-current" aria-hidden="true" />;
  const look = "inline-flex size-4 items-center justify-center rounded-sm align-[-0.125rem] text-foreground";
  return (
    <span className={hold}>
      {onPlay ? (
        <button type="button" aria-label={t`Play from ${time}, a moment you marked`} title={t`You marked this moment`} onClick={() => onPlay(at)} className={cn(look, "cursor-pointer hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring")}>
          {flag}
        </button>
      ) : (
        <span role="img" aria-label={t`You marked this moment`} title={t`You marked this moment`} className={look}>{flag}</span>
      )}
      {children}
    </span>
  );
}

const Paragraph = memo(function Paragraph({ paragraph, words, cuts, anchor, readOnly, labels, flags, onToggle, onWord, onPlay }) {
  const { t } = useLingui();
  const time = clock(paragraph.startMs / 1000);
  // The first marked word in a stretch, for a cut: it is one button, so its flag goes in front of it.
  const flagIn = (first, last) => {
    for (let i = first; i <= last; i += 1) if (flags.has(i)) return i;
    return -1;
  };
  return (
    <div className="flex gap-3 [content-visibility:auto]">
      {onPlay ? (
        <button
          type="button"
          aria-label={t`Play from ${time}`}
          onClick={() => onPlay(paragraph.startMs / 1000)}
          className="mt-0.5 h-6 w-12 shrink-0 cursor-pointer rounded-sm pr-1 text-right text-xs tabular-nums text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          {time}
        </button>
      ) : (
        <span className="w-12 shrink-0 pt-0.5 pr-1 text-right text-xs tabular-nums text-muted-foreground">{time}</span>
      )}
      <p className="min-w-0 flex-1 leading-7">
        {paragraph.runs.map((run) => {
          if (run.cut == null) {
            const out = [];
            for (let i = run.first; i <= run.last; i += 1) {
              const word = (
                <span
                  key={i}
                  data-word={i}
                  onClick={readOnly ? undefined : () => onWord(i)}
                  className={cn(
                    "rounded-sm",
                    NOW,
                    !readOnly && "cursor-pointer hover:bg-muted",
                    anchor === i && "outline-2 outline-offset-1 outline-brand",
                  )}
                >
                  {words[i].text}
                </span>
              );
              out.push(flags.has(i) ? <Moment key={`moment-${i}`} at={flags.get(i)} onPlay={onPlay} hold="whitespace-nowrap">{word}</Moment> : word, " ");
            }
            return out;
          }
          const cut = cuts[run.cut];
          const mine = cut.why === CutReason.YOURS;
          const spoken = text(words, run.first, run.last);
          const flagged = flagIn(run.first, run.last);
          const struck = (
            <button
              type="button"
              data-cut={run.cut}
              disabled={readOnly}
              aria-pressed={!cut.off}
              aria-label={`${labels[cut.held ? "held" : cut.why]}: ${spoken}`}
              title={labels[cut.held ? "held" : cut.why]}
              onClick={() => onToggle(run.cut)}
              className={cn(
                "inline text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                cut.off ? CUT_OFF : mine ? CUT_YOURS : CUT_ON,
                NOW,
                !readOnly && "cursor-pointer",
              )}
              style={{ "--cut": cutColor(cut.why) }}
            >
              {spoken}
            </button>
          );
          return (
            <span key={`cut-${run.first}`}>
              {flagged === -1 ? struck : <Moment at={flags.get(flagged)} onPlay={onPlay} hold="inline-block">{struck}</Moment>}{" "}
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
  if (a.signature !== b.signature || a.readOnly !== b.readOnly || a.words !== b.words || a.onPlay !== b.onPlay || a.flags !== b.flags) return false;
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
 * @param onFix     ([{ at, text }]) => void: words spelled right; omit where they cannot be.
 * @param playhead  The player's (`createPlayhead`), where the recording can be played; else left out.
 * @param moments   Seconds of the recording the person marked while they recorded: a flag before the word said then.
 */
export default function CutTranscript({ words, cut, readOnly = false, onToggle, onAdd, onFix, playhead, moments }) {
  const { i18n, t } = useLingui();
  const [anchor, setAnchor] = useState(null);
  const [fixing, setFixing] = useState(false);
  const list = useRef(null);
  const cuts = useMemo(() => cut?.cuts || [], [cut]);
  const shown = useMemo(() => paragraphs(words, cuts), [words, cuts]);
  const flags = useMemo(() => momentWords(moments, words), [moments, words]);
  const labels = useMemo(
    () => ({ ...Object.fromEntries(Object.entries(REASON_LABEL).map(([why, label]) => [why, i18n._(label)])), held: t`Left in: cutting it would clip the word beside it` }),
    [i18n, t],
  );

  useEffect(() => {
    if (anchor == null) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      setFixing(false);
      setAnchor(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [anchor]);

  // A paragraph that did not change is not drawn again, so it keeps the
  // handlers it was first given: they read the marked word and the callers'
  // functions through refs, never from the render they were made in.
  const live = useRef(null);
  live.current = { anchor, fixing, onAdd, onToggle };
  const onWord = useCallback((index) => {
    const { anchor: first, fixing: typing } = live.current;
    setFixing(false);
    if (first == null || typing) return setAnchor(index);
    setAnchor(null);
    return live.current.onAdd(first, index);
  }, []);
  // Under the word, inside the column: measured when it is marked, since a
  // word has no box of its own to hang it from.
  const [place, setPlace] = useState(null);
  useLayoutEffect(() => {
    const word = anchor == null ? null : list.current?.querySelector(`[data-word="${anchor}"]`);
    if (!word) return setPlace(null);
    const box = list.current.getBoundingClientRect();
    const at = word.getBoundingClientRect();
    return setPlace({ top: at.bottom - box.top + 6, left: Math.max(0, Math.min(at.left - box.left, box.width - MENU_WIDTH)) });
  }, [anchor, words]);

  const toggle = useCallback((at) => live.current.onToggle(at), []);
  const onPlay = useMemo(() => (playhead ? (at) => playhead.playFrom(at) : null), [playhead]);

  // The word being said is marked on its element and not through React: it
  // changes several times a second, and an hour of talk is thousands of words.
  useEffect(() => {
    if (!playhead) return undefined;
    let lit = null;
    let last = -1;
    const follow = (at) => {
      const word = wordAt(words, at);
      if (word === last && (word === -1 || lit?.isConnected)) return;
      last = word;
      lit?.removeAttribute("data-now");
      // A cut is one button for all its words, so it lights as one.
      const inCut = cuts.findIndex((c) => word >= c.words[0] && word <= c.words[1]);
      lit = word === -1 ? null : list.current?.querySelector(`[data-word="${word}"]`) || list.current?.querySelector(`[data-cut="${inCut}"]`);
      lit?.setAttribute("data-now", "");
    };
    const stop = playhead.listen(follow);
    return () => {
      stop();
      lit?.removeAttribute("data-now");
    };
  }, [playhead, words, cuts]);

  return (
    <div className="flex flex-col gap-4">
      {!readOnly && (
        // Two lines high whichever hint it holds: the words under it must not move when one is clicked.
        <p className="min-h-8 text-xs text-muted-foreground" aria-live="polite">
          {anchor != null && !fixing ? (
            <Trans>To cut more than this word, click the last one. Esc cancels.</Trans>
          ) : playhead ? (
            <Trans>Click a time to play from there, a struck phrase to keep it, or any word to cut it or fix its spelling.</Trans>
          ) : (
            <Trans>Click a struck phrase to keep it, or any word to cut it or fix its spelling.</Trans>
          )}
        </p>
      )}
      <div ref={list} className="relative flex flex-col gap-4 text-sm">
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
            flags={flags}
            onToggle={toggle}
            onWord={onWord}
            onPlay={onPlay}
          />
        ))}
        {place && !readOnly && anchor != null && (
          <div className="absolute z-10" style={place}>
            <WordMenu
              key={anchor}
              words={words}
              at={anchor}
              onCut={() => onWord(anchor)}
              onFix={onFix}
              fixing={fixing}
              onFixing={() => setFixing(true)}
              onClose={() => { setFixing(false); setAnchor(null); }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
