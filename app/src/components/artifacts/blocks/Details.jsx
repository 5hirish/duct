"use client";

import { useId, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const SEVERITY = {
  problem: { variant: "warning", label: msg`Problem` },
  warning: { variant: "secondary", label: msg`Warning` },
  opening: { variant: "info", label: msg`Opening` },
};

const TAKES = {
  under_1hr: msg`Under an hour`,
  "2_to_4hrs": msg`2 to 4 hours`,
  "1_to_3_days": msg`1 to 3 days`,
  "1_to_2_wks": msg`1 to 2 weeks`,
  ongoing: msg`Ongoing`,
};

function Finding({ finding }) {
  const { i18n } = useLingui();
  const severity = SEVERITY[finding.severity] || SEVERITY.warning;
  const more = finding.more_urls;
  return (
    <li className="flex flex-col gap-1.5 py-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <Badge variant={severity.variant}>{i18n._(severity.label)}</Badge>
        <span className="min-w-0 font-medium">{finding.title}</span>
      </p>
      {finding.description && <p className="max-w-prose text-muted-foreground">{finding.description}</p>}
      {finding.recommendation && (
        <p className="max-w-prose">
          <span className="font-medium"><Trans>Do this:</Trans></span> {finding.recommendation}
        </p>
      )}
      {finding.urls.length > 0 && (
        <ul className="flex flex-col gap-0.5 font-mono text-xs text-muted-foreground">
          {finding.urls.map((u) => (
            <li key={u.url} className="flex flex-wrap gap-x-2">
              <span className="min-w-0 break-all">{u.url}</span>
              {u.value && <span className="font-sans">{u.value}</span>}
            </li>
          ))}
          {more > 0 && <li className="font-sans"><Plural value={more} one="and # more page" other="and # more pages" /></li>}
        </ul>
      )}
    </li>
  );
}

function Area({ area, label, open, onToggle }) {
  const id = useId();
  const score = area.score;
  const found = area.findings.length;
  return (
    <section className="border-b border-border/60 last:border-b-0">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={onToggle}
          className="flex w-full items-center gap-3 rounded-md py-2.5 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
          <span className="shrink-0 text-xs text-muted-foreground"><Plural value={found} one="# finding" other="# findings" /></span>
          <span className="w-20 shrink-0 text-right text-xs text-muted-foreground tabular-nums"><Trans>{score} out of 100</Trans></span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
        </button>
      </h3>
      {open && (
        <ul id={id} className="divide-y divide-border/60 pb-2">
          {area.findings.map((f) => <Finding key={f.id} finding={f} />)}
        </ul>
      )}
    </section>
  );
}

/**
 * Every finding, by area, weakest area first. The areas are themselves
 * closed, all but the weakest: twenty findings opened at once is the old
 * report's wall with a door in front of it.
 */
function Found({ block, ctx }) {
  const { i18n } = useLingui();
  const { crawl, story } = block;
  const areas = [...block.areas].filter((a) => a.findings.length > 0).sort((a, b) => a.score - b.score);
  const [openArea, setOpenArea] = useState(areas[0]?.id ?? null);
  const clean = block.areas.length - areas.length;
  const ttfb = crawl?.ttfb_ms;
  const redirects = crawl?.redirects;
  const noindex = crawl?.noindex;
  const untitled = crawl?.missing_titles;
  return (
    <div className="flex flex-col gap-4">
      {story && <p className="max-w-prose text-sm">{story}</p>}
      {crawl && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {ttfb > 0 && <span><Trans>Pages answer in {ttfb} ms on average</Trans></span>}
          {redirects > 0 && <span><Plural value={redirects} one="# page redirects" other="# pages redirect" /></span>}
          {noindex > 0 && <span><Plural value={noindex} one="# page is hidden from search" other="# pages are hidden from search" /></span>}
          {untitled > 0 && <span><Plural value={untitled} one="# page has no title" other="# pages have no title" /></span>}
        </p>
      )}
      <div className="border-t border-border/60">
        {areas.map((area) => (
          <Area
            key={area.id}
            area={area}
            label={ctx.names.areas?.[area.id] ? i18n._(ctx.names.areas[area.id]) : area.label}
            open={openArea === area.id}
            onToggle={() => setOpenArea(openArea === area.id ? null : area.id)}
          />
        ))}
      </div>
      {clean > 0 && (
        <p className="text-xs text-muted-foreground">
          <Plural value={clean} one="# other area has nothing to fix." other="# other areas have nothing to fix." />
        </p>
      )}
    </div>
  );
}

function LongerPlan({ plan }) {
  const { i18n } = useLingui();
  return (
    <ol className="grid gap-5 @3xl:grid-cols-3">
      {plan.map((phase) => (
        <li key={phase.label} className="flex min-w-0 flex-col gap-2">
          <p className="text-sm font-semibold">
            {phase.label}
            {phase.theme && <span className="font-normal text-muted-foreground"> · {phase.theme}</span>}
          </p>
          <ul className="flex flex-col gap-2 text-sm">
            {phase.tasks.map((t) => (
              <li key={t.task} className="flex flex-col">
                <span>{t.task}</span>
                <span className="text-xs text-muted-foreground">{i18n._(TAKES[t.takes] || TAKES.ongoing)}</span>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

function Working({ wins }) {
  return (
    <ul className="flex flex-col gap-2.5 text-sm">
      {wins.map((w) => (
        <li key={w} className="flex gap-2.5">
          <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
          <span className="min-w-0">{w}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Everything else, one press away.
 *
 * A report's first screen decides what to do; this is where the rest of it
 * lives, so nothing the audit found is thrown away to make that screen
 * short. Each door says what is behind it and how much, and opens in place:
 * the reader stays on the report, and a second door replaces the first.
 * A door with nothing behind it is not drawn.
 */
export default function Details({ block, ctx }) {
  const base = useId();
  const [open, setOpen] = useState(null);
  const found = block.areas.reduce((n, a) => n + a.findings.length, 0);
  const areaCount = block.areas.length;
  const plan = block.plan || [];
  const steps = plan.reduce((n, p) => n + p.tasks.length, 0);
  const wins = block.wins || [];
  const doors = [
    found > 0 && {
      id: "found",
      label: <Trans>Everything found</Trans>,
      count: <Plural value={found} one={`# finding across ${areaCount} areas`} other={`# findings across ${areaCount} areas`} />,
      body: <Found block={block} ctx={ctx} />,
    },
    steps > 0 && {
      id: "plan",
      label: <Trans>The longer plan</Trans>,
      count: <Plural value={steps} one="# step, in order" other="# steps, in order" />,
      body: <LongerPlan plan={plan} />,
    },
    wins.length > 0 && {
      id: "working",
      label: <Trans>Already working</Trans>,
      count: <Plural value={wins.length} one="# thing to leave alone" other="# things to leave alone" />,
      body: <Working wins={wins} />,
    },
  ].filter(Boolean);
  if (doors.length === 0) return null;
  const current = doors.find((d) => d.id === open);
  const cols = { 1: "", 2: "@2xl:grid-cols-2", 3: "@2xl:grid-cols-3" }[doors.length];
  return (
    <section className="flex flex-col gap-3">
      <ul className={cn("grid gap-3", cols)}>
        {doors.map((d) => {
          const on = d.id === open;
          return (
            <li key={d.id} className="min-w-0">
              {/* The card is the box; the button's hit area is stretched over all of it. */}
              <Card size="sm" className={cn("flex-row items-center gap-3 py-3 transition-colors hover:bg-muted/50", on && "border-foreground/30")}>
                <button
                  type="button"
                  aria-expanded={on}
                  aria-controls={`${base}-${d.id}`}
                  onClick={() => setOpen(on ? null : d.id)}
                  className="min-w-0 flex-1 text-left outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                >
                  <span className="block text-sm font-medium">{d.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{d.count}</span>
                </button>
                <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", on && "rotate-180")} aria-hidden />
              </Card>
            </li>
          );
        })}
      </ul>
      {current && (
        <Card id={`${base}-${current.id}`}>
          {current.body}
        </Card>
      )}
    </section>
  );
}
