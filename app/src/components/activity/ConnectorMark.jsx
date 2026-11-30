"use client";

import { LOGOS } from "@/components/connections/logos";
import { cn } from "@/lib/utils";

/**
 * The square at the start of an activity line: what kind of thing happened,
 * readable before a word is. A connector's own mark when the line is about one
 * of the person's tools, otherwise an icon on a tint (`tone`). One size and
 * one radius for both, so a column of mixed lines keeps a straight edge.
 */
export default function ConnectorMark({ type = "", icon: Icon = null, tone = "neutral", raised = false }) {
  const logo = type ? LOGOS[type] : null;
  const ground = logo
    ? raised
      ? "bg-background shadow-xs"
      : "bg-muted"
    : {
        neutral: "bg-muted text-muted-foreground",
        brand: "bg-primary/10 text-brand",
        danger: "bg-destructive/10 text-destructive",
      }[tone];
  return (
    <span
      className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg [&_img]:size-5 [&_svg]:size-4", ground)}
      aria-hidden="true"
    >
      {logo || (Icon ? <Icon /> : null)}
    </span>
  );
}
