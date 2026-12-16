"use client";

import { Plural, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { cn } from "@/lib/utils";
import { CardFrame } from "./ReportParts";

const STATUS = {
  ok: { word: msg`On track`, bar: "bg-success", dot: "bg-success" },
  warn: { word: msg`Watch`, bar: "bg-warning", dot: "bg-warning" },
  fail: { word: msg`Issue`, bar: "bg-destructive", dot: "bg-destructive" },
  off: { word: msg`Inactive`, bar: "bg-muted-foreground/30", dot: "bg-muted-foreground/40" },
};

/**
 * Sequential status ticks over days, checks, or slots (inspired by Tremor's Tracker).
 */
export default function Tracker({ block }) {
  const { i18n } = useLingui();
  const items = Array.isArray(block.items) ? block.items : [];
  if (items.length === 0) return null;

  const counts = { ok: 0, warn: 0, fail: 0, off: 0 };
  for (const item of items) {
    const key = STATUS[item?.status] ? item.status : "off";
    counts[key] += 1;
  }
  const dense = items.length > 24;

  return (
    <CardFrame block={block}>
      <div className="flex flex-col gap-2">
        <div
          className={cn("flex h-7 w-full items-stretch", dense ? "gap-0.5" : "gap-1")}
          role="list"
          aria-label={block.title || undefined}
        >
          {items.map((item, idx) => {
            const meta = STATUS[item?.status] || STATUS.off;
            const statusText = i18n._(meta.word);
            const tip = [item?.label, statusText, item?.detail].filter(Boolean).join(" · ");
            return (
              <div
                key={`${item?.label || "slot"}-${idx}`}
                role="listitem"
                title={tip}
                aria-label={tip}
                className={cn(dense ? "min-w-0.5 flex-1 rounded-xs transition-opacity hover:opacity-80" : "min-w-1 flex-1 rounded-xs transition-opacity hover:opacity-80", meta.bar)}
              />
            );
          })}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{items[0]?.label || ""}</span>
          <span>{items.length > 1 ? items[items.length - 1]?.label || "" : ""}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
        {block.summary && <span className="font-medium text-foreground">{block.summary}</span>}
        {counts.ok > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", STATUS.ok.dot)} aria-hidden />
            <Plural value={counts.ok} one="# on track" other="# on track" />
          </span>
        )}
        {counts.warn > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", STATUS.warn.dot)} aria-hidden />
            <Plural value={counts.warn} one="# watch" other="# watch" />
          </span>
        )}
        {counts.fail > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className={cn("size-2 rounded-full", STATUS.fail.dot)} aria-hidden />
            <Plural value={counts.fail} one="# issue" other="# issues" />
          </span>
        )}
      </div>
    </CardFrame>
  );
}
