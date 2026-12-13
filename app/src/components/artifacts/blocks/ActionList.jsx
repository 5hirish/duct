"use client";

import { useId } from "react";
import { Trans } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { FoldButton, useFold } from "./ReportParts";

/**
 * What to do, in the report's order, with what each is worth, what it takes
 * and how to tell it worked. A list and not cards: these are written in the
 * report's own words at whatever length it chose, and a row holds a long
 * sentence better than a tile does.
 *
 * What it is worth and what it takes are chips under the step, the worth in
 * the accent's tint, so the eye runs down the value of each before its
 * words. A layout that sets `fold` shows that many steps and folds the rest.
 */
export default function ActionList({ block }) {
  const items = block.items || [];
  const list = useId();
  const { shown, hidden, open, toggle, folds } = useFold(items, block.fold);
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{block.title}</h2>
      <Card className="gap-0 p-0">
        <ol id={list} className="divide-y divide-border/60">
          {shown.map((a, i) => (
            <li key={`${a.title}-${i}`} data-role="action" className="flex gap-3 px-6 py-4 text-sm">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold tabular-nums text-primary-foreground" aria-hidden>
                {i + 1}
              </span>
              <div className="flex min-w-0 flex-col gap-1.5">
                <p className="text-base font-semibold leading-snug">{a.title}</p>
                {a.detail && <p className="max-w-prose text-muted-foreground">{a.detail}</p>}
                {(a.size || a.effort) && (
                  <dl className="flex flex-wrap gap-1.5 text-xs">
                    {a.size && (
                      <div className="rounded-full bg-primary/10 px-2.5 py-0.5 dark:bg-primary/20">
                        <dt className="sr-only"><Trans>Worth:</Trans></dt>
                        <dd>{a.size}</dd>
                      </div>
                    )}
                    {a.effort && (
                      <div className="rounded-full border border-border px-2.5 py-0.5">
                        <dt className="sr-only"><Trans>Takes:</Trans></dt>
                        <dd>{a.effort}</dd>
                      </div>
                    )}
                  </dl>
                )}
                {a.check && (
                  <p className="text-xs text-muted-foreground">
                    <span className="font-medium text-foreground"><Trans>Check:</Trans></span> {a.check}
                  </p>
                )}
              </div>
            </li>
          ))}
        </ol>
      </Card>
      {folds && <FoldButton hidden={hidden} open={open} onToggle={toggle} controls={list} />}
    </section>
  );
}
