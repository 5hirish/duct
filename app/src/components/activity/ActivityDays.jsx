"use client";

/**
 * The trail, a section per day: "Today", "Yesterday", then the week by
 * weekday, then "Earlier in September" and one group per month. Each day is
 * one card of lines (DESIGN.md: items of one kind are rows in one Card), and
 * the heading carries the count, so the day boundaries do the grouping the
 * old flat list left to "5 min ago" / "8 days ago" read line by line.
 */

import { useMemo } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/page";
import { DayBucket, groupByDay } from "@/lib/activityFeed";
import ActivityEntry from "./ActivityEntry";

/** "Today", "Yesterday", "Sunday", "Earlier in September", "August 2025". */
function DayTitle({ group, now }) {
  const { i18n } = useLingui();
  const d = group.date;
  switch (group.bucket) {
    case DayBucket.TODAY:
      return <Trans>Today</Trans>;
    case DayBucket.YESTERDAY:
      return <Trans>Yesterday</Trans>;
    case DayBucket.WEEKDAY:
      return d.toLocaleDateString(i18n.locale, { weekday: "long" });
    case DayBucket.THIS_MONTH: {
      const month = d.toLocaleDateString(i18n.locale, { month: "long" });
      return <Trans>Earlier in {month}</Trans>;
    }
    default:
      return d
        ? d.toLocaleDateString(i18n.locale, {
            month: "long",
            ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
          })
        : null;
  }
}

export default function ActivityDays({ entries, now }) {
  const groups = useMemo(() => groupByDay(entries, now), [entries, now]);
  return (
    <div className="flex flex-col gap-8">
      {groups.map((group) => (
        <Section key={group.key} title={<DayTitle group={group} now={now} />} count={group.entries.length}>
          <Card className="gap-0 overflow-hidden p-0">
            <ul className="divide-y divide-border/60">
              {group.entries.map((entry) => (
                <ActivityEntry key={entry.id} entry={entry} bucket={group.bucket} />
              ))}
            </ul>
          </Card>
        </Section>
      ))}
    </div>
  );
}
