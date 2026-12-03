"use client";

// Home's report row: three reports in place of a setup checklist (#619).
//
// The audit comes first because it is the one report a new project already
// has. The other two are chosen by what the person is growing (the project's
// North Star) and carry their own connect ask, so a source is asked for on
// the report it unlocks rather than by a card of its own. Which reports, and
// what each button does, is lib/homeReports.js; this file draws it.
//
// Pictures are drawn from data, never screenshots, so they take the theme.
// A report that is not written yet is drawn in grey from invented numbers,
// marked Example and kept out of the accessibility tree, the same rule as
// DeskDayOne's samples: nobody should read an invented figure as theirs.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, FileSearch } from "lucide-react";
import { msg } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Card, CardFooter, CardTitle } from "@/components/ui/card";
import { Section, TileGrid } from "@/components/ui/page";
import { Skeleton } from "@/components/ui/skeleton";
import { LOGOS } from "@/components/connections/logos";
import { coverFrom, sparkPath, tileAction } from "@/lib/homeReports";
import { cn } from "@/lib/utils";

/** Each template as Home names it: the reader's question, not the template's label. */
export const REPORT_COPY = {
  growth_overview: {
    title: msg`Growth overview`,
    promise: msg`Search, traffic, posts and signups on one page, with what moved and what to do.`,
    ask: msg`How is growth going this month?`,
  },
  seo: {
    title: msg`Search growth`,
    promise: msg`Clicks by day, the queries and pages behind the change, and what to fix.`,
    ask: msg`Why did my search clicks change this month?`,
  },
  social: {
    title: msg`Social posts`,
    promise: msg`How your posts did on each platform, and who they sent to your site.`,
    ask: msg`Which of my posts sent people to my site?`,
  },
  product: {
    title: msg`Signups and activation`,
    promise: msg`Signups, activation and retention, and where new people get stuck.`,
    ask: msg`Where do new signups get stuck?`,
  },
};

export const AUDIT_ASK = msg`What should I fix on my site first?`;

// Sources whose connection is read only. "Read only" beside a Connect button
// is a promise about the grant, so it is said only where the grant keeps it:
// Search Console asks Google for webmasters.readonly. Analytics also asks
// for analytics.edit (for changes that wait for Apply), a scheduler key can
// publish, and an MCP server has whatever tools it has.
const READ_ONLY_SOURCES = new Set(["gsc"]);

// How long each question stays in the composer before the next.
const HINT_MS = 4000;

/**
 * One of `hints` at a time, moving to the next every few seconds, as the
 * composer's placeholder: the questions the reports on screen answer, so the
 * box says what is worth asking instead of "ask me anything". Stands still on
 * the first under reduced motion. `hints` should keep its identity while its
 * contents are the same.
 */
export function useRotatingHint(hints) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    setIndex(0);
    if (hints.length < 2) return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    const timer = setInterval(() => setIndex((i) => i + 1), HINT_MS);
    return () => clearInterval(timer);
  }, [hints]);
  return hints.length ? hints[index % hints.length] : "";
}

// Invented shapes for the grey example pictures, one per template. Shapes
// only: no numbers are printed on an example.
const EXAMPLE_SERIES = {
  growth_overview: [40, 44, 41, 47, 52, 50, 58, 61, 57, 66, 70, 68, 75, 79],
  seo: [22, 24, 23, 27, 26, 21, 20, 31, 34, 33, 42, 45, 44, 49],
  social: [30, 52, 41, 36, 60, 48, 44, 71, 55, 50, 64, 58, 77, 62],
  product: [18, 20, 19, 23, 25, 24, 22, 27, 30, 29, 31, 34, 33, 36],
};

const SPARK_W = 300;
const SPARK_H = 72;

function Spark({ values, muted = false }) {
  const line = sparkPath(values, SPARK_W, SPARK_H);
  if (!line) return null;
  const stroke = muted ? "var(--muted-foreground)" : "var(--chart-1)";
  return (
    <svg viewBox={`0 0 ${SPARK_W} ${SPARK_H}`} preserveAspectRatio="none" className="h-16 w-full" aria-hidden>
      <path d={`${line} L${SPARK_W} ${SPARK_H} L0 ${SPARK_H} Z`} fill={stroke} fillOpacity={muted ? 0.08 : 0.14} />
      <path d={line} fill="none" stroke={stroke} strokeOpacity={muted ? 0.45 : 1} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function AuditCover({ audit }) {
  const radius = 26;
  const round = 2 * Math.PI * radius;
  if (audit?.score == null) {
    return (
      <div className="flex h-full items-center gap-3 px-5 text-muted-foreground">
        <FileSearch className="size-8" aria-hidden />
        {audit?.findings != null && (
          <p className="text-sm"><Plural value={audit.findings} one="# finding" other="# findings" /></p>
        )}
      </div>
    );
  }
  const score = audit.score;
  return (
    <div className="flex h-full items-center gap-4 px-5">
      <svg viewBox="0 0 64 64" className="size-16 shrink-0 -rotate-90" aria-hidden>
        <circle cx="32" cy="32" r={radius} fill="none" stroke="var(--border)" strokeWidth="6" />
        <circle
          cx="32" cy="32" r={radius} fill="none" stroke="var(--primary)" strokeWidth="6" strokeLinecap="round"
          strokeDasharray={`${(score / 100) * round} ${round}`}
        />
      </svg>
      <div className="min-w-0">
        <p className="text-3xl font-semibold leading-none tabular-nums">
          <Trans>{score}<span className="text-sm font-normal text-muted-foreground"> out of 100</span></Trans>
        </p>
        {audit.findings != null && (
          <p className="mt-2 text-xs text-muted-foreground">
            <Plural value={audit.findings} one="# finding" other="# findings" />
          </p>
        )}
      </div>
    </div>
  );
}

function ReportCover({ cover }) {
  const tone = cover.tone === "good" ? "text-success" : cover.tone === "bad" ? "text-destructive" : "text-muted-foreground";
  return (
    <div className="flex h-full flex-col justify-between pt-4">
      {/* The change sits on its own line: beside the label it is often
          longer than the label ("+21% vs 16 Jul to 14 Aug") and crushed it. */}
      <div className="min-w-0 px-5">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-semibold leading-none tabular-nums">{cover.value}</span>
          <span className="text-xs text-muted-foreground">{cover.label}</span>
        </p>
        {cover.delta && <p className={cn("mt-1 line-clamp-1 text-xs font-medium", tone)}>{cover.delta}</p>}
      </div>
      {cover.values.length ? <Spark values={cover.values} /> : <span />}
    </div>
  );
}

/** A written report with no number or series to draw: its verdict, in words. */
function VerdictCover({ text }) {
  return <p className="line-clamp-4 px-5 pt-4 text-sm leading-relaxed">{text}</p>;
}

function ExampleCover({ template }) {
  const { t } = useLingui();
  return (
    <div className="relative flex h-full flex-col justify-end" aria-hidden>
      <span className="absolute right-2 top-2 rounded-full border bg-background/80 px-2 text-2xs font-medium leading-5 text-muted-foreground">
        {t`Example`}
      </span>
      <Spark values={EXAMPLE_SERIES[template] || EXAMPLE_SERIES.growth_overview} muted />
    </div>
  );
}

function SourceMarks({ ids }) {
  const marks = ids.filter((id) => LOGOS[id]).slice(0, 3);
  if (!marks.length) return null;
  return (
    <span className="flex shrink-0 -space-x-1" aria-hidden>
      {marks.map((id) => (
        <span key={id} className="flex size-5 items-center justify-center rounded-full border bg-background [&_img]:size-3 [&_svg]:size-3">
          {LOGOS[id]}
        </span>
      ))}
    </span>
  );
}

function Tile({ cover, title, promise, footer, marks = [], className }) {
  return (
    <Card size="sm" className={cn("gap-3", className)}>
      <div className="h-32 overflow-hidden rounded-lg bg-muted/50">{cover}</div>
      <div className="flex flex-col gap-1">
        <CardTitle>{title}</CardTitle>
        <p className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">{promise}</p>
      </div>
      <CardFooter className="flex flex-wrap items-center justify-between gap-2">
        <SourceMarks ids={marks} />
        <div className="ml-auto flex items-center gap-2">{footer}</div>
      </CardFooter>
    </Card>
  );
}

// In the two-column step the audit takes the whole first row and the two
// reports share the second: three tiles never sit as two and one left over,
// and the one real report on day one is the widest.
// One bounded range, not a span and a reset: the reset lost to the span in
// the generated order and the audit took two of three columns when wide.
const AUDIT_SPAN = "@min-xl:@max-4xl:col-span-2";

function AuditTile({ audit, onOpen }) {
  const { t } = useLingui();
  if (!audit) {
    return (
      <Tile
        className={AUDIT_SPAN}
        cover={<div className="flex h-full items-center px-5 text-muted-foreground"><FileSearch className="size-8" aria-hidden /></div>}
        title={t`Your site audit`}
        promise={t`Duct reads your site and lists what is holding it back in search, worst first.`}
        footer={
          <Button asChild size="sm">
            <Link href="/audit/seo"><Trans>Run the audit</Trans></Link>
          </Button>
        }
      />
    );
  }
  return (
    <Tile
      className={AUDIT_SPAN}
      cover={<AuditCover audit={audit} />}
      title={t`Your site audit`}
      promise={t`What is holding the site back in search, in the order to fix it.`}
      footer={
        <Button asChild size="sm">
          <Link href={`/artifacts/${audit.artifactId}`} onClick={() => onOpen("audit")}>
            <Trans>Open report</Trans>
          </Link>
        </Button>
      }
    />
  );
}

function ReportTile({ template, state, building, error, onOpen, onBuild }) {
  const { t, i18n } = useLingui();
  const copy = REPORT_COPY[template];
  const action = tileAction(state);
  const sources = state?.sources || [];
  const marks = state?.template?.sources || sources.map((s) => s.id);
  const cover = action.code === "open" ? coverFrom(state.report.report) : null;
  const label = sources.find((s) => s.id === action.connect)?.label || t`a source`;

  let footer;
  if (action.code === "open") {
    footer = (
      <Button asChild size="sm" variant="outline">
        <Link href={`/artifacts/${action.artifactId}`} onClick={() => onOpen(template)}>
          <Trans>Open report</Trans>
        </Link>
      </Button>
    );
  } else if (action.code === "unknown") {
    footer = <p className="text-xs text-muted-foreground"><Trans>Not available right now.</Trans></p>;
  } else if (action.code === "writing" || building) {
    footer = <p className="text-xs text-muted-foreground"><Trans>Writing it now…</Trans></p>;
  } else if (action.code === "build") {
    footer = (
      <Button type="button" size="sm" variant="outline" onClick={() => onBuild(template)}>
        <Trans>Build it</Trans>
      </Button>
    );
  } else {
    footer = (
      <>
        {READ_ONLY_SOURCES.has(action.connect) && (
          <span className="whitespace-nowrap text-2xs text-muted-foreground"><Trans>Read only</Trans></span>
        )}
        <Button asChild size="sm" variant="outline">
          <Link href="/connections"><Trans>Connect {label}</Trans></Link>
        </Button>
      </>
    );
  }

  return (
    <Tile
      cover={
        action.code === "writing" || building ? (
          <Skeleton className="h-full w-full rounded-none" />
        ) : cover ? (
          <ReportCover cover={cover} />
        ) : action.code === "open" ? (
          <VerdictCover text={state.report.report?.verdict || state.report.title || ""} />
        ) : (
          <ExampleCover template={template} />
        )
      }
      title={i18n._(copy.title)}
      promise={
        error ? (
          <span className="text-destructive">
            {error.message}
            {error.status === 402 && (
              <>
                {" "}
                <Link href="/settings/models" className="underline"><Trans>Choose a model</Trans></Link>
              </>
            )}
          </span>
        ) : (
          i18n._(copy.promise)
        )
      }
      footer={footer}
      marks={marks}
    />
  );
}

/**
 * The goal question and the row. `goals` are the North Star options this
 * project's industry allows that Home has reports for; picking one saves it
 * as the project's North Star (the same field the Project page edits).
 */
export default function DeskReports({
  audit,
  states,
  templates,
  goal,
  goals,
  loading = false,
  building = {},
  errors = {},
  onPickGoal,
  onBuild,
  onOpen,
}) {
  const { t } = useLingui();
  return (
    <Section title={<Trans>Start with a report</Trans>}>
      {goals.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t`What are you growing?`}>
          <span className="mr-1 text-sm text-muted-foreground"><Trans>What are you growing?</Trans></span>
          {goals.map((option) => {
            const picked = option.value === goal;
            return (
              <Button
                key={option.value}
                type="button"
                size="xs"
                variant={picked ? "secondary" : "ghost"}
                aria-pressed={picked}
                onClick={() => onPickGoal(option.value)}
              >
                {picked && <Check data-icon="inline-start" />}
                {option.label}
              </Button>
            );
          })}
        </div>
      )}
      <TileGrid cols={3}>
        {loading ? (
          [0, 1, 2].map((i) => <Skeleton key={i} className={cn("h-64 rounded-xl", i === 0 && AUDIT_SPAN)} />)
        ) : (
          <>
            <AuditTile audit={audit} onOpen={onOpen} />
            {templates.map((template) => (
              <ReportTile
                key={template}
                template={template}
                state={states[template]}
                building={Boolean(building[template])}
                error={errors[template]}
                onOpen={onOpen}
                onBuild={onBuild}
              />
            ))}
          </>
        )}
      </TileGrid>
    </Section>
  );
}
