"use client";

/**
 * The Activity page's one hero: the changes nobody has answered yet.
 *
 * Everything else on the page is history, and history is read, not acted on.
 * The old feed put "Proposed X" at the same weight as "Created artifact Y", so
 * the only line that needed the person was the one they were least likely to
 * find. This card says how many wait, what each would touch, and goes to the
 * Changes page where the decision is made; it decides nothing itself, so the
 * review queue stays the one place a change is approved.
 */

import Link from "next/link";
import { ChevronRight, ShieldAlert, Zap } from "lucide-react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { relativeTime } from "@/lib/format";
import { changeSetCounts } from "@/lib/activityFeed";
import ConnectorMark from "./ConnectorMark";

// Past this the card is a queue, and the queue has a page of its own.
const SHOWN = 3;

export default function WaitingChanges({ sets }) {
  const { i18n } = useLingui();
  if (!sets?.length) return null;
  const count = sets.length;
  const more = count - SHOWN;
  return (
    <Card variant="hero" size="sm" aria-labelledby="activity-waiting">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h2 id="activity-waiting" className="text-base font-semibold">
            <Plural value={count} one="# change waits for your yes" other="# changes wait for your yes" />
          </h2>
          <p className="text-xs text-muted-foreground">
            <Trans>Nothing reaches your tools until you approve it</Trans>
          </p>
        </div>
        <Button asChild size="sm">
          <Link href="/execute">
            <Plural value={count} one="Review it" other="Review # changes" />
          </Link>
        </Button>
      </div>
      <ul className="-mx-2 flex flex-col gap-0.5">
        {sets.slice(0, SHOWN).map((cs) => {
          const { total, held, autoEligible } = changeSetCounts(cs);
          const when = relativeTime(cs.created_at, { fallbackAfterDays: 7, locale: i18n.locale });
          return (
            <li key={cs.id}>
              <Link
                href="/execute"
                className="flex items-center gap-3 rounded-lg px-2 py-2 outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ConnectorMark type={cs.connector_type} raised />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{cs.title}</span>
                  <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                    <span>
                      <Plural value={total} one="# change" other="# changes" />
                    </span>
                    {held > 0 ? (
                      <span className="inline-flex items-center gap-1 text-warning">
                        <ShieldAlert className="size-3.5" aria-hidden="true" />
                        <Plural value={held} one="# held by your guardrails" other="# held by your guardrails" />
                      </span>
                    ) : autoEligible ? (
                      <span className="inline-flex items-center gap-1">
                        <Zap className="size-3.5" aria-hidden="true" />
                        <Trans>Safe to apply on its own</Trans>
                      </span>
                    ) : null}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">{when}</span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <p className="text-xs text-muted-foreground">
          <Plural value={more} one="And # more on the Changes page" other="And # more on the Changes page" />
        </p>
      )}
    </Card>
  );
}
