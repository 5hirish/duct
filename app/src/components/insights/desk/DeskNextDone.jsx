"use client";

// Home's other two tenses, beside Needs you: Up next (what Duct will do
// without the person) and What's done (what it did). Which items, how many
// and in what order is `arrangeDesk` in lib/desk.js; this file only draws
// them, in the desk's row look so the three lists read as one page.
//
// Colour follows who holds the item: orange is kept for Needs you, so Up next
// is muted throughout (a spinning ring for work under way), and done is
// success-green where something changed in the account (an applied change, a
// measured result) and muted for a document.

import Link from "next/link";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { CalendarClock, Check, Eye, FileText, TrendingUp } from "lucide-react";
import { Tooltip, TooltipTrigger } from "@/components/ui/tooltip";
import { ClampTooltipContent, clampClass } from "@/components/ui/clamp-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/page";
import { Spinner } from "@/components/ui/spinner";
import { JOB_NAMES } from "@/components/schedules/ScheduleCard";
import { nextRunLabel } from "@/lib/desk";
import { cn } from "@/lib/utils";
import { REPORT_COPY } from "./DeskReports";
import { itemHref } from "./DeskQueue";
import { useRelativeTime } from "./useRelativeTime";

const MUTED = { tile: "bg-muted text-muted-foreground", tone: "text-muted-foreground" };
const SUCCESS = { tile: "bg-success/15 text-success", tone: "text-success" };

// The words and look for lib/desk.js's codes; it runs under plain Node and
// carries none.
const LOOK = {
  writing: { label: msg`Writing`, Icon: null, ...MUTED },
  applying: { label: msg`Applying`, Icon: null, ...MUTED },
  scheduled: { label: msg`Scheduled`, Icon: CalendarClock, ...MUTED },
  watching: { label: msg`Watching`, Icon: Eye, ...MUTED },
  built: { label: msg`Built`, Icon: FileText, ...MUTED },
  applied: { label: msg`Applied`, Icon: Check, ...SUCCESS },
  partial: { label: msg`Partly applied`, Icon: Check, ...MUTED },
  result: { label: msg`Result`, Icon: TrendingUp, ...SUCCESS },
};

const FALLBACK_TITLE = {
  report: msg`A report`,
  schedule: msg`A scheduled run`,
  conversation: msg`Untitled thread`,
  change_set: msg`Untitled change set`,
  artifact: msg`Untitled document`,
};

function hrefOf(item) {
  switch (item.type) {
    case "report":
      // The report being written is a tile on Home itself.
      return "#home-reports";
    case "schedule":
      return "/scheduled";
    case "artifact":
      return `/artifacts/${item.artifactId}`;
    default:
      return itemHref(item);
  }
}

function useTitleOf() {
  const { i18n } = useLingui();
  return (item) => {
    if (item.title) return item.title;
    if (item.type === "report" && REPORT_COPY[item.template]) return i18n._(REPORT_COPY[item.template].title);
    if (item.type === "schedule" && JOB_NAMES[item.job]) return i18n._(JOB_NAMES[item.job]);
    return i18n._(FALLBACK_TITLE[item.type] || FALLBACK_TITLE.artifact);
  };
}

/** One row, in the desk's row grid: tile, label, title on one line, when. */
function NextRow({ item, when }) {
  const { i18n } = useLingui();
  const titleOf = useTitleOf();
  const look = LOOK[item.partial ? "partial" : item.code] || LOOK.built;
  const { Icon } = look;
  const title = titleOf(item);
  const quoted = item.titleBy === "person" && item.title;
  const trail = <span className="tabular-nums">{when}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          href={hrefOf(item)}
          data-desk="row"
          className="grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-3 px-4 py-3 outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent/50 @md:grid-cols-[2rem_minmax(0,1fr)_auto] @md:items-center"
        >
          <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4", look.tile)} aria-hidden>
            {Icon ? <Icon /> : <Spinner className="size-4" />}
          </span>
          <span className="flex min-w-0 flex-col gap-0.5 @md:flex-row @md:items-baseline @md:gap-2">
            <span className="flex items-baseline gap-2">
              <span className={cn("shrink-0 text-xs font-medium", look.tone)}>{i18n._(look.label)}</span>
              {when && <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground @md:hidden">{trail}</span>}
            </span>
            <span className={cn(clampClass(2), "min-w-0 text-sm @md:line-clamp-1")}>{quoted ? <q>{title}</q> : title}</span>
          </span>
          <span className="hidden items-center gap-2 text-xs text-muted-foreground @md:flex">{when && trail}</span>
        </Link>
      </TooltipTrigger>
      <ClampTooltipContent text={title} />
    </Tooltip>
  );
}

function Rows({ items, whenOf }) {
  return (
    <Card className="gap-0 divide-y overflow-hidden p-0">
      {items.map((item) => (
        <NextRow key={item.id} item={item} when={whenOf(item)} />
      ))}
    </Card>
  );
}

/**
 * Up next: running now, then scheduled runs, then what Duct watches. No count
 * beside the heading: the list stops at three with no "more" row, so a total
 * there would name rows the person cannot see.
 */
export function DeskUpNext({ items }) {
  const { t, i18n } = useLingui();
  const whenOf = (item) => {
    if (item.code === "writing" || item.code === "applying") return t({ message: "Now", context: "happening at this moment" });
    if (item.code === "scheduled") return nextRunLabel(item.at, { locale: i18n.locale });
    return "";
  };
  return (
    <Section
      className="@container"
      data-desk="next"
      title={<Trans>Up next</Trans>}
      actions={
        <Button asChild variant="ghost" size="sm">
          <Link href="/scheduled">
            <Trans>Scheduled</Trans>
          </Link>
        </Button>
      }
    >
      {items.length ? (
        <Rows items={items} whenOf={whenOf} />
      ) : (
        <Card className="gap-0 p-0">
          <div className="flex flex-wrap items-center gap-3 px-4 py-3">
            <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4", MUTED.tile)} aria-hidden>
              <CalendarClock />
            </span>
            <p className="min-w-0 flex-1 basis-48 text-sm text-muted-foreground">
              <Trans>Nothing is scheduled. A weekly brief lands every Monday, before you open anything.</Trans>
            </p>
            <Button asChild variant="outline" size="sm">
              <Link href="/scheduled">
                <Trans>Schedule a brief</Trans>
              </Link>
            </Button>
          </div>
        </Card>
      )}
    </Section>
  );
}

/** What's done: the newest few; the activity log holds the rest. */
export function DeskDone({ items }) {
  const ago = useRelativeTime();
  return (
    <Section
      className="@container"
      data-desk="done"
      title={<Trans>What’s done</Trans>}
      actions={
        <Button asChild variant="ghost" size="sm">
          <Link href="/activity">
            <Trans>All activity</Trans>
          </Link>
        </Button>
      }
    >
      <Rows items={items} whenOf={(item) => ago(item.at)} />
    </Section>
  );
}

/**
 * The two side by side once the page is wide enough for two lists of rows
 * (56rem), one column in the desktop app's default window and on a phone.
 * What's done is not drawn when nothing is; Up next always is, because its
 * empty state is the offer of a scheduled brief.
 */
export default function DeskNextDone({ next, done }) {
  return (
    <div className={cn("grid items-start gap-10", done.length > 0 && "@4xl:grid-cols-2")}>
      <DeskUpNext items={next} />
      {done.length > 0 && <DeskDone items={done} />}
    </div>
  );
}
