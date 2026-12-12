"use client";

import { useId } from "react";
import { Trans } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { FoldButton, KindTag, useFold } from "./ReportParts";

/**
 * What the report noticed: each a thing that moved, what it means and what
 * to do about it. The kind is said in a word, a colour and a shape.
 *
 * A layout that sets `fold` (a report the agent designed, #791) shows that
 * many and keeps the rest behind "See N more"; the list is in the order the
 * report ranked it, so the ones on show are the ones most at stake.
 */
export default function SignalList({ block }) {
  const items = block.items || [];
  const list = useId();
  const { shown, hidden, open, toggle, folds } = useFold(items, block.fold);
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{block.title}</h2>
      <Card className="gap-0 p-0">
        <ul id={list} className="divide-y divide-border/60">
          {shown.map((s, i) => (
            <li key={`${s.title}-${i}`} data-role="finding" className="flex flex-col gap-2 px-6 py-4 @md:flex-row @md:gap-3">
              <KindTag kind={s.kind} className="@md:mt-px" />
              <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                <p className="font-medium">{s.title}</p>
                {s.impact && <p className="max-w-prose text-muted-foreground">{s.impact}</p>}
                {s.action && (
                  <p><span className="font-medium"><Trans>Do this:</Trans></span> {s.action}</p>
                )}
                {s.source && <p className="text-xs text-muted-foreground">{s.source}</p>}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      {folds && <FoldButton hidden={hidden} open={open} onToggle={toggle} controls={list} />}
    </section>
  );
}
