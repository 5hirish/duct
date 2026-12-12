"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Trans, useLingui } from "@lingui/react/macro";
import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { AnalyticsEvent, trackEvent } from "@/lib/analytics";
import { RUNTIME_ARTIFACT_ID, canRefresh } from "@/lib/designedReport";
import { reportScheduleBody, scheduleForReport } from "@/lib/schedules";
import { createSchedule, listSchedules } from "@/lib/schedulesApi";

/**
 * "Refresh weekly" on a report the agent designed: one press makes a
 * schedule that fills the same sections with fresh numbers every Monday at
 * 09:00 local, stored as the report's next version. Once set, the bar says
 * when, and the Scheduled page is where it is paused or deleted; there is no
 * second place to manage it.
 *
 * Only for a designed report (`meta.artifact_id` is the runtime id): a
 * shipped report refreshes from its own tab. And only for one with a source
 * to read again: a report built from an attached file has none.
 *
 * `schedule` stands in for the server: undefined asks it, null is "none
 * yet", an object is the schedule. The preview passes it; the app does not.
 */
export default function ReportSchedule({ projectId, report, schedule: given }) {
  const { t, i18n } = useLingui();
  const designed = report?.meta?.artifact_id === RUNTIME_ARTIFACT_ID && canRefresh(report);
  const groupId = report?.group_id || "";
  const [schedule, setSchedule] = useState(given);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (given !== undefined || !designed || !projectId || !groupId) return undefined;
    let live = true;
    listSchedules(projectId)
      .then((rows) => live && setSchedule(scheduleForReport(rows, groupId)))
      // Not knowing is "none yet": the worst case is a second schedule,
      // which the Scheduled page shows and deletes.
      .catch(() => live && setSchedule(null));
    return () => {
      live = false;
    };
  }, [given, designed, projectId, groupId]);

  if (!designed || !projectId) return null;

  async function schedule_() {
    setSaving(true);
    setFailed(false);
    try {
      const made = await createSchedule(reportScheduleBody(projectId, groupId || report.id, report.title));
      setSchedule(made);
      trackEvent(AnalyticsEvent.ReportScheduled, { sections: (report.meta?.sections || []).length });
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  // 2026-11-16 is a Monday, so +weekday names the day in the reader's language.
  const day = schedule
    ? new Date(2026, 10, 16 + (Number(schedule.weekday) || 0)).toLocaleDateString(i18n.locale, { weekday: "long" })
    : "";
  const time = schedule?.at_time || "09:00";

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border/60 px-4 py-2 @md:px-6">
      <p className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <CalendarClock className="size-3.5 shrink-0" aria-hidden />
        {schedule === undefined ? (
          <span>{t`Checking for a schedule…`}</span>
        ) : schedule ? (
          schedule.enabled === false
            ? <span><Trans>Weekly refresh is paused.</Trans></span>
            : <span><Trans>Refreshes every {day} at {time}, with this week&apos;s numbers.</Trans></span>
        ) : failed ? (
          <span className="text-destructive"><Trans>Could not set the refresh. Try again.</Trans></span>
        ) : (
          <span><Trans>Fresh numbers every Monday.</Trans></span>
        )}
      </p>
      {schedule ? (
        <Link href="/scheduled" className="relative text-xs font-medium text-brand underline-offset-2 hover:underline after:absolute after:-inset-y-3 after:-inset-x-2 @4xl:after:-inset-y-1">
          <Trans>Manage</Trans>
        </Link>
      ) : (
        <Button size="sm" variant="outline" className="h-11 shrink-0 px-4 text-xs @4xl:h-7 @4xl:px-2.5" onClick={schedule_} disabled={saving || schedule === undefined}>
          {saving && <Spinner className="size-3.5" />}
          <Trans>Refresh weekly</Trans>
        </Button>
      )}
    </div>
  );
}
