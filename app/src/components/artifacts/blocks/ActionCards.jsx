"use client";

import { ArrowRight } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const IMPACT = { high: msg`High impact`, medium: msg`Medium impact`, low: msg`Low impact` };
const EFFORT = { low: msg`Low effort`, medium: msg`Medium effort`, high: msg`High effort` };
const EFFORT_STEPS = { low: 1, medium: 2, high: 3 };

/** How much work it is, as three bars and the words: never the bars alone. */
function Effort({ level }) {
  const { i18n } = useLingui();
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className="flex items-end gap-0.5" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span key={n} className={cn("w-1 rounded-full", n <= EFFORT_STEPS[level] ? "bg-foreground/70" : "bg-border")} style={{ height: 4 + n * 3 }} />
        ))}
      </span>
      {i18n._(EFFORT[level] || EFFORT.medium)}
    </span>
  );
}

const Rank = ({ n, large = false }) => (
  <span
    className={cn(
      "flex shrink-0 items-center justify-center rounded-full bg-primary font-semibold tabular-nums text-primary-foreground",
      large ? "size-7 text-sm" : "size-6 text-xs",
    )}
    aria-hidden
  >
    {n}
  </span>
);

/**
 * What to do, in order: up to five cards, the first one large.
 *
 * One card is one thing to do. The first is twice the size because a list
 * of five equal cards is still a list to choose from, and the reader came
 * for the choice. Each says what to change, why it matters, how much it
 * matters and how much work it is, and has one button. There is no sixth
 * card: the rest of what was found is behind the report's door.
 *
 * The button calls `ctx.onAction("fix", item)`. Where nothing can act on it
 * (a place with no agent to hand the fix to), there is no button. It reads
 * "Draft the fix" on every card: "Fix it" left the persona asking whether
 * Duct was about to change her live site (#950), and it never does.
 */
export default function ActionCards({ block, ctx }) {
  const { i18n } = useLingui();
  const items = (block.items || []).slice(0, 5);
  if (items.length === 0) return null;
  const [first, ...rest] = items;
  const act = ctx.onAction ? (item) => ctx.onAction("fix", item) : null;
  const lit = (id) => ctx.picked === id && "ring-2 ring-primary/50";
  const firstRank = first.rank;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold">{block.title}</h2>
      <ol className="grid gap-3 @md:grid-cols-2 @4xl:grid-cols-4">
        <li className="@md:col-span-2 @4xl:row-span-2">
          <Card className={cn("h-full gap-5 border-primary/40 transition-shadow", lit(first.id))}>
            <p className="flex items-center gap-2.5">
              <Rank n={firstRank} large />
              <span className="text-sm font-medium text-brand"><Trans>Start here</Trans></span>
            </p>
            <div className="flex flex-col gap-2">
              <h3 className="max-w-[26ch] text-2xl font-semibold leading-tight tracking-tight text-balance">{first.title}</h3>
              {first.why && <p className="max-w-prose text-sm text-muted-foreground">{first.why}</p>}
            </div>
            <div className="mt-auto flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
              <div className="flex flex-col gap-2">
                <span className="text-2xl font-semibold leading-none tracking-tight">{i18n._(IMPACT[first.impact] || IMPACT.medium)}</span>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Effort level={first.effort} />
                  {first.pages > 0 && (
                    <span className="text-xs text-muted-foreground"><Plural value={first.pages} one="# page" other="# pages" /></span>
                  )}
                </p>
              </div>
              {act && (
                <Button size="lg" disabled={ctx.busy} onClick={() => act(first)}>
                  <Trans>Draft the fix</Trans>
                  <ArrowRight data-icon="inline-end" />
                </Button>
              )}
            </div>
          </Card>
        </li>
        {rest.map((item) => {
          const rank = item.rank;
          return (
            <li key={item.id}>
              <Card size="sm" className={cn("h-full transition-shadow", lit(item.id))}>
                <p className="flex items-center justify-between gap-2">
                  <Rank n={rank} />
                  <Effort level={item.effort} />
                </p>
                <h3 className="line-clamp-3 text-sm font-medium leading-snug">{item.title}</h3>
                <div className="mt-auto flex items-end justify-between gap-2 pt-1">
                  <span className="text-sm font-semibold">{i18n._(IMPACT[item.impact] || IMPACT.medium)}</span>
                  {act && (
                    <Button size="sm" variant="outline" className="shrink-0" aria-label={i18n._(msg`Draft the fix, number ${rank}`)} disabled={ctx.busy} onClick={() => act(item)}>
                      <Trans>Draft the fix</Trans>
                      <ArrowRight data-icon="inline-end" />
                    </Button>
                  )}
                </div>
              </Card>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
