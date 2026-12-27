"use client";

/**
 * The settings that were stacked under the tier cards, folded away.
 *
 * Both are on by default and neither is a decision anyone arrives at this page
 * to make; together with the image row they were roughly half its scroll and a
 * third of its words. The image row has since moved back out and into the
 * summary card — it turned out to be a model choice like the other three, not
 * a preference like these two, and that is the line this fold draws.
 *
 * `<details>` rather than a Radix collapsible: it is a disclosure, the element
 * exists, and it keeps working with JavaScript still loading.
 */

import { Trans } from "@lingui/react/macro";
import AutoFallbackCard from "@/components/AutoFallbackCard";
import ContextCompressionCard from "@/components/ContextCompressionCard.jsx";

/**
 * @param children  Rendered first inside the fold: the page's own rarely-used
 *   controls (one provider for all three modes, reset).
 */
export default function AdvancedSettings({ ladder, children }) {
  return (
    <details className="mt-advanced">
      <summary>
        <span className="mt-advanced-title">
          <Trans>Advanced</Trans>
        </span>
        <span className="mt-advanced-hint">
          {children ? (
            <Trans>One provider for all three, quota fallback and context compression</Trans>
          ) : (
            <Trans>Quota fallback and context compression</Trans>
          )}
        </span>
      </summary>

      <div className="mt-advanced-body">
        {children}
        <AutoFallbackCard ladder={ladder} />
        <ContextCompressionCard />
      </div>
    </details>
  );
}
