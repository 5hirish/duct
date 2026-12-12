"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { formatDate } from "@/lib/format";
import { isShortVerdict } from "@/lib/reportStory";
import { cn } from "@/lib/utils";

/**
 * What a report says, before any of its numbers: the verdict in the page's
 * one large type, then what is behind it and the one thing to take away.
 * The verdict is the report's; the contract holds it to two sentences.
 *
 * A verdict of fifteen words or fewer (a report the agent designs is held
 * to twelve, #791; fifteen keeps older runs) is set as the page's headline, the way a newspaper sets
 * its answer; a longer one, from a shipped report or an older run, keeps
 * the size it was written for.
 */
export default function Summary({ block }) {
  const { i18n } = useLingui();
  const { verdict, summary, takeaway, window } = block;
  // Both ends written out, the second with its year: a stored report is
  // opened months later, and `formatDateRange` (for this week's spans) has none.
  const span =
    window?.from && window?.to
      ? `${formatDate(window.from, { withYear: false, locale: i18n.locale })} – ${formatDate(window.to, { locale: i18n.locale })}`
      : "";
  const headline = isShortVerdict(verdict);
  return (
    <header className="flex flex-col gap-2">
      <p data-role="verdict" className={cn("font-semibold tracking-tight text-balance", headline ? "max-w-[24ch] text-xl leading-snug @2xl:text-3xl @2xl:leading-tight @4xl:text-4xl" : "max-w-[60ch] text-xl leading-snug")}>{verdict}</p>
      {summary && <p className={cn("max-w-prose text-muted-foreground", headline ? "text-base" : "text-sm")}>{summary}</p>}
      {takeaway && (
        <p className="max-w-prose text-sm">
          <span className="font-medium"><Trans>Takeaway:</Trans></span> {takeaway}
        </p>
      )}
      {span && <p className="text-xs text-muted-foreground tabular-nums">{span}</p>}
    </header>
  );
}
