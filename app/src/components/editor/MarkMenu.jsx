"use client";

// What can be done at a moment the person marked while they recorded (#968).
// A mark carried an intention, "something starts here" or "I fluffed that", so
// the menu offers the two things those mean: a chapter, and the retake between
// this mark and the one before it gone in one press. It is the word menu's
// sibling and sits the same way, under its flag.

import { Check, List, Play, Scissors, Undo2 } from "lucide-react";
import { Trans } from "@lingui/react/macro";
import { clock } from "@/lib/editor";
import { Button } from "@/components/ui/button";

const ITEM = "w-full justify-start gap-2";

/**
 * @param onPlay      Play from the moment; omit where the recording cannot be played.
 * @param onChapter   Start a chapter on the word; omit where chapters are not shown.
 * @param hasChapter  A chapter starts on this word already.
 * @param stretch     `{ from, to, cut }`: seconds of the mark before and of this one, and whether the
 *                    words between are cut by the person already. Left out at the first mark.
 * @param onCutBack   Cut that stretch, or bring it back.
 */
export default function MarkMenu({ onPlay, onChapter, hasChapter, stretch, onCutBack }) {
  const from = stretch ? clock(stretch.from) : "";
  const to = stretch ? clock(stretch.to) : "";
  return (
    <div role="menu" className="flex min-w-60 flex-col gap-0.5 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
      {onPlay && (
        <Button role="menuitem" size="sm" variant="ghost" className={ITEM} onClick={onPlay}>
          <Play aria-hidden="true" /> <Trans>Play from here</Trans>
        </Button>
      )}
      {hasChapter ? (
        <p className="flex h-8 items-center gap-2 px-3 text-sm text-muted-foreground">
          <Check className="size-4" aria-hidden="true" /> <Trans>A chapter starts here</Trans>
        </p>
      ) : (
        onChapter && (
          <Button role="menuitem" size="sm" variant="ghost" className={ITEM} onClick={onChapter}>
            <List aria-hidden="true" /> <Trans>Start a chapter here</Trans>
          </Button>
        )
      )}
      {stretch && (
        <Button role="menuitem" size="sm" variant="ghost" className={ITEM} onClick={onCutBack}>
          {stretch.cut ? <Undo2 aria-hidden="true" /> : <Scissors aria-hidden="true" />}
          {stretch.cut ? <Trans>Bring it back</Trans> : <Trans>Cut back to the last mark</Trans>}
          <span className="ml-auto pl-4 text-xs font-normal tabular-nums text-muted-foreground">
            <Trans>{from} to {to}</Trans>
          </span>
        </Button>
      )}
    </div>
  );
}
