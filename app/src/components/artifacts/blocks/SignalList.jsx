"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";

const KIND = {
  win: { variant: "success", label: msg`Win` },
  risk: { variant: "warning", label: msg`Risk` },
  watch: { variant: "secondary", label: msg`Watch` },
};

/**
 * What the report noticed: each a thing that moved, what it means and what
 * to do about it. The kind is said in a word as well as a colour.
 */
export default function SignalList({ block }) {
  const { i18n } = useLingui();
  const items = block.items || [];
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{block.title}</h2>
      <Card className="gap-0 p-0">
        <ul className="divide-y divide-border/60">
          {items.map((s, i) => {
            const kind = KIND[s.kind] || KIND.watch;
            return (
              <li key={`${s.title}-${i}`} className="flex gap-3 px-6 py-4">
                <Badge variant={kind.variant} className="h-fit shrink-0">{i18n._(kind.label)}</Badge>
                <div className="flex min-w-0 flex-col gap-0.5 text-sm">
                  <p className="font-medium">{s.title}</p>
                  {s.impact && <p className="text-muted-foreground">{s.impact}</p>}
                  {s.action && (
                    <p><span className="font-medium"><Trans>Do this:</Trans></span> {s.action}</p>
                  )}
                  {s.source && <p className="text-2xs text-muted-foreground">{s.source}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}
