"use client";

/**
 * The SEO page's past audits for the active project: the last five, each with
 * its run's state, and the ways back into it. Moved out of the page when the
 * free score made the page three screens instead of one.
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { msg } from "@lingui/core/macro";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/page";
import { startAuditResume } from "@/lib/auditResume";
import { relativeTime } from "@/lib/format";

const SHOWN = 5;

/** What a past audit's run is doing, from the list route — so one stuck on a
 *  question or a failure says so before it is opened. Idle says nothing. */
function auditBadge(conv) {
  switch (conv.run_status) {
    case "running": return { label: msg`Working…`, className: "text-brand" };
    case "paused": return { label: msg`Needs you`, className: "text-warning" };
    case "failed": return { label: msg`Failed`, className: "text-destructive" };
    case "cancelled": return { label: msg`Stopped`, className: "text-muted-foreground" };
    default: return null;
  }
}

export default function PreviousAudits({ audits, onArchive }) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  if (!audits.length) return null;
  return (
    <Section title={<Trans>Previous audits</Trans>} count={audits.length}>
      <Card className="gap-0 overflow-hidden p-0">
        {audits.slice(0, SHOWN).map((conv) => {
          const badge = auditBadge(conv);
          const eventCount = conv.last_seq;
          return (
            <div
              key={conv.id}
              className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 last:border-0"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">
                  {conv.title || t`SEO audit`}
                  {badge && (
                    <span className={`ml-2 text-2xs font-medium ${badge.className}`}>{i18n._(badge.label)}</span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {conv.last_active_at ? relativeTime(conv.last_active_at, { fallbackAfterDays: 7, locale: i18n.locale }) : ""}
                  {eventCount ? <> · <Plural value={eventCount} one="# event" other="# events" /></> : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button asChild type="button" size="sm" variant="ghost">
                  {/* Everything this chat did — proposals, auto-applies,
                      rollbacks, artifact versions — as one timeline. */}
                  <Link href={`/activity?conversation_id=${conv.id}`}><Trans>Activity</Trans></Link>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground"
                  title={t`Archive this conversation (its report artifacts stay in the library)`}
                  onClick={() => onArchive(conv.id)}
                >
                  <Trans>Archive</Trans>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    startAuditResume(router, {
                      conversationId: conv.id,
                      projectId: conv.project_id,
                      url: conv.meta?.url || "",
                      reportMode: conv.mode || "",
                    })
                  }
                >
                  <Trans>Continue chat</Trans>
                </Button>
              </div>
            </div>
          );
        })}
      </Card>
    </Section>
  );
}
