"use client";

import { Trans, useLingui } from "@lingui/react/macro";
import { formatDate } from "@/lib/format";

/**
 * What a report says, before any of its numbers: the verdict in the page's
 * one large type, then what is behind it and the one thing to take away.
 * The verdict is the report's; the contract holds it to two sentences.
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
  return (
    <header className="flex flex-col gap-2">
      <p className="max-w-[60ch] text-xl font-semibold leading-snug tracking-tight text-balance">{verdict}</p>
      {summary && <p className="max-w-prose text-sm text-muted-foreground">{summary}</p>}
      {takeaway && (
        <p className="max-w-prose text-sm">
          <span className="font-medium"><Trans>Takeaway:</Trans></span> {takeaway}
        </p>
      )}
      {span && <p className="text-xs text-muted-foreground tabular-nums">{span}</p>}
    </header>
  );
}
