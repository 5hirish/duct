"use client";

import { useState } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Card } from "@/components/ui/card";
import { foldItems } from "@/lib/reportStory";
import { cn } from "@/lib/utils";

// What kind of signal a row is: a word, a colour and a shape, so it still
// reads in greyscale (WCAG 1.4.1). The word is in the page's own ink on a
// tint of the colour: the tinted badge's coloured word measured 4–4.3:1 at
// 12px on the QA camera (2026-12-12), under the 4.5 a word that small needs.
// The shape carries the colour instead.
const KIND = {
  risk: { word: msg`Risk`, ground: "bg-destructive/10 dark:bg-destructive/20", shape: "rounded-full bg-destructive" },
  watch: { word: msg`Watch`, ground: "bg-warning/10 dark:bg-warning/20", shape: "rotate-45 rounded-xs bg-warning" },
  win: { word: msg`Win`, ground: "bg-success/10 dark:bg-success/20", shape: "rounded-xs bg-success" },
};

/** A signal's kind, as a tag. */
export function KindTag({ kind, className }) {
  const { i18n } = useLingui();
  const k = KIND[kind] || KIND.watch;
  return (
    <span className={cn("inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-foreground", k.ground, className)}>
      <span className={cn("size-2 shrink-0", k.shape)} aria-hidden />
      {i18n._(k.word)}
    </span>
  );
}

/** The card a chart or a ranking sits in: its title (the claim), where the
 *  numbers came from, the picture, and the note that says how to read it. */
export function CardFrame({ block, children }) {
  return (
    <Card className="gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        {block.title && <h2 className="text-sm font-semibold">{block.title}</h2>}
        {block.source && <p className="text-xs text-muted-foreground">{block.source}</p>}
      </div>
      {children}
      {block.note && <p className="text-xs text-muted-foreground">{block.note}</p>}
    </Card>
  );
}

/**
 * The first `fold` items of a list and "See N more" for the rest: people
 * read about a fifth of a page, so three carry it and the rest wait a tap
 * away. A layout with no `fold` (a shipped report) shows everything.
 */
export function useFold(items, fold) {
  const [open, setOpen] = useState(false);
  const { shown, hidden } = foldItems(items, fold, open);
  return { shown, hidden, open, toggle: () => setOpen((o) => !o), folds: foldItems(items, fold).hidden > 0 };
}

/** The fold's control: a 44pt target on a pane narrower than 56rem, where a
 *  finger is the likelier pointer, as the report's other controls are. */
export function FoldButton({ hidden, open, onToggle, controls }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className="h-11 w-fit text-sm font-medium text-brand underline-offset-4 hover:underline @4xl:h-8"
    >
      {open ? <Trans>Show fewer</Trans> : <Plural value={hidden} one="See # more" other="See # more" />}
    </button>
  );
}
