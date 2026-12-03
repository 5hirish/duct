"use client";

import { Trans } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";

/**
 * What to do, in the report's order, with what each is worth, what it takes
 * and how to tell it worked. A list and not cards: these are written in the
 * report's own words at whatever length it chose, and a row holds a long
 * sentence better than a tile does.
 */
export default function ActionList({ block }) {
  const items = block.items || [];
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{block.title}</h2>
      <Card className="gap-0 p-0">
        <ol className="divide-y divide-border/60">
          {items.map((a, i) => (
            <li key={`${a.title}-${i}`} className="flex gap-3 px-6 py-4 text-sm">
              <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold tabular-nums text-primary-foreground" aria-hidden>
                {i + 1}
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <p className="font-medium">{a.title}</p>
                {a.detail && <p className="max-w-prose text-muted-foreground">{a.detail}</p>}
                <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                  {a.size && <div><dt className="inline font-medium text-foreground"><Trans>Worth:</Trans></dt> <dd className="inline">{a.size}</dd></div>}
                  {a.effort && <div><dt className="inline font-medium text-foreground"><Trans>Takes:</Trans></dt> <dd className="inline">{a.effort}</dd></div>}
                  {a.check && <div><dt className="inline font-medium text-foreground"><Trans>Check:</Trans></dt> <dd className="inline">{a.check}</dd></div>}
                </dl>
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </section>
  );
}
